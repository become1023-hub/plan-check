/* site.js — 대지 분석. 대지 경계(모델에서 읽거나 치수로 넣은 것)와 건물 평면 윤곽을 맞춰 보고,
   법령이 허용하는 최대 규모·건축 가능 영역·높이 한계를 계산해 계획안과 비교한다.
   좌표: 평면은 정북을 위로 둔 [동, 북] (m). 모델 좌표 (x, z)에서 동 = x, 북 = −z 로 옮긴 뒤 정북 각도만큼 돌린다. */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const LD = node ? require('./lawdata.js') : root.BimLawData;
  const LW = node ? require('./law.js') : root.BimLaw;
  const OD = node ? require('./orddata.js') : root.BimOrdData;
  const n0 = (x) => Math.round(x).toLocaleString('ko-KR');
  const r1 = (x) => (Math.round(x * 10) / 10).toFixed(1);
  const num = (v) => { const x = parseFloat(v); return isFinite(x) && x > 0 ? x : 0; };
  const BA = '건축법', BE = '건축법 시행령', LU = '국토계획법', LE = '국토계획법 시행령';

  // ───────────── 평면 기하 ─────────────
  const area2 = (p) => { let s = 0; for (let i = 0, n = p.length; i < n; i++) { const a = p[i], b = p[(i + 1) % n]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; };
  function hull(pts) {
    pts = pts.filter((q) => isFinite(q[0]) && isFinite(q[1]));
    if (pts.length < 3) return pts.slice();
    const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 1e-9) lo.pop(); lo.push(q); }
    for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 1e-9) up.pop(); up.push(q); }
    lo.pop(); up.pop();
    return lo.concat(up);
  }
  function segDist(p, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    let t = l2 > 0 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
  }
  function inside(p, poly) {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j];
      if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
  }
  // p에서 정북(+북)으로 쏜 선이 다각형 변과 처음 만나는 거리와 변 번호
  function rayNorth(p, poly) {
    let best = Infinity, bi = -1;
    for (let i = 0, n = poly.length; i < n; i++) {
      const a = poly[i], b = poly[(i + 1) % n];
      if (a[0] === b[0]) continue;
      if ((a[0] - p[0]) * (b[0] - p[0]) > 0) continue;
      const t = (p[0] - a[0]) / (b[0] - a[0]);
      const y = a[1] + t * (b[1] - a[1]);
      if (y >= p[1] - 1e-6 && y - p[1] < best) { best = y - p[1]; bi = i; }
    }
    return { d: best === Infinity ? 0 : Math.max(0, best), i: bi };
  }
  // 이웃 두 점을 이은 선에서 tol 안에 있는 꼭짓점을 가장 가까운 것부터 지운다
  function simplify(poly, tol) {
    const p = poly.slice();
    for (;;) {
      if (p.length <= 3) break;
      let bi = -1, bd = tol;
      for (let i = 0; i < p.length; i++) {
        const d = segDist(p[i], p[(i + p.length - 1) % p.length], p[(i + 1) % p.length]);
        if (d < bd) { bd = d; bi = i; }
      }
      if (bi < 0) break;
      p.splice(bi, 1);
    }
    // 같은 선 위를 갔다가 되돌아오는 꼭짓점(폭 없는 돌기)을 지운다
    for (let again = true; again && p.length > 3;) {
      again = false;
      for (let i = 0; i < p.length; i++) {
        const b = p[i], a = p[(i + p.length - 1) % p.length], c = p[(i + 1) % p.length];
        const ux = a[0] - b[0], uy = a[1] - b[1], vx = c[0] - b[0], vy = c[1] - b[1], lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
        if (lu < 1e-6 || lv < 1e-6 || (ux * vx + uy * vy > 0 && Math.abs(ux * vy - uy * vx) / Math.max(lu, lv) < Math.max(tol, 0.05))) { p.splice(i, 1); again = true; break; }
      }
    }
    return p;
  }
  // 시계 방향 다각형을 변마다 다른 거리로 안쪽으로 물린다
  function offsetPoly(poly, dist) {
    const n = poly.length, L = [];
    for (let i = 0; i < n; i++) {
      const a = poly[i], b = poly[(i + 1) % n], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
      const nx = dy / l, ny = -dx / l, d = dist[i] || 0;
      L.push({ p: [a[0] + nx * d, a[1] + ny * d], v: [dx / l, dy / l] });
    }
    const out = [];
    for (let i = 0; i < n; i++) {
      const A = L[(i + n - 1) % n], B = L[i];
      const den = A.v[0] * B.v[1] - A.v[1] * B.v[0];
      if (Math.abs(den) < 1e-6) { out.push(B.p.slice()); continue; }
      const t = ((B.p[0] - A.p[0]) * B.v[1] - (B.p[1] - A.p[1]) * B.v[0]) / den;
      out.push([A.p[0] + A.v[0] * t, A.p[1] + A.v[1] * t]);
    }
    const a0 = area2(poly), a1 = area2(out);
    return a0 * a1 > 0 && Math.abs(a1) > 1 ? out : null;
  }
  const DIRS = ['북', '북동', '동', '남동', '남', '남서', '서', '북서'];
  const dirOf = (ox, oy) => DIRS[((Math.round(Math.atan2(ox, oy) / (Math.PI / 4)) % 8) + 8) % 8];

  // ───────────── 모델에서 읽기 ─────────────
  const skipCat = (c) => c === 'exclude' || c === 'site' || c === 'found';
  // 위를 보는 면만 평면에 투영하고, 한 번만 쓰인 변을 이어 외곽선을 만든다. 모델 좌표 → [x, −z]
  function loopFromTris(objs) {
    let up = 0, dn = 0;
    for (const o of objs) {
      const p = o.pos, n = p.length - (p.length % 9);
      for (let i = 0; i < n; i += 9) {
        const ny = (p[i + 5] - p[i + 2]) * (p[i + 6] - p[i]) - (p[i + 3] - p[i]) * (p[i + 8] - p[i + 2]);
        if (ny > 0) up += ny; else dn -= ny;
      }
    }
    const sgn = up >= dn * 0.4 ? 1 : -1;
    const K = (x, z) => Math.round(x * 100) + ',' + Math.round(z * 100);
    const edges = new Map(), pts = new Map(), all = [];
    let ySum = 0, yN = 0;
    for (const o of objs) {
      const p = o.pos, n = p.length - (p.length % 9);
      for (let i = 0; i < n; i += 9) {
        const ux = p[i + 3] - p[i], uy = p[i + 4] - p[i + 1], uz = p[i + 5] - p[i + 2], vx = p[i + 6] - p[i], vy = p[i + 7] - p[i + 1], vz = p[i + 8] - p[i + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz);
        if (!isFinite(l) || l < 1e-9 || ny * sgn < 0.2 * l) continue;
        const k = [];
        for (let j = 0; j < 9; j += 3) { const kk = K(p[i + j], p[i + j + 2]); k.push(kk); if (!pts.has(kk)) { pts.set(kk, [p[i + j], -p[i + j + 2]]); all.push(pts.get(kk)); } ySum += p[i + j + 1]; yN++; }
        if (k[0] === k[1] || k[1] === k[2] || k[0] === k[2]) continue;
        for (let j = 0; j < 3; j++) { const a = k[j], b = k[(j + 1) % 3], e = a < b ? a + '|' + b : b + '|' + a; edges.set(e, (edges.get(e) || 0) + 1); }
      }
    }
    if (all.length < 3) return null;
    const adj = new Map();
    for (const [e, c] of edges) {
      if (c !== 1) continue;
      const [a, b] = e.split('|');
      (adj.get(a) || adj.set(a, []).get(a)).push(b); (adj.get(b) || adj.set(b, []).get(b)).push(a);
    }
    let best = null, bestA = 0;
    const used = new Set();
    for (const start of adj.keys()) {
      if (used.has(start)) continue;
      const loop = [start]; used.add(start);
      let prev = null, cur = start, guard = 0;
      for (;;) {
        const nb = adj.get(cur) || [];
        let nx = null;
        for (const q of nb) if (q !== prev && (!used.has(q) || (q === start && loop.length > 2))) { nx = q; break; }
        if (nx == null || nx === start || ++guard > 200000) break;
        loop.push(nx); used.add(nx); prev = cur; cur = nx;
      }
      if (loop.length < 3) continue;
      const poly = loop.map((k) => pts.get(k)), a = Math.abs(area2(poly));
      if (a > bestA) { bestA = a; best = poly; }
    }
    const hl = hull(all), ha = Math.abs(area2(hl));
    if (!best || bestA < ha * 0.35) { best = hl; bestA = ha; }
    return { poly: best, y: yN ? ySum / yN : 0 };
  }
  // 대지로 분류된 요소(IFC의 IfcSite, '대지' 레이어, 닫힌 곡선)에서 대지 경계 다각형을 뽑는다
  function siteFromModel(model) {
    const objs = model.objects.filter((o) => o.c === 'site');
    const key = objs.length + '|' + objs.reduce((a, o) => a + (o.tris || 0) + (o.line ? o.line.length : 0), 0);
    if (model._siteKey === key) return model._site;
    let best = null;
    const lines = objs.filter((o) => o.line && o.line.length >= 9);
    for (const o of lines) {
      const poly = [];
      for (let i = 0; i < o.line.length; i += 3) poly.push([o.line[i], -o.line[i + 2]]);
      if (poly.length > 3 && Math.hypot(poly[0][0] - poly[poly.length - 1][0], poly[0][1] - poly[poly.length - 1][1]) < 0.02) poly.pop();
      const a = Math.abs(area2(poly));
      if (a > 4 && (!best || a > best.a)) best = { poly, a, src: 'curve', name: o.layer || o.name };
    }
    const meshes = objs.filter((o) => o.tris > 0);
    if (!best && meshes.length) {
      const r = loopFromTris(meshes);
      if (r && Math.abs(area2(r.poly)) > 4) best = { poly: r.poly, a: Math.abs(area2(r.poly)), src: meshes[0].ifcType ? 'ifc' : 'mesh', name: meshes[0].layer || meshes[0].name };
    }
    let out = null;
    if (best) {
      let tol = 0.08, poly = simplify(best.poly, tol);
      while (poly.length > 12 && tol < 2.5) { tol *= 1.6; poly = simplify(best.poly, tol); }
      if (area2(poly) > 0) poly.reverse(); // 시계 방향으로 통일
      out = { poly, area: Math.abs(area2(poly)), src: best.src, name: best.name, raw: best.poly.length };
    }
    // 건물에 비해 터무니없이 넓은 면은 대지 경계가 아니라 주변 지형 모델로 본다
    model._siteNote = '';
    if (out) {
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const o of model.objects) { if (o.c === 'site' || o.c === 'exclude' || !o.tris || !o.bb) continue; if (o.bb.x0 < x0) x0 = o.bb.x0; if (o.bb.x1 > x1) x1 = o.bb.x1; if (o.bb.z0 < z0) z0 = o.bb.z0; if (o.bb.z1 > z1) z1 = o.bb.z1; }
      const box = isFinite(x0) ? (x1 - x0) * (z1 - z0) : 0;
      if (box > 0 && out.area > Math.max(20000, 60 * box)) { model._siteNote = '대지 레이어의 면(약 ' + Math.round(out.area).toLocaleString('ko-KR') + '㎡)이 건물에 비해 너무 넓어 주변 지형으로 보고 대지 경계로 쓰지 않았습니다.'; out = null; }
    }
    model._siteKey = key; model._site = out;
    return out;
  }

  // 두 선분 사이의 가장 짧은 거리(만나면 0)
  function segSegDist(a, b, c, d) {
    const o = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    const d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d);
    if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
    return Math.min(segDist(a, c, d), segDist(b, c, d), segDist(c, a, b), segDist(d, a, b));
  }
  // 다각형(들)과 선분 사이의 가장 짧은 거리
  function polysSegDist(polys, a, b) {
    let m = Infinity;
    for (const P of polys) for (let i = 0, n = P.length; i < n; i++) { const d = segSegDist(P[i], P[(i + 1) % n], a, b); if (d < m) m = d; }
    return m;
  }
  // 다각형 변 위에 step 간격으로 찍은 점(꼭짓점 포함)
  function samplePoly(P, step) {
    const out = [];
    for (let i = 0, n = P.length; i < n; i++) { const a = P[i], b = P[(i + 1) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]), k = Math.max(1, Math.ceil(l / step)); for (let j = 0; j < k; j++) out.push([a[0] + (b[0] - a[0]) * j / k, a[1] + (b[1] - a[1]) * j / k]); }
    return out;
  }
  // 수평 단면의 선분들(점 2개씩)로 실제 평면 윤곽을 만든다. 오목한 곳을 그대로 살린다.
  // 방법: 격자에 선분을 그리고(문 같은 좁은 틈은 메운 뒤) 바깥에서부터 채워 나가, 닿지 않는 칸을 건물로 본다. 그 테두리를 따라 다각형을 만든다.
  function rasterOutline(pts, hl) {
    if (!pts || pts.length < 6 || !hl || hl.length < 3) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of hl) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
    const W = x1 - x0, H = y1 - y0; if (!(W > 0.5 && H > 0.5)) return null;
    let cell = Math.min(0.5, Math.max(0.1, Math.max(W, H) / 320));
    const k = Math.max(1, Math.round(0.6 / cell)), pad = k + 2;
    const nx = Math.ceil(W / cell) + 2 * pad + 1, ny = Math.ceil(H / cell) + 2 * pad + 1, N = nx * ny;
    if (N > 600000) return null;
    const wall = new Uint8Array(N), gx = (x) => (x - x0) / cell + pad, gy = (y) => (y - y0) / cell + pad;
    for (let i = 0; i + 1 < pts.length; i += 2) {
      const a = pts[i], b = pts[i + 1], ax = gx(a[0]), ay = gy(a[1]), bx = gx(b[0]), by = gy(b[1]);
      if (!(ax === ax && ay === ay && bx === bx && by === by)) continue;
      const n = Math.max(1, Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay)) * 2));
      for (let s = 0; s <= n; s++) { const cx = Math.floor(ax + (bx - ax) * s / n), cy = Math.floor(ay + (by - ay) * s / n); if (cx >= 0 && cy >= 0 && cx < nx && cy < ny) wall[cy * nx + cx] = 1; }
    }
    // 가로·세로로 k칸씩 넓히기(좁은 틈 메우기) / 줄이기
    const grow = (src, r, val) => {
      const tmp = new Uint8Array(N), out = new Uint8Array(N);
      for (let y = 0; y < ny; y++) { let run = -1e9; const o = y * nx; for (let x = 0; x < nx; x++) { if (src[o + x] === val) run = x; if (x - run <= r) tmp[o + x] = 1; } run = 1e9; for (let x = nx - 1; x >= 0; x--) { if (src[o + x] === val) run = x; if (run - x <= r) tmp[o + x] = 1; } }
      for (let x = 0; x < nx; x++) { let run = -1e9; for (let y = 0; y < ny; y++) { if (tmp[y * nx + x]) run = y; if (y - run <= r) out[y * nx + x] = 1; } run = 1e9; for (let y = ny - 1; y >= 0; y--) { if (tmp[y * nx + x]) run = y; if (run - y <= r) out[y * nx + x] = 1; } }
      return out;
    };
    const thick = grow(wall, k, 1);
    // 바깥 채우기
    const outside = new Uint8Array(N), stack = new Int32Array(N); let sp = 0;
    const push = (i) => { if (!outside[i] && !thick[i]) { outside[i] = 1; stack[sp++] = i; } };
    for (let x = 0; x < nx; x++) { push(x); push((ny - 1) * nx + x); }
    for (let y = 0; y < ny; y++) { push(y * nx); push(y * nx + nx - 1); }
    while (sp) { const i = stack[--sp], x = i % nx; if (x > 0) push(i - 1); if (x < nx - 1) push(i + 1); if (i >= nx) push(i - nx); if (i < N - nx) push(i + nx); }
    // 건물 = 바깥이 아닌 칸. 넓힌 만큼 다시 줄인다(바깥을 k칸 넓히는 것과 같다). 원래 선분이 있던 칸은 남긴다
    const outGrown = grow(outside, k, 1), solid = new Uint8Array(N); let cnt = 0;
    for (let i = 0; i < N; i++) if (!outGrown[i] || wall[i]) { solid[i] = 1; cnt++; }
    if (!cnt) return null;
    // 테두리 따라가기: 건물 칸을 왼쪽에 두고 도는 변을 모아 고리로 잇는다
    const S = (x, y) => (x >= 0 && y >= 0 && x < nx && y < ny ? solid[y * nx + x] : 0), VX = nx + 1, key = (x, y) => y * VX + x, next = new Map();
    const addE = (x0_, y0_, x1_, y1_) => { const a = key(x0_, y0_); let L = next.get(a); if (!L) { L = []; next.set(a, L); } L.push(key(x1_, y1_)); };
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      if (!solid[y * nx + x]) continue;
      if (!S(x, y - 1)) addE(x, y, x + 1, y); if (!S(x + 1, y)) addE(x + 1, y, x + 1, y + 1); if (!S(x, y + 1)) addE(x + 1, y + 1, x, y + 1); if (!S(x - 1, y)) addE(x, y + 1, x, y);
    }
    const polys = [];
    for (const [start, L0] of next) {
      while (L0.length) {
        const loop = []; let cur = start, prev = -1, guard = 0;
        for (;;) {
          const L = next.get(cur); if (!L || !L.length || guard++ > 4 * N) break;
          let pick = 0;
          if (L.length > 1 && prev >= 0) { const dx = cur % VX - prev % VX, dy = Math.floor(cur / VX) - Math.floor(prev / VX); let best = -2; for (let i = 0; i < L.length; i++) { const ex = L[i] % VX - cur % VX, ey = Math.floor(L[i] / VX) - Math.floor(cur / VX), turn = dx * ey - dy * ex; if (turn > best) { best = turn; pick = i; } } }
          const nxt = L.splice(pick, 1)[0]; loop.push(cur); prev = cur; cur = nxt; if (cur === start) break;
        }
        if (loop.length < 4) continue;
        // 한 줄로 이어지는 점을 지우고 실제 좌표로
        const P = []; for (let i = 0; i < loop.length; i++) { const a = loop[(i + loop.length - 1) % loop.length], b = loop[i], c = loop[(i + 1) % loop.length]; const ax = a % VX, ay = Math.floor(a / VX), bx = b % VX, by = Math.floor(b / VX), cx = c % VX, cy = Math.floor(c / VX); if ((bx - ax) * (cy - by) - (by - ay) * (cx - bx) !== 0) P.push([x0 + (bx - pad) * cell, y0 + (by - pad) * cell]); }
        if (P.length >= 3 && area2(P) > 0) polys.push(P);
      }
    }
    if (!polys.length) return null;
    // 계단 모양 테두리를 정리한다(칸 크기 정도의 오차 안에서)
    // 꼭짓점을 가까운 단면 선분의 끝점(실제 모서리)으로 당긴다. 격자 때문에 반 칸쯤 바깥으로 부푼 것이 바로잡힌다
    const hash = new Map();
    for (const q of pts) { if (!(q[0] === q[0] && q[1] === q[1])) continue; const hk = Math.floor(q[0] / cell) + ':' + Math.floor(q[1] / cell); let L = hash.get(hk); if (!L) { L = []; hash.set(hk, L); } if (L.length < 12) L.push(q); }
    const snap = (v) => { let best = null, bd = cell * cell * 2.6; const cx = Math.floor(v[0] / cell), cy = Math.floor(v[1] / cell); for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) { const L = hash.get((cx + dx) + ':' + (cy + dy)); if (!L) continue; for (const q of L) { const d = (q[0] - v[0]) * (q[0] - v[0]) + (q[1] - v[1]) * (q[1] - v[1]); if (d < bd) { bd = d; best = q; } } } return best ? [best[0], best[1]] : v; };
    const tidy = (P) => { const o = []; for (const v of P) { const q = snap(v), l = o[o.length - 1]; if (!l || Math.abs(l[0] - q[0]) + Math.abs(l[1] - q[1]) > 1e-6) o.push(q); } if (o.length > 1 && Math.abs(o[0][0] - o[o.length - 1][0]) + Math.abs(o[0][1] - o[o.length - 1][1]) <= 1e-6) o.pop(); return o; };
    let out = polys.map((P) => { const s = simplify(P, cell * 1.05); const t = tidy(s.length >= 3 ? s : P); return t.length >= 3 ? simplify(t, 0.02) : null; }).filter((P) => P && P.length >= 3).map((P) => ({ P, a: Math.abs(area2(P)) })).sort((p, q) => q.a - p.a);
    if (!out.length) return null;
    out = out.filter((p) => p.a >= Math.max(1, out[0].a * 0.02)).slice(0, 12);
    let area = 0; for (const p of out) area += p.a;
    return { polys: out.map((p) => p.P), area, cell };
  }
  // 지상 각 층의 평면 윤곽. 층마다 세 높이에서 요소를 수평으로 잘라 얻는다. polys는 실제 윤곽(오목한 곳 포함), hull은 그 볼록 껍질.
  function outlines(model, floors, gl) {
    const fl = floors.filter((x) => !x.below);
    const key = 'v2|' + fl.map((x) => x.y0.toFixed(2) + '-' + x.y1.toFixed(2)).join('|') + '#' + model.objects.reduce((a, o) => a + (skipCat(o.c) ? 0 : 1), 0);
    if (model._planKey === key) return model._plan;
    const planes = [], buf = fl.map(() => []);
    fl.forEach((x, i) => { const h = x.y1 - x.y0; planes.push([x.y0 + Math.min(0.3, h * 0.15), i], [(x.y0 + x.y1) / 2, i], [x.y1 - 0.05, i]); });
    for (const o of model.objects) {
      if (skipCat(o.c) || !o.tris) continue;
      const p = o.pos, n = o.tris * 9;
      for (const [Y, fi] of planes) {
        if (Y < o.bb.y0 || Y > o.bb.y1) continue;
        const out = buf[fi];
        for (let i = 0; i < n; i += 9) {
          const a = p[i + 1] - Y, b = p[i + 4] - Y, c = p[i + 7] - Y;
          if (!(a === a && b === b && c === c) || ((a > 0) === (b > 0) && (b > 0) === (c > 0))) continue;
          if ((a > 0) !== (b > 0)) { const t = a / (a - b); out.push([p[i] + t * (p[i + 3] - p[i]), -(p[i + 2] + t * (p[i + 5] - p[i + 2]))]); }
          if ((b > 0) !== (c > 0)) { const t = b / (b - c); out.push([p[i + 3] + t * (p[i + 6] - p[i + 3]), -(p[i + 5] + t * (p[i + 8] - p[i + 5]))]); }
          if ((c > 0) !== (a > 0)) { const t = c / (c - a); out.push([p[i + 6] + t * (p[i] - p[i + 6]), -(p[i + 8] + t * (p[i + 2] - p[i + 8]))]); }
        }
      }
    }
    const out = { floors: [], all: [] };
    let all = [];
    fl.forEach((x, i) => {
      const h = hull(buf[i]);
      if (h.length >= 3) {
        // 실제 윤곽을 만들지 못했거나(틈이 커서 안쪽이 채워지지 않음) 볼록 껍질의 35%에 못 미치면 볼록 껍질을 쓴다
        const ha = Math.abs(area2(h)); let r = null; try { r = rasterOutline(buf[i], h); } catch (e) { r = null; }
        const good = r && r.area >= ha * 0.35;
        out.floors.push({ name: x.name || (i + 1) + 'F', top: x.y1 - gl, bot: x.y0 - gl, hull: h, polys: good ? r.polys : [h], area: good ? Math.min(r.area, ha) : ha, approx: !good });
        all = all.concat(h);
      }
    });
    out.all = hull(all);
    model._planKey = key; model._plan = out;
    return out;
  }

  // ───────────── 대지와 건물을 한 좌표로 ─────────────
  const EDGE_T = { lot: '인접 대지', road: '도로', open: '공원·하천 등 공지' };
  // 영 제31조① 도로 모퉁이의 건축선 후퇴 거리
  function cornerCut(w1, w2, deg) {
    if (!(deg < 120) || w1 >= 8 || w2 >= 8) return 0;
    const a = w1 >= 6, b = w2 >= 6;
    if (deg < 90) return a && b ? 4 : a || b ? 3 : 2;
    return a && b ? 3 : 2;
  }
  // 대지 안의 공지: 법령(영 별표 2)의 범위. firm = 조례 지정 여부와 무관하게 범위의 하한이 적용되는 용도
  function setbackLaw(U, Z, tot) {
    const c = U.c;
    if (c === 'apt') return { road: 2, lot: 2, firm: true, t: '아파트는 건축선과 인접 대지경계선에서 각각 2 m 이상 6 m 이하' };
    if (c === 'multi') return { road: 1, lot: 0.5, firm: true, t: '다세대주택은 건축선에서 1 m 이상 4 m 이하, 인접 대지경계선에서 0.5 m 이상 4 m 이하(연립주택은 2~5 m, 1.5~5 m)' };
    if (['retail', 'hotel', 'perform', 'religion'].indexOf(c) >= 0 && tot >= 1000) return { road: 3, lot: Z && Z.com ? 0.5 : 1.5, firm: true, t: '바닥면적 합계 1,000㎡ 이상인 판매·숙박·문화 및 집회·종교시설은 건축선에서 3 m 이상 6 m 이하' + (Z && Z.com ? '(상업지역에서는 인접 대지경계선 기준 없음)' : ', 인접 대지경계선에서 1.5 m 이상 6 m 이하') };
    if ((c === 'factory' || c === 'warehouse') && tot >= 500 && !(Z && Z.ind)) return { road: 0, lot: 0.5, firm: false, t: '바닥면적 합계 500㎡ 이상인 공장·창고는 조례가 대상으로 정하면 건축선에서 ' + (Z && Z.semiInd ? '1.5' : '3') + ' m 이상 6 m 이하' };
    return { road: 0, lot: 0.5, firm: false, t: '그 밖의 건축물은 조례가 대상으로 정하면 건축선에서 1 m 이상 6 m 이하, 인접 대지경계선에서 0.5 m 이상 6 m 이하' };
  }

  // 다각형의 무게중심
  function centroidOf(P) {
    let a = 0, cx = 0, cy = 0;
    for (let i = 0, n = P.length; i < n; i++) { const p = P[i], q = P[(i + 1) % n], w = p[0] * q[1] - q[0] * p[1]; a += w; cx += (p[0] + q[0]) * w; cy += (p[1] + q[1]) * w; }
    if (Math.abs(a) < 1e-9) { let sx = 0, sy = 0; for (const p of P) { sx += p[0]; sy += p[1]; } return [sx / P.length, sy / P.length]; }
    return [cx / (3 * a), cy / (3 * a)];
  }
  // 닫힌 고리에서 거의 일직선인 꼭짓점을 덜어 낸다(자리 찾기를 빠르게)
  function thinRing(R, tol) {
    let P = R.slice();
    for (let pass = 0; pass < 6 && P.length > 8; pass++) {
      const out = []; let cut = false;
      for (let i = 0; i < P.length; i++) { const a = out.length ? out[out.length - 1] : P[P.length - 1], b = P[i], c = P[(i + 1) % P.length]; if (P.length - (i - out.length) > 8 && segDist(b, a, c) < tol) { cut = true; continue; } out.push(b); }
      P = out; if (!cut) break;
    }
    return P;
  }
  // 필지 안에 건물을 놓을 자리와 방향. hull = 건물 외곽(모델 좌표), ring = 필지(동·북 m), fixedDeg = 정해진 방향(도, 반시계; 없으면 찾는다)
  // 점수 = 건물 꼭짓점에서 필지 경계까지 가장 가까운 거리(밖이면 음수). 방향은 건물과 필지의 주된 변을 나란히 한 뒤 90° 단위 네 가지 가운데 고른다.
  // 무게중심에 놓아도 가장 좋은 자리와 0.3 m 안쪽으로 같으면 무게중심을 쓴다(네모난 필지에서는 가운데).
  const spotMemo = new Map();
  function placeIn(hull, ring, fixedDeg) {
    const key = hull.length + ':' + hull.map((q) => Math.round(q[0] * 10) + ',' + Math.round(q[1] * 10)).join(';') + '|' + ring.length + ':' + ring.map((q) => Math.round(q[0] * 10) + ',' + Math.round(q[1] * 10)).join(';') + '|' + fixedDeg;
    if (spotMemo.has(key)) return spotMemo.get(key);
    const mainDir = (P) => {
      const bins = new Float64Array(90), segs = [];
      for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy); if (l < 1e-6) continue; const ang = (((Math.atan2(dy, dx) * 180 / Math.PI) % 90) + 90) % 90, k = Math.round(ang) % 90; bins[k] += l; bins[(k + 1) % 90] += l * 0.5; bins[(k + 89) % 90] += l * 0.5; segs.push([ang, l]); }
      let bk = 0; for (let k = 1; k < 90; k++) if (bins[k] > bins[bk]) bk = k;
      let sx = 0, sw = 0; for (const q of segs) { const d = (((q[0] - bk + 45) % 90) + 90) % 90 - 45; if (Math.abs(d) <= 2.5) { sx += d * q[1]; sw += q[1]; } }
      return bk + (sw ? sx / sw : 0);
    };
    let R = ring; for (const tol of [0.15, 0.3, 0.6, 1.2]) { if (R.length <= 60) break; R = thinRing(ring, tol); }
    const C = centroidOf(ring);
    let rx0 = Infinity, rx1 = -Infinity, ry0 = Infinity, ry1 = -Infinity; for (const q of R) { if (q[0] < rx0) rx0 = q[0]; if (q[0] > rx1) rx1 = q[0]; if (q[1] < ry0) ry0 = q[1]; if (q[1] > ry1) ry1 = q[1]; }
    const tryDeg = (deg) => {
      const t = deg * Math.PI / 180, c = Math.cos(t), sn = Math.sin(t); let H = hull.map((q) => [q[0] * c - q[1] * sn, q[0] * sn + q[1] * c]);
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; for (const q of H) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < y0) y0 = q[1]; if (q[1] > y1) y1 = q[1]; }
      H = H.map((q) => [q[0] - (x0 + x1) / 2, q[1] - (y0 + y1) / 2]); // 상자 가운데를 원점으로
      const score = (sx, sy, floor) => {
        let m = Infinity;
        for (const h of H) { const q = [h[0] + sx, h[1] + sy]; let d = Infinity; for (let i = 0; i < R.length; i++) { const v = segDist(q, R[i], R[(i + 1) % R.length]); if (v < d) d = v; } const sd = inside(q, R) ? d : -d; if (sd < m) { m = sd; if (m < floor) return m; } }
        if (m > 0) for (const v of R) { const q = [v[0] - sx, v[1] - sy]; if (inside(q, H)) { let d = Infinity; for (let i = 0; i < H.length; i++) { const w = segDist(q, H[i], H[(i + 1) % H.length]); if (w < d) d = w; } if (-d < m) m = -d; } } // 필지의 꼭짓점이 건물 안으로 파고든 경우
        return m;
      };
      const sc0 = score(C[0], C[1], -Infinity);
      const step = Math.max(0.75, Math.sqrt((rx1 - rx0) * (ry1 - ry0)) / 45);
      let best = sc0, bx = C[0], by = C[1], bd = 0;
      for (let y = ry0; y <= ry1; y += step) for (let x = rx0; x <= rx1; x += step) {
        const v = score(x, y, best - 0.3); if (v < best - 0.3) continue;
        const d = Math.hypot(x - C[0], y - C[1]);
        if (v > best + 0.3 || (v >= best - 0.3 && d < bd - 1e-9 && v >= best - 0.05) || (v > best && d <= bd + step)) { if (v > best || d < bd) { best = Math.max(best, v); bx = x; by = y; bd = d; } }
      }
      let cur = score(bx, by, -Infinity);
      for (let st = step / 4; st > 0.04; st /= 4) for (let it = 0; it < 12; it++) { let moved = false; for (const [dx, dy] of [[st, 0], [-st, 0], [0, st], [0, -st], [st, st], [st, -st], [-st, st], [-st, -st]]) { const v = score(bx + dx, by + dy, cur); if (v > cur + 1e-6) { cur = v; bx += dx; by += dy; moved = true; } } if (!moved) break; }
      if (sc0 >= cur - 0.3) return { deg, spot: [C[0], C[1]], score: sc0, mid: true };
      return { deg, spot: [Math.round(bx * 100) / 100, Math.round(by * 100) / 100], score: cur, mid: false };
    };
    let out;
    if (fixedDeg != null) out = Object.assign(tryDeg(fixedDeg), { free: false });
    else {
      const base = (((mainDir(R) - mainDir(hull) + 45) % 90) + 90) % 90 - 45;
      for (const k of [0, 1, -1, 2]) { const r = tryDeg(Math.round((base + 90 * k) * 10) / 10); if (!out || r.score > out.score + 0.25) out = r; }
      out.free = true;
    }
    if (spotMemo.size > 12) spotMemo.clear();
    spotMemo.set(key, out);
    return out;
  }

  function geometry(f, L, U, Z, tot) {
    const plan = f.plan;
    if (!plan || !plan.all || plan.all.length < 3) return { ok: false, why: 'noplan' };
    const pc = L.siteMode === 'map' && L.map && L.map.parcel && L.map.parcel.ring && L.map.parcel.ring.length >= 3 ? L.map.parcel : null;
    const northSet = L.north !== '' && L.north != null && isFinite(parseFloat(L.north));
    // 지도에서 고른 필지는 정북이 위다. 정북 방향을 넣지 않았고 파일에도 없으면 건물을 필지의 방향에 맞춰 놓는다(넣으면 그 값이 먼저)
    // 설계안을 만들 때 정한 자리(L.map.place: 필지 좌표의 건물 가운데와 방향)가 있으면 찾지 않고 그대로 놓는다
    const plc = pc && L.map.place && isFinite(+L.map.place.deg) && isFinite(+L.map.place.x) && isFinite(+L.map.place.y) && !northSet ? L.map.place : null;
    const fit = pc ? (plc ? { deg: +plc.deg, spot: [+plc.x, +plc.y], score: 0, mid: false, free: false, placed: true } : placeIn(plan.all, pc.ring, northSet ? parseFloat(L.north) : f.northModel ? f.northModel : null)) : null;
    const thAuto = fit && fit.free ? fit.deg : null;
    const th = (northSet ? parseFloat(L.north) : plc ? +plc.deg : thAuto != null ? thAuto : (f.northModel || 0)) * Math.PI / 180;
    const ct = Math.cos(th), st = Math.sin(th);
    const T = (p) => [p[0] * ct - p[1] * st, p[0] * st + p[1] * ct];
    const inv = (p) => { const e = p[0] * ct + p[1] * st, n = -p[0] * st + p[1] * ct; return [e, -n]; }; // → 모델 (x, z)
    const bld = plan.all.map(T);
    const floors = plan.floors.map((x) => ({ name: x.name, top: x.top, bot: x.bot, hull: x.hull.map(T), polys: (x.polys || [x.hull]).map((P) => P.map(T)), area: x.area, approx: !!x.approx }));
    // 판정에 쓰는 건물 윤곽: 모든 층의 실제 윤곽(같은 모양의 층은 한 번만)
    const bldPolys = [], seenP = {};
    for (const x of floors) for (const P of x.polys) { const k = P.length + '|' + P.slice(0, 6).map((p) => Math.round(p[0] * 10) + ',' + Math.round(p[1] * 10)).join(';') + '|' + Math.round(Math.abs(area2(P))); if (!seenP[k]) { seenP[k] = 1; bldPolys.push(P); } }
    const bldPts = []; for (const P of bldPolys) for (const p of P) bldPts.push(p);
    const approxPlan = floors.some((x) => x.approx);
    // 대지 다각형
    let poly = null, src = '';
    const raw = f.siteRaw;
    if (pc) {
      // 지도에서 고른 필지: 필지 좌표는 정북이 위인 실제 치수(m). 건물 외곽 상자의 가운데를 필지 안에서 찾은 자리(placeIn)에 놓고, 지도에서 건물을 옮긴 만큼(bx, by) 어긋나게 둔다
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const p of bld) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
      const C = fit.spot, cx = (x0 + x1) / 2 - C[0] - (num(L.map.bx) || 0), cy = (y0 + y1) / 2 - C[1] - (num(L.map.by) || 0);
      poly = pc.ring.map((p) => [cx + (+p[0] || 0), cy + (+p[1] || 0)]); src = 'map';
    } else if (L.siteMode !== 'rect' && raw && raw.poly && raw.poly.length >= 3) { poly = raw.poly.map(T); src = raw.src; }
    else if (num(L.rectW) && num(L.rectD)) {
      // 건물의 주 방향에 나란한 직사각형. 건물 외곽 상자의 가운데에 놓고, 넣은 거리가 있으면 그만큼 옮긴다.
      // 건물 외곽에서 가장 긴 변의 방향을 건물의 주 방향으로 본다
      let u = [1, 0], bl = 0;
      for (let i = 0; i < bld.length; i++) { const a = bld[i], b = bld[(i + 1) % bld.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > bl) { bl = l; u = [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; } }
      const v = [-u[1], u[0]];
      let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
      for (const p of bld) { const a = p[0] * u[0] + p[1] * u[1], b = p[0] * v[0] + p[1] * v[1]; if (a < u0) u0 = a; if (a > u1) u1 = a; if (b < v0) v0 = b; if (b > v1) v1 = b; }
      const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2, hw = num(L.rectW) / 2, hd = num(L.rectD) / 2;
      const P = (a, b) => [a * u[0] + b * v[0], a * u[1] + b * v[1]];
      poly = [P(cu - hw, cv - hd), P(cu + hw, cv - hd), P(cu + hw, cv + hd), P(cu - hw, cv + hd)];
      src = 'rect';
    }
    if (!poly) return { ok: false, why: raw ? 'rect' : 'nosite', bld, bldPolys, floors, th };
    if (area2(poly) > 0) poly = poly.slice().reverse();
    const n = poly.length;
    // 변: 바깥 법선의 방위, 번호는 북쪽 변부터 시계 방향
    const sig = n + '|' + Math.round(Math.abs(area2(poly))) + '|' + src;
    const sameSig = (a, b) => { if (a === b) return true; const x = String(a || '').split('|'), y = String(b || '').split('|'); return x.length === 3 && y.length === 3 && x[0] === y[0] && x[2] === y[2] && Math.abs(x[1] - y[1]) <= 1; };
    const saved = L.edges && sameSig(L.edges.sig, sig) ? L.edges.list || {} : {};
    let E = [];
    for (let i = 0; i < n; i++) {
      const a = poly[i], b = poly[(i + 1) % n], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1e-6;
      const ox = -dy / len, oy = dx / len, dir = dirOf(ox, oy);
      const sv = saved[i] || (src !== 'map' && L.edgeDir && L.edgeDir[dir]) || {}; // 지도에서 고른 필지에는 모델의 방위별 기본값을 쓰지 않는다(둘레를 읽어 채운다)
      E.push({ j: i, a, b, len, ox, oy, dir, bearing: (Math.atan2(ox, oy) * 180 / Math.PI + 360) % 360, t: EDGE_T[sv.t] ? sv.t : 'lot', w: num(sv.w) });
    }
    // 치수 입력: 넣은 거리만큼 대지를 옮겨 건물 위치를 맞춘다
    if (src === 'rect') {
      for (const [k, dirs] of [['offN', ['북', '북동', '북서']], ['offW', ['서', '남서', '북서']]]) {
        const want = num(L[k]);
        if (!want && L[k] !== 0 && L[k] !== '0') continue;
        const e = E.filter((x) => dirs.indexOf(x.dir) >= 0).sort((x, y) => dirs.indexOf(x.dir) - dirs.indexOf(y.dir))[0];
        if (!e) continue;
        let cur = Infinity; for (const p of bld) cur = Math.min(cur, (e.a[0] - p[0]) * e.ox + (e.a[1] - p[1]) * e.oy);
        const sh = want - cur;
        for (const p of poly) { p[0] += e.ox * sh; p[1] += e.oy * sh; }
      }
    }
    let s0 = 0; for (let i = 1; i < n; i++) if (Math.min(E[i].bearing, 360 - E[i].bearing) < Math.min(E[s0].bearing, 360 - E[s0].bearing) - 1e-6) s0 = i;
    E.forEach((e) => { e.no = ((e.j - s0 + n) % n) + 1; });
    // 건축 조례 별표에서 읽은 값이 있으면 법령 범위의 하한 대신 그 값을 쓴다(직접 넣은 값이 먼저)
    const RGo = OD && OD.get ? OD.get(L.ord) : null;
    const so = RGo && OD.setback ? OD.setback(RGo, { c: U.c, tot, zid: Z && Z.id, grp: Z && Z.grp, com: Z && Z.com, ind: Z && Z.ind, semiInd: Z && Z.semiInd, crowd: (U.multi && tot >= 5000) || f.nAbove >= 16 }) : null;
    const sf = setbackLaw(U, Z, tot), sbRoad = L.sbRoad !== '' && L.sbRoad != null && isFinite(parseFloat(L.sbRoad)) ? Math.max(0, parseFloat(L.sbRoad)) : null, sbLot = L.sbLot !== '' && L.sbLot != null && isFinite(parseFloat(L.sbLot)) ? Math.max(0, parseFloat(L.sbLot)) : null;
    let excl = 0;
    for (const e of E) {
      e.widen = e.t === 'road' && e.w > 0 && e.w < 4 ? (4 - e.w) / 2 : 0;
      excl += e.widen * e.len;
      const oRoad = so && so.road != null ? so.road : null, oLot = so && so.lot != null ? so.lot : null;
      e.sb = e.t === 'road' ? (sbRoad != null ? sbRoad : oRoad != null ? oRoad : sf.road) : (sbLot != null ? sbLot : oLot != null ? oLot : sf.lot);
      e.sbSrc = e.t === 'road' ? (sbRoad != null ? 'user' : oRoad != null ? 'ord' : 'law') : (sbLot != null ? 'user' : oLot != null ? 'ord' : 'law');
      // 조례에서 읽은 값도 확정 값으로 보되, 조건에 따라 달라지는 값이 함께 적힌 줄은 '확인 필요'로 둔다
      e.firm = e.sbSrc === 'user' || (e.sbSrc === 'ord' ? !so.alt : sf.firm);
      e.req = e.widen + e.sb;
      const dm = polysSegDist(bldPolys, e.a, e.b);
      e.dmin = dm; e.margin = dm - e.req;
    }
    // 도로 모퉁이(가각전제)
    const cuts = [];
    for (let i = 0; i < n; i++) {
      const e0 = E[(i + n - 1) % n], e1 = E[i];
      if (e0.t !== 'road' || e1.t !== 'road' || !e0.w || !e1.w) continue;
      const v0 = [e0.a[0] - e0.b[0], e0.a[1] - e0.b[1]], v1 = [e1.b[0] - e1.a[0], e1.b[1] - e1.a[1]];
      const deg = Math.acos(Math.max(-1, Math.min(1, (v0[0] * v1[0] + v0[1] * v1[1]) / (e0.len * e1.len)))) * 180 / Math.PI;
      const c = cornerCut(Math.max(4, e0.w), Math.max(4, e1.w), deg);
      if (!c || c >= e0.len || c >= e1.len) continue;
      const V = e1.a, p0 = [V[0] + v0[0] / e0.len * c, V[1] + v0[1] / e0.len * c], p1 = [V[0] + v1[0] / e1.len * c, V[1] + v1[1] / e1.len * c];
      const ar = 0.5 * c * c * Math.sin(deg * Math.PI / 180);
      const tri = [V, p0, p1];
      cuts.push({ v: V, p0, p1, c, deg, area: ar, tri, hit: bldPts.some((p) => inside(p, tri)) || polysSegDist(bldPolys, p0, p1) === 0, e0: e0.no, e1: e1.no });
      excl += ar;
    }
    const areaPoly = Math.abs(area2(poly)), areaIn = num(L.siteArea), areaBase = areaIn || areaPoly, areaEff = Math.max(0, areaBase - excl);
    const outPts = bldPts.filter((p) => !inside(p, poly) && E.every((e) => segDist(p, e.a, e.b) > 0.05)).length;
    // 높이 한계와 일조
    const caps = [];
    // 정북 인접 대지와 지표면 높이가 다르면 두 지표면의 평균 수평면에서 높이를 잰다(영 제119조①5호 나목)
    const sunDz = Math.max(-30, Math.min(30, (parseFloat(L.gNorth) || 0) / 2));
    // 가로구역 높이: 1층 전체가 필로티면 그 층고를 빼고, 대지가 전면도로보다 높으면 그 차의 1/2만큼 도로면을 올려 본다(영 제119조①5호)
    const LGg = f.legal || { pilH: 0 }, roadUp = Math.max(0, parseFloat(L.gRoad) || 0), hsAdj = (LGg.pilH || 0) - roadUp / 2;
    if (num(L.hStreet)) caps.push({ k: '가로구역별 최고높이' + (Math.abs(hsAdj) > 0.05 ? '(필로티 층고·도로 고저차를 반영해 ' + r1(num(L.hStreet) + hsAdj) + ' m로 봄)' : ''), h: num(L.hStreet) + hsAdj, law: BA + ' 제60조' });
    if (L.dzAlt && num(L.altH)) caps.push({ k: '고도지구', h: num(L.altH), law: LE + ' 제74조' });
    if (L.dup && num(L.dupH)) caps.push({ k: '지구단위계획', h: num(L.dupH), law: LU + ' 제52조' });
    if (L.dzAir && num(L.airH)) caps.push({ k: '비행안전·장애물 제한', h: num(L.airH), law: '공항시설법 제34조' });
    const Hcap = caps.length ? Math.min.apply(null, caps.map((c) => c.h)) : Infinity;
    const sunOn = !!(Z && Z.sun && L.northRes !== false);
    const bonus = (i) => { const e = E[i]; return e && (e.t === 'road' || e.t === 'open') ? (U.home ? e.w / 2 : e.w) : 0; };
    const sunReq = (h) => (h <= 10 ? 1.5 : h <= 17 ? 5 : h / 2);
    const sunMax = (d) => (d < 1.5 ? 0 : d < 5 ? 10 : Math.max(17, 2 * d));
    const northD = (p) => { const r = rayNorth(p, poly); return r.i < 0 ? 0 : r.d + bonus(r.i); };
    let sun = null;
    if (sunOn) {
      sun = { rows: [], worst: null };
      for (const x of floors) {
        let dm = Infinity; for (const P of x.polys) for (const p of samplePoly(P, 1)) dm = Math.min(dm, northD(p));
        const req = sunReq(Math.max(0, x.top - sunDz)), row = { name: x.name, top: x.top, bot: x.bot, d: dm, req, margin: dm - req };
        sun.rows.push(row);
        if (!sun.worst || row.margin < sun.worst.margin) sun.worst = row;
      }
      // 단면에 그릴 정북 경계의 종류(가장 북쪽 건물 점 기준)
      let top = bld[0]; for (const p of bld) if (p[1] > top[1]) top = p;
      const hit = rayNorth(top, poly);
      sun.edge = hit.i >= 0 ? E[hit.i] : null; sun.bonus = hit.i >= 0 ? bonus(hit.i) : 0; sun.half = !!U.home;
    }
    // 건축 가능 영역: 격자로 따진다(변마다 띄울 거리, 모퉁이 후퇴, 일조와 높이 한계)
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of poly) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
    const cs = Math.max(0.25, Math.min(2, Math.max(x1 - x0, y1 - y0) / 96)), nx = Math.max(1, Math.ceil((x1 - x0) / cs)), ny = Math.max(1, Math.ceil((y1 - y0) / cs));
    const gh = new Float32Array(nx * ny).fill(-1);
    let cells = 0;
    for (let iy = 0; iy < ny; iy++) for (let ix = 0; ix < nx; ix++) {
      const p = [x0 + (ix + 0.5) * cs, y0 + (iy + 0.5) * cs];
      if (!inside(p, poly)) continue;
      let ok = true;
      for (const e of E) if (segDist(p, e.a, e.b) < e.req) { ok = false; break; }
      if (ok) for (const c of cuts) if (inside(p, c.tri)) { ok = false; break; }
      if (!ok) continue;
      let h = Hcap;
      if (sunOn) h = Math.min(h, sunMax(northD(p)) + sunDz);
      if (h <= 0) continue;
      gh[iy * nx + ix] = isFinite(h) ? h : 1e6;
      cells++;
    }
    const lineP = offsetPoly(poly, E.map((e) => e.widen)), buildP = offsetPoly(poly, E.map((e) => e.req));
    return { ok: true, src, th, thAuto, spotMid: fit ? fit.mid : null, placed: !!(fit && fit.placed), poly, E, cuts, bld, bldPolys, approxPlan, floors, sig, areaPoly, areaIn, areaBase, areaEff, excl, outPts, caps, Hcap, sunOn, sun, sf, so, sbRoad, sbLot,
      grid: { x0, y0, cs, nx, ny, h: gh }, buildArea: cells * cs * cs, lineP, buildP, inv, raw: raw || null, sunReq };
  }

  // 법령이 허용하는 최대 규모
  function capacity(f, g, lim, Z) {
    if (!lim) return null;
    const A = g.ok ? g.areaEff : g.areaIn || 0;
    if (!A) return null;
    const fh = f.fhTyp > 2 ? f.fhTyp : 4;
    const fpLaw = A * lim.bcr / 100, fp = g.ok ? Math.min(fpLaw, g.buildArea) : fpLaw, gfaFar = A * lim.far / 100;
    const c = { A, fh, fpLaw, fp, gfaFar, gfa: gfaFar, floors: Math.max(1, Math.ceil(gfaFar / Math.max(fp, 1))), bind: 'far', Hcap: g.ok ? g.Hcap : Infinity, byBuildable: g.ok && g.buildArea < fpLaw - 0.5, steps: [] };
    const kCap = Z && Z.cap ? Z.cap : Infinity;
    if (g.ok && (g.sunOn || isFinite(g.Hcap) || isFinite(kCap))) {
      const G = g.grid, a2 = G.cs * G.cs;
      let sum = 0, k = 0, hit = false;
      for (k = 1; k <= 150; k++) {
        if (k > kCap) break;
        let cnt = 0; const need = k * fh;
        for (let i = 0; i < G.h.length; i++) if (G.h[i] >= need - 1e-6) cnt++;
        const ak = cnt * a2;
        if (ak < 30) break;
        const add = Math.min(fp, ak);
        sum += add; c.steps.push({ k, area: add });
        if (sum >= gfaFar) { hit = true; break; }
      }
      if (hit) { c.floors = k; c.gfa = gfaFar; }
      else { c.floors = c.steps.length; c.gfa = sum; c.bind = c.steps.length >= kCap ? 'floors' : g.sunOn && (!isFinite(g.Hcap) || c.steps.length * fh < g.Hcap - fh) ? 'sun' : 'height'; }
    } else if (isFinite(kCap) && c.floors > kCap) { c.floors = kCap; c.gfa = Math.min(gfaFar, fp * kCap); c.bind = c.gfa < gfaFar ? 'floors' : 'far'; }
    c.use = { fp: f.fpA / Math.max(c.fp, 1), gfa: f.gfaA / Math.max(c.gfa, 1), h: isFinite(c.Hcap) ? f.H / c.Hcap : null };
    return c;
  }

  const DZ = [
    ['dzFire', '방화지구'], ['dzAlt', '고도지구'], ['dzView', '경관지구'], ['dzPrevent', '방재지구'], ['dzProtect', '보호지구'], ['dzRestrict', '특정용도제한지구'],
    ['dzHeritage', '역사문화환경 보존지역'], ['dzAir', '비행안전구역·장애물 제한표면'], ['dzGb', '개발제한구역']
  ];
  const DEFAULTS = { map: null, siteMode: 'auto', rectW: '', rectD: '', offN: '', offW: '', north: '', edges: null, edgeDir: null, sbRoad: '', sbLot: '', hStreet: '', altH: '', airH: '', dzEdu: '',
    dzFire: false, dzAlt: false, dzView: false, dzPrevent: false, dzProtect: false, dzRestrict: false, dzHeritage: false, dzAir: false, dzGb: false, dzStreet: false, man: null, src: null };

  function analyze(f, s, d, use, sys) {
    f = LW.legal(f, s);   // 옥탑·필로티·평균 지표면을 반영한 법규용 높이·층수·면적
    const LG = f.legal;
    const L = Object.assign({}, LW.DEFAULTS, DEFAULTS, s.law || {}), Z = LW.zoneOf(L.zone), U = LD.USE[use.id] || LD.USE.office;
    const tot = f.gfaA + f.gfaB, H = f.H;
    const g = geometry(f, L, U, Z, tot);
    if (!g.ok) g.areaIn = num(L.siteArea);
    // 도로 조건을 변 설정에서 끌어낸다
    const needW = tot >= (U.c === 'factory' ? 3000 : 2000) ? 6 : 4;
    let roadW = '', front = '';
    if (g.ok) {
      const roads = g.E.filter((e) => e.t === 'road' && e.w > 0);
      if (roads.length) {
        const okR = roads.filter((e) => e.w >= needW);
        roadW = Math.max.apply(null, roads.map((e) => e.w));
        front = (okR.length ? okR : roads.filter((e) => e.w === roadW)).reduce((a, e) => a + e.len, 0);
      }
    }
    const area = g.ok ? g.areaEff : num(L.siteArea);
    const s2 = Object.assign({}, s, { law: Object.assign({}, L, { siteArea: area || '', roadW, frontage: front, northDist: '' }) });
    const lw = LW.check(f, s2, d, use, sys), lim = lw.lim;
    const cap = capacity(f, g, lim, Z);
    const keep = { permit: 'zone', floorcap: 'zone', bcr: 'zone', far: 'zone', dup: 'zone', road: 'line', setback: 'line', sun: 'height', daylight: 'height', land: 'duty', open: 'duty', park: 'duty' };
    const items = [];
    for (const it of lw.items) if (keep[it.id]) { if (g.ok && (it.id === 'setback' || (it.id === 'sun' && g.sunOn))) continue; items.push(Object.assign({}, it, { grp: keep[it.id] })); }
    const add = (o) => { items.push(o); return o; };

    // ── 건축선과 건축 가능 영역 ──
    if (g.ok) {
      const E = g.E.slice().sort((a, b) => a.no - b.no), roads = E.filter((e) => e.t === 'road');
      const tag = (e) => e.no + '번(' + e.dir + ')';
      if (g.outPts) add({ id: 'inside', grp: 'line', title: '건물이 대지 안에 있는가', status: 'bad', value: '대지 경계를 벗어남', why: '건물 외곽의 꼭짓점 ' + g.outPts + '곳이 대지 경계 밖에 있습니다. 대지 경계를 잘못 읽었거나 건물 위치가 어긋나 있을 수 있습니다.', fix: '모델의 대지 경계와 건물 위치를 확인하세요. 대지를 다시 그리기 어렵다면 대지 경계를 치수 입력으로 바꿀 수 있습니다.', law: [BA + ' 제2조①1호'] });
      // 건축선
      {
        const law = [BA + ' 제46조·제47조', BE + ' 제31조·제119조①1호'];
        if (!roads.length) add({ id: 'bline', grp: 'line', title: '건축선', status: 'info', value: '도로에 접한 변을 지정하세요', why: '아래 표에서 도로에 접한 변을 고르고 도로 너비를 넣으면 건축선과 접도 조건을 판정합니다. 건축선은 원칙적으로 대지와 도로의 경계선입니다.', law });
        else {
          const wid = roads.filter((e) => e.widen > 0), over = roads.filter((e) => e.dmin < e.widen - 0.05), cutHit = g.cuts.filter((c) => c.hit);
          let why = '건축선은 대지와 도로의 경계선입니다. 건물과 담장은 이 선의 수직면을 넘을 수 없습니다(지하는 예외).';
          if (wid.length) why += ' ' + wid.map((e) => tag(e) + ' 변의 도로는 너비 ' + r1(e.w) + ' m로 4 m에 못 미쳐 도로 중심선에서 2 m, 곧 경계에서 ' + r1(e.widen) + ' m 물러난 선이 건축선입니다').join('. ') + '.';
          if (g.cuts.length) why += ' ' + g.cuts.map((c) => c.e0 + '번·' + c.e1 + '번 변이 만나는 모퉁이는 너비 8 m 미만 도로가 ' + Math.round(c.deg) + '°로 만나므로 교차점에서 ' + c.c + ' m씩 물러난 두 점을 이은 선이 건축선입니다').join('. ') + '.';
          if (g.excl > 0.05) why += ' 건축선과 도로 사이의 ' + r1(g.excl) + '㎡는 대지면적에서 빠지므로, 건폐율·용적률은 ' + n0(g.areaBase) + '㎡가 아니라 ' + n0(g.areaEff) + '㎡로 계산했습니다.';
          if (!wid.length && !g.cuts.length) why += ' 접한 도로가 모두 4 m 이상이고 모퉁이 후퇴 대상도 아니어서 물러날 부분이 없습니다.';
          if (over.length) why += ' ' + over.map((e) => tag(e) + ' 변에서 건물이 건축선을 ' + r1(e.widen - e.dmin) + ' m 넘습니다').join('. ') + '.';
          if (cutHit.length) why += ' 건물이 모퉁이 후퇴 부분에 걸칩니다.';
          why += ' 지자체가 건축선을 따로 지정한 곳(도시지역에서 4 m 이하)인지는 토지이용계획에서 확인하세요.';
          add({ id: 'bline', grp: 'line', title: '건축선', status: over.length || cutHit.length ? 'bad' : 'ok', value: g.excl > 0.05 ? '후퇴 ' + r1(g.excl) + '㎡ · 대지면적에서 제외' : '후퇴 없음', why, fix: over.length || cutHit.length ? '건물과 담장을 건축선 안쪽으로 옮기세요.' : '', law });
        }
      }
      // 대지 안의 공지
      {
        const bad = E.filter((e) => e.margin < -0.05), firm = bad.filter((e) => e.firm);
        const set = g.sbRoad != null || g.sbLot != null;
        let why = g.sf.t + ' 범위에서 건축 조례가 정한 거리만큼 띄어야 합니다.';
        const ordUsed = !!g.so && E.some((e) => e.sbSrc === 'ord'), lawUsed = E.some((e) => e.sbSrc === 'law');
        const lowTxt = g.sf.firm ? '법령 범위의 하한으로 비교했습니다. 실제 조례 값은 이보다 클 수 있습니다.' : '건축선에서는 띄울 거리 없이, 인접 대지경계선에서는 민법이 정한 0.5 m로 비교했습니다.';
        if (g.so && (ordUsed || !set)) why += ' ' + OD.setbackText(g.so);
        if (set) why += ' 넣은 조례 값(건축선에서 ' + (g.sbRoad != null ? r1(g.sbRoad) + ' m' : '미입력') + ', 인접 대지경계선에서 ' + (g.sbLot != null ? r1(g.sbLot) + ' m' : '미입력') + ')' + (ordUsed ? '이 있는 쪽은 넣은 값으로' : '으로') + ' 비교했습니다.';
        else if (!g.so) why += ' 조례 값을 넣지 않아 ' + lowTxt;
        else if (lawUsed) why += ' 조례 표에서 값을 얻지 못한 쪽은 ' + lowTxt;
        why += ' 건물에서 가장 가까운 거리는 ' + E.map((e) => tag(e) + ' ' + r1(e.dmin) + ' m').join(', ') + '입니다.';
        if (bad.length) why += ' ' + bad.map((e) => tag(e) + ' 변이 ' + r1(-e.margin) + ' m 모자랍니다').join('. ') + '.';
        if (Z && Z.com) why += ' 상업지역에서는 맞벽 건축으로 경계에 붙여 지을 수 있는 경우가 있습니다.';
        add({ id: 'setback', grp: 'line', title: '대지 안의 공지(경계에서 띄울 거리)', status: firm.length ? 'bad' : bad.length ? 'warn' : 'ok', value: bad.length ? bad.length + '개 변에서 부족' : '모든 변에서 확보', why, fix: bad.length ? '부족한 변 쪽으로 건물을 물리거나 평면을 줄이세요. ' + (ordUsed ? '조례 별표 원문과 값이 다르면 위 입력란에 직접 넣으세요.' : '정확한 거리는 지자체 건축 조례의 별표를 확인해 위 입력란에 넣으세요.') : '', law: [BA + ' 제58조·제59조', BE + ' 제80조의2·별표 2', '민법 제242조'].concat(g.so ? [g.so.o + '(시행 ' + g.so.e + ')'] : []) });
      }
      // 건축 가능 영역
      if (cap) add({ id: 'buildable', grp: 'line', title: '건축 가능 영역', status: f.fpA > g.buildArea + 1 ? 'warn' : 'info', value: n0(g.buildArea) + '㎡ · 대지의 ' + Math.round(g.buildArea / Math.max(g.areaPoly, 1) * 100) + '%', why: '건축선과 경계에서 띄울 거리를 뺀, 건물을 놓을 수 있는 땅은 약 ' + n0(g.buildArea) + '㎡입니다. 건폐율로 지을 수 있는 건축면적은 ' + n0(cap.fpLaw) + '㎡이므로 ' + (cap.byBuildable ? '띄울 거리 때문에 건폐율을 다 채우지 못합니다.' : '건폐율 한도가 먼저 걸립니다.') + ' 배치도의 점선 안쪽이 이 영역입니다.' + (g.sunOn ? ' 일조 제한 때문에 정북 경계에서 1.5 m 안쪽은 아무 것도 지을 수 없어 이 영역에서 뺐습니다.' : ''), law: [BA + ' 제46조·제58조' + (g.sunOn ? '·제61조' : '')] });
    } else if (g.why === 'nosite' || g.why === 'rect') {
      add({ id: 'nosite', grp: 'line', title: '대지 경계', status: 'info', value: '대지 경계가 없습니다', why: '모델 파일에서 대지 경계를 찾지 못했습니다. 모델에 대지를 함께 그려 오면(IFC는 대지 요소, 그 밖의 파일은 이름에 "대지"나 "site"가 들어간 레이어의 닫힌 선이나 면) 건축선, 띄울 거리, 일조 사선을 건물 위치와 맞춰 판정합니다. 그 전에는 대지의 가로·세로 치수를 넣어 직사각형 대지로 검토할 수 있습니다.', law: [BE + ' 제119조①1호'] });
    }

    // ── 높이 ──
    if (g.ok && g.sunOn && g.sun.worst) {
      const w = g.sun.worst, bad = g.sun.rows.filter((r) => r.margin < -0.05);
      let why = '전용·일반주거지역에서는 건축물의 각 부분을 정북 방향의 인접 대지경계선에서 높이 10 m 이하 부분은 1.5 m, 10 m 초과 17 m 이하 부분은 5 m, 17 m를 넘는 부분은 그 높이의 절반 이상 띄어야 합니다(2026년 11월 12일 이후 허가 신청분부터). 층마다 윗면 높이와 정북 방향 거리를 재어 비교했습니다.';
      if (g.sun.edge && g.sun.bonus) why += ' 정북 쪽이 ' + EDGE_T[g.sun.edge.t] + '(너비 ' + r1(g.sun.edge.w) + ' m)이어서 ' + (U.home ? '그 중심선' : '그 반대편 경계선') + '을 인접 대지경계선으로 보았습니다.';
      why += ' 가장 불리한 곳은 ' + w.name + '(윗면 높이 ' + r1(w.top) + ' m)로, 필요한 거리 ' + r1(w.req) + ' m에 실제 ' + r1(w.d) + ' m입니다.';
      if (bad.length) why += ' 기준에 못 미치는 층: ' + bad.map((r) => r.name + '(' + r1(-r.margin) + ' m 부족)').join(', ') + '.';
      const calc = g.sun.rows.slice().reverse().map((r) => ({ k: r.name + ' · 윗면 ' + r1(r.top) + ' m', f: '필요 ' + r1(r.req) + ' m', v: '실제 ' + r1(r.d) + ' m' + (r.margin < -0.05 ? ' — ' + r1(-r.margin) + ' m 부족' : ''), ref: BA + ' 제61조①' }));
      add({ id: 'sun', grp: 'height', title: '일조 높이 제한(정북 방향)', status: bad.length ? 'bad' : 'ok', value: bad.length ? bad.length + '개 층이 사선을 넘음' : '모든 층이 사선 안', why, fix: bad.length ? '사선을 넘는 층을 정북 쪽에서 물려 계단식으로 만들거나, 건물을 남쪽으로 옮기세요.' : '', law: [BA + ' 제61조①', BE + ' 제86조②⑥·제119조①5호'].concat(L.ord === 'seoul' ? ['서울특별시 건축 조례 제35조'] : []), calc, calcTitle: '층별 정북 거리 보기' });
    }
    {
      // 높이·층수·면적을 법규 기준으로 바꾼 내역을 보여 준다
      const ap = [], laws = [];
      if (LG.pent) { ap.push('맨 위 ' + LG.pent.floors + '개 층(' + LG.pent.name + ', 윤곽 약 ' + n0(LG.pent.foot) + '㎡)은 수평투영면적이 건축면적의 1/8 이하여서 옥탑(계단탑·승강기탑)으로 보았습니다. 층수와 바닥면적에서 빼고, 높이는 12 m를 넘는 부분만 넣었습니다. 그래서 층수는 ' + LG.nRaw + '층이 아니라 ' + f.nAbove + '층, 높이는 ' + r1(LG.Hraw) + ' m가 아니라 ' + r1(LG.Hraw - Math.min(12, LG.pent.h)) + ' m로 셉니다. 사람이 머무는 방이라면 옥탑이 아니므로 대지 조건에서 "맨 위 작은 층을 옥탑으로 보지 않음"을 켜세요'); laws.push(BE + ' 제119조①5호 다목·9호'); }
      if (LG.pil) { ap.push('1층이 필로티여서' + (LG.pilAuto ? '(모델에서 읽음)' : '') + ' 1층 바닥면적의 85%인 ' + n0(LG.pilArea) + '㎡를 주차·통행에 쓰는 부분으로 보고 용적률 계산에서 뺐습니다(85%는 계단실·승강기실을 뺀 가정값). 가로구역 높이 제한과 공동주택 채광 거리를 볼 때는 필로티 층고 ' + r1(LG.pilH) + ' m를 뺍니다. 정북 일조에는 이 특례가 없습니다'); laws.push(BE + ' 제119조①3호 다목·5호'); }
      if (LG.gAvg) { ap.push('지표면에 고저차가 있어 가중평균한 지표면을 1층 바닥보다 ' + r1(Math.abs(LG.gAvg)) + ' m ' + (LG.gAvg > 0 ? '높게' : '낮게') + ' 잡았습니다' + (LG.gAuto ? '(모델의 대지 면에서 읽은 평균)' : '(넣은 값)') + '. 높이는 이 면에서 잽니다' + (f.siteZ && f.siteZ.diff > 3 ? '. 고저차가 ' + r1(f.siteZ.diff) + ' m로 3 m를 넘으면 법은 3 m 구간마다 지표면을 따로 정하는데, 여기서는 전체를 하나의 평균으로 보았습니다(가정)' : '')); laws.push(BE + ' 제119조②'); }
      const gN = parseFloat(L.gNorth) || 0, gR = Math.max(0, parseFloat(L.gRoad) || 0);
      if (gN) { ap.push('정북 쪽 인접 대지의 지표면이 ' + r1(Math.abs(gN)) + ' m ' + (gN > 0 ? '높아서' : '낮아서') + ', 일조 높이는 두 지표면의 평균 수평면(' + (gN > 0 ? '+' : '−') + r1(Math.abs(gN) / 2) + ' m)에서 쟀습니다'); laws.push(BE + ' 제119조①5호 나목'); }
      if (gR) { ap.push('대지가 전면도로보다 ' + r1(gR) + ' m 높아서, 가로구역 높이를 볼 때 도로면이 ' + r1(gR / 2) + ' m 올라온 것으로 보았습니다'); laws.push(BE + ' 제119조①5호 가목'); }
      add({ id: 'legalh', grp: 'height', title: '높이·층수·면적을 세는 방법', status: 'info', value: ap.length ? '반영 ' + ap.length + '건 · 높이 ' + r1(H) + ' m · ' + f.nAbove + '층' : '높이 ' + r1(H) + ' m · ' + f.nAbove + '층', why: ap.length ? ap.join('. ') + '.' : '옥탑(건축면적의 1/8 이하인 맨 위층), 1층 필로티, 지표면 고저차가 있으면 법규에서 세는 높이·층수·면적이 달라집니다. 이 계획안에서는 해당하는 것을 찾지 못해 모델의 값을 그대로 썼습니다. 대지에 고저차가 있으면 대지 조건에서 평균 지표면 높이를 넣으세요.', law: laws.length ? laws : [BE + ' 제119조'] });
    }
    if (lim && lim.mix) {
      const m = lim.mix, sm = m.small;
      add({ id: 'zone2', grp: 'zone', title: '두 용도지역에 걸친 대지', status: m.major ? 'warn' : sm ? 'info' : 'warn', value: '건폐율 ' + lim.bcr + '% · 용적률 ' + lim.far + '% (가중평균)',
        why: '대지가 ' + Z.name + ' ' + n0(m.a1) + '㎡와 ' + m.z2.name + ' ' + n0(m.a2) + '㎡에 걸칩니다. 건폐율은 (' + n0(m.a1) + ' × ' + m.b1 + ' + ' + n0(m.a2) + ' × ' + m.b2 + ') ÷ ' + n0(m.a1 + m.a2) + ' = ' + lim.bcr + '%, 용적률은 같은 방법으로 ' + lim.far + '%입니다. ' + (sm ? '작은 쪽이 330㎡ 이하이므로 대지 전체에 이 가중평균 값을 쓰고, 그 밖의 건축 제한(지을 수 있는 용도, 층수, 일조 등)은 넓은 쪽인 ' + (m.major ? m.z2.name : Z.name) + '의 규정을 따릅니다.' : '작은 쪽이 330㎡를 넘으므로 원칙은 부분마다 그 용도지역의 건폐율·용적률·용도 제한을 따로 지키는 것입니다. 전체 합계로는 위 가중평균과 같지만, 건물이 어느 쪽에 얼마나 놓이는지에 따라 한쪽에서 넘을 수 있어 따로 확인해야 합니다.') + (m.major ? ' 둘째 용도지역이 더 넓습니다. 위 "용도지역"에 넓은 쪽을 고르고 좁은 쪽을 둘째로 넣어야 용도·층수·일조 판정이 맞습니다.' : '') + ' 도로변에 띠 모양으로 지정된 상업지역에 걸친 대지는 기준이 660㎡입니다. 고도지구에 걸치면 전체에 고도지구 규정을, 녹지지역에 걸치면 부분마다 따로 적용합니다.',
        fix: m.major ? '용도지역과 둘째 용도지역을 서로 바꿔 넣으세요.' : sm ? '' : '배치도에서 용도지역 경계선을 긋고, 건물이 각 부분에 놓인 면적으로 건폐율·용적률을 따로 계산해 보세요.', law: [LU + ' 제84조', LE + ' 제94조'] });
    }
    {
      const caps = g.ok ? g.caps : [], law = [BA + ' 제60조', BE + ' 제119조①5호'];
      const over = caps.filter((c) => H > c.h + 0.05);
      if (caps.length) add({ id: 'hcap', grp: 'height', title: '최고높이 제한', status: over.length ? 'bad' : 'ok', value: '높이 ' + r1(H) + ' m / 한도 ' + r1(Math.min.apply(null, caps.map((c) => c.h))) + ' m', why: '넣은 높이 한도는 ' + caps.map((c) => c.k + ' ' + r1(c.h) + ' m').join(', ') + '입니다. 이 계획안의 높이는 ' + r1(H) + ' m입니다.' + (over.length ? ' ' + over.map((c) => c.k).join(', ') + ' 한도를 넘습니다.' : '') + ' 옥탑·계단탑은 수평투영면적이 건축면적의 1/8 이하이면 12 m까지 높이에서 빼고, 가로구역별 높이는 전면도로 중심선의 높이에서 잽니다.', fix: over.length ? '층수나 층고를 줄여 높이를 한도 아래로 낮추세요.' : '', law: law.concat(caps.map((c) => c.law)) });
      else add({ id: 'hcap', grp: 'height', title: '최고높이 제한', status: 'info', value: '지정 여부 확인', why: '허가권자가 가로구역(도로로 둘러싸인 블록) 단위로 건축물의 최고높이를 지정한 곳이 있고, 고도지구나 지구단위계획으로 높이를 묶은 곳도 있습니다. 대지가 해당하면 그 높이를 위 입력란에 넣으세요. 지정이 없으면 높이는 용적률과 일조 제한으로 정해집니다.', law });
    }

    // ── 지역·지구 추가 규제 ──
    {
      const mat = sys.mat, any = DZ.some((x) => L[x[0]]) || L.dzEdu || (L.dzStreet && !num(L.hStreet));
      if (L.dzFire) add({ id: 'dzFire', grp: 'dist', title: '방화지구', status: mat === 'timber' ? 'bad' : mat === 'steel' ? 'warn' : 'ok', value: '주요구조부·지붕·외벽 내화구조', why: '방화지구 안에서는 건축물의 주요구조부와 지붕, 외벽을 내화구조로 해야 합니다. 지붕 위에 올리는 공작물과 높이 3 m 이상 공작물은 주요부를 불연재료로 합니다.' + (mat === 'timber' ? ' 목구조는 내화 성능을 인정받은 부재가 아니면 지을 수 없습니다.' : mat === 'steel' ? ' 철골은 내화 피복이 필요하고, 외벽도 내화구조여야 하므로 커튼월 뒤에 내화 성능을 갖춘 층간 구획이 필요합니다.' : ' 철근콘크리트 구조는 내화구조 요건을 만족합니다. 외벽이 커튼월이면 외벽의 내화 성능을 따로 확인하세요.'), fix: mat === 'timber' ? '구조 형식을 바꾸거나, 인정받은 내화 목구조를 전제로 하세요.' : '', law: [BA + ' 제51조', BE + ' 제58조', LU + ' 제37조①3호'] });
      if (L.dzAlt) { const h = num(L.altH), over = h && H > h + 0.05; add({ id: 'dzAlt', grp: 'dist', title: '고도지구', status: !h ? 'warn' : over ? 'bad' : 'ok', value: h ? '높이 ' + r1(H) + ' m / 최고 ' + r1(h) + ' m' : '최고높이를 넣으세요', why: '고도지구에서는 도시·군관리계획으로 정한 높이를 넘는 건축물을 지을 수 없습니다.' + (h ? ' 이 계획안은 ' + r1(H) + ' m입니다.' : ' 해당 고도지구의 결정 고시에서 최고높이를 찾아 넣으세요.') + ' 건축물이 고도지구에 걸치기만 해도 대지 전체에 고도지구 규정이 적용됩니다.', fix: over ? '높이를 ' + r1(h) + ' m 이하로 낮추세요.' : '', law: [LE + ' 제74조', LU + ' 제37조①2호·제84조①'] }); }
      if (L.dzView) add({ id: 'dzView', grp: 'dist', title: '경관지구', status: 'warn', value: '조례의 건폐율·높이·형태 제한', why: '경관지구에서는 도시계획 조례가 건폐율, 용적률, 높이, 건축물의 최대 너비, 색채, 조경을 따로 정하고, 경관을 해친다고 정한 건축물은 지을 수 없습니다. 자연경관·시가지경관·특화경관지구 가운데 어느 것인지에 따라 기준이 다릅니다.', fix: '해당 조례의 건폐율·용적률은 위의 "조례 값 직접 입력"에, 높이는 최고높이 칸에 넣어 다시 판정하세요.', law: [LE + ' 제31조②·제72조'] });
      if (L.dzPrevent) add({ id: 'dzPrevent', grp: 'dist', title: '방재지구', status: 'warn', value: '조례가 금지한 건축물 확인', why: '방재지구에서는 풍수해, 산사태, 지반 붕괴 같은 재해 예방에 장애가 된다고 조례가 정한 건축물을 지을 수 없습니다. 침수 우려 지역이면 지하층 용도와 1층 바닥 높이에 조건이 붙을 수 있습니다.', fix: '', law: [LE + ' 제75조'] });
      if (L.dzProtect) add({ id: 'dzProtect', grp: 'dist', title: '보호지구', status: 'warn', value: '조례가 허용한 건축물만 가능', why: '보호지구(역사문화환경·중요시설물·생태계)에서는 지구의 목적을 해치지 않는다고 조례가 정한 건축물만 지을 수 있습니다. 그 밖의 건축물은 도시계획위원회 심의를 거쳐야 합니다.', fix: '', law: [LE + ' 제31조②·제76조'] });
      if (L.dzRestrict) add({ id: 'dzRestrict', grp: 'dist', title: '특정용도제한지구', status: U.c === 'hotel' || U.ind ? 'warn' : 'info', value: '조례가 금지한 시설 확인', why: '특정용도제한지구에서는 주거 기능과 교육 환경을 해치거나 청소년에게 해롭다고 조례가 정한 건축물을 지을 수 없습니다. 숙박·위락시설과 오염물질 배출시설이 주로 대상입니다.', fix: '', law: [LE + ' 제80조'] });
      if (L.dzEdu) {
        const abs = L.dzEdu === 'abs', hotel = U.c === 'hotel';
        let status = 'ok', why = '학교 경계에서 직선거리 200 m 안은 교육환경보호구역입니다(출입문에서 50 m 안은 절대보호구역, 나머지는 상대보호구역). 이 구역에서는 숙박업, 유흥·단란주점, 게임제공업, 노래연습장 같은 시설과 배출허용기준을 넘는 대기·수질·소음 배출시설을 둘 수 없습니다.';
        if (hotel) { status = abs ? 'bad' : 'warn'; why += abs ? ' 절대보호구역에서는 숙박시설을 지을 수 없습니다.' : ' 상대보호구역의 숙박시설은 교육환경보호위원회 심의에서 학습과 교육환경에 나쁜 영향이 없다고 인정받아야 합니다.'; }
        else if (U.ind) { status = 'warn'; why += ' 공장은 배출허용기준을 넘는 배출시설이 없어야 합니다.'; }
        else if (U.c === 'retail' || U.c === 'office') { status = 'info'; why += ' 건물 자체는 금지 시설이 아니지만, 임대할 업종에 제한이 따릅니다.'; }
        else why += ' 이 계획안의 용도는 금지 시설에 해당하지 않습니다.';
        add({ id: 'dzEdu', grp: 'dist', title: '교육환경보호구역(' + (abs ? '절대' : '상대') + ')', status, value: hotel ? (abs ? '숙박시설 금지' : '심의 대상') : '용도상 해당 없음', why, fix: hotel && abs ? '대지나 용도를 바꿔야 합니다.' : '', law: ['교육환경 보호에 관한 법률 제8조·제9조'] });
      }
      if (L.dzStreet && !num(L.hStreet)) add({ id: 'dzStreet', grp: 'dist', title: '가로구역별 최고높이 제한지역', status: 'warn', value: '지정됨 · 높이는 고시 확인', why: '토지이용계획에 이 필지가 가로구역별 최고높이 제한지역으로 나옵니다. 허가권자가 가로구역을 단위로 건축물의 높이를 지정·공고한 곳이라, 그 높이를 넘겨 지을 수 없습니다. 높이 값은 시·군·구의 고시와 도면에만 있고 이 도구가 읽는 자료에는 없습니다. 지금은 이 제한을 뺀 나머지 높이 한도로만 계산했습니다.', fix: '시·군·구 건축과나 도시계획 포털에서 이 가로구역의 최고높이(기준높이·최고높이)를 확인해 대지 조건의 "가로구역별 최고높이"에 넣으면 최대 규모와 높이 판정에 반영됩니다.', law: ['건축법 제60조'] });
      if (L.dzHeritage) add({ id: 'dzHeritage', grp: 'dist', title: '역사문화환경 보존지역', status: 'warn', value: '허가 전 영향 검토', why: '지정문화유산의 외곽 경계에서 500 m 안(조례로 정한 범위)에서는 건축 허가 전에 그 문화유산에 미치는 영향을 검토받습니다. 문화유산마다 고시된 행위기준(구역별 최고높이, 지붕 형태 등) 안이면 검토를 생략합니다.', fix: '해당 문화유산의 허용기준 고시에서 대지가 속한 구역의 높이 한도를 찾아 최고높이 칸에 넣으세요.', law: ['문화유산의 보존 및 활용에 관한 법률 제13조'] });
      if (L.dzAir) { const h = num(L.airH), over = h && H > h + 0.05; add({ id: 'dzAir', grp: 'dist', title: '비행안전구역·장애물 제한표면', status: !h ? 'warn' : over ? 'bad' : 'ok', value: h ? '높이 ' + r1(H) + ' m / 한도 ' + r1(h) + ' m' : '제한 높이를 넣으세요', why: '공항 주변의 장애물 제한표면이나 군 비행장의 비행안전구역에서는 그 표면 높이 이상의 건축물을 지을 수 없습니다. 제한 높이는 활주로에서의 거리와 대지의 표고에 따라 정해지므로 관할 기관에 확인해야 합니다.', fix: over ? '높이를 제한 아래로 낮추세요.' : '', law: ['공항시설법 제34조', '군사기지 및 군사시설 보호법 제10조'] }); }
      if (L.dzGb) add({ id: 'dzGb', grp: 'dist', title: '개발제한구역', status: 'bad', value: '원칙적으로 건축 불가', why: '개발제한구역에서는 건축물의 건축과 용도 변경, 토지의 형질 변경을 할 수 없습니다. 공원, 실외 체육시설, 주민 공동시설처럼 법이 열거한 시설만 허가를 받아 지을 수 있습니다.', fix: '이 용도와 규모의 건축물은 개발제한구역 밖의 대지에서 계획해야 합니다.', law: ['개발제한구역의 지정 및 관리에 관한 특별조치법 제12조'] });
      const luRead = !!(L.map && L.map.lu && L.map.lu.use);
      if (!any) add({ id: 'dzNone', grp: 'dist', title: '지역·지구 지정 여부', status: 'info', value: luRead ? '판정에 쓰는 지구 없음' : '해당하는 것을 고르세요', why: '용도지역과 별개로 대지에 겹쳐 지정되는 규제가 있습니다. 토지이음의 토지이용계획확인서에 방화지구, 고도지구, 경관지구, 교육환경보호구역, 역사문화환경 보존지역, 비행안전구역, 개발제한구역 같은 이름이 보이면 위에서 골라 주세요. 고르면 계획안과 맞춰 판정합니다.', law: [LU + ' 제37조', LE + ' 제72조~제82조'] });
      // 과밀부담금(서울)
      const main = U.c === 'office' || U.c === 'research' ? 25000 : U.c === 'retail' ? 15000 : 0;
      if (L.ord === 'seoul' && main && tot >= main) add({ id: 'crowd', grp: 'dist', title: '과밀부담금(서울)', status: 'warn', value: '부과 대상 · 건축비의 10%', why: '서울특별시에서 연면적 ' + n0(main) + '㎡ 이상인 ' + (U.c === 'retail' ? '판매용' : '업무용') + ' 건축물을 지으면 과밀부담금을 냅니다. 표준건축비로 계산한 건축비의 10%이고, 주차장 면적과 기초공제 면적(' + n0(main) + '㎡)은 빼고 계산합니다. 공사비 탭의 금액에는 들어 있지 않습니다.', fix: '', law: ['수도권정비계획법 제12조·제14조', '수도권정비계획법 시행령 제3조·제16조·제17조'] });
    }

    const verdictOf = (list, ready, idle) => {
      const bad = list.filter((x) => x.status === 'bad').length, warn = list.filter((x) => x.status === 'warn').length;
      return { level: bad ? 'bad' : warn ? 'warn' : ready ? 'ok' : '', label: bad ? '위반 가능 ' + bad + '건' : warn ? '확인 필요 ' + warn + '건' : ready ? '걸리는 항목 없음' : idle, sub: !ready && !bad && !warn ? '용도지역·대지를 넣으세요' : bad && warn ? '확인 필요 ' + warn + '건' : '안내 ' + list.filter((x) => x.status === 'info').length + '건' };
    };
    const rest = lw.items.filter((x) => !keep[x.id]);
    const ready = !!(Z && (g.ok ? g.areaEff : num(L.siteArea)));
    return {
      site: { items, verdict: verdictOf(items, ready, '대지 조건 입력'), geo: g, cap, zone: Z, lim, L, use: U, ready },
      law: Object.assign({}, lw, { items: rest, verdict: verdictOf(rest, true, '') })
    };
  }

  const GROUPS = [['zone', '용도지역과 규모'], ['line', '건축선과 건축 가능 영역'], ['height', '높이 제한'], ['duty', '대지에 딸린 의무'], ['dist', '지역·지구 추가 규제']];
  const api = { analyze, geometry, capacity, siteFromModel, outlines, rasterOutline, polysSegDist, segSegDist, hull, area2, simplify, offsetPoly, rayNorth, cornerCut, setbackLaw, DEFAULTS, GROUPS, DZ, EDGE_T };
  if (node) module.exports = api;
  else root.BimSite = api;
})(typeof self !== 'undefined' ? self : this);
