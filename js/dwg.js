/* dwg.js — AutoCAD DWG의 3차원 개체를 삼각형 메시로 바꾼다.
   DWG 파일 자체는 LibreDWG(GNU GPL-3.0, @mlightcad/libredwg-web)가 읽고, 이 파일은 그 결과(db)를 받아
   · 3DFACE, 폴리페이스·폴리곤 메시, MESH
   · 두께(thickness)를 준 선·폴리선·원·SOLID(돌출된 벽·기둥)
   · 3DSOLID·REGION·SURFACE에 들어 있는 ACIS 형상(SAT 글자 형식과 SAB 이진 형식)의 면
   · 블록 참조(INSERT, 중첩 포함)
   를 도면층별 삼각형으로 만든다. 2차원 선만 있는 도면은 메시가 나오지 않는다.
   ACIS 곡면은 원·원기둥·원뿔만 근사하고, 스플라인 곡면은 면의 테두리를 이은 다각형으로 대신한다. */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const UNIT = { 1: 0.0254, 2: 0.3048, 4: 0.001, 5: 0.01, 6: 1, 8: 0.0000254, 9: 0.0000254, 10: 0.9144, 14: 0.1 };   // INSUNITS → m
  const SEG = 24;

  // ───── 벡터와 좌표계
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const len = (a) => Math.hypot(a[0], a[1], a[2]), unit = (a) => { const l = len(a); return l > 1e-12 ? mul(a, 1 / l) : [0, 0, 1]; };
  const P = (p) => [+p.x || 0, +p.y || 0, +p.z || 0];
  // 개체 좌표계(OCS): 돌출 방향 N에서 임의 축 알고리즘으로 X·Y축을 정한다
  function ocs(n) {
    const N = n && (Math.abs(n.x) + Math.abs(n.y) + Math.abs(n.z) > 1e-9) ? unit([n.x, n.y, n.z]) : [0, 0, 1];
    if (Math.abs(N[0]) < 1e-9 && Math.abs(N[1]) < 1e-9 && N[2] > 0) return { id: true, N: [0, 0, 1], to: (p) => p };
    const ax = unit(Math.abs(N[0]) < 1 / 64 && Math.abs(N[1]) < 1 / 64 ? cross([0, 1, 0], N) : cross([0, 0, 1], N)), ay = cross(N, ax);
    return { N, to: (p) => [ax[0] * p[0] + ay[0] * p[1] + N[0] * p[2], ax[1] * p[0] + ay[1] * p[1] + N[1] * p[2], ax[2] * p[0] + ay[2] * p[1] + N[2] * p[2]] };
  }

  // ───── 삼각형 모으기
  function Sink() { this.a = []; }
  Sink.prototype.tri = function (p, q, r) { const a = this.a; a.push(p[0], p[1], p[2], q[0], q[1], q[2], r[0], r[1], r[2]); };
  Sink.prototype.quad = function (p, q, r, s) { this.tri(p, q, r); this.tri(p, r, s); };
  // 평면 다각형(구멍 포함)을 삼각형으로. tri2d(outer[], holes[][]) → 꼭짓점 번호
  function polygon(sink, outer, holes, tri2d) {
    outer = dedupe(outer); if (outer.length < 3) return false;
    let n = [0, 0, 0];
    for (let i = 0; i < outer.length; i++) { const p = outer[i], q = outer[(i + 1) % outer.length]; n[0] += (p[1] - q[1]) * (p[2] + q[2]); n[1] += (p[2] - q[2]) * (p[0] + q[0]); n[2] += (p[0] - q[0]) * (p[1] + q[1]); }
    if (len(n) < 1e-12) return false;
    n = unit(n);
    if (outer.length === 3 && !(holes && holes.length)) { sink.tri(outer[0], outer[1], outer[2]); return true; }
    const u = unit(Math.abs(n[2]) < 0.9 ? cross([0, 0, 1], n) : cross([1, 0, 0], n)), v = cross(n, u), o = outer[0];
    const flat = (L) => { const f = []; for (const p of L) { const d = sub(p, o); f.push(dot(d, u), dot(d, v)); } return f; };
    const hs = (holes || []).map(dedupe).filter((h) => h.length >= 3), all = outer.concat.apply(outer, hs);
    let idx;
    try { idx = tri2d(flat(outer), hs.map(flat)); } catch (e) { idx = null; }
    if (!idx || idx.length < 3) { for (let i = 1; i + 1 < outer.length; i++) sink.tri(outer[0], outer[i], outer[i + 1]); return true; }
    for (let i = 0; i + 2 < idx.length; i += 3) { const a = all[idx[i]], b = all[idx[i + 1]], c = all[idx[i + 2]]; if (a && b && c) sink.tri(a, b, c); }
    return true;
  }
  function dedupe(L) { const o = []; for (const p of L) { const q = o[o.length - 1]; if (!q || Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]) > 1e-9) o.push(p); } if (o.length > 1) { const a = o[0], b = o[o.length - 1]; if (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) <= 1e-9) o.pop(); } return o; }
  // 밑면 다각형을 벡터 h만큼 돌출(닫힌 것은 위·아래 면도)
  function prism(sink, base, h, closed, tri2d) {
    const top = base.map((p) => add(p, h)), n = base.length;
    for (let i = 0; i < (closed ? n : n - 1); i++) { const j = (i + 1) % n; sink.quad(base[i], base[j], top[j], top[i]); }
    if (closed && n >= 3) { polygon(sink, base, null, tri2d); polygon(sink, top, null, tri2d); }
  }
  function circlePts(c, ax, ay, r, ratio) { const o = []; for (let i = 0; i < SEG; i++) { const t = 2 * Math.PI * i / SEG; o.push(add(c, add(mul(ax, r * Math.cos(t)), mul(ay, r * (ratio == null ? 1 : ratio) * Math.sin(t))))); } return o; }

  // ───── ACIS: SAT 글자·SAB 이진 → 레코드 [{t: 종류, k: [값…]}]. 포인터는 {p: 번호}
  function satRecords(text) {
    const lines = String(text).split(/\r?\n/); let i = 0, seen = 0;
    for (; i < lines.length && seen < 3; i++) if (lines[i].trim()) seen++;   // 머리말 3줄
    const body = lines.slice(i).join(' '), out = [];
    for (const raw of body.split('#')) {
      const tk = raw.trim().split(/\s+/); if (!tk[0]) continue;
      let k = 0; if (/^-\d+$/.test(tk[0])) k = 1;   // 앞에 번호가 붙는 형식
      const t = tk[k]; if (!t || /^End-of-/i.test(t)) { if (/^End-of-ACIS-data/i.test(t || '')) break; continue; }
      const vals = []; for (let j = k + 1; j < tk.length; j++) { const s = tk[j]; if (s[0] === '$') vals.push({ p: parseInt(s.slice(1), 10) }); else if (/^[-+]?(\d|\.\d)/.test(s) && isFinite(+s)) vals.push(+s); else vals.push(s); }
      out.push({ t, k: vals });
    }
    return out;
  }
  function sabRecords(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : Uint8Array.from(Array.isArray(bytes) ? bytes : Object.keys(bytes).map((i) => bytes[i]));
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), big = u8[14] === 0x38, W = big ? 8 : 4;   // "…BinaryFile4" 또는 8
    const rdI = (o) => (big ? Number(dv.getBigInt64(o, true)) : dv.getInt32(o, true));
    let o = 15 + 4 * W; const out = []; let cur = null, name = [];
    const str = (n) => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(u8[o + i]); o += n; return s; };
    while (o < u8.length) {
      const tag = u8[o++];
      if (tag === 0x0D || tag === 0x0E) { const s = str(u8[o++]); name.push(s); if (tag === 0x0D) { if (!cur) { cur = { t: name.join('-'), k: [] }; } else cur.k.push(name.join('-')); name = []; } continue; }
      if (tag === 0x11) { if (cur) out.push(cur); cur = null; name = []; continue; }
      let v;
      if (tag === 0x04) { v = dv.getInt32(o, true); o += 4; } else if (tag === 0x06) { v = dv.getFloat64(o, true); o += 8; } else if (tag === 0x07) { v = String(str(u8[o++])); }
      else if (tag === 0x08) { const n = dv.getUint16(o, true); o += 2; v = str(n); } else if (tag === 0x09 || tag === 0x12) { const n = dv.getUint32(o, true); o += 4; v = str(n); }
      else if (tag === 0x0A) v = true; else if (tag === 0x0B) v = false; else if (tag === 0x0C) { v = { p: rdI(o) }; o += W; }
      else if (tag === 0x13 || tag === 0x14) { if (cur) cur.k.push(dv.getFloat64(o, true), dv.getFloat64(o + 8, true), dv.getFloat64(o + 16, true)); o += 24; continue; }
      else if (tag === 0x15) { v = dv.getInt32(o, true); o += 4; } else if (tag === 0x16) { if (cur) cur.k.push(dv.getFloat64(o, true), dv.getFloat64(o + 8, true)); o += 16; continue; }
      else if (tag === 0x17) { v = Number(dv.getBigInt64(o, true)); o += 8; } else if (tag === 0x0F || tag === 0x10) v = tag === 0x0F ? '{' : '}';
      else if (tag === 0x02) { v = dv.getInt8(o); o += 1; } else if (tag === 0x03) { v = dv.getInt16(o, true); o += 2; } else if (tag === 0x05) { v = dv.getFloat32(o, true); o += 4; }
      else break;   // 모르는 꼬리표: 여기서 멈춘다
      if (cur) cur.k.push(v);
    }
    return out;
  }
  // 레코드 → 삼각형. 면(face) → 고리(loop) → 모서리(coedge·edge) → 꼭짓점(vertex·point)을 따라간다
  function acisMesh(rec, sink, tri2d) {
    const ptr = (r) => r.k.filter((x) => x && typeof x === 'object'), nums = (r) => r.k.filter((x) => typeof x === 'number');
    const at = (r, i) => { const p = ptr(r), q = p[p.length + i]; return q && q.p >= 0 ? rec[q.p] : null; };
    const rev = (r) => { for (let i = r.k.length - 1; i >= 0; i--) { const x = r.k[i]; if (x === 'reversed' || x === true) return true; if (x === 'forward' || x === false) return false; } return false; };
    // 몸체에 변환이 붙어 있으면 적용한다
    let T = null; const body = rec.find((r) => r.t === 'body');
    if (body) { const tr = at(body, -1); if (tr && tr.t === 'transform') { const n = nums(tr); if (n.length >= 13) T = n; } }
    const tf = (p) => (T ? [(p[0] * T[0] + p[1] * T[3] + p[2] * T[6]) * T[12] + T[9], (p[0] * T[1] + p[1] * T[4] + p[2] * T[7]) * T[12] + T[10], (p[0] * T[2] + p[1] * T[5] + p[2] * T[8]) * T[12] + T[11]] : p);
    const pointOf = (v) => { const pt = v && at(v, -1); if (!pt || pt.t !== 'point') return null; const n = nums(pt); return n.length >= 3 ? tf(n.slice(-3)) : null; };
    const circleOf = (e) => { const c = at(e, -1); if (!c || !/ellipse-curve$/.test(c.t)) return null; const n = nums(c); if (n.length < 10) return null; const major = [n[6], n[7], n[8]], N = unit([n[3], n[4], n[5]]), r = len(major); if (r < 1e-9) return null; const ax = unit(major), ay = cross(N, ax); return circlePts([n[0], n[1], n[2]], ax, ay, r, n[9]).map(tf); };
    let faces = 0, skipped = 0;
    for (const f of rec) {
      if (f.t !== 'face') continue;
      const surf = at(f, -1), plane = surf && /plane-surface$/.test(surf.t);
      const loops = [], circles = [];
      let lp = at(f, -4), guard = 0;
      while (lp && lp.t === 'loop' && guard++ < 200) {
        const first = at(lp, -2), pts = []; let ce = first, g2 = 0;
        while (ce && ce.t === 'coedge' && g2++ < 5000) {
          const e = at(ce, -3), reversed = rev(ce);
          if (e && e.t === 'edge') {
            const vs = at(e, -4), ve = at(e, -3), a = pointOf(reversed ? ve : vs), full = vs === ve ? circleOf(e) : null;
            if (full) { const c = reversed ? full.slice().reverse() : full; circles.push(c); for (const p of c) pts.push(p); } else if (a) pts.push(a);
          }
          ce = at(ce, -6); if (ce === first) break;
        }
        if (pts.length) loops.push(pts);
        lp = at(lp, -3);
      }
      if (!loops.length) { skipped++; continue; }
      if (plane) {
        // 가장 큰 고리를 바깥 테두리로, 나머지는 구멍으로
        const size = (L) => { let mn = [1e99, 1e99, 1e99], mx = [-1e99, -1e99, -1e99]; for (const p of L) for (let i = 0; i < 3; i++) { mn[i] = Math.min(mn[i], p[i]); mx[i] = Math.max(mx[i], p[i]); } return len(sub(mx, mn)); };
        loops.sort((a, b) => size(b) - size(a));
        if (polygon(sink, loops[0], loops.slice(1), tri2d)) faces++; else skipped++;
      } else if (circles.length >= 2) {
        // 원기둥·원뿔의 옆면: 두 원을 띠로 잇는다(시작점과 방향을 맞춘다)
        const A = circles[0]; let B = circles[1];
        const bestStart = (Bx) => { let bi = 0, bd = 1e99; for (let i = 0; i < Bx.length; i++) { const d = len(sub(Bx[i], A[0])); if (d < bd) { bd = d; bi = i; } } return Bx.slice(bi).concat(Bx.slice(0, bi)); };
        B = bestStart(B); const alt = bestStart(B.slice().reverse());
        const cost = (X) => len(sub(X[Math.floor(SEG / 4)], A[Math.floor(SEG / 4)])); if (cost(alt) < cost(B)) B = alt;
        for (let i = 0; i < SEG; i++) { const j = (i + 1) % SEG; sink.quad(A[i], A[j], B[j], B[i]); }
        faces++;
      } else if (circles.length === 1 && loops.some((L) => L.length === 1)) {
        // 원뿔: 원 하나와 꼭짓점 하나
        const apex = loops.find((L) => L.length === 1)[0], A = circles[0]; for (let i = 0; i < SEG; i++) sink.tri(A[i], A[(i + 1) % SEG], apex); faces++;
      } else {
        let ok = false; for (const L of loops) { const d = dedupe(L); if (d.length >= 3) { for (let i = 1; i + 1 < d.length; i++) sink.tri(d[0], d[i], d[i + 1]); ok = true; } }
        if (ok) faces++; else skipped++;
      }
    }
    return { faces, skipped };
  }

  // ───── DWG 개체 → 삼각형
  function polyPts(e) {
    const vs = e.vertices || [], out = [], closed = !!(e.flag & 1), n = vs.length;
    for (let i = 0; i < n; i++) {
      const a = vs[i], b = vs[(i + 1) % n]; out.push([+a.x || 0, +a.y || 0]);
      const bg = +a.bulge || 0;
      if (bg && (i + 1 < n || closed)) {
        const th = 4 * Math.atan(bg), k = (1 - bg * bg) / (4 * bg), cx = (a.x + b.x) / 2 - (b.y - a.y) * k, cy = (a.y + b.y) / 2 + (b.x - a.x) * k, r = Math.hypot(a.x - cx, a.y - cy), a0 = Math.atan2(a.y - cy, a.x - cx), m = Math.max(1, Math.ceil(Math.abs(th) / (Math.PI / 8)));
        for (let s = 1; s < m; s++) out.push([cx + r * Math.cos(a0 + th * s / m), cy + r * Math.sin(a0 + th * s / m)]);
      }
    }
    return { pts: out, closed };
  }
  function entity(e, sink, tri2d, st) {
    const t = e.type;
    if (e.isVisible === false) return;
    if (t === '3DFACE') { const a = P(e.corner1), b = P(e.corner2), c = P(e.corner3), d = e.corner4 ? P(e.corner4) : c; sink.tri(a, b, c); if (len(sub(c, d)) > 1e-9) sink.tri(a, c, d); st.n++; }
    else if (t === 'MESH') {
      const v = e.vertices || [], f = e.faces || []; let i = 0;
      while (i < f.length) { const n = f[i++]; if (!(n >= 3) || i + n > f.length) break; const pt = (k) => { const j = f[i + k] * 3; return [v[j], v[j + 1], v[j + 2]]; }; for (let k = 1; k + 1 < n; k++) if (isFinite(pt(k + 1)[2])) sink.tri(pt(0), pt(k), pt(k + 1)); i += n; }
      st.n++;
    }
    else if ((t === 'POLYLINE2D' || t === 'POLYLINE3D') && (e.flag & 64)) {
      // 폴리페이스 메시: 꼭짓점(64|128)과 면 레코드(128, polyfaceIndex0..3는 1부터 세는 번호, 음수는 숨은 모서리)
      const vs = [], fs = []; for (const v of e.vertices || []) { if ((v.flag & 192) === 192) vs.push(P(v)); else if (v.flag & 128) fs.push(v); }
      for (const f of fs) { const id = [f.polyfaceIndex0, f.polyfaceIndex1, f.polyfaceIndex2, f.polyfaceIndex3].map((x) => Math.abs(x | 0)).filter((x) => x > 0 && x <= vs.length).map((x) => vs[x - 1]); for (let k = 1; k + 1 < id.length; k++) sink.tri(id[0], id[k], id[k + 1]); }
      st.n++;
    }
    else if (t === 'POLYLINE3D' && (e.flag & 16)) {
      // 폴리곤 메시(M×N)
      const M = e.meshMVertexCount | 0, N = e.meshNVertexCount | 0, vs = (e.vertices || []).map(P);
      if (M >= 2 && N >= 2 && vs.length >= M * N) { const cm = !!(e.flag & 1), cn = !!(e.flag & 32); for (let i = 0; i < (cm ? M : M - 1); i++) for (let j = 0; j < (cn ? N : N - 1); j++) { const a = vs[i * N + j], b = vs[((i + 1) % M) * N + j], c = vs[((i + 1) % M) * N + (j + 1) % N], d = vs[i * N + (j + 1) % N]; sink.quad(a, b, c, d); } st.n++; }
    }
    else if (t === 'LWPOLYLINE' || t === 'POLYLINE2D') {
      const th = +e.thickness || 0; if (!th) { st.flat++; return; }
      const O = ocs(e.extrusionDirection), z = +e.elevation || 0, pp = polyPts(e), base = pp.pts.map((p) => O.to([p[0], p[1], z]));
      if (base.length >= 2) { prism(sink, base, mul(O.N, th), pp.closed, tri2d); st.n++; }
    }
    else if (t === 'LINE') { const th = +e.thickness || 0; if (!th) { st.flat++; return; } const O = ocs(e.extrusionDirection), a = P(e.startPoint), b = P(e.endPoint), h = mul(O.N, th); sink.quad(a, b, add(b, h), add(a, h)); st.n++; }
    else if (t === 'CIRCLE') { const th = +e.thickness || 0; if (!th) { st.flat++; return; } const O = ocs(e.extrusionDirection), c = P(e.center), base = []; for (let i = 0; i < SEG; i++) { const a = 2 * Math.PI * i / SEG; base.push(O.to([c[0] + e.radius * Math.cos(a), c[1] + e.radius * Math.sin(a), c[2]])); } prism(sink, base, mul(O.N, th), true, tri2d); st.n++; }
    else if (t === 'SOLID' || t === 'TRACE') {
      const O = ocs(e.extrusionDirection), z = +e.elevation || 0, c = [e.corner1, e.corner2, e.corner4 || e.corner3, e.corner3].filter(Boolean).map((p) => O.to([+p.x || 0, +p.y || 0, p.z != null ? +p.z : z])), th = +e.thickness || 0;
      const base = dedupe(c); if (base.length < 3) return;
      if (th) prism(sink, base, mul(O.N, th), true, tri2d); else { st.flat++; return; }
      st.n++;
    }
    else if (t === '3DSOLID' || t === 'REGION' || t === 'SURFACE' || t === 'BODY') {
      let rec = null;
      try { if (e.sabBytes && (e.sabBytes.length || Object.keys(e.sabBytes).length)) rec = sabRecords(e.sabBytes); else if (e.data) rec = satRecords(e.data); } catch (err) { rec = null; }
      if (!rec || !rec.length) { st.acisFail++; return; }
      if (t === 'REGION') { st.flat++; return; }   // 영역은 두께가 없는 면
      const r = acisMesh(rec, sink, tri2d); if (r.faces) { st.n++; st.acis++; if (r.skipped) st.acisPart++; } else st.acisFail++;
    }
    else st.other++;
  }

  // db(LibreDWG 변환 결과) → { objects: [{name, layer, cat, pos}], scale, unitKnown, warnings, stats }
  function convert(db, tri2d) {
    const ents = db.entities || [], recs = (db.tables && db.tables.BLOCK_RECORD && db.tables.BLOCK_RECORD.entries) || [];
    const blocks = {}; let ms = null, hasPaper = false;
    for (const b of recs) { const nm = String(b.name || ''); if (/^\*model_space$/i.test(nm)) ms = b; else if (/^\*paper_space/i.test(nm)) hasPaper = true; else blocks[nm.toLowerCase()] = b; }
    const msId = ms && (ms.handle != null ? String(ms.handle) : null);
    const top = msId && hasPaper && ents.some((e) => String(e.ownerBlockRecordSoftId) === msId) ? ents.filter((e) => String(e.ownerBlockRecordSoftId) === msId) : (ms && ms.entities && ms.entities.length ? ms.entities : ents);
    const st = { n: 0, flat: 0, other: 0, acis: 0, acisPart: 0, acisFail: 0, inserts: 0, tris: 0, capped: false };
    // 솔리드·메시·돌출 개체는 하나씩 따로, 낱장 면(3DFACE)은 도면층별로 모아 둔다(읽는 쪽에서 이어진 덩어리로 나눈다)
    const objects = [], soupBy = new Map(), MAXT = 3000000, MAXO = 20000;
    function emit(e, layer, a, xf) {
      const pos = new Float32Array(a.length);
      for (let i = 0; i < a.length; i += 3) { const p = xf([a[i], a[i + 1], a[i + 2]]); pos[i] = p[0]; pos[i + 1] = p[1]; pos[i + 2] = p[2]; }
      for (let i = 0; i < pos.length; i++) if (!isFinite(pos[i])) return;
      st.tris += pos.length / 9;
      if (e.type === '3DFACE' || objects.length >= MAXO) { let L = soupBy.get(layer); if (!L) { L = []; soupBy.set(layer, L); } L.push(pos); }
      else objects.push({ name: layer, layer, cat: null, pos });
    }
    // 블록 참조: 블록 안 개체에 배율·회전·이동을 적용한다(중첩 8단계까지)
    function walk(list, xf, layer0, depth) {
      for (const e of list) {
        if (st.tris > MAXT) { st.capped = true; return; }
        if (e.type === 'INSERT') {
          const b = blocks[String(e.name || '').toLowerCase()]; if (!b || depth > 8 || !b.entities) continue;
          st.inserts++;
          const O = ocs(e.extrusionDirection), ip = P(e.insertionPoint), bp = b.basePoint ? P(b.basePoint) : [0, 0, 0], sx = e.xScale || 1, sy = e.yScale || 1, sz = e.zScale || 1, c = Math.cos(e.rotation || 0), s = Math.sin(e.rotation || 0);
          const rows = Math.max(1, Math.min(50, e.rowCount | 0)), cols = Math.max(1, Math.min(50, e.columnCount | 0));
          for (let r = 0; r < rows; r++) for (let q = 0; q < cols; q++) {
            const ox = q * (e.columnSpacing || 0), oy = r * (e.rowSpacing || 0);
            const m = (p) => { const x = (p[0] - bp[0]) * sx + ox, y = (p[1] - bp[1]) * sy + oy, z = (p[2] - bp[2]) * sz; return xf(O.to([x * c - y * s + ip[0], x * s + y * c + ip[1], z + ip[2]])); };
            walk(b.entities, m, e.layer === '0' || !e.layer ? layer0 : e.layer, depth + 1);
          }
          continue;
        }
        const layer = (e.layer === '0' || !e.layer) && layer0 ? layer0 : (e.layer || '0');
        const tmp = new Sink(); entity(e, tmp, tri2d, st);
        if (tmp.a.length >= 9) emit(e, layer, tmp.a, xf);
      }
    }
    walk(top, (p) => p, null, 0);
    const soup = [];
    for (const [layer, L] of soupBy) { let n = 0; for (const q of L) n += q.length; const pos = new Float32Array(n); let o = 0; for (const q of L) { pos.set(q, o); o += q.length; } if (n >= 9) soup.push({ name: layer, layer, cat: null, pos }); }
    const iu = db.header && db.header.INSUNITS, scale = UNIT[iu] || 1;
    const warnings = [];
    if (st.acisFail) warnings.push('솔리드 ' + st.acisFail + '개는 형상 자료를 읽지 못해 뺐습니다.');
    if (st.acisPart) warnings.push('솔리드 ' + st.acisPart + '개는 일부 면(곡면)을 읽지 못했습니다.');
    if (st.flat) warnings.push('두께가 없는 2차원 개체 ' + st.flat + '개는 입체가 아니어서 뺐습니다.');
    if (st.capped) warnings.push('삼각형이 300만 개를 넘어 나머지는 읽지 않았습니다.');
    return { objects, soup, scale, unitKnown: !!UNIT[iu], warnings, stats: st };
  }

  const api = { convert, satRecords, sabRecords, acisMesh, Sink, UNIT };
  if (node) module.exports = api;
  else root.BimDwg = api;
})(typeof window !== 'undefined' ? window : globalThis);
