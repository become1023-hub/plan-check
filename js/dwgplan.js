/* dwgplan.js — AutoCAD 도면(DWG·DXF)의 2차원 개체를 '도면'으로 읽는다.
   파일은 LibreDWG(GNU GPL-3.0, @mlightcad/libredwg-web)가 읽고, 이 파일은 그 결과(db)에서
   · 글자(TEXT·MTEXT·블록 속성·치수 글자)와 선(LINE·폴리선·원·호·타원·스플라인)을 블록 참조까지 풀어 모으고
   · 모형 공간에 나란히 그린 여러 장을 빈 띠를 기준으로 나눈 뒤
   · 장마다 PDF 도면과 같은 해석기(pdfplan.js)에 넘겨 층·레벨·기준선·실 이름·승강기·계단 표기를 읽는다.
   좌표가 실제 치수이므로 기준선 간격은 치수 글자가 없어도 좌표에서 바로 잰다. */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const PP = node ? require('./pdfplan.js') : root.BimPdf;
  const UNIT = { 1: 0.0254, 2: 0.3048, 4: 0.001, 5: 0.01, 6: 1, 14: 0.1 }; // INSUNITS → m
  const SEG = 24, MAXSEG = 600000, MAXTXT = 60000;

  // ───── 글자 정리: 특수 표기와 MTEXT 서식
  let dec949 = null;
  function dbcs(hex) {
    try { if (!dec949) dec949 = new TextDecoder('euc-kr'); return dec949.decode(new Uint8Array([parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16)])); } catch (e) { return ''; }
  }
  function clean(s) {
    return String(s == null ? '' : s)
      .replace(/\\U\+([0-9A-Fa-f]{4})/g, (m, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/\\M\+\d([0-9A-Fa-f]{4})/g, (m, h) => dbcs(h))
      .replace(/%%[cC]/g, 'Ø').replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±').replace(/%%[uUoO]/g, '').replace(/%%%/g, '%');
  }
  function mtextLines(s) {
    s = clean(s)
      .replace(/\\[Pp]/g, '\n').replace(/\\~/g, ' ')
      .replace(/\\S([^;^#\/]*)[\^#\/]([^;]*);/g, '$1/$2')
      .replace(/\\[ACcFfHhQqTtWwpP][^;\\]*;/g, '')
      .replace(/\\[LlOoKkNX]/g, '')
      .replace(/\\([\\{}])/g, '\u0001$1').replace(/[{}]/g, '').replace(/\u0001([\\{}])/g, '$1');
    return s.split(/\r?\n/).map((q) => q.trim()).filter(Boolean);
  }
  // 글자 너비 어림: 한글·한자는 높이만큼, 영문·숫자는 그 0.62배
  const textW = (s, h, xs) => { let n = 0; for (const ch of s) n += ch.charCodeAt(0) > 0x2E7F ? 1 : ch === ' ' ? 0.45 : 0.62; return n * h * (xs || 1); };
  const num = (v) => (isFinite(+v) ? +v : 0);

  // ───── db → 글자와 선(모형 공간, 블록 참조 풀기)
  function flatten(db) {
    const ents = db.entities || [], recs = (db.tables && db.tables.BLOCK_RECORD && db.tables.BLOCK_RECORD.entries) || [];
    const blocks = {}; let ms = null, hasPaper = false;
    for (const b of recs) { const nm = String(b.name || ''); if (/^\*model_space$/i.test(nm)) ms = b; else if (/^\*paper_space/i.test(nm)) hasPaper = true; else blocks[nm.toLowerCase()] = b; }
    const msId = ms && (ms.handle != null ? String(ms.handle) : null);
    const top = msId && hasPaper && ents.some((e) => String(e.ownerBlockRecordSoftId) === msId) ? ents.filter((e) => String(e.ownerBlockRecordSoftId) === msId) : (ms && ms.entities && ms.entities.length ? ms.entities : ents);
    const off = new Set(); // 꺼지거나 동결된 도면층
    for (const l of ((db.tables && db.tables.LAYER && db.tables.LAYER.entries) || [])) { if (l.off === true || l.frozen === true || (typeof l.colorIndex === 'number' && l.colorIndex < 0) || ((l.standardFlag | 0) & 1)) off.add(String(l.name)); }
    const texts = [], segs = [], circles = [];
    let n3 = 0, zLo = Infinity, zHi = -Infinity, capped = false;
    const seg = (xf, a, b) => { if (segs.length >= MAXSEG * 4) { capped = true; return; } const p = xf(a), q = xf(b); if (isFinite(p[0] + p[1] + q[0] + q[1])) segs.push(p[0], p[1], q[0], q[1]); };
    const path = (xf, pts, closed) => { for (let i = 0; i + 1 < pts.length; i++) seg(xf, pts[i], pts[i + 1]); if (closed && pts.length > 2) seg(xf, pts[pts.length - 1], pts[0]); };
    const arc = (c, r, a0, a1) => { let d = a1 - a0; while (d <= 1e-9) d += Math.PI * 2; const m = Math.max(2, Math.ceil(d / (Math.PI * 2) * SEG)), o = []; for (let i = 0; i <= m; i++) { const t = a0 + d * i / m; o.push([c[0] + r * Math.cos(t), c[1] + r * Math.sin(t)]); } return o; };
    const poly = (e) => {
      const vs = e.vertices || [], out = [], closed = !!((e.flag | 0) & 1), nn = vs.length;
      for (let i = 0; i < nn; i++) {
        const a = vs[i], b = vs[(i + 1) % nn]; out.push([num(a.x), num(a.y)]);
        const bg = num(a.bulge);
        if (bg && (i + 1 < nn || closed)) {
          const th = 4 * Math.atan(bg), k = (1 - bg * bg) / (4 * bg), cx = (a.x + b.x) / 2 - (b.y - a.y) * k, cy = (a.y + b.y) / 2 + (b.x - a.x) * k, r = Math.hypot(a.x - cx, a.y - cy), a0 = Math.atan2(a.y - cy, a.x - cx), m = Math.max(1, Math.ceil(Math.abs(th) / (Math.PI / 8)));
          for (let q = 1; q < m; q++) out.push([cx + r * Math.cos(a0 + th * q / m), cy + r * Math.sin(a0 + th * q / m)]);
        }
      }
      return { pts: out, closed };
    };
    // 글자 한 줄을 넣는다. (x, y)는 글자 줄의 왼쪽 아래(기준선 시작)
    const put = (xf, sc, s, x, y, h, layer, extra) => {
      s = String(s || '').trim(); if (!s || texts.length >= MAXTXT) return;
      const p = xf([x, y]); if (!isFinite(p[0] + p[1])) return;
      texts.push(Object.assign({ s, x: p[0], y: p[1], h: Math.abs(h * sc), w: textW(s, Math.abs(h * sc)), layer: layer || '0' }, extra || null));
    };
    const textEnt = (xf, sc, t, str, layer, extra) => { // TEXT·속성의 글자 부분
      const h = num(t.textHeight) || 1, s = clean(str), w = textW(s.trim(), h, num(t.xScale) || 1);
      let x = num(t.startPoint && t.startPoint.x), y = num(t.startPoint && t.startPoint.y);
      const ha = t.halign | 0, va = t.valign | 0, ep = t.endPoint;
      if ((ha || va) && ep && (num(ep.x) || num(ep.y)) && ha !== 3 && ha !== 5) { // 정렬점이 따로 있는 글자
        x = num(ep.x) - (ha === 1 || ha === 4 ? w / 2 : ha === 2 ? w : 0);
        y = num(ep.y) - (va === 3 ? h : va === 2 || ha === 4 ? h / 2 : 0);
      }
      put(xf, sc, s, x, y, h, layer, extra);
    };
    function walk(list, xf, sc, layer0, depth, inDim) {
      for (const e of list) {
        if (!e || e.isVisible === false) continue;
        const layer = (e.layer === '0' || !e.layer) && layer0 ? layer0 : (e.layer || '0');
        if (off.has(String(e.layer))) continue;
        const t = e.type;
        if (t === 'INSERT') {
          const b = blocks[String(e.name || '').toLowerCase()];
          if (b && depth <= 8 && b.entities) {
            const ip = [num(e.insertionPoint && e.insertionPoint.x), num(e.insertionPoint && e.insertionPoint.y)], bp = b.basePoint ? [num(b.basePoint.x), num(b.basePoint.y)] : [0, 0];
            const sx = e.xScale || 1, sy = e.yScale || 1, c = Math.cos(e.rotation || 0), s = Math.sin(e.rotation || 0);
            const rows = Math.max(1, Math.min(30, e.rowCount | 0)), cols = Math.max(1, Math.min(30, e.columnCount | 0));
            for (let r = 0; r < rows; r++) for (let q = 0; q < cols; q++) {
              const ox = q * (e.columnSpacing || 0), oy = r * (e.rowSpacing || 0);
              const m = (p) => { const x = (p[0] - bp[0]) * sx + ox, y = (p[1] - bp[1]) * sy + oy; return xf([x * c - y * s + ip[0], x * s + y * c + ip[1]]); };
              walk(b.entities, m, sc * Math.sqrt(Math.abs(sx * sy)), layer, depth + 1, inDim);
            }
          }
          for (const a of (e.attribs || [])) { if (a && a.text && a.isVisible !== false && !((a.flags | 0) & 1)) textEnt(xf, sc, a.text, a.text.text, a.layer && a.layer !== '0' ? a.layer : layer, { attr: true }); }
          continue;
        }
        if (t === 'LINE') { seg(xf, [num(e.startPoint.x), num(e.startPoint.y)], [num(e.endPoint.x), num(e.endPoint.y)]); const z0 = num(e.startPoint.z), z1 = num(e.endPoint.z); zLo = Math.min(zLo, z0, z1); zHi = Math.max(zHi, z0, z1); }
        else if (t === 'LWPOLYLINE' || t === 'POLYLINE2D' || t === 'POLYLINE3D' || t === 'POLYLINE') { const q = poly(e); path(xf, q.pts, q.closed); if (e.thickness) n3++; }
        else if (t === 'CIRCLE') { const c = [num(e.center.x), num(e.center.y)], r = num(e.radius); if (r > 0) { path(xf, arc(c, r, 0, Math.PI * 2), false); const p = xf(c); circles.push({ x: p[0], y: p[1], r: r * sc, layer }); } }
        else if (t === 'ARC') { const r = num(e.radius); if (r > 0) path(xf, arc([num(e.center.x), num(e.center.y)], r, num(e.startAngle), num(e.endAngle)), false); }
        else if (t === 'ELLIPSE') {
          const c = [num(e.center.x), num(e.center.y)], mx = [num(e.majorAxisEndPoint.x), num(e.majorAxisEndPoint.y)], k = num(e.axisRatio) || 1, a0 = num(e.startAngle), a1 = e.endAngle == null ? Math.PI * 2 : num(e.endAngle);
          let d = a1 - a0; while (d <= 1e-9) d += Math.PI * 2; const o = [], m = Math.max(4, Math.ceil(d / (Math.PI * 2) * SEG));
          for (let i = 0; i <= m; i++) { const u = a0 + d * i / m, cu = Math.cos(u), su = Math.sin(u); o.push([c[0] + mx[0] * cu - mx[1] * k * su, c[1] + mx[1] * cu + mx[0] * k * su]); }
          path(xf, o, false);
        }
        else if (t === 'SPLINE') { const ps = (e.fitPoints && e.fitPoints.length >= 2 ? e.fitPoints : e.controlPoints) || []; path(xf, ps.map((q) => [num(q.x), num(q.y)]), false); }
        else if (t === 'SOLID' || t === 'TRACE' || t === '3DFACE') { const cs = [e.corner1, e.corner2, e.corner4 || e.corner3, e.corner3].filter(Boolean).map((q) => [num(q.x), num(q.y)]); path(xf, cs, true); if (t === '3DFACE') n3++; }
        else if (t === 'TEXT') textEnt(xf, sc, e, e.text, layer, inDim ? { dim: true } : null);
        else if (t === 'MTEXT') {
          const lines = mtextLines(e.text), h = num(e.textHeight) || 1, ap = (e.attachmentPoint | 0) || 1, gap = h * 5 / 3;
          if (lines.length) {
            const ws = lines.map((q) => textW(q, h)), W = Math.max(num(e.extentsWidth), Math.max.apply(null, ws)), H = Math.max(num(e.extentsHeight), h + gap * (lines.length - 1));
            const col = (ap - 1) % 3, row = Math.floor((ap - 1) / 3), ix = num(e.insertionPoint && e.insertionPoint.x), iy = num(e.insertionPoint && e.insertionPoint.y);
            const dir = e.direction && (Math.abs(num(e.direction.x)) + Math.abs(num(e.direction.y)) > 1e-9) ? Math.atan2(num(e.direction.y), num(e.direction.x)) : num(e.rotation), cr = Math.cos(dir), sr = Math.sin(dir);
            const x0 = -(col === 1 ? W / 2 : col === 2 ? W : 0), yTop = row === 1 ? H / 2 : row === 2 ? H : 0;
            lines.forEach((q, i) => { const lx = x0 + (col === 1 ? (W - ws[i]) / 2 : col === 2 ? W - ws[i] : 0), ly = yTop - h - gap * i; put(xf, sc, q, ix + lx * cr - ly * sr, iy + lx * sr + ly * cr, h, layer, inDim ? { dim: true } : null); });
          }
        }
        else if (t === 'DIMENSION') {
          const b = e.name ? blocks[String(e.name).toLowerCase()] : null;
          if (b && b.entities && b.entities.length && depth <= 8) walk(b.entities, xf, sc, layer, depth + 1, true); // 치수 블록: 선과 글자가 그려진 그대로 들어 있다
          else { const v = num(e.measurement), ov = clean(e.text).trim(), s = ov && ov !== '<>' ? ov.replace('<>', String(Math.round(v))) : (v >= 10 ? String(Math.round(v)) : String(Math.round(v * 1000) / 1000)); if (e.textPoint) put(xf, sc, s, num(e.textPoint.x), num(e.textPoint.y), 0, layer, { dim: true }); }
        }
        else if (t === '3DSOLID' || t === 'MESH' || t === 'REGION' || t === 'BODY' || t === 'SURFACE' || t === 'POLYFACE_MESH' || t === 'POLYGON_MESH') n3++;
      }
    }
    walk(top, (p) => p, 1, null, 0, false);
    // 높이가 없는 글자(치수 글자)는 보통 글자 높이로 채운다
    const hs = texts.filter((q) => q.h > 0).map((q) => q.h).sort((a, b) => a - b), med = hs.length ? hs[Math.floor(hs.length / 2)] : 0;
    for (const q of texts) if (!(q.h > 0)) { q.h = med * 0.8 || 1; q.w = textW(q.s, q.h); }
    return { texts, segs: new Float32Array(segs), circles, med, n3, flatZ: !(zHi - zLo > 1e-6), capped };
  }

  // ───── 장 나누기: 그림과 글자의 상자들을 X·Y로 번갈아 잘라 빈 띠가 넓은 곳에서 가른다
  function split(boxes, minGap) {
    const out = [];
    const cut = (idx, depth) => {
      if (idx.length < 2 || depth > 6) { out.push(idx); return; }
      let best = null;
      for (const ax of [0, 1]) {
        const lo = ax ? 'y0' : 'x0', hi = ax ? 'y1' : 'x1', srt = idx.slice().sort((a, b) => boxes[a][lo] - boxes[b][lo]);
        let reach = boxes[srt[0]][hi];
        for (let i = 1; i < srt.length; i++) { const b = boxes[srt[i]], g = b[lo] - reach; if (g > minGap && (!best || g > best.g)) best = { g, ax, at: (b[lo] + reach) / 2 }; if (b[hi] > reach) reach = b[hi]; }
      }
      if (!best) { out.push(idx); return; }
      const k = best.ax ? 'y0' : 'x0', a = idx.filter((i) => boxes[i][k] < best.at), b = idx.filter((i) => boxes[i][k] >= best.at);
      if (!a.length || !b.length) { out.push(idx); return; }
      cut(a, depth + 1); cut(b, depth + 1);
    };
    cut(boxes.map((q, i) => i), 0);
    return out;
  }

  // db → 장 목록. 장마다 pdfplan의 결과와 같은 모양 + 그림(segs)·범위(box, 도면 좌표)
  function read2d(db, fileName) {
    const f = flatten(db);
    const iu = db.header && db.header.INSUNITS;
    let unit = UNIT[iu] || 0;
    // 단위가 적혀 있지 않으면 글자 높이로 어림한다: 평면도의 글자는 실제 크기로 0.15~0.6 m쯤
    if (!unit) unit = f.med >= 40 ? 0.001 : f.med >= 4 ? 0.01 : f.med > 0 && f.med < 1.5 ? 1 : 0.001;
    const res = { pages: [], unit, unitKnown: !!UNIT[iu], n3: f.n3, texts: f.texts.length, segs: f.segs.length / 4, capped: f.capped };
    if (!f.texts.length && f.segs.length < 8) return res;
    // 상자: 글자 하나하나 + 선을 거친 격자 칸으로 모은 것
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < f.segs.length; i += 2) { const x = f.segs[i], y = f.segs[i + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    for (const t of f.texts) { if (t.x < x0) x0 = t.x; if (t.x + t.w > x1) x1 = t.x + t.w; if (t.y < y0) y0 = t.y; if (t.y + t.h > y1) y1 = t.y + t.h; }
    const ext = Math.max(x1 - x0, y1 - y0) || 1, cell = ext / 240, boxes = [], owner = [];
    const cells = new Map();
    for (let i = 0; i < f.segs.length; i += 4) {
      const ax = f.segs[i], ay = f.segs[i + 1], bx = f.segs[i + 2], by = f.segs[i + 3], len = Math.hypot(bx - ax, by - ay);
      if (len > ext * 0.6) continue; // 장 전체를 가로지르는 긴 선(테두리·보조선)은 장 나누기에서 뺀다
      const st = Math.max(1, Math.ceil(len / cell));
      for (let k = 0; k <= st; k++) { const x = ax + (bx - ax) * k / st, y = ay + (by - ay) * k / st, key = Math.floor((x - x0) / cell) + ':' + Math.floor((y - y0) / cell); if (!cells.has(key)) cells.set(key, 1); }
    }
    for (const key of cells.keys()) { const p = key.split(':'), cx = x0 + (+p[0]) * cell, cy = y0 + (+p[1]) * cell; boxes.push({ x0: cx, y0: cy, x1: cx + cell, y1: cy + cell }); owner.push(-1); }
    f.texts.forEach((t, i) => { boxes.push({ x0: t.x, y0: t.y, x1: t.x + t.w, y1: t.y + t.h }); owner.push(i); });
    const minGap = Math.max(f.med * 18, ext * 0.022, cell * 2.5);
    let groups = split(boxes, minGap).map((idx) => { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (const i of idx) { const q = boxes[i]; if (q.x0 < a) a = q.x0; if (q.y0 < b) b = q.y0; if (q.x1 > c) c = q.x1; if (q.y1 > d) d = q.y1; } return { x0: a, y0: b, x1: c, y1: d, texts: idx.filter((i) => owner[i] >= 0).map((i) => owner[i]), cells: idx.filter((i) => owner[i] < 0).length }; });
    // 그림이 거의 없는 작은 묶음(따로 떨어진 제목·주기)은 가장 가까운 큰 묶음에 붙인다
    const bigCells = Math.max.apply(null, groups.map((g) => g.cells));
    const main = groups.filter((g) => g.cells >= Math.max(6, bigCells * 0.04));
    if (main.length && main.length < groups.length) {
      for (const g of groups) {
        if (main.indexOf(g) >= 0) continue;
        let best = null, bd = Infinity;
        for (const m of main) { const dx = Math.max(0, m.x0 - g.x1, g.x0 - m.x1), dy = Math.max(0, m.y0 - g.y1, g.y0 - m.y1), d = Math.hypot(dx, dy); if (d < bd) { bd = d; best = m; } }
        if (best && bd < Math.max(best.x1 - best.x0, best.y1 - best.y0) * 0.5) { best.texts = best.texts.concat(g.texts); best.x0 = Math.min(best.x0, g.x0); best.y0 = Math.min(best.y0, g.y0); best.x1 = Math.max(best.x1, g.x1); best.y1 = Math.max(best.y1, g.y1); }
      }
      groups = main;
    }
    groups.sort((a, b) => (Math.abs(a.y0 - b.y0) > ext * 0.2 ? b.y0 - a.y0 : a.x0 - b.x0));
    // 장마다 해석: 좌표를 '보통 글자 높이 = 9'가 되게 줄여 PDF와 같은 눈금으로 맞춘다
    let no = 0;
    for (const g of groups.slice(0, 40)) {
      const ts = g.texts.map((i) => f.texts[i]);
      if (!ts.length && g.cells < 12) continue;
      const hs = ts.map((q) => q.h).sort((a, b) => a - b), med = hs.length ? hs[Math.floor(hs.length / 2)] : f.med || 1, k = 9 / (med || 1);
      const items = ts.map((q) => ({ s: q.s, x: (q.x - g.x0) * k, y: (q.y - g.y0) * k, h: q.h * k, w: q.w * k }));
      const r = PP.parsePage(items, (g.x1 - g.x0) * k, (g.y1 - g.y0) * k, groups.length === 1 ? fileName : '', { unit: unit / k, labels: true });
      r.file = fileName; r.page = ++no; r.w = (g.x1 - g.x0) * k; r.h = (g.y1 - g.y0) * k; r.img = ''; r.blob = null; r.vec = true;
      r.size = { w: Math.round((g.x1 - g.x0) * unit * 10) / 10, d: Math.round((g.y1 - g.y0) * unit * 10) / 10 }; // 그려진 범위(m)
      r.region = { x0: g.x0, y0: g.y0, x1: g.x1, y1: g.y1 };
      res.pages.push(r);
    }
    res.flat = f;
    return res;
  }

  // 브라우저: 한 장을 그림으로(미리보기·Claude에게 읽히기용)
  async function preview(f, page) {
    if (typeof document === 'undefined') return;
    const g = page.region, W = g.x1 - g.x0, H = g.y1 - g.y0; if (!(W > 0 && H > 0)) return;
    const k = 1500 / Math.max(W, H), pad = 16, cv = document.createElement('canvas');
    cv.width = Math.round(W * k) + pad * 2; cv.height = Math.round(H * k) + pad * 2;
    const c = cv.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height);
    const X = (x) => pad + (x - g.x0) * k, Y = (y) => cv.height - pad - (y - g.y0) * k;
    c.strokeStyle = '#1a1a1a'; c.lineWidth = 0.8; c.beginPath();
    const s = f.segs, m = 1e-9;
    for (let i = 0; i < s.length; i += 4) { if (Math.max(s[i], s[i + 2]) < g.x0 - m || Math.min(s[i], s[i + 2]) > g.x1 + m || Math.max(s[i + 1], s[i + 3]) < g.y0 - m || Math.min(s[i + 1], s[i + 3]) > g.y1 + m) continue; c.moveTo(X(s[i]), Y(s[i + 1])); c.lineTo(X(s[i + 2]), Y(s[i + 3])); }
    c.stroke();
    c.fillStyle = '#111'; c.textBaseline = 'alphabetic';
    for (const t of f.texts) { if (t.x < g.x0 - m || t.x > g.x1 + m || t.y < g.y0 - m || t.y > g.y1 + m) continue; const px = t.h * k; if (px < 3.2) { c.fillRect(X(t.x), Y(t.y) - Math.max(1, px * 0.6), Math.max(2, t.w * k), Math.max(1, px * 0.6)); continue; } c.font = Math.round(px * 10) / 10 + 'px sans-serif'; c.fillText(t.s, X(t.x), Y(t.y)); }
    try { page.img = cv.toDataURL('image/jpeg', 0.84); page.blob = await new Promise((ok) => cv.toBlob(ok, 'image/jpeg', 0.82)); } catch (e) { page.img = ''; }
  }

  // files(File[]) → { pages }. getDb(file) 는 LibreDWG로 읽은 db를 돌려준다(loaders.js가 넘겨 준다)
  async function read(files, getDb, onProg) {
    const pages = [], notes = [];
    let i = 0;
    for (const file of files) {
      if (onProg) onProg(i / files.length, file.name);
      const db = await getDb(file);
      const r = read2d(db, file.name);
      for (const p of r.pages) { await preview(r.flat, p); pages.push(p); }
      if (!r.pages.length) notes.push(file.name + ': 읽을 글자나 선이 없습니다' + (r.n3 ? ' (입체 개체만 ' + r.n3 + '개)' : ''));
      else if (r.capped) notes.push(file.name + ': 선이 매우 많아 일부만 그렸습니다');
      i++; if (onProg) onProg(i / files.length, file.name);
    }
    return { pages, notes };
  }

  const api = { read2d, read, flatten, split, clean, mtextLines };
  if (node) module.exports = api;
  else root.BimDwgPlan = api;
})(typeof window !== 'undefined' ? window : globalThis);
