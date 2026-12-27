/* pdfplan.js — 평면도 PDF 읽기. 글자와 그 위치만으로 층 이름, 레벨 표기, 기준선과 간격, 축척, 실 목록, 승강기·계단 표기를 찾는다.
   그림(선)은 해석하지 않는다. 스캔한 그림 PDF처럼 글자가 없는 파일은 읽지 못한다. */
(function (root) {
  'use strict';
  const P = {};
  const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/';
  const num = (s) => parseFloat(String(s).replace(/,/g, ''));
  const mode = (arr, key) => { const m = new Map(); let best = null, bn = 0; for (const a of arr) { const k = key ? key(a) : a, n = (m.get(k) || 0) + 1; m.set(k, n); if (n > bn) { bn = n; best = k; } } return { v: best, n: bn }; };

  // 실 이름 → 종류
  const KINDS = [
    ['mep', /(machine|mechanical|electrical|boiler|tank|cooling|pump|generator|chiller|substation|ahu|기계실|전기실|물탱크|저수조|냉각탑|발전기|공조실|보일러|펌프|수변전)/i],
    ['toilet', /(toilet|restroom|lavatory|\bwc\b|화장실)/i],
    ['exhibit', /(exhibit|gallery|museum|media\s*room|showroom|전시|갤러리|미디어)/i],
    ['theater', /(theat(er|re)|auditorium|stage|concert|cinema|공연|극장|강당|객석|무대)/i],
    ['cafe', /(caf[eé]|coffee|restaurant|dining|kitchen|bar\b|카페|식당|레스토랑|주방)/i],
    ['shop', /(shop|store(?!\s*room)|retail|souvenir|매장|상점|판매|기념품)/i],
    ['edu', /(class|seminar|lecture|workshop|studio|library|reading|교실|강의|세미나|도서|열람|작업실)/i],
    ['office', /(office|management|admin|meeting|사무|관리실|회의)/i],
    ['storage', /(storage|stor(e)?\s*room|warehouse|prop|수장|창고|보관|소품)/i],
    ['security', /(security|control\s*room|guard|방재|경비|통제|중앙감시)/i],
    ['parking', /(parking|garage|주차)/i],
    ['terrace', /(terrace|roof\s*garden|rooftop|deck|balcony|테라스|옥상|발코니|데크)/i],
    ['lobby', /(lobby|entrance|lounge|foyer|hall|rest\s*area|로비|홀|라운지|현관|휴게)/i],
    ['room', /(room|unit|bed|living|거실|침실|세대|객실)/i]
  ];
  const KIND_NAME = { mep: '기계·전기', toilet: '화장실', exhibit: '전시', theater: '공연', cafe: '식음', shop: '판매', edu: '교육·작업', office: '사무·관리', storage: '창고·수장', security: '방재·경비', parking: '주차', terrace: '테라스·옥상', lobby: '로비·홀', room: '실', etc: '기타' };
  P.KIND_NAME = KIND_NAME;
  const kindOf = (name) => { for (const k of KINDS) if (k[1].test(name)) return k[0]; return 'etc'; };
  // 실 종류 → 이 앱의 용도
  const USE_OF = { exhibit: 'museum', theater: 'hall', shop: 'retail', office: 'office', edu: 'school', room: 'apt' };

  // 제목이나 파일 이름에서 층 찾기
  function floorOf(text) {
    const t = String(text || '');
    let m;
    if (/(roof|rooftop|\bRF\b|\bPH\b|옥상|옥탑|지붕)/i.test(t)) return { key: 'RF', name: '옥상', k: 99, roof: true, below: false };
    if ((m = t.match(/(?:^|[^a-z0-9])B\s*(\d)(?:\s*F|층)?(?![0-9a-z])/i)) || (m = t.match(/지하\s*(\d+)/)) || (m = t.match(/basement\s*(\d*)/i))) { const k = +(m[1] || 1) || 1; return { key: 'B' + k, name: 'B' + k, k: -k, roof: false, below: true }; }
    if ((m = t.match(/(\d{1,2})\s*(?:st|nd|rd|th)\b/i)) || (m = t.match(/(?:지상\s*)?(\d{1,2})\s*층/)) || (m = t.match(/(?:^|[^a-z0-9])(\d{1,2})\s*F(?![a-z0-9])/i)) || (m = t.match(/level\s*(\d{1,2})/i))) { const k = +m[1]; if (k >= 1 && k <= 80) return { key: k + 'F', name: k + 'F', k, roof: false, below: false }; }
    if (/(ground|\bGF\b)/i.test(t)) return { key: '1F', name: '1F', k: 1, roof: false, below: false };
    return null;
  }
  P.floorOf = floorOf;

  // 한 장 해석. items = [{ s 글자, x, y, h 글자 높이, w 너비 }] (PDF 좌표: 왼쪽 아래가 원점, 단위 pt)
  // opt(벡터 도면용): unit = 좌표 1이 실제 몇 m인지(있으면 기준선 간격을 치수 글자 없이 좌표에서 바로 잰다),
  //                  labels = 실 이름을 번호 목록이 아니라 평면에 적힌 글자에서 모은다
  const ROOMISH = /(실|홀|룸|방$|로비|라운지|창고|코어|계단|복도|통로|데크|테라스|발코니|주차|화장실|카페|식당|주방|사무|회의|강의|전시|수장|공연|무대|객석|도서|열람|현관|매표|안내|탈의|샤워|하역|쓰레기|기계|전기|공조|room|hall|lobby|lounge|office|storage|core|stair|corridor|toilet|wc\b|cafe|kitchen|gallery|exhibition|theat|stage|library|parking|mech|elec|entrance|foyer|atrium|void|shop|store)/i;
  P.parsePage = function (items, w, h, fileName, opt) {
    opt = opt || {};
    const out = { floor: null, title: '', levels: [], main: null, grid: null, rooms: [], marks: { lift: 0, up: 0, dn: 0, void: 0, shafts: [] }, scale: null, n: items.length, box: null };
    if (!items.length) return out;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const it of items) { if (it.x < x0) x0 = it.x; if (it.x + (it.w || 0) > x1) x1 = it.x + (it.w || 0); if (it.y < y0) y0 = it.y; if (it.y + it.h > y1) y1 = it.y + it.h; }
    out.box = { x0, y0, x1, y1 };
    // 줄로 묶기
    const rows = [];
    for (const it of items.slice().sort((a, b) => b.y - a.y || a.x - b.x)) { const r = rows.find((q) => Math.abs(q.y - it.y) <= Math.max(2, it.h * 0.35) && Math.abs(q.h - it.h) <= 1.5); if (r) r.items.push(it); else rows.push({ y: it.y, h: it.h, items: [it] }); }
    for (const r of rows) { r.items.sort((a, b) => a.x - b.x); r.text = r.items.map((q) => q.s.trim()).join(' ').replace(/\s+/g, ' ').trim(); }
    // 제목: '평면도/Plan'이 든 줄 가운데 글자가 가장 큰 것
    const tl = rows.filter((r) => /(plan|평면)/i.test(r.text)).sort((a, b) => b.h - a.h)[0];
    if (tl) { out.title = tl.text; out.floor = floorOf(tl.text); }
    if (!out.floor && opt.labels) { // 제목에 '평면도'가 없을 때: 글자가 큰 줄 가운데 층 이름만 적힌 것(예: 'B1F', '지상 2층', 'ROOF')
      const big = rows.filter((r) => r.text.length <= 24 && floorOf(r.text) && !/(단면|입면|section|elevation)/i.test(r.text)).sort((a, b) => b.h - a.h)[0];
      const hs = rows.map((r) => r.h).sort((a, b) => a - b), med = hs[Math.floor(hs.length / 2)] || 0;
      if (big && big.h >= med * 1.4) { out.title = big.text; out.floor = floorOf(big.text); }
    }
    out.sheet = /(단면|section)/i.test(out.title || '') || rows.some((r) => r.h >= 1 && /(단면도|\bsection\b)/i.test(r.text) && r.text.length < 30) ? 'section' : /(입면|elevation)/i.test(out.title || '') ? 'elevation' : 'plan';
    if (!out.floor) out.floor = floorOf(fileName);
    // 레벨 표기: +5100, -6,020, ±0, FL+5.1 …
    const lv = [];
    for (const it of items) {
      const m = it.s.trim().match(/^(?:\d{0,2}[A-Z](?:\.?[A-Z]){0,2}\.?\s*[:=]?\s*)?([+\-±−–])\s*(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(?:m|mm)?$/i);
      if (!m) continue;
      const neg = m[1] === '-' || m[1] === '−' || m[1] === '–', raw = num(m[2]), isM = /\./.test(m[2]) && raw < 200;
      const z = (neg ? -1 : 1) * (isM ? raw : raw / 1000);
      if (Math.abs(z) > 300) continue;
      lv.push({ z: Math.round(z * 1000) / 1000, x: it.x, y: it.y });
    }
    const lm = new Map(); for (const q of lv) lm.set(q.z, (lm.get(q.z) || 0) + 1);
    out.levels = Array.from(lm.entries()).map((e) => ({ z: e[0], n: e[1] })).sort((a, b) => b.n - a.n || b.z - a.z);
    if (out.levels.length) out.main = out.levels[0].z;
    // 기준선: 같은 줄(또는 같은 열)에 고르게 놓인 짧은 기호 4개 이상
    const lab = items.filter((it) => /^[A-Za-z]{0,2}\d{0,2}'?$/.test(it.s.trim()) && it.s.trim().length >= 1 && it.s.trim().length <= 4);
    const axis = (horiz) => {
      const groups = [];
      for (const it of lab) { const c = horiz ? it.y : it.x; const g = groups.find((q) => Math.abs(q.c - c) <= 2.5 && Math.abs(q.h - it.h) <= 1); if (g) g.items.push(it); else groups.push({ c, h: it.h, items: [it] }); }
      let best = null;
      for (const g of groups) {
        if (g.items.length < 4) continue;
        const arr = g.items.slice().sort((a, b) => (horiz ? a.x - b.x : a.y - b.y)), pos = arr.map((q) => (horiz ? q.x + (q.w || 0) / 2 : q.y)), gaps = [];
        for (let i = 1; i < pos.length; i++) gaps.push(Math.round((pos[i] - pos[i - 1]) * 2) / 2);
        const md = mode(gaps.map((q) => Math.round(q)));
        if (opt.unit ? (Math.min.apply(null, gaps) < 3) : (md.v < 6 || md.n < Math.max(2, gaps.length * 0.5))) continue;
        // 기호가 X0, X1 … 또는 A, B … 처럼 이어지는지
        const names = arr.map((q) => q.s.trim()), pre = names[0].replace(/\d+'?$/, ''), seq = names.filter((s2) => s2.replace(/\d+'?$/, '') === pre).length;
        if (seq < names.length * 0.7) continue;
        const sc = arr.length * (md.n / gaps.length) + g.h;
        if (!best || sc > best.sc) best = { sc, labels: names, gap: md.v, gaps, pos, len: pos[pos.length - 1] - pos[0], h: g.h };
      }
      return best;
    };
    const gx = axis(true), gy = axis(false);
    // 치수: 기준선 사이에 반복해서 적힌 숫자
    const dims = items.map((it) => it.s.trim()).filter((s) => /^\d{3,5}$/.test(s)).map(Number).filter((v) => v >= 300 && v <= 30000);
    const dm = dims.length ? mode(dims) : null;
    if ((gx || gy) && opt.unit) {
      // 좌표가 실제 치수이므로 간격을 그대로 잰다(0.05 m 단위로 맞춤)
      const mm = (v) => Math.round(v * opt.unit * 20) / 20, side = (g) => (g ? { labels: g.labels, n: g.labels.length, len: mm(g.len), gaps: g.gaps.map(mm), max: Math.max.apply(null, g.gaps.map(mm)) } : null);
      const all = (gx ? gx.gaps : []).concat(gy ? gy.gaps : []).map(mm).filter((v) => v > 0.5);
      out.grid = { module: all.length ? mode(all).v : null, ptPerM: 1 / opt.unit, x: side(gx), y: side(gy), max: all.length ? Math.max.apply(null, all) : null };
    } else if ((gx || gy) && dm && dm.n >= 3) {
      const g = gx || gy, ptPerM = g.gap / (dm.v / 1000);
      out.grid = { module: dm.v / 1000, ptPerM, x: gx ? { labels: gx.labels, n: gx.labels.length, len: Math.round(gx.len / ptPerM * 100) / 100 } : null, y: gy ? { labels: gy.labels, n: gy.labels.length, len: Math.round(gy.len / (gy.gap / (dm.v / 1000)) * 100) / 100 } : null };
      out.scale = Math.round((dm.v / (g.gap * 25.4 / 72)) / 5) * 5; // 종이 위 1 mm가 실제 몇 mm인가
    } else {
      // 막대 축척: 0 2 5 10 20(m)
      const bar = rows.find((r) => /^0\s+\d+(\s+\d+)*\s*\(?m\)?$/i.test(r.text) && r.items.length >= 3);
      if (bar) { const a = bar.items[0], b = bar.items[bar.items.length - 1], v = num(b.s); if (v > 0 && b.x > a.x) { const ptPerM = (b.x - a.x) / v; out.scale = Math.round((1000 / (ptPerM * 25.4 / 72)) / 10) * 10; out.grid = { module: null, ptPerM, x: null, y: null }; } }
    }
    if (!out.scale) { for (const r of rows) { const m = r.text.match(/(?:S(?:CALE)?\s*[=:]?\s*)1\s*[\/:]\s*(\d{2,4})\b/i) || (r === tl ? r.text.match(/\b1\s*[\/:]\s*(\d{2,4})\b/) : null); if (m) { const v = +m[1]; if (v >= 10 && v <= 2000) { out.scale = v; break; } } } }
    // 실 목록: '1. Entrance Hall' 꼴의 줄
    const seen = new Set();
    for (const r of rows) {
      const m = r.text.match(/^(\d{1,2})\s*[.)]\s*(\S.*)$/);
      if (!m || /^\d+(\.\d+)?$/.test(m[2])) continue;
      const no = +m[1], name = m[2].replace(/\s+/g, ' ').trim().slice(0, 60);
      if (no < 1 || no > 60 || seen.has(no) || name.length < 2) continue;
      seen.add(no); out.rooms.push({ no, name, kind: kindOf(name) });
    }
    out.rooms.sort((a, b) => a.no - b.no);
    // 평면에 적힌 실 이름(벡터 도면): 층 제목·레벨·치수·기준선 기호가 아닌 짧은 글자 가운데 실 이름으로 보이는 것
    if (opt.labels && out.rooms.length < 3) {
      const names = new Map();
      // 같은 줄에 있어도 멀리 떨어진 글자는 다른 이름이다: 글자 높이의 두 배 넘게 벌어지면 끊는다
      const phrases = [];
      for (const r of rows) { if (r === tl) continue; let cur = null, end = 0; for (const it of r.items) { if (cur && it.x - end <= Math.max(2, it.h * 2)) cur.push(it.s.trim()); else { cur = [it.s.trim()]; phrases.push(cur); } end = it.x + (it.w || 0); } }
      for (const ph of phrases) {
        const t = ph.join(' ').replace(/\s+/g, ' ').trim();
        if (t.length < 2 || t.length > 26) continue;
        if (/^[\d\s.,+\-±:=\/xX×@()°'"%]+$/.test(t) || /(평면도|단면도|입면도|\bplan\b|section|elevation|scale|\bS\s*=|축척|도면|north|^N$)/i.test(t)) continue;
        if (/^(?:\d{0,2}[A-Z](?:\.?[A-Z]){0,2}\.?\s*[:=]?\s*)?[+\-±−–]\s*[\d,.]+\s*(m|mm)?$/i.test(t) || /^[A-Za-z]{0,2}\d{0,2}'?$/.test(t)) continue;
        if (/^(up|dn|down|ev|e\/v|elev|lift|ps|eps|ad|pd|ed|da|as|pit|open|void)$/i.test(t)) continue;
        const base = t.replace(/[\s\-_]*\d+$/, '').replace(/^\d+[.)]\s*/, '');
        const k = kindOf(t);
        if (k === 'etc' && !ROOMISH.test(t)) continue;
        const key = t.toLowerCase(); if (!names.has(key)) names.set(key, { name: t.slice(0, 40), kind: k === 'etc' && ROOMISH.test(base) ? 'etc' : k });
      }
      let no = 0; out.rooms = Array.from(names.values()).slice(0, 80).map((q) => ({ no: ++no, name: q.name, kind: q.kind }));
    }
    // 표기
    const sh = new Set();
    for (const it of items) {
      const s = it.s.trim();
      if (/^(lift|elev(ator)?|ev|e\/v|승강기|엘리베이터)$/i.test(s)) out.marks.lift++;
      else if (/^up$/i.test(s)) out.marks.up++;
      else if (/^(dn|down)$/i.test(s)) out.marks.dn++;
      else if (/(void|open(ed)?\b|오픈|보이드)/i.test(s)) out.marks.void++;
      else if (/^(p\s?d|a\s?d|e\s?d|d\s?a|ps|eps|as|pit)$/i.test(s)) sh.add(s.replace(/\s/g, '').toUpperCase());
    }
    out.marks.shafts = Array.from(sh);
    return out;
  };

  // 여러 장을 건물 하나로 묶기
  P.combine = function (pages) {
    const fl = new Map();
    for (const p of pages) {
      if (!p.floor) continue;
      const cur = fl.get(p.floor.key);
      if (!cur || (p.rooms.length + p.levels.length) > (cur.rooms.length + cur.levels.length)) fl.set(p.floor.key, p);
    }
    const floors = Array.from(fl.values()).sort((a, b) => a.floor.k - b.floor.k);
    // 층의 대표 레벨: 가장 자주 적힌 값(같으면 높은 값). 층 순서와 어긋나면(위층이 아래층보다 낮으면) 그 층의 다른 값에서 고른다
    let prev = -Infinity;
    for (const p of floors) {
      let z = p.main;
      if (z != null && z <= prev + 1.5) { const c = p.levels.filter((q) => q.z > prev + 1.5).sort((a, b) => b.n - a.n || b.z - a.z)[0]; z = c ? c.z : null; }
      p.z = z; if (z != null) prev = z;
    }
    const marks = new Map(); for (const p of pages) for (const q of p.levels) marks.set(q.z, (marks.get(q.z) || 0) + q.n);
    const kinds = {}; let rooms = 0;
    for (const p of floors) for (const r of p.rooms) { kinds[r.kind] = (kinds[r.kind] || 0) + 1; rooms++; }
    let use = null, un = 0; for (const k of Object.keys(kinds)) { const u = USE_OF[k]; if (u && kinds[k] > un) { un = kinds[k]; use = u; } }
    const g = pages.map((p) => p.grid).filter((q) => q && q.module);
    const grid = g.length ? { module: mode(g.map((q) => q.module)).v, x: Math.max(0, ...g.map((q) => (q.x ? q.x.len : 0))), y: Math.max(0, ...g.map((q) => (q.y ? q.y.len : 0))), nx: Math.max(0, ...g.map((q) => (q.x ? q.x.n : 0))), ny: Math.max(0, ...g.map((q) => (q.y ? q.y.n : 0))) } : null;
    const sc = pages.map((p) => p.scale).filter(Boolean);
    const shafts = new Set(); pages.forEach((p) => p.marks.shafts.forEach((s) => shafts.add(s)));
    return {
      floors, rooms, kinds, use, useN: un, grid, scale: sc.length ? mode(sc).v : null,
      lift: Math.max(0, ...floors.map((p) => p.marks.lift)), stair: Math.max(0, ...floors.map((p) => Math.max(p.marks.up, p.marks.dn))), shafts: Array.from(shafts),
      mep: floors.reduce((a, p) => a.concat(p.rooms.filter((r) => r.kind === 'mep').map((r) => p.floor.name + ' ' + r.name)), []),
      unread: pages.filter((p) => !p.floor).length,
      // 모델에 넘길 것: 층 레벨(±0 기준 m)과 도면에 적힌 모든 레벨 표기
      dwg: { levels: floors.filter((p) => p.z != null).map((p) => ({ name: p.floor.name, key: p.floor.key, z: p.z, roof: !!p.floor.roof, below: !!p.floor.below })), marks: Array.from(marks.entries()) }
    };
  };

  // ───────── 브라우저: 파일 읽기 ─────────
  let lib = null;
  function loadLib() {
    if (lib) return lib;
    lib = new Promise((res, rej) => {
      if (root.pdfjsLib) return res(root.pdfjsLib);
      const s = document.createElement('script'); s.src = PDFJS + 'pdf.min.js';
      s.onload = () => { if (!root.pdfjsLib) return rej(new Error('PDF 읽기 모듈을 불러오지 못했습니다')); root.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.js'; res(root.pdfjsLib); };
      s.onerror = () => { lib = null; rej(new Error('PDF 읽기 모듈을 불러오지 못했습니다(네트워크 확인)')); };
      document.head.appendChild(s);
    });
    return lib;
  }
  // files: File[] → { pages, sum }. 장마다 글자와 미리보기 그림을 만든다
  P.read = async function (files, onProg) {
    const pdfjs = await loadLib(), pages = [];
    let fi = 0;
    for (const file of files) {
      fi++;
      const data = new Uint8Array(await file.arrayBuffer());
      const doc = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;
      const np = Math.min(doc.numPages, 12);
      for (let i = 1; i <= np; i++) {
        if (onProg) onProg((fi - 1 + i / np) / files.length, file.name);
        const pg = await doc.getPage(i), vp = pg.getViewport({ scale: 1 }), tc = await pg.getTextContent();
        const items = tc.items.filter((x) => x.str && x.str.trim()).map((x) => ({ s: x.str, x: x.transform[4], y: x.transform[5], h: Math.hypot(x.transform[2], x.transform[3]), w: x.width }));
        const r = P.parsePage(items, vp.width, vp.height, file.name);
        r.file = file.name; r.page = i; r.w = vp.width; r.h = vp.height; r.img = ''; r.blob = null;
        // 미리보기: 글자가 있는 범위만 잘라 그린다
        try {
          const b = r.box && items.length >= 3 ? { x0: Math.max(0, r.box.x0 - 30), y0: Math.max(0, r.box.y0 - 30), x1: Math.min(vp.width, r.box.x1 + 30), y1: Math.min(vp.height, r.box.y1 + 30) } : { x0: 0, y0: 0, x1: vp.width, y1: vp.height };
          const k = Math.min(2.2, 1700 / Math.max(b.x1 - b.x0, b.y1 - b.y0)), v2 = pg.getViewport({ scale: k });
          const cv = document.createElement('canvas'); cv.width = Math.round((b.x1 - b.x0) * k); cv.height = Math.round((b.y1 - b.y0) * k);
          const ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
          ctx.translate(-b.x0 * k, -(vp.height - b.y1) * k);
          await pg.render({ canvasContext: ctx, viewport: v2 }).promise;
          r.img = cv.toDataURL('image/jpeg', 0.82);
          r.blob = await new Promise((ok) => cv.toBlob(ok, 'image/jpeg', 0.8));
        } catch (e) { r.img = ''; }
        pages.push(r);
      }
      try { doc.destroy(); } catch (e) { /* 무시 */ }
    }
    return { pages, sum: P.combine(pages) };
  };

  root.BimPdf = P;
  if (typeof module !== 'undefined' && module.exports) module.exports = P;
})(typeof window !== 'undefined' ? window : globalThis);
