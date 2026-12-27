/* charts.js — SVG 그래프를 문자열로 만든다. 색은 CSS 토큰을 그대로 쓴다. */
(function (root) {
  'use strict';
  const C = {};
  const D = root.BimData;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const f1 = (x) => (Math.round(x * 10) / 10).toFixed(1);
  const f2 = (x) => (Math.round(x * 100) / 100).toFixed(2);
  C.esc = esc;
  // 금액(만원) → 억·조 표기
  C.won = function (v) {
    if (!isFinite(v)) return '–';
    const a = Math.abs(v);
    if (a >= 1e8) return (v / 1e8).toFixed(2) + '조';
    if (a >= 1e6) return Math.round(v / 1e4).toLocaleString('ko-KR') + '억';
    if (a >= 1e4) return (v / 1e4).toFixed(1) + '억';
    return Math.round(v).toLocaleString('ko-KR') + '만';
  };
  C.COLOR = { ground: 'var(--s1)', frame: 'var(--s2)', env: 'var(--s3)', mep: 'var(--s4)', fin: 'var(--s5)', etc: 'var(--s6)', ind: 'var(--s-ind)', esc: 'var(--s-esc)' };
  const GNAME = { ground: '토공·기초', frame: '골조', env: '외장·지붕', mep: '기계·전기 설비', fin: '내부 마감', etc: '특수 설비·조경', ind: '간접비', esc: '물가상승' };
  C.GNAME = GNAME;
  function nice(max) {
    if (max <= 0) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(max)));
    const n = max / p;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
  }

  // 보의 하중도·전단력도·휨모멘트도(교재 5·10장). b: { kind, L, wu, P:{u}, name }
  C.beam = function (b) {
    const x0 = 96, x1 = 552, W = x1 - x0, n = 48, L = b.L, w = b.wu, kind = b.kind, P = b.P ? b.P.u : 0;
    const M0 = kind === 'fixed' ? -(w * L * L / 12 + P * L / 8) : 0;
    const V = (x) => (kind === 'cant' ? w * (L - x) + P : w * L / 2 - w * x + (P ? (x < L / 2 ? P / 2 : -P / 2) : 0));
    const M = (x) => (kind === 'cant' ? -(w * (L - x) * (L - x) / 2 + P * (L - x)) : M0 + w * L / 2 * x - w * x * x / 2 + (P ? P / 2 * (x < L / 2 ? x : L - x) : 0));
    const xs = []; for (let i = 0; i <= n; i++) xs.push(L * i / n);
    const vmax = Math.max.apply(null, xs.map((x) => Math.abs(V(x)))) || 1;
    const mpos = Math.max(0, Math.max.apply(null, xs.map(M))), mneg = Math.max(0, -Math.min.apply(null, xs.map(M)));
    const px = (x) => x0 + W * x / L, num = (v) => Math.round(Math.abs(v)).toLocaleString('ko-KR');
    let out = '';
    // 1 하중도
    const yb = 54;
    for (let i = 0; i <= 12; i++) { const x = x0 + W * i / 12; out += '<line x1="' + x.toFixed(1) + '" y1="26" x2="' + x.toFixed(1) + '" y2="' + (yb - 5) + '" class="axis"/><path d="M' + (x - 3).toFixed(1) + ' ' + (yb - 10) + 'L' + x.toFixed(1) + ' ' + (yb - 4) + 'L' + (x + 3).toFixed(1) + ' ' + (yb - 10) + '" fill="none" class="axis"/>'; }
    out += '<line x1="' + x0 + '" y1="26" x2="' + x1 + '" y2="26" class="axis"/><line x1="' + x0 + '" y1="' + yb + '" x2="' + x1 + '" y2="' + yb + '" stroke="var(--ink)" stroke-width="3"/>';
    out += '<text x="' + (x0 + W / 2) + '" y="18" text-anchor="middle" class="lab">w = ' + f1(w) + ' kN/m</text>';
    if (P) { const xm = kind === 'cant' ? x1 : x0 + W / 2; out += '<line x1="' + xm + '" y1="4" x2="' + xm + '" y2="' + (yb - 5) + '" stroke="var(--bad-mark)" stroke-width="2"/><text x="' + (xm + (kind === 'cant' ? -6 : 8)) + '" y="12" text-anchor="' + (kind === 'cant' ? 'end' : 'start') + '" class="lab">P = ' + num(P) + ' kN</text>'; }
    const wall = (x, side) => { let s = '<line x1="' + x + '" y1="' + (yb - 16) + '" x2="' + x + '" y2="' + (yb + 16) + '" stroke="var(--ink)" stroke-width="2"/>'; for (let k = 0; k < 5; k++) s += '<line x1="' + x + '" y1="' + (yb - 14 + k * 7) + '" x2="' + (x + side * 7) + '" y2="' + (yb - 8 + k * 7) + '" class="axis"/>'; return s; };
    const pin = (x, roller) => '<path d="M' + x + ' ' + (yb + 2) + 'l-7 12h14z" fill="var(--surface)" stroke="var(--ink)" stroke-width="1.2"/>' + (roller ? '<line x1="' + (x - 9) + '" y1="' + (yb + 17) + '" x2="' + (x + 9) + '" y2="' + (yb + 17) + '" class="axis"/>' : '');
    if (kind === 'fixed') out += wall(x0, -1) + wall(x1, 1);
    else if (kind === 'cant') out += wall(x0, -1);
    else out += pin(x0, false) + pin(x1, true);
    out += '<text x="' + (x0 + W / 2) + '" y="' + (yb + 17) + '" text-anchor="middle">L = ' + f1(L) + ' m</text>';
    // 2 전단력도
    const yv = 128, hv = 30;
    let d = 'M' + x0 + ' ' + yv;
    for (const x of xs) d += 'L' + px(x).toFixed(1) + ' ' + (yv - V(x) / vmax * hv).toFixed(1);
    if (P && kind !== 'cant') { d = 'M' + x0 + ' ' + yv; for (const x of xs) { if (Math.abs(x - L / 2) < 1e-9) d += 'L' + px(x).toFixed(1) + ' ' + (yv - (w * L / 2 - w * x + P / 2) / vmax * hv).toFixed(1); d += 'L' + px(x).toFixed(1) + ' ' + (yv - V(x + 1e-9) / vmax * hv).toFixed(1); } }
    d += 'L' + x1 + ' ' + yv + 'Z';
    out += '<path d="' + d + '" fill="var(--accent-soft)" stroke="var(--accent)" stroke-width="1.5"/><line x1="' + x0 + '" y1="' + yv + '" x2="' + x1 + '" y2="' + yv + '" class="axis"/>';
    out += '<text x="' + (x0 + 6) + '" y="' + (yv - hv - 5) + '" class="strong">+' + num(V(0)) + ' kN</text>';
    if (kind !== 'cant') out += '<text x="' + (x1 - 6) + '" y="' + (yv + hv + 13) + '" text-anchor="end" class="strong">−' + num(V(L)) + ' kN</text>';
    // 3 휨모멘트도: ⊕(아래가 늘어나는 휨)는 기준선 위, ⊖는 아래
    const hm = 78, km = hm / ((mpos + mneg) || 1), ym = 186 + mpos * km;
    d = 'M' + x0 + ' ' + ym.toFixed(1);
    for (const x of xs) d += 'L' + px(x).toFixed(1) + ' ' + (ym - M(x) * km).toFixed(1);
    d += 'L' + x1 + ' ' + ym.toFixed(1) + 'Z';
    out += '<path d="' + d + '" fill="var(--accent-soft)" stroke="var(--accent)" stroke-width="1.5"/><line x1="' + x0 + '" y1="' + ym.toFixed(1) + '" x2="' + x1 + '" y2="' + ym.toFixed(1) + '" class="axis"/>';
    if (kind === 'cant') out += '<text x="' + (x0 + 8) + '" y="' + (ym + mneg * km + 13).toFixed(1) + '" class="strong">⊖ ' + num(M(0)) + ' kN·m (뿌리)</text>';
    else {
      if (mneg > 0) out += '<text x="' + (x0 + 8) + '" y="' + (ym + mneg * km + 13).toFixed(1) + '" class="strong">⊖ ' + num(M(0)) + ' kN·m (끝)</text>';
      out += '<text x="' + (x0 + W / 2) + '" y="' + (ym - mpos * km - 5).toFixed(1) + '" text-anchor="middle" class="strong">⊕ ' + num(M(L / 2)) + ' kN·m (중앙)</text>';
    }
    out += '<text x="4" y="44" class="lab">하중</text><text x="4" y="' + (yv + 4) + '" class="lab">전단력도</text><text x="4" y="' + (188 + hm / 2) + '" class="lab">휨모멘트도</text>';
    const Ht = Math.max(ym + mneg * km + 20, 276);
    return '<svg class="chart" viewBox="0 0 600 ' + Math.ceil(Ht) + '" role="img" aria-label="' + esc(b.name || '보') + '의 하중, 전단력도, 휨모멘트도">' + out + '</svg>';
  };

  // 층고 구성 단면
  C.section = function (parts, fh) {
    const total = parts.reduce((a, p) => a + p.v, 0) || 1;
    const H = 200, y0 = 222, x = 104, w = 78, k = H / total;
    let y = y0, out = '';
    const labs = [];
    for (const p of parts) {
      const h = p.v * k;
      y -= h;
      const fill = p.main ? 'var(--accent-soft)' : /보|슬래브/.test(p.k) ? 'var(--ink)' : /설비/.test(p.k) ? 'var(--ink-2)' : 'var(--line)';
      const op = p.main ? 1 : /보|슬래브/.test(p.k) ? 0.82 : /설비/.test(p.k) ? 0.5 : 1;
      out += '<rect x="' + x + '" y="' + y.toFixed(1) + '" width="' + w + '" height="' + Math.max(0.5, h - 1).toFixed(1) + '" fill="' + fill + '" fill-opacity="' + op + '"' + (p.main ? ' stroke="var(--accent)" stroke-width="1.5"' : '') + '/>';
      labs.push({ y: y + h / 2, t: p.k + ' ' + (p.v >= 1 ? f2(p.v) + ' m' : Math.round(p.v * 1000) + ' mm'), main: p.main });
    }
    labs.sort((a, b) => a.y - b.y);
    for (let i = 1; i < labs.length; i++) if (labs[i].y - labs[i - 1].y < 15) labs[i].y = labs[i - 1].y + 15;
    for (const l of labs) out += '<text x="' + (x + w + 12) + '" y="' + (l.y + 4).toFixed(1) + '" class="' + (l.main ? 'lab' : '') + '">' + esc(l.t) + '</text>';
    out += '<line x1="' + (x - 14) + '" y1="' + (y0 - H) + '" x2="' + (x - 14) + '" y2="' + y0 + '" class="axis"/><line x1="' + (x - 19) + '" y1="' + (y0 - H) + '" x2="' + (x - 9) + '" y2="' + (y0 - H) + '" class="axis"/><line x1="' + (x - 19) + '" y1="' + y0 + '" x2="' + (x - 9) + '" y2="' + y0 + '" class="axis"/>';
    out += '<text x="' + (x - 22) + '" y="' + (y0 - H / 2 - 3) + '" text-anchor="end" class="lab">층고</text><text x="' + (x - 22) + '" y="' + (y0 - H / 2 + 12) + '" text-anchor="end">' + f2(fh) + ' m</text>';
    return '<svg class="chart" viewBox="0 0 340 236" role="img" aria-label="층고 구성 단면" style="max-width:380px">' + out + '</svg>';
  };

  // 구조 형식별 적정 스팬
  C.systems = function (curId, typ, max) {
    const rows = D.SYSTEMS;
    const x0 = 92, x1 = 588, top = 40, rh = 25;
    let xm = 40;
    if (max > 34) xm = Math.min(130, Math.ceil(max * 1.2 / 10) * 10);
    const X = (v) => x0 + (x1 - x0) * Math.min(v, xm) / xm;
    const H = top + rows.length * rh + 26;
    let out = '';
    const step = xm <= 40 ? 5 : xm <= 80 ? 10 : 20;
    for (let v = 0; v <= xm; v += step) out += '<line x1="' + X(v) + '" y1="' + (top - 4) + '" x2="' + X(v) + '" y2="' + (H - 22) + '" class="grid"/><text x="' + X(v) + '" y="' + (H - 8) + '" text-anchor="middle">' + v + (v === xm ? ' m' : '') + '</text>';
    rows.forEach((s, i) => {
      const y = top + i * rh + rh / 2;
      const cur = s.id === curId;
      const col = cur ? 'var(--accent)' : 'var(--ink-2)';
      out += '<g data-tip="' + esc(s.name + '\n경제 스팬 ' + s.ecoLo + '~' + s.ecoHi + ' m · 한계 약 ' + s.maxSpan + ' m\n경제 층수 ' + s.ecoFloors + '층 이하') + '">';
      out += '<rect x="0" y="' + (y - rh / 2) + '" width="600" height="' + rh + '" fill="' + (cur ? 'var(--accent-soft)' : 'transparent') + '"/>';
      out += '<text x="' + (x0 - 8) + '" y="' + (y + 4) + '" text-anchor="end" class="' + (cur ? 'lab' : '') + '">' + esc(s.short) + '</text>';
      out += '<line x1="' + X(s.ecoHi) + '" y1="' + y + '" x2="' + X(s.maxSpan) + '" y2="' + y + '" stroke="' + col + '" stroke-width="2" stroke-opacity="' + (cur ? 0.55 : 0.35) + '"/>';
      out += '<rect x="' + X(s.ecoLo) + '" y="' + (y - 5) + '" width="' + Math.max(2, X(s.ecoHi) - X(s.ecoLo)) + '" height="10" rx="3" fill="' + col + '" fill-opacity="' + (cur ? 1 : 0.5) + '"/>';
      if (s.maxSpan > xm) out += '<text x="' + (x1 - 2) + '" y="' + (y - 7) + '" text-anchor="end">→ ' + s.maxSpan + ' m</text>';
      out += '</g>';
    });
    const xt = X(typ), xM = X(max);
    const close = Math.abs(xM - xt) < 96;
    out += '<line x1="' + xt + '" y1="' + (top - 8) + '" x2="' + xt + '" y2="' + (H - 22) + '" stroke="var(--ink)" stroke-width="1.5" stroke-dasharray="4 3"/>';
    out += '<text x="' + xt + '" y="' + (close ? 12 : 26) + '" text-anchor="' + (xt > 520 ? 'end' : 'middle') + '" class="strong">대표 ' + f1(typ) + ' m</text>';
    if (max - typ > 0.3) {
      out += '<line x1="' + xM + '" y1="' + (top - 8) + '" x2="' + xM + '" y2="' + (H - 22) + '" stroke="var(--bad-mark)" stroke-width="2"/>';
      out += '<text x="' + xM + '" y="26" text-anchor="' + (xM > 520 ? 'end' : 'middle') + '" class="strong">최대 ' + f1(max) + ' m' + (max > xm ? ' →' : '') + '</text>';
    }
    return '<svg class="chart" viewBox="0 0 600 ' + H + '" role="img" aria-label="구조 형식별 경제 스팬 범위와 이 계획안의 스팬">' + out + '</svg>';
  };

  const TASK_COLOR = { prep: 'ind', wall: 'ground', earth: 'ground', found: 'ground', tdcol: 'frame', sub: 'frame', frame: 'frame', tcup: 'etc', tcdown: 'etc', env: 'env', mep: 'mep', mepE: 'mep', elev: 'mep', fin: 'fin', land: 'etc', comm: 'ind', close: 'ind' };
  // 층 쌓임 그림: 층마다 높이(세로)와 바닥면적(가로)을 막대로. 지하는 빗금, 옥탑은 점선
  C.floorStack = function (f) {
    const fl = (f.floors || []).slice().reverse();
    if (!fl.length) return '';
    const W = 560, L = 54, R = 150, bw = W - L - R, maxA = Math.max(...fl.map((x) => x.area || 0), 1), totH = fl.reduce((a, x) => a + x.h, 0) || 1;
    const k = Math.max(110, Math.min(250, totH * 7)) / totH, minH = 15;
    let y = 8, out = '', gy = null;
    const pent = f.pent ? f.pent.floors : 0;
    fl.forEach((x, i) => {
      const h = Math.max(minH, x.h * k), w = Math.max(8, bw * (x.area || 0) / maxA), isP = !x.below && i < pent;
      if (x.below && gy == null) gy = y;
      out += '<rect x="' + L + '" y="' + y.toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + (h - 2).toFixed(1) + '" fill="' + (x.below ? 'url(#stkH)' : isP ? 'none' : 'var(--s6)') + '" stroke="var(--ink)" stroke-width="' + (isP ? 0.8 : 1) + '"' + (isP ? ' stroke-dasharray="3 3"' : '') + '><title>' + esc(x.name + ' · 층고 ' + x.h.toFixed(2) + ' m · ' + Math.round(x.area).toLocaleString('ko-KR') + '㎡') + '</title></rect>' +
        '<text class="nm" x="' + (L - 10) + '" y="' + (y + h / 2 + 2).toFixed(1) + '" text-anchor="end">' + esc(x.name) + '</text>' +
        '<text x="' + (L + w + 10).toFixed(1) + '" y="' + (y + h / 2 + 2).toFixed(1) + '">' + x.h.toFixed(1) + ' m · ' + Math.round(x.area).toLocaleString('ko-KR') + '㎡' + (x.guess ? ' (추정)' : '') + '</text>';
      y += h;
    });
    if (gy == null) gy = y;
    out += '<line x1="' + (L - 46) + '" x2="' + (W - 4) + '" y1="' + (gy - 1).toFixed(1) + '" y2="' + (gy - 1).toFixed(1) + '" stroke="var(--ink)" stroke-width="1"/><text x="' + (W - 4) + '" y="' + (gy - 6).toFixed(1) + '" text-anchor="end">GL</text>';
    return '<svg class="stack" viewBox="0 0 ' + W + ' ' + (y + 8).toFixed(0) + '" role="img" aria-label="층별 높이와 바닥면적"><defs><pattern id="stkH" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="5" stroke="var(--ink-3)" stroke-width="1"/></pattern></defs>' + out + '</svg>';
  };
  C.dateAt = function (sc, day) {
    const A = root.BimAnalysis;
    const m = A.monthOf(sc.start, Math.max(0, day));
    return m.y + '.' + String(m.m).padStart(2, '0');
  };
  C.gantt = function (sc) {
    const x0 = 158, x1 = 588, top = 24, rh = 22;
    const H = top + sc.tasks.length * rh + 6;
    const X = (d) => x0 + (x1 - x0) * d / sc.total;
    const M = sc.total / 30.44;
    const step = M <= 14 ? 1 : M <= 30 ? 3 : M <= 66 ? 6 : 12;
    let out = '';
    for (let m = 0; m <= M; m += step) {
      const x = X(m * 30.44);
      out += '<line x1="' + x.toFixed(1) + '" y1="' + (top - 4) + '" x2="' + x.toFixed(1) + '" y2="' + (H - 4) + '" class="grid"/>';
      out += '<text x="' + x.toFixed(1) + '" y="12" text-anchor="' + (m === 0 ? 'start' : 'middle') + '">' + C.dateAt(sc, m * 30.44 + 1).slice(2) + '</text>';
    }
    sc.tasks.forEach((t, i) => {
      const y = top + i * rh + rh / 2;
      const xa = X(t.start), xb = X(t.end);
      const mo = (t.end - t.start) / 30.44;
      const tipTxt = t.name + '\n' + C.dateAt(sc, t.start) + ' ~ ' + C.dateAt(sc, t.end - 1) + ' · ' + f1(mo) + '개월';
      out += '<g data-tip="' + esc(tipTxt) + '"><rect x="0" y="' + (y - rh / 2) + '" width="600" height="' + rh + '" fill="transparent"/>';
      out += '<text x="' + (x0 - 8) + '" y="' + (y + 4) + '" text-anchor="end" class="lab">' + esc(t.name) + '</text>';
      out += '<rect x="' + xa.toFixed(1) + '" y="' + (y - 6) + '" width="' + Math.max(3, xb - xa).toFixed(1) + '" height="12" rx="3" fill="' + C.COLOR[TASK_COLOR[t.id] || 'ind'] + '"/>';
      const lab = f1(mo) + '개월';
      if (xb + 52 < x1) out += '<text x="' + (xb + 5).toFixed(1) + '" y="' + (y + 4) + '">' + lab + '</text>';
      else out += '<text x="' + (xa - 5).toFixed(1) + '" y="' + (y + 4) + '" text-anchor="end">' + lab + '</text>';
      out += '</g>';
    });
    out += '<line id="ganttNow" x1="0" x2="0" y1="' + (top - 6) + '" y2="' + (H - 2) + '" stroke="var(--ink)" stroke-width="1.5" visibility="hidden"/>';
    return '<svg class="chart" id="ganttSvg" data-x0="' + x0 + '" data-x1="' + x1 + '" viewBox="0 0 600 ' + H + '" role="img" aria-label="공정표">' + out + '</svg>';
  };

  // 공사 기간의 구성(가로 누적 막대)
  C.PARTC = { prep: 'var(--s-ind)', work: 'var(--s2)', hol: 'var(--s6)', wthr: 'var(--s4)', winter: 'var(--s3)', close: 'var(--s-esc)' };
  const PARTN = { prep: '준비기간', work: '작업일수', hol: '일요일·공휴일', wthr: '기상 비작업일', winter: '겨울철 능률 저하', close: '정리기간' };
  C.PHASE = { prep: '준비', earth: '토공·기초', frame: '골조', in: '마감·설비', close: '정리' };
  C.parts = function (sc) {
    const W = 600, p = sc.parts; let x = 0, out = '';
    for (const k of ['prep', 'work', 'hol', 'wthr', 'winter', 'close']) {
      const v = p[k]; if (!(v > 0.5)) continue;
      const w = W * v / sc.total;
      out += '<g data-tip="' + esc(PARTN[k] + '\n' + Math.round(v) + '일 · ' + f1(v / sc.total * 100) + '%') + '"><rect x="' + (x + 1).toFixed(1) + '" y="4" width="' + Math.max(1, w - 2).toFixed(1) + '" height="30" rx="3" fill="' + C.PARTC[k] + '"/>';
      if (w > 62) out += '<text x="' + (x + w / 2).toFixed(1) + '" y="52" text-anchor="middle">' + PARTN[k] + ' ' + Math.round(v) + '일</text>';
      out += '</g>'; x += w;
    }
    return '<svg class="chart" viewBox="0 0 600 58" role="img" aria-label="공사 기간의 구성">' + out + '</svg>';
  };
  // 달마다의 비작업일(세로 누적 막대): 일요일, 공휴일, 기상(겹치는 날 제외), 주 40시간 하한(8일)까지 채우는 날
  C.nonwork = function (sc) {
    const n = sc.cal.length, x0 = 30, x1 = 596, top = 10, base = 132, max = 30;
    const bw = (x1 - x0) / n, Y = (v) => base - (base - top) * v / max;
    let out = '';
    for (const v of [0, 10, 20, 30]) out += '<line x1="' + x0 + '" x2="' + x1 + '" y1="' + Y(v) + '" y2="' + Y(v) + '" class="grid"/><text x="' + (x0 - 5) + '" y="' + (Y(v) + 4) + '" text-anchor="end">' + v + '</text>';
    const step = n <= 14 ? 1 : n <= 30 ? 3 : 6;
    let seg = null; const segs = [];
    sc.cal.forEach((c, i) => {
      const x = x0 + i * bw, off = c.cls === 'prep' || c.cls === 'close', wx = Math.max(0, c.A - c.C);
      const tipTxt = c.y + '.' + String(c.m).padStart(2, '0') + ' · ' + C.PHASE[c.cls] + '\n일요일 ' + c.wk + '일, 공휴일 ' + c.hol + '일' + (c.names.length ? ' (' + c.names.join(', ') + ')' : '') + '\n기상 ' + f1(c.A) + '일 − 겹침 ' + c.C + '일' + (c.F > 0 ? '\n한 달 8일(주 40시간)까지 더 쉬는 날 ' + f1(c.F) + '일' : '') + (off ? '\n준비·정리기간에는 비작업일을 따로 더하지 않음' : '\n비작업일 ' + f1(c.N) + '일 / ' + c.D + '일');
      let y = base; const bar = (v, col) => { if (v <= 0) return ''; const h = (base - top) * v / max; y -= h; return '<rect x="' + (x + 1).toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + Math.max(1, bw - 2).toFixed(1) + '" height="' + Math.max(0.5, h - 1).toFixed(1) + '" fill="' + col + '"/>'; };
      out += '<g data-tip="' + esc(tipTxt) + '"' + (off ? ' opacity=".35"' : '') + '><rect x="' + x.toFixed(1) + '" y="' + top + '" width="' + bw.toFixed(1) + '" height="' + (base - top) + '" fill="transparent"/>' + bar(c.wk, 'var(--s6)') + bar(c.hol, 'var(--s5)') + bar(wx, 'var(--s4)') + bar(c.F || 0, 'var(--s1)') + '</g>';
      if (i % step === 0) out += '<text x="' + (x + bw / 2).toFixed(1) + '" y="' + (base + 13) + '" text-anchor="middle">' + String(c.y).slice(2) + '.' + String(c.m).padStart(2, '0') + '</text>';
      if (!seg || seg.cls !== c.cls) { seg = { cls: c.cls, a: i, b: i + 1 }; segs.push(seg); } else seg.b = i + 1;
    });
    for (const g of segs) {
      const xa = x0 + g.a * bw, xb = x0 + g.b * bw;
      out += '<line x1="' + (xa + 2).toFixed(1) + '" x2="' + (xb - 2).toFixed(1) + '" y1="' + (base + 22) + '" y2="' + (base + 22) + '" stroke="var(--ink-2)" stroke-width="1.5"/>';
      if (xb - xa > 40) out += '<text x="' + ((xa + xb) / 2).toFixed(1) + '" y="' + (base + 36) + '" text-anchor="middle">' + C.PHASE[g.cls] + '</text>';
    }
    const lg = [['var(--s6)', '일요일'], ['var(--s5)', '공휴일'], ['var(--s4)', '기상(공휴일과 겹치는 날 제외)'], ['var(--s1)', '한 달 8일까지 더 쉬는 날']].map((x) => '<span><i class="sw" style="background:' + x[0] + '"></i>' + x[1] + '</span>').join('');
    return '<svg class="chart" viewBox="0 0 600 ' + (base + 42) + '" role="img" aria-label="달마다의 비작업일">' + out + '</svg><div class="chart-lg">' + lg + '</div>';
  };

  // 직접비 구성(가로 누적 막대)
  C.comp = function (groups, direct) {
    let x = 0, out = '';
    const W = 600;
    for (const g of groups) {
      const w = W * g.amt / direct;
      if (w <= 0) continue;
      out += '<rect x="' + (x + 1).toFixed(1) + '" y="0" width="' + Math.max(0.5, w - 2).toFixed(1) + '" height="26" rx="3" fill="' + C.COLOR[g.id] + '" data-tip="' + esc(g.name + '\n' + C.won(g.amt) + ' · 직접비의 ' + f1(g.amt / direct * 100) + '%') + '"/>';
      x += w;
    }
    const leg = groups.map((g) => '<span><i class="sw" style="background:' + C.COLOR[g.id] + '"></i>' + esc(g.name) + '&nbsp;<b>' + f1(g.amt / direct * 100) + '%</b></span>').join('');
    return '<svg class="chart" viewBox="0 0 600 26" role="img" aria-label="직접비 구성">' + out + '</svg><div class="legend">' + leg + '</div>';
  };

  // 직접비에서 총공사비까지
  C.waterfall = function (co) {
    const rows = [['직접비', co.direct, 'base'], ['가설·공통비', co.common, 'add'], ['일반관리비·이윤', co.oh, 'add'], ['예비비', co.cont, 'add'], ['물가상승', co.esc, 'add']].concat(co.fee > 0 ? [['설계비·감리비', co.fee, 'add']] : [], co.vat > 0 ? [['부가가치세', co.vat, 'add']] : [], [['총공사비', co.total, 'total']]);
    const x0 = 112, x1 = 512, rh = 26;
    const X = (v) => x0 + (x1 - x0) * v / co.total;
    let run = 0, out = '';
    rows.forEach((r, i) => {
      const y = i * rh + rh / 2 + 2;
      const a = r[2] === 'add' ? run : 0, b = r[2] === 'add' ? run + r[1] : r[1];
      const fill = r[2] === 'total' ? 'var(--ink)' : r[2] === 'base' ? 'var(--ink-2)' : 'var(--accent)';
      out += '<g data-tip="' + esc(r[0] + '\n' + C.won(r[1]) + ' · 총공사비의 ' + f1(r[1] / co.total * 100) + '%') + '"><rect x="0" y="' + (y - rh / 2) + '" width="600" height="' + rh + '" fill="transparent"/>';
      out += '<text x="' + (x0 - 8) + '" y="' + (y + 4) + '" text-anchor="end" class="lab">' + r[0] + '</text>';
      out += '<rect x="' + X(a).toFixed(1) + '" y="' + (y - 7) + '" width="' + Math.max(2, X(b) - X(a)).toFixed(1) + '" height="14" rx="3" fill="' + fill + '"/>';
      out += '<text x="' + (X(b) + 6).toFixed(1) + '" y="' + (y + 4) + '" class="strong">' + (r[2] === 'add' ? '+' : '') + C.won(r[1]) + '</text></g>';
      if (r[2] !== 'total') { run = b; if (i < rows.length - 2) out += '<line x1="' + X(b).toFixed(1) + '" y1="' + (y + 7) + '" x2="' + X(b).toFixed(1) + '" y2="' + (y + rh - 7) + '" class="axis" stroke-dasharray="2 2"/>'; }
    });
    return '<svg class="chart" viewBox="0 0 600 ' + (rows.length * rh + 6) + '" role="img" aria-label="직접비에서 총공사비까지">' + out + '</svg>';
  };

  function xLabels(co, X, y) {
    const M = co.monthly.length;
    let out = '';
    const every = M <= 16 ? 3 : M <= 40 ? 6 : 12;
    co.monthly.forEach((m, i) => {
      const jan = m.mo === 1;
      if (i === 0 || (every === 12 ? jan : (m.mo - 1) % every === 0)) {
        if (i !== 0 && i < 2) return;
        out += '<text x="' + X(i + 0.5).toFixed(1) + '" y="' + y + '" text-anchor="middle">' + (jan || i === 0 ? m.y + '.' + String(m.mo).padStart(2, '0') : String(m.y).slice(2) + '.' + String(m.mo).padStart(2, '0')) + '</text>';
      }
    });
    return out;
  }
  const ORDER = ['ground', 'frame', 'env', 'mep', 'fin', 'etc', 'ind', 'esc'];
  // 월별 기성(누적 세로 막대)
  C.monthly = function (co) {
    const x0 = 46, x1 = 592, y0 = 190, y1 = 18;
    const M = co.monthly.length;
    const ymax = nice(co.peak / 1e4) * 1e4;
    const X = (i) => x0 + (x1 - x0) * i / M;
    const Y = (v) => y0 - (y0 - y1) * v / ymax;
    const bw = (x1 - x0) / M;
    const gap = bw >= 8 ? 2 : bw >= 4 ? 1 : 0.4;
    let out = '';
    for (let k = 0; k <= 4; k++) {
      const v = ymax * k / 4;
      out += '<line x1="' + x0 + '" y1="' + Y(v).toFixed(1) + '" x2="' + x1 + '" y2="' + Y(v).toFixed(1) + '" class="grid"/><text x="' + (x0 - 6) + '" y="' + (Y(v) + 4).toFixed(1) + '" text-anchor="end">' + (v / 1e4 >= 100 ? Math.round(v / 1e4) : f1(v / 1e4).replace(/\.0$/, '')) + '</text>';
    }
    out += '<text x="' + x0 + '" y="10" text-anchor="end">억/월</text>';
    let peakI = 0;
    co.monthly.forEach((m, i) => {
      if (m.total > co.monthly[peakI].total) peakI = i;
      let base = 0;
      const lines = [m.label + ' · 합계 ' + C.won(m.total)];
      for (const id of ORDER) {
        const v = m[id];
        if (v <= 0) continue;
        const ya = Y(base + v), yb = Y(base);
        out += '<rect x="' + (X(i) + gap / 2).toFixed(1) + '" y="' + ya.toFixed(1) + '" width="' + Math.max(0.6, bw - gap).toFixed(1) + '" height="' + Math.max(0.3, yb - ya - (bw >= 8 ? 1 : 0)).toFixed(1) + '" fill="' + C.COLOR[id] + '"/>';
        base += v;
        lines.push(GNAME[id] + ' ' + C.won(v));
      }
      out += '<rect x="' + X(i).toFixed(1) + '" y="' + y1 + '" width="' + bw.toFixed(1) + '" height="' + (y0 - y1) + '" fill="transparent" data-tip="' + esc(lines.join('\n')) + '"/>';
    });
    const px = X(peakI + 0.5);
    out += '<text x="' + px.toFixed(1) + '" y="' + (Y(co.peak) - 5).toFixed(1) + '" text-anchor="' + (px > 520 ? 'end' : px < 90 ? 'start' : 'middle') + '" class="strong">최대 ' + C.won(co.peak) + '</text>';
    out += '<line x1="' + x0 + '" y1="' + y0 + '" x2="' + x1 + '" y2="' + y0 + '" class="axis"/>' + xLabels(co, X, y0 + 15);
    const leg = ORDER.map((id) => '<span><i class="sw" style="background:' + C.COLOR[id] + '"></i>' + GNAME[id] + '</span>').join('');
    return '<svg class="chart" viewBox="0 0 600 212" role="img" aria-label="월별 기성">' + out + '</svg><div class="legend">' + leg + '</div>';
  };
  // 누계 기성률
  C.scurve = function (co) {
    const x0 = 46, x1 = 592, y0 = 100, y1 = 14;
    const M = co.monthly.length;
    const X = (i) => x0 + (x1 - x0) * i / M;
    const Y = (p) => y0 - (y0 - y1) * p;
    let out = '';
    for (const p of [0, 0.5, 1]) out += '<line x1="' + x0 + '" y1="' + Y(p) + '" x2="' + x1 + '" y2="' + Y(p) + '" class="grid"/><text x="' + (x0 - 6) + '" y="' + (Y(p) + 4) + '" text-anchor="end">' + (p * 100) + '%</text>';
    let d = 'M' + x0 + ' ' + y0;
    const pts = [];
    co.cum.forEach((c, i) => { const x = X(i + 1), y = Y(c / co.build); d += ' L' + x.toFixed(1) + ' ' + y.toFixed(1); pts.push([x, y]); });
    out += '<path d="' + d + ' L' + x1 + ' ' + y0 + ' Z" fill="var(--accent-soft)"/><path d="' + d + '" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round"/>';
    co.cum.forEach((c, i) => { out += '<rect x="' + X(i).toFixed(1) + '" y="' + y1 + '" width="' + ((x1 - x0) / M).toFixed(1) + '" height="' + (y0 - y1) + '" fill="transparent" data-tip="' + esc(co.monthly[i].label + '\n누계 ' + C.won(c) + ' · ' + f1(c / co.total * 100) + '%') + '"/>'; });
    if (co.half >= 0) {
      const hx = X(co.half + 1), hy = Y(co.cum[co.half] / co.build);
      out += '<circle cx="' + hx.toFixed(1) + '" cy="' + hy.toFixed(1) + '" r="4" fill="var(--surface)" stroke="var(--accent)" stroke-width="2"/><text x="' + (hx + 8).toFixed(1) + '" y="' + (hy + 14).toFixed(1) + '" class="strong">절반 집행 ' + co.monthly[co.half].label + '</text>';
    }
    const e = pts[pts.length - 1];
    out += '<circle cx="' + e[0].toFixed(1) + '" cy="' + e[1].toFixed(1) + '" r="4.5" fill="var(--accent)" stroke="var(--surface)" stroke-width="2"/>';
    out += '<line x1="' + x0 + '" y1="' + y0 + '" x2="' + x1 + '" y2="' + y0 + '" class="axis"/>' + xLabels(co, X, y0 + 15);
    return '<svg class="chart" viewBox="0 0 600 122" role="img" aria-label="누계 기성률">' + out + '</svg>';
  };

  // 위험 매트릭스
  C.GRADE = ['매우 낮음', '낮음', '중간', '높음', '매우 높음'];
  C.matrix = function (list) {
    const x0 = 64, y0 = 14, cw = 56, ch = 46;
    let out = '';
    for (let p = 5; p >= 1; p--) for (let im = 1; im <= 5; im++) {
      const sc = p * im;
      const fill = sc >= 15 ? 'var(--bad-bg)' : sc >= 8 ? 'var(--warn-bg)' : 'var(--ok-bg)';
      out += '<rect x="' + (x0 + (im - 1) * cw + 1) + '" y="' + (y0 + (5 - p) * ch + 1) + '" width="' + (cw - 2) + '" height="' + (ch - 2) + '" rx="3" fill="' + fill + '"/>';
    }
    const cell = new Map();
    list.forEach((r, i) => {
      const key = r.pl + '-' + r.il;
      const n = cell.get(key) || 0;
      cell.set(key, n + 1);
      const cx = x0 + (r.il - 1) * cw + 14 + (n % 3) * 15, cy = y0 + (5 - r.pl) * ch + 14 + Math.floor(n / 3) * 16;
      out += '<g data-tip="' + esc((i + 1) + '. ' + r.name + '\n가능성 등급 ' + C.GRADE[r.pl - 1] + ' · 영향 등급 ' + C.GRADE[r.il - 1]) + '"><circle cx="' + cx + '" cy="' + cy + '" r="7.5" fill="var(--ink)"/><text x="' + cx + '" y="' + (cy + 3.5) + '" text-anchor="middle" style="fill:var(--paper);font-size:9.5px">' + (i + 1) + '</text></g>';
    });
    const names = ['낮음', '', '중간', '', '높음'];
    for (let k = 1; k <= 5; k++) {
      out += '<text x="' + (x0 + (k - 1) * cw + cw / 2) + '" y="' + (y0 + 5 * ch + 14) + '" text-anchor="middle">' + names[k - 1] + '</text>';
      out += '<text x="' + (x0 - 6) + '" y="' + (y0 + (5 - k) * ch + ch / 2 + 4) + '" text-anchor="end">' + names[k - 1] + '</text>';
    }
    out += '<text x="' + (x0 + 2.5 * cw) + '" y="' + (y0 + 5 * ch + 30) + '" text-anchor="middle" class="lab">영향 등급 →</text>';
    out += '<text transform="translate(14 ' + (y0 + 2.5 * ch) + ') rotate(-90)" text-anchor="middle" class="lab">가능성 등급 →</text>';
    return '<svg class="chart" viewBox="0 0 352 ' + (y0 + 5 * ch + 36) + '" role="img" aria-label="위험 매트릭스" style="max-width:420px">' + out + '</svg>';
  };

  // 요인별로 공사비가 달라지는 폭: 10번 중 8번의 범위(막대)와 가운데 값(점)
  C.ranges = function (rows, contPct) {
    const W = 480, x0 = 150, x1 = 342, rh = 30, top = 22;
    let mn = 0, mx = 0; for (const r of rows) { mn = Math.min(mn, r.lo); mx = Math.max(mx, r.hi); }
    mn = Math.floor(mn / 10) * 10; mx = Math.ceil(mx / 10) * 10;
    const X = (v) => x0 + (x1 - x0) * (v - mn) / (mx - mn);
    const sg = (v) => (v >= 0 ? '+' : '−') + f1(Math.abs(v)) + '%';
    const H = top + rows.length * rh + 22;
    let out = '';
    for (let v = mn; v <= mx; v += 10) out += '<line x1="' + X(v).toFixed(1) + '" y1="' + top + '" x2="' + X(v).toFixed(1) + '" y2="' + (H - 20) + '" class="' + (v === 0 ? 'axis' : 'grid') + '"/>' + (v % 20 === 0 ? '<text x="' + X(v).toFixed(1) + '" y="' + (H - 6) + '" text-anchor="middle">' + (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v) + '%</text>' : '');
    if (contPct > mn && contPct < mx) out += '<line x1="' + X(contPct).toFixed(1) + '" y1="' + (top - 4) + '" x2="' + X(contPct).toFixed(1) + '" y2="' + (H - 20) + '" stroke="var(--accent)" stroke-width="1.5"/><text x="' + (X(contPct) + 4).toFixed(1) + '" y="' + (top - 8) + '" class="strong">잡아 둔 예비비 ' + f1(contPct) + '%</text>';
    rows.forEach((r, i) => {
      const y = top + i * rh + rh / 2, a = X(r.lo), b = X(r.hi), col = r.total ? 'var(--ink)' : 'var(--s1)';
      out += '<g data-tip="' + esc(r.name + '\n10번 중 8번: ' + sg(r.lo) + ' ~ ' + sg(r.hi) + '\n가운데 ' + sg(r.mid) + ' · 평균 ' + sg(r.mean)) + '">' +
        '<rect x="0" y="' + (y - rh / 2 + 1) + '" width="' + W + '" height="' + (rh - 2) + '" fill="transparent"/>' +
        '<text x="' + (x0 - 10) + '" y="' + (y + 4) + '" text-anchor="end" class="lab"' + (r.total ? ' style="font-weight:700"' : '') + '>' + esc(r.name) + '</text>' +
        '<rect x="' + a.toFixed(1) + '" y="' + (y - 5) + '" width="' + Math.max(3, b - a).toFixed(1) + '" height="10" rx="4" fill="' + col + '" opacity="' + (r.total ? 0.9 : 0.75) + '"/>' +
        '<circle cx="' + X(r.mid).toFixed(1) + '" cy="' + y + '" r="5" fill="' + col + '" stroke="var(--surface)" stroke-width="2"/>' +
        '<text x="' + (x1 + 10) + '" y="' + (y + 4) + '"' + (r.total ? ' class="strong"' : '') + '>' + sg(r.lo) + ' ~ ' + sg(r.hi) + '</text></g>';
    });
    return '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="요인별 공사비 변동 범위">' + out + '</svg>';
  };

  // 공기 지연 사유: 가능성(막대)과 생겼을 때 평균 일수
  C.delays = function (evs) {
    const W = 480, x0 = 178, x1 = 348, rh = 26, top = 6;
    const H = top + evs.length * rh + 22;
    let out = '';
    for (let v = 0; v <= 100; v += 25) out += '<line x1="' + (x0 + (x1 - x0) * v / 100) + '" y1="' + top + '" x2="' + (x0 + (x1 - x0) * v / 100) + '" y2="' + (H - 20) + '" class="' + (v === 0 ? 'axis' : 'grid') + '"/><text x="' + (x0 + (x1 - x0) * v / 100) + '" y="' + (H - 6) + '" text-anchor="middle">' + v + '%</text>';
    evs.forEach((e, i) => {
      const y = top + i * rh + rh / 2, w = (x1 - x0) * e.p;
      out += '<g data-tip="' + esc(e.name + '\n가능성 ' + Math.round(e.p * 100) + '% · 생기면 평균 ' + Math.round(e.days) + '일\n가능성 × 일수 = ' + f1(e.p * e.days) + '일') + '">' +
        '<rect x="0" y="' + (y - rh / 2 + 1) + '" width="' + W + '" height="' + (rh - 2) + '" fill="transparent"/>' +
        '<text x="' + (x0 - 10) + '" y="' + (y + 4) + '" text-anchor="end" class="lab">' + esc(e.name) + '</text>' +
        '<path d="M' + x0 + ' ' + (y - 6) + 'h' + Math.max(1, w - 4).toFixed(1) + 'a4 4 0 0 1 4 4v4a4 4 0 0 1 -4 4h-' + Math.max(1, w - 4).toFixed(1) + 'z" fill="var(--s4)"/>' +
        '<text x="' + (x1 + 8) + '" y="' + (y + 4) + '"><tspan class="strong">' + Math.round(e.p * 100) + '%</tspan> · 평균 ' + Math.round(e.days) + '일</text></g>';
    });
    return '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="공기 지연 사유별 가능성과 평균 일수">' + out + '</svg>';
  };

  // 공사비 초과 분포
  C.hist = function (rk) {
    const x0 = 20, x1 = 590, y0 = 142, y1 = 56;
    const h = rk.hist, nb = h.bins.length;
    const mx = Math.max(...h.bins, 1);
    const X = (v) => x0 + (x1 - x0) * (Math.max(h.lo, Math.min(h.hi, v)) - h.lo) / (h.hi - h.lo);
    let out = '';
    const bw = (x1 - x0) / nb;
    h.bins.forEach((b, i) => {
      const a = h.lo + (h.hi - h.lo) * i / nb, c = a + (h.hi - h.lo) / nb;
      const hh = (y0 - y1) * b / mx;
      out += '<rect x="' + (x0 + i * bw + 1).toFixed(1) + '" y="' + (y0 - hh).toFixed(1) + '" width="' + (bw - 2).toFixed(1) + '" height="' + Math.max(0.5, hh).toFixed(1) + '" rx="2" fill="var(--s1)" data-tip="' + esc((a >= 0 ? '+' : '') + a + '% ~ ' + (c >= 0 ? '+' : '') + c + '%\n4,000번 가운데 ' + b + '번 (' + f1(b / h.n * 100) + '%)') + '"/>';
    });
    for (let v = h.lo; v <= h.hi; v += 10) out += '<text x="' + X(v) + '" y="' + (y0 + 15) + '" text-anchor="middle">' + (v > 0 ? '+' : '') + v + '%</text>';
    out += '<line x1="' + x0 + '" y1="' + y0 + '" x2="' + x1 + '" y2="' + y0 + '" class="axis"/>';
    const marks = [
      { v: rk.p50, t: '절반의 경우 ' + (rk.p50 >= 0 ? '+' : '') + f1(rk.p50) + '% 이내', c: 'var(--ink-2)', dash: '4 3' },
      { v: rk.p80, t: '10번 중 8번 ' + (rk.p80 >= 0 ? '+' : '') + f1(rk.p80) + '% 이내', c: 'var(--ink)', dash: '' },
      { v: rk.contPct, t: '잡아 둔 예비비 ' + f1(rk.contPct) + '%', c: 'var(--accent)', dash: '' }
    ].sort((a, b) => a.v - b.v);
    marks.forEach((m, i) => {
      const x = X(m.v), ty = 12 + i * 15;
      out += '<line x1="' + x.toFixed(1) + '" y1="' + (ty + 3) + '" x2="' + x.toFixed(1) + '" y2="' + y0 + '" stroke="' + m.c + '" stroke-width="1.5"' + (m.dash ? ' stroke-dasharray="' + m.dash + '"' : '') + '/>';
      out += '<text x="' + (x + 5).toFixed(1) + '" y="' + ty + '" class="strong"' + (x > 430 ? ' text-anchor="end" dx="-10"' : '') + '>' + m.t + '</text>';
    });
    return '<svg class="chart" viewBox="0 0 600 162" role="img" aria-label="예비비를 뺀 공사비 대비 증감의 분포">' + out + '</svg>';
  };

  // 배치도: 정북을 위로. g = BimSite.geometry() 결과
  C.sitePlan = function (g) {
    const pts = g.poly.slice(), show = (w) => Math.min(Math.max(w || 0, 0), 14);
    const band = (e) => { const w = show(e.w) || 3; return [e.a, e.b, [e.b[0] + e.ox * w, e.b[1] + e.oy * w], [e.a[0] + e.ox * w, e.a[1] + e.oy * w]]; };
    for (const e of g.E) if (e.t !== 'lot') for (const p of band(e)) pts.push(p);
    for (const p of g.bld) pts.push(p);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of pts) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
    const pad = 30, W = 600, k = Math.min((W - 2 * pad) / Math.max(x1 - x0, 1), 400 / Math.max(y1 - y0, 1)), H = Math.round((y1 - y0) * k + 2 * pad);
    const ox = (W - (x1 - x0) * k) / 2;
    const X = (p) => (ox + (p[0] - x0) * k).toFixed(1), Y = (p) => (pad + (y1 - p[1]) * k).toFixed(1);
    const path = (poly) => 'M' + poly.map((p) => X(p) + ' ' + Y(p)).join('L') + 'Z';
    let o = '<defs><pattern id="hatchCut" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="5" stroke="var(--bad-mark)" stroke-width="1.4"/></pattern></defs>';
    for (const e of g.E) if (e.t !== 'lot') o += '<path d="' + path(band(e)) + '" fill="' + (e.t === 'road' ? 'var(--line)' : 'var(--ok-bg)') + '" stroke="none"/>';
    o += '<path d="' + path(g.poly) + '" fill="var(--surface)" stroke="var(--ink)" stroke-width="1.6"/>';
    if (g.buildP) o += '<path d="' + path(g.buildP) + '" fill="var(--accent-soft)" stroke="var(--accent)" stroke-width="1.2" stroke-dasharray="5 3"/>';
    for (const c of g.cuts) o += '<path d="' + path(c.tri) + '" fill="url(#hatchCut)" stroke="var(--bad-mark)" stroke-width="1"/>';
    for (const e of g.E) if (e.widen > 0) { const a = [e.a[0] - e.ox * e.widen, e.a[1] - e.oy * e.widen], b = [e.b[0] - e.ox * e.widen, e.b[1] - e.oy * e.widen]; o += '<line x1="' + X(a) + '" y1="' + Y(a) + '" x2="' + X(b) + '" y2="' + Y(b) + '" stroke="var(--bad-mark)" stroke-width="1.4" stroke-dasharray="2 3"/>'; }
    // 건물: 지상 전체 윤곽(돌출 포함)과 1층 윤곽
    for (const P of (g.bldPolys || [g.bld])) o += '<path d="' + path(P) + '" fill="var(--ink-2)" fill-opacity=".16" stroke="var(--ink-2)" stroke-width="1" stroke-dasharray="3 2"/>';
    if (g.floors.length) for (const P of (g.floors[0].polys || [g.floors[0].hull])) o += '<path d="' + path(P) + '" fill="var(--ink-2)" fill-opacity=".42" stroke="var(--ink)" stroke-width="1.2"/>';
    // 변 번호와 종류
    for (const e of g.E) {
      const mx = (e.a[0] + e.b[0]) / 2, my = (e.a[1] + e.b[1]) / 2, bad = e.margin < -0.05;
      if (bad) o += '<line x1="' + X(e.a) + '" y1="' + Y(e.a) + '" x2="' + X(e.b) + '" y2="' + Y(e.b) + '" stroke="var(--bad-mark)" stroke-width="3"/>';
      const off = e.t === 'lot' ? 12 / k : (show(e.w) || 3) / 2, c = [mx + e.ox * off, my + e.oy * off];
      const lab = e.t === 'road' ? '도로' + (e.w ? ' ' + f1(e.w) + ' m' : '') : e.t === 'open' ? '공지' + (e.w ? ' ' + f1(e.w) + ' m' : '') : '';
      o += '<circle cx="' + X(c) + '" cy="' + Y(c) + '" r="8.5" fill="var(--surface)" stroke="' + (bad ? 'var(--bad-mark)' : 'var(--ink-2)') + '"/><text x="' + X(c) + '" y="' + (+Y(c) + 3.8).toFixed(1) + '" text-anchor="middle" class="strong">' + e.no + '</text>';
      if (lab) { const hz = Math.abs(e.ox) < 0.5, tx = +X(c) + (hz ? 14 : 4), ty = +Y(c) + (hz ? 4 : 14); o += hz ? '<text x="' + tx.toFixed(1) + '" y="' + ty.toFixed(1) + '">' + lab + '</text>' : '<text transform="translate(' + tx.toFixed(1) + ' ' + ty.toFixed(1) + ') rotate(-90)" text-anchor="end">' + lab + '</text>'; }
    }
    // 방위표와 축척 막대
    o += '<g transform="translate(' + (W - 26) + ' 30)"><path d="M0 -15L6 8L0 3L-6 8Z" fill="var(--ink)"/><text x="0" y="22" text-anchor="middle" class="strong">N</text></g>';
    const bar = [5, 10, 20, 50].find((b) => b * k >= 50) || 50;
    o += '<g transform="translate(14 ' + (H - 10) + ')"><line x1="0" y1="0" x2="' + (bar * k).toFixed(1) + '" y2="0" stroke="var(--ink)" stroke-width="2"/><text x="' + (bar * k + 6).toFixed(1) + '" y="4">' + bar + ' m</text></g>';
    return '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="배치도: 대지 경계, 도로, 건축 가능 영역, 건물 윤곽">' + o + '</svg>';
  };

  // 정북 방향 일조 사선 단면. 가로축은 정북 인접 대지경계선에서 잰 거리, 세로축은 높이.
  C.sunSection = function (g) {
    const s = g.sun; if (!s || !s.rows.length) return '';
    let depth = 10; for (const fl of g.floors) { let a = Infinity, b = -Infinity; for (const p of fl.hull) { if (p[1] < a) a = p[1]; if (p[1] > b) b = p[1]; } depth = Math.max(depth, b - a); }
    const dMax = Math.max.apply(null, s.rows.map((r) => r.d)), hMax = Math.max.apply(null, s.rows.map((r) => r.top));
    const xMax = Math.max(dMax + Math.min(depth, 18), hMax / 2 + 4, 14), yMax = Math.max(hMax * 1.1, 20);
    const W = 600, H = 300, L = 46, R = 14, T = 16, B = 34, kx = (W - L - R) / xMax, ky = (H - T - B) / yMax;
    const X = (d) => (L + d * kx).toFixed(1), Y = (h) => (H - B - h * ky).toFixed(1);
    let o = '';
    for (const h of [10, 17]) if (h < yMax) o += '<line x1="' + L + '" y1="' + Y(h) + '" x2="' + (W - R) + '" y2="' + Y(h) + '" class="grid"/><text x="' + (L - 6) + '" y="' + (+Y(h) + 4) + '" text-anchor="end">' + h + ' m</text>';
    if (s.bonus > 0) o += '<rect x="' + X(0) + '" y="' + Y(0) + '" width="' + (s.bonus * kx).toFixed(1) + '" height="7" fill="var(--line)"/><text x="' + ((+X(0) + +X(s.bonus)) / 2).toFixed(1) + '" y="' + (+Y(0) + 20) + '" text-anchor="middle">' + (s.edge && s.edge.t === 'open' ? '공지' : '도로') + '</text><line x1="' + X(s.bonus) + '" y1="' + Y(0) + '" x2="' + X(s.bonus) + '" y2="' + Y(3) + '" class="axis"/>';
    // 건물 층
    for (const r of s.rows) { const bad = r.margin < -0.05; o += '<rect x="' + X(r.d) + '" y="' + Y(r.top) + '" width="' + (Math.min(depth, xMax - r.d) * kx).toFixed(1) + '" height="' + ((r.top - r.bot) * ky).toFixed(1) + '" fill="' + (bad ? 'var(--bad-bg)' : 'var(--sunk)') + '" stroke="' + (bad ? 'var(--bad-mark)' : 'var(--ink-2)') + '" stroke-width="1"/><text x="' + (+X(r.d) + 5).toFixed(1) + '" y="' + (+Y((r.top + r.bot) / 2) + 4).toFixed(1) + '"' + (bad ? ' fill="var(--bad)"' : '') + '>' + esc(r.name) + '</text>'; }
    // 한계선
    const top = Math.min(yMax, 2 * xMax), lim = [[1.5, 0], [1.5, 10], [5, 10], [5, 17], [8.5, 17], [top / 2, top]];
    o += '<path d="M' + lim.map((p) => X(p[0]) + ' ' + Y(p[1])).join('L') + '" fill="none" stroke="var(--accent)" stroke-width="2"/>';
    o += '<text x="' + (+X(top / 2) - 6).toFixed(1) + '" y="' + (+Y(top) + 14).toFixed(1) + '" text-anchor="end" fill="var(--accent)">높이의 1/2 이상</text>';
    o += '<line x1="' + L + '" y1="' + Y(0) + '" x2="' + (W - R) + '" y2="' + Y(0) + '" stroke="var(--ink)" stroke-width="1.5"/><line x1="' + X(0) + '" y1="' + Y(0) + '" x2="' + X(0) + '" y2="' + T + '" stroke="var(--ink)" stroke-width="1.2" stroke-dasharray="6 3"/>';
    o += '<text x="' + (+X(0) + 4) + '" y="' + (T + 9) + '">' + (s.bonus > 0 ? (g.sun.half ? '도로 중심선' : '반대편 대지경계선') : '정북 인접 대지경계선') + '</text>';
    for (const d of [1.5, 5]) o += '<text x="' + X(d) + '" y="' + (H - B + 14) + '" text-anchor="middle">' + d + '</text>';
    o += '<text x="' + (W - R) + '" y="' + (H - 6) + '" text-anchor="end">경계에서 남쪽으로 잰 거리(m) →</text>';
    return '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="정북 방향 일조 사선 단면">' + o + '</svg>';
  };

  root.BimCharts = C;
})(typeof self !== 'undefined' ? self : this);
