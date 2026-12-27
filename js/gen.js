/* gen.js — 모델 없이 대지와 용도만으로 설계안 만들기.
   대지 조건(건폐율·용적률·높이·일조·띄울 거리)은 대지 분석이 쓰는 계산을 그대로 불러 따지고,
   건물은 시공이 쉬운 꼴로 잡는다: 네모난 평면, 같은 간격의 기둥, 위아래로 같은 층(일조에 걸리면 북쪽 칸만 줄임), 필요한 만큼만의 지하.
   세 안을 만든다 — 최대 규모형 · 공사비 최소형 · 공기 최단형 — 그리고 넷을 같은 무게로 견줘(연면적·㎡당 공사비·공기·큰 위험 수) 하나를 권한다.
   가정(화면에도 적는다): 층고와 기둥 간격은 용도의 대표값, 주차 1대에 지하 35㎡·지상 25㎡, 지상 주차는 남는 땅의 60%까지,
   지하층은 지상 평면보다 사방 1 m 넓게, 계단실은 맨 위층까지 이어지는 칸에 둔다. */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const D = node ? require('./data.js') : root.BimData, M = node ? require('./model.js') : root.BimModel, A = node ? require('./analysis.js') : root.BimAnalysis;

  const R1 = (v) => Math.round(v * 10) / 10, int = (v) => Math.round(v).toLocaleString('ko-KR');
  const inside = (x, y, P) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const a = P[i], b = P[j]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
  function centroid(P) { let a = 0, cx = 0, cy = 0; for (let i = 0, n = P.length; i < n; i++) { const p = P[i], q = P[(i + 1) % n], w = p[0] * q[1] - q[0] * p[1]; a += w; cx += (p[0] + q[0]) * w; cy += (p[1] + q[1]) * w; } return Math.abs(a) < 1e-9 ? P[0].slice() : [cx / (3 * a), cy / (3 * a)]; }
  // 필지의 주된 변 방향(도, 0~90): 변 길이로 무게를 준다
  function mainDir(P) {
    const bins = new Float64Array(90), segs = [];
    for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy); if (l < 1e-6) continue; const ang = (((Math.atan2(dy, dx) * 180 / Math.PI) % 90) + 90) % 90, k = Math.round(ang) % 90; bins[k] += l; bins[(k + 1) % 90] += l * 0.5; bins[(k + 89) % 90] += l * 0.5; segs.push([ang, l]); }
    let bk = 0; for (let k = 1; k < 90; k++) if (bins[k] > bins[bk]) bk = k;
    let sx = 0, sw = 0; for (const q of segs) { const d = (((q[0] - bk + 45) % 90) + 90) % 90 - 45; if (Math.abs(d) <= 2.5) { sx += d * q[1]; sw += q[1]; } }
    return bk + (sw ? sx / sw : 0);
  }

  // ───── 건물 만들기: spec → 모델(상자들). 모델 좌표는 x = 건물의 긴 쪽(u), y = 위, z = −v(평면에서 v가 북쪽을 보는 쪽)
  // spec = { nu, s, plates:[층마다 v 방향 칸 수], fh, nb, bh, cores, sys, use }
  function build(spec, name) {
    const objs = [], add = (cat, layer, u0, u1, y0, y1, v0, v1) => objs.push({ name: layer, layer, cat, pos: M.box(u0, u1, y0, y1, -v1, -v0) });
    const nu = spec.nu, su = spec.su, sv = spec.sv, s = Math.max(su, sv), sm = Math.min(su, sv), P = spec.plates, N = P.length, nv = P[0], fh = spec.fh, nb = spec.nb || 0, bh = spec.bh || 4.2;
    const Lu = nu * su, Lv = nv * sv, u0 = -Lu / 2, v0 = -Lv / 2, tS = spec.tS || 0.2, col = (spec.col || (s >= 12 ? 0.9 : 0.7)) / 2, bd = spec.bd || Math.max(0.5, Math.min(2.4, s / (s >= 15 ? 14 : 12))), bw = s >= 12 ? 0.3 : 0.25, wt = spec.wallT || 0.3, matT = spec.matT || (nb > 0 ? 1.4 : 1.0), bwT = spec.bwT || 0.4;
    const U = (i) => u0 + i * su, V = (j) => v0 + j * sv;
    // 계단실: 맨 위층까지 이어지는 칸 가운데 줄에, 건물의 양 끝(둘) 또는 한쪽 끝(하나)
    const bTop = P[N - 1], jc = Math.floor((bTop - 1) / 2), cu = Math.max(2.6, Math.min(7.2, su - 1.2)), cv = Math.max(2.6, Math.min(7.2, sv - 1.2)), alongV = bTop * sv > nu * su, room2 = (alongV ? bTop * sv : nu * su) >= 2 * (alongV ? cv : cu) + 3.2, nc = Math.max(1, Math.min(spec.cores || 1, room2 ? 2 : 1));
    // 평면이 긴 쪽의 양 끝에 둔다(가장 먼 곳에서 계단까지의 거리를 줄이려고)
    const coreAt = []; for (let c = 0; c < nc; c++) { if (alongV) { const ic = Math.floor((nu - 1) / 2); coreAt.push([U(ic) + (su - cu) / 2, c === 0 ? V(0) + 0.6 : V(bTop) - 0.6 - cv]); } else coreAt.push([c === 0 ? U(0) + 0.6 : U(nu) - 0.6 - cu, V(jc) + (sv - cv) / 2]); }
    const core = (y0, y1) => { for (const [ua, va] of coreAt) { add('wall', '코어 벽', ua, ua + cu, y0, y1, va, va + wt); add('wall', '코어 벽', ua, ua + cu, y0, y1, va + cv - wt, va + cv); add('wall', '코어 벽', ua, ua + wt, y0, y1, va + wt, va + cv - wt); add('wall', '코어 벽', ua + cu - wt, ua + cu, y0, y1, va + wt, va + cv - wt); add('stair', '계단', ua + wt + 0.2, ua + Math.min(cu - wt - 0.2, wt + 2.9), y0, y1, va + wt + 0.2, va + cv - wt - 0.2); } };
    const sysD = D.SYSTEMS.find((x) => x.id === spec.sys) || {}, bearing = !!sysD.bearing, noBeam = !sysD.beam, bt = spec.bearT || 0.2;
    const frame = (y0, yt, b, ext) => { // 기둥과 보: 층 바닥 y0에서 윗면 yt까지, v 방향 b칸. 벽식·모듈러는 u 방향 줄마다 내력벽
      if (bearing) { for (let i = 0; i <= nu; i++) add('wall', '내력벽', U(i) - bt / 2, U(i) + bt / 2, y0, yt - tS, V(0), V(b)); for (let j = 1; j < b; j++) add('wall', '내력벽', U(0), U(nu), y0, yt - tS, V(j) - bt / 2, V(j) + bt / 2); return; }
      for (let i = 0; i <= nu; i++) for (let j = 0; j <= b; j++) add('column', '기둥', U(i) - col, U(i) + col, y0, yt - tS, V(j) - col, V(j) + col);
      if (noBeam) return;
      for (let j = 0; j <= b; j++) for (let i = 0; i < nu; i++) add('beam', '보', U(i) + col, U(i + 1) - col, yt - tS - bd, yt - tS, V(j) - bw, V(j) + bw);
      for (let i = 0; i <= nu; i++) for (let j = 0; j < b; j++) add('beam', '보', U(i) - bw, U(i) + bw, yt - tS - bd, yt - tS, V(j) + col, V(j + 1) - col);
    };
    // 지하
    const m = 1.0, yB = -nb * bh;
    if (nb > 0) {
      add('found', '기초(매트)', u0 - m - 0.5, u0 + Lu + m + 0.5, yB - matT, yB, v0 - m - 0.5, v0 + Lv + m + 0.5);
      for (let b = 1; b <= nb; b++) {
        const y0 = -b * bh, y1 = -(b - 1) * bh;
        if (b < nb) add('slab', '슬래브', u0 - m, u0 + Lu + m, y0 - 0.25, y0, v0 - m, v0 + Lv + m);
        frame(y0, y1, nv); core(y0, y1 - 0.25);
        add('wall', '지하 외벽', u0 - m, u0 + Lu + m, y0, y1 - 0.25, v0 - m, v0 - m + bwT); add('wall', '지하 외벽', u0 - m, u0 + Lu + m, y0, y1 - 0.25, v0 + Lv + m - bwT, v0 + Lv + m);
        add('wall', '지하 외벽', u0 - m, u0 - m + bwT, y0, y1 - 0.25, v0 - m + bwT, v0 + Lv + m - bwT); add('wall', '지하 외벽', u0 + Lu + m - bwT, u0 + Lu + m, y0, y1 - 0.25, v0 - m + bwT, v0 + Lv + m - bwT);
      }
      add('slab', '슬래브', u0, u0 + Lu, -0.25, 0, v0, v0 + Lv);
    } else {
      add('found', '기초(매트)', u0 - 0.6, u0 + Lu + 0.6, -0.2 - matT, -0.2, v0 - 0.6, v0 + Lv + 0.6);
      add('slab', '슬래브', u0, u0 + Lu, -0.2, 0, v0, v0 + Lv);
    }
    // 지상
    for (let k = 0; k < N; k++) {
      const y0 = k * fh, y1 = (k + 1) * fh, b = P[k], vb = V(b);
      add('slab', '슬래브', u0, u0 + Lu, y1 - tS, y1, v0, vb);
      frame(y0, y1, b); core(y0, y1 - tS);
      add('env', '외장', u0, u0 + Lu, y0, y1, v0 - 0.15, v0); add('env', '외장', u0, u0 + Lu, y0, y1, vb, vb + 0.15);
      add('env', '외장', u0 - 0.15, u0, y0, y1, v0, vb); add('env', '외장', u0 + Lu, u0 + Lu + 0.15, y0, y1, v0, vb);
    }
    return { name: name || '설계 제안', format: 'gen', gen: true, objects: objs, storeys: null, warnings: [], materialHint: { concrete: 1, steel: 0, timber: 0 }, defaults: { use: spec.use, system: spec.sys, envelope: spec.env } };
  }

  const clone = (S, place) => { const law = Object.assign({}, S.law), map = Object.assign({}, law.map); if (place) map.place = place; map.bx = 0; map.by = 0; law.map = map; law.north = ''; law.park = ''; law.land = ''; law.stairs = ''; return Object.assign({}, S, { law }); };
  function evalSpec(S, spec, place, name) {
    const model = build(spec, name), S2 = Object.assign(clone(S, place), { use: spec.use, system: spec.sys, envelope: spec.env });
    M.prep(model); M.assignCats(model, {});
    const f = M.summarize(model, S2); if (!f) return null;
    return { model, f, r: A.analyze(f, S2), S: S2 };
  }
  const itemOf = (r, id) => r.site.items.find((x) => x.id === id) || (r.law && r.law.items.find((x) => x.id === id)) || null;
  const BAD_IDS = ['bcr', 'far', 'inside', 'setback', 'sun', 'hcap', 'bline', 'floors'];
  const badOf = (r) => r.site.items.filter((x) => x.status === 'bad' && BAD_IDS.indexOf(x.id) >= 0).map((x) => x.id);

  // 가장 큰 네모: 0/1 격자에서(히스토그램 방법). 폭과 깊이가 최소 칸 수를 넘는 것 가운데 넓이가 가장 큰 것
  function largestRect(mask, nu, nv, minW, minH) {
    const h = new Int32Array(nu); let best = null;
    for (let j = 0; j < nv; j++) {
      for (let i = 0; i < nu; i++) h[i] = mask[j * nu + i] ? h[i] + 1 : 0;
      const st = [];
      for (let i = 0; i <= nu; i++) {
        const cur = i < nu ? h[i] : 0; let start = i;
        while (st.length && st[st.length - 1][1] > cur) { const [si, sh] = st.pop(), w = i - si; if (w >= minW && sh >= minH && (!best || w * sh > best.a)) best = { i0: si, j0: j - sh + 1, w, h: sh, a: w * sh }; start = si; }
        if (!st.length || st[st.length - 1][1] < cur) st.push([start, cur]);
      }
    }
    return best;
  }

  /* 설계안 만들기. S = 조건(용도 S.use, 대지 S.law.map.parcel과 변 설정·용도지역). onProg(i, n, 글).
     돌려주는 것: { ok, why, alts:[{ key, name, spec, place, model, kpi, why[], program[] }], pick, base:{…공통 근거} } */
  async function design(S, onProg) {
    const L = S.law || {}, mp = L.map, pc = mp && mp.parcel, ring = pc && pc.ring;
    if (!ring || ring.length < 3) return { ok: false, why: '대지를 먼저 고르세요.' };
    const use = D.USES.find((u) => u.id === S.use); if (!use) return { ok: false, why: '용도를 고르세요.' };
    const sysOf = (id) => D.SYSTEMS.find((x) => x.id === id), sys0 = sysOf(use.sys) || sysOf('rcframe');
    const tick = async (i, n, t) => { if (onProg) { onProg(i, n, t); await new Promise((r) => setTimeout(r, 0)); } };
    // 방향: 필지의 주된 변에 나란히, 필지가 긴 쪽이 u. v는 북쪽을 보는 쪽
    const C = centroid(ring); let th = mainDir(ring);
    const ext = (deg) => { const t = deg * Math.PI / 180, c = Math.cos(t), sn = Math.sin(t); let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity; for (const p of ring) { const u = (p[0] - C[0]) * c + (p[1] - C[1]) * sn, v = -(p[0] - C[0]) * sn + (p[1] - C[1]) * c; if (u < a0) a0 = u; if (u > a1) a1 = u; if (v < b0) b0 = v; if (v > b1) b1 = v; } return { a0, a1, b0, b1 }; };
    if (Math.abs(Math.sin(th * Math.PI / 180)) > Math.abs(Math.cos(th * Math.PI / 180)) + 1e-9) th += 90; // u가 동서에 가까운 쪽이 되게
    if (Math.cos(th * Math.PI / 180) < 0) th += 180; // v = (−sin, cos)가 북쪽을 보게
    th = ((th + 180) % 360) - 180;
    const tr = th * Math.PI / 180, cu = Math.cos(tr), su = Math.sin(tr), E = ext(th);
    const toXY = (u, v) => [C[0] + u * cu - v * su, C[1] + u * su + v * cu];
    // 1) 대지의 한계 읽기: 아주 작은 건물을 놓고 대지 분석을 돌려, 칸마다 지을 수 있는 높이를 얻는다
    await tick(1, 12, '대지의 한계를 읽는 중');
    // 기둥 간격: 용도의 대표값을 가운데로, 구조 형식의 경제 범위 안에서 자리에 맞춰 나눈다
    const s0 = Math.max(sys0.ecoLo || 3, Math.min(use.span, sys0.ecoHi || use.span)), sLo = Math.max(sys0.ecoLo || 3, s0 * 0.75), sHi = s0, s = s0;
    const probe = evalSpec(S, { nu: 1, su: Math.min(6, s0), sv: Math.min(6, s0), plates: [1], fh: use.fh, nb: 0, cores: 1, sys: sys0.id, use: use.id, env: use.env }, { x: C[0], y: C[1], deg: th });
    if (!probe) return { ok: false, why: '대지 계산을 시작하지 못했습니다.' };
    // 층고와 보·슬래브 치수: 대표 간격의 작은 건물을 계산해 보고, 천장고가 나오도록 층고를 올리고 보·슬래브를 계산값으로 맞춘다(구조 형식마다)
    const tuneOf = {};
    const calib = (sysId) => { if (tuneOf[sysId]) return tuneOf[sysId]; const sy = sysOf(sysId), t = { fh: use.fh, tS: 0.2, bd: null };
      for (let it = 0; it < 3; it++) {
        const ev = evalSpec(S, Object.assign({ nu: 3, su: s0, sv: s0, plates: [2, 2, 2], nb: 0, cores: 2, sys: sysId, use: use.id, env: use.env }, t), { x: C[0], y: C[1], deg: th }); if (!ev) break;
        const d = ev.r.d; t.tS = Math.max(0.15, Math.round((d.slabT || 0.2) * 100) / 100);
        if (sy.beam && d.beamD) t.bd = Math.max(0.3, Math.round(((sy.mat === 'rc' ? d.beamD : d.beamD + (d.slabT || 0)) - t.tS + 0.02) * 100) / 100);
        if (d.clearMargin < 0.1 - 1e-6) t.fh = Math.ceil((t.fh + 0.1 - d.clearMargin) * 20 - 1e-6) / 20; else break;
      }
      tuneOf[sysId] = t; return t; };
    const fh = calib(sys0.id).fh;
    let g = probe.r.site.geo, lim = probe.r.site.lim, Z = probe.r.site.zone;
    if (!g || !g.ok || g.src !== 'map') return { ok: false, why: '고른 필지의 경계를 읽지 못했습니다.' };
    if (!lim || !Z) return { ok: false, why: '용도지역을 읽지 못해 건폐율·용적률을 알 수 없습니다. 대지 조건에서 용도지역을 확인하세요.' };
    const permit = itemOf(probe.r, 'permit');
    const Aeff = g.areaEff, fpMax = Aeff * lim.bcr / 100, gfaMax = Aeff * lim.far / 100, kCap = Z.cap || Infinity, nSys = sys0.maxFloors || 60;
    // 칸마다의 허용 높이를 건물 방향의 격자(0.5 m)로 옮긴다
    const res = 0.5, nu = Math.max(1, Math.ceil((E.a1 - E.a0) / res)), nv = Math.max(1, Math.ceil((E.b1 - E.b0) / res));
    const field = (geo) => { const G = geo.grid, off = [geo.poly[0][0] - ring[0][0], geo.poly[0][1] - ring[0][1]], H = new Float32Array(nu * nv).fill(-1);
      for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const p = toXY(E.a0 + (i + 0.5) * res, E.b0 + (j + 0.5) * res), ix = Math.floor((p[0] + off[0] - G.x0) / G.cs), iy = Math.floor((p[1] + off[1] - G.y0) / G.cs); if (ix >= 0 && iy >= 0 && ix < G.nx && iy < G.ny) H[j * nu + i] = G.h[iy * G.nx + ix]; }
      return H; };
    let HF = field(g);
    const pad = Math.max(1, Math.ceil((g.grid.cs * 0.75) / res)); // 대지 분석의 격자가 거칠어서 그만큼 안쪽으로 물려 잡는다
    let maskMemo = new Map();
    const maskFor = (h) => { const key = Math.round(h * 100); if (maskMemo.has(key)) return maskMemo.get(key); const raw = new Uint8Array(nu * nv); for (let k = 0; k < raw.length; k++) raw[k] = HF[k] >= h - 1e-6 ? 1 : 0; const out = new Uint8Array(nu * nv);
      for (let j = pad; j < nv - pad; j++) for (let i = pad; i < nu - pad; i++) { if (!raw[j * nu + i]) continue; let ok = true; for (let dj = -pad; dj <= pad && ok; dj += pad) for (let di = -pad; di <= pad; di += pad) if (!raw[(j + dj) * nu + i + di]) { ok = false; break; } out[j * nu + i] = ok ? 1 : 0; }
      maskMemo.set(key, out); return out; };
    const minCells = Math.ceil((sLo * 0.75 + 0.8) / res);
    // h 높이까지 올릴 수 있는 가장 큰 네모 안에, 넓이 cap을 넘지 않는 평면을 잡는다: 칸 수(a × b)를 바꿔 가며 가장 넓게 들어가는 것을 고른다
    const plateFor = (h, cap) => { const mk = maskFor(h), r = largestRect(mk, nu, nv, minCells, minCells); if (!r) return null;
      const W = r.w * res - 0.8, Dp = r.h * res - 0.8, lim2 = cap * 0.99, X = 0.3; let best = null;
      const lo = (n, len) => (n === 1 ? Math.min(len, sLo * 0.75) : n * sLo);
      for (let a = 1; a <= Math.max(1, Math.floor(W / sLo + 1e-9)); a++) for (let b = 1; b <= Math.max(1, Math.floor(Dp / sLo + 1e-9)); b++) {
        let Lu = Math.min(W, a * sHi), Lv = Math.min(Dp, b * sHi); const mu = lo(a, W), mv = lo(b, Dp);
        if (Lu < mu - 1e-6 || Lv < mv - 1e-6 || Lu < sLo * 0.75 - 1e-6 || Lv < sLo * 0.75 - 1e-6) continue;
        if ((Lu + X) * (Lv + X) > lim2) { // 넘치면 간격을 줄인다: 긴 쪽부터
          if (Lu >= Lv) { Lu = Math.max(mu, lim2 / (Lv + X) - X); if ((Lu + X) * (Lv + X) > lim2 + 1e-6) Lv = Math.max(mv, lim2 / (Lu + X) - X); }
          else { Lv = Math.max(mv, lim2 / (Lu + X) - X); if ((Lu + X) * (Lv + X) > lim2 + 1e-6) Lu = Math.max(mu, lim2 / (Lv + X) - X); }
          if ((Lu + X) * (Lv + X) > lim2 + 1e-6) continue; }
        if (Lu > 6 * Lv + 1e-6) Lu = 6 * Lv; if (Lv > 6 * Lu + 1e-6) Lv = 6 * Lu; if (Lu < mu - 1e-6 || Lv < mv - 1e-6) continue;
        const su = Math.floor(Lu / a * 20 + 1e-9) / 20, sv = Math.floor(Lv / b * 20 + 1e-9) / 20, ar = (a * su + X) * (b * sv + X), off = Math.abs(su - s0) + Math.abs(sv - s0);
        if (!best || ar > best.ar + 1 || (Math.abs(ar - best.ar) <= 1 && off < best.off - 1e-6)) best = { a, b, su, sv, ar, off };
      }
      if (!best) return null;
      const Lu = best.a * best.su, Lv = best.b * best.sv, uA = E.a0 + r.i0 * res + (r.w * res - Lu) / 2, vA = E.b0 + r.j0 * res + (sunOn ? 0.4 : (r.h * res - Lv) / 2);
      return { a: best.a, b: best.b, su: best.su, sv: best.sv, fp: best.ar, uA, vA }; };
    const sunOn = !!g.sunOn;
    // N개 층을 같은 평면으로 올리는 안
    const slim = (c, N) => { const Lu = c.a * c.su, Lv = c.b * c.sv, lo = Math.min(Lu, Lv), hi = Math.max(Lu, Lv); return N * fh > 4 * lo + 1e-6 || (N >= 2 && hi > 6 * lo + 1e-6); };
    const uniform = (N) => { const c = plateFor(N * fh, Math.min(fpMax, gfaMax / N)); return c && !slim(c, N) ? Object.assign(c, { N, gfa: c.fp * N }) : null; };
    // 위층의 북쪽 칸을 줄여 가며 더 올리는 안: 아래 k0개 층은 같은 평면, 그 위는 들어가는 만큼만
    const stepped = (k0) => { const base = plateFor(k0 * fh, fpMax); if (!base) return null; const plates = []; let gfa = 0, b = base.b;
      const i0 = Math.max(0, Math.floor((base.uA - 0.3 - E.a0) / res)), i1 = Math.min(nu, Math.ceil((base.uA + base.a * base.su + 0.3 - E.a0) / res)), j0 = Math.max(0, Math.floor((base.vA - 0.3 - E.b0) / res));
      for (let k = 1; k <= Math.min(kCap, nSys, 80); k++) {
        if (k > k0) { const mk = maskFor(k * fh); const fits = (bb) => { const j1 = Math.min(nv, Math.ceil((base.vA + bb * base.sv + 0.3 - E.b0) / res)); for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) if (!mk[j * nu + i]) return false; return true; }; while (b >= 1 && !fits(b)) b--; if (b < 1 || slim({ a: base.a, b, su: base.su, sv: base.sv }, k)) break; }
        const ar = (base.a * base.su + 0.3) * (b * base.sv + 0.3); if (gfa + ar > gfaMax * 0.99) break; gfa += ar; plates.push(b);
      }
      return plates.length ? Object.assign({}, base, { N: plates.length, plates, gfa }) : null; };
    const Ncap = Math.min(kCap, nSys, 60); let Nu = 0; const uni = [];
    for (let N = 1, miss = 0; N <= Ncap && miss < 3; N++) { const c = uniform(N); if (!c) { miss++; continue; } miss = 0; uni.push(c); Nu = N; }
    if (typeof process !== 'undefined' && process.env && process.env.GEN_DEBUG) console.log('  uni', uni.map((c) => c.N + 'F ' + c.a + 'x' + c.b + '@' + c.su + 'x' + c.sv + '=' + Math.round(c.gfa)).join(' | '), '| fpMax', Math.round(fpMax), 'gfaMax', Math.round(gfaMax), 's', sLo, s0, sHi);
    if (!uni.length) return { ok: false, why: '띄울 거리와 높이 제한을 지키면서 기둥 한 칸(' + R1(sLo) + ' m 안팎)이 들어갈 자리가 없습니다. 필지가 너무 작거나 좁습니다.' };
    // 주차와 조경의 필요량(대지 분석·법규 계산의 값), 계단 수
    const pk0 = itemOf(probe.r, 'park'), per = pk0 && pk0.auto ? pk0.auto.per : 0, home = /apt|house/.test(use.id);
    const needCars = (gfa) => (per ? Math.max(0, Math.floor(gfa / per + 0.5)) : home ? Math.max(1, Math.round(gfa * 0.75 / 85)) : Math.floor(gfa / 300 + 0.5));
    const specOf = (c, mode, landNeed, sysId, extra) => {
      const tn = calib(sysId || sys0.id);
      const plates = c.plates || new Array(c.N).fill(c.b), gfa = plates.reduce((t, b) => t + (c.a * c.su + 0.3) * (b * c.sv + 0.3), 0), cars = needCars(gfa);
      const ground = Math.floor(0.6 * Math.max(0, Aeff - c.fp - (landNeed || 0)) / 25), under = Math.max(0, cars - ground);
      const plateB = (c.a * c.su + 2) * (c.b * c.sv + 2), perFloor = Math.max(1, Math.floor(plateB / 35)), nb = Math.min(4, Math.ceil(under / perFloor));
      const cores = c._cores || (c.N >= 3 || c.fp >= 400 ? 2 : 1);
      return Object.assign({ nu: c.a, su: c.su, sv: c.sv, plates, fh: tn.fh, tS: tn.tS, bd: tn.bd, bearT: Math.max(0.2, Math.min(0.4, Math.ceil((0.18 + 0.003 * plates.length) * 100) / 100)), nb, bh: 4.2, cores, sys: sysId || sys0.id, use: use.id, env: use.env }, extra || {}, { _c: c, _cars: cars, _ground: Math.min(ground, cars), _under: under, _perFloor: perFloor, _short: under > nb * perFloor ? under - nb * perFloor : 0 });
    };
    const placeOf = (c) => { const p = toXY(c.uA + c.a * c.su / 2, c.vA + c.b * c.sv / 2); return { x: Math.round(p[0] * 100) / 100, y: Math.round(p[1] * 100) / 100, deg: Math.round(th * 100) / 100 }; };
    let step = 1; const total = 12;
    // 한 안을 만들어 판정까지: 걸리는 항목이 있으면 줄여서 다시(최대 5번)
    const settle = async (c, mode, sysId, label) => {
      let landNeed = 0, out = null; const extra = {};
      for (let it = 0; it < 8; it++) {
        const spec = specOf(c, mode, landNeed, sysId, extra), ev = evalSpec(S, spec, placeOf(c), '설계 제안 · ' + use.name + ' · ' + label);
        if (!ev) return null;
        const ln = itemOf(ev.r, 'land'), st = itemOf(ev.r, 'stairs'), bad = badOf(ev.r), needSt = st && st.auto ? st.auto.need : spec.cores;
        const ln2 = ln && ln.auto ? ln.auto.need || 0 : 0;
        out = { spec, ev, bad, c };
        if (typeof process !== 'undefined' && process.env && process.env.GEN_DEBUG && bad.length) console.log('  bad', label, bad.map((id) => id + '=' + (itemOf(ev.r, id) || {}).value).join(' | '), 'fpA', R1(ev.f.fpA), 'gfaA', R1(ev.f.gfaA), 'Aeff', R1(Aeff), 'spec', spec.nu + 'x' + spec.plates[0], spec.su, spec.sv, 'N', spec.plates.length, 'nAbove', ev.f.nAbove, 'nb', ev.f.nBelow);
        // 부재별 계산표에서 모자란 것으로 나온 부재를 계산값으로 키운다
        let grew = false; const rows = (ev.r.d && ev.r.d.sched && ev.r.d.sched.rows) || [], mmOf = (t) => { const v = (String(t).match(/\d[\d,]*(?:\.\d+)?/g) || []).map((x) => parseFloat(x.replace(/,/g, ''))).filter((x) => x >= 100 && x <= 3000); return v.length ? Math.max.apply(null, v) / 1000 : 0; };
        for (const q of rows) { if (q.st !== 'warn' && q.st !== 'bad') continue;
          if (q.g === '전단벽') { const need = parseFloat((String(q.need).match(/([\d.]+)\s*㎡/) || [])[1]), got = parseFloat(q.model), w0 = extra.wallT || 0.3; if (need > 0 && got > 0 && w0 < 0.6) { extra.wallT = Math.min(0.6, Math.ceil(w0 * need / got * 1.12 * 20) / 20); grew = true; } }
          else if (q.g === '기둥') { const v = mmOf(q.need), c0 = extra.col || 0.7; if (v > c0 + 0.01 && c0 < 1.5) { extra.col = Math.min(1.5, Math.ceil(v * 20) / 20); grew = true; } }
          else if (q.g === '보') { const b0 = extra.bd || spec.bd || 0.6; if (b0 < 2.4) { extra.bd = Math.round((b0 + 0.1) * 100) / 100; grew = true; } }
          else if (q.g === '슬래브') { const v = mmOf(q.need); if (v > (extra.tS || spec.tS) + 0.005) { extra.tS = v; grew = true; } }
          else if (q.g === '기초') { const v = mmOf(q.need); if (v > (extra.matT || 0) + 0.01) { extra.matT = Math.min(3, v); grew = true; } }
          else if (q.g === '지하 외벽') { const v = mmOf(q.need); if (v > (extra.bwT || 0.4) + 0.005) { extra.bwT = Math.min(1, v); grew = true; } } }
        if (!extra.matT && ev.r.d && ev.r.d.matT > (spec.nb > 0 ? 1.4 : 1.0) + 0.01) { extra.matT = Math.min(3, Math.ceil(ev.r.d.matT * 10) / 10); grew = true; }
        if (!bad.length && Math.abs(ln2 - landNeed) < 1 && needSt <= spec.cores && !grew) break;
        landNeed = ln2;
        if (needSt > spec.cores) { c = Object.assign({}, c, { _cores: needSt }); }
        if (bad.indexOf('sun') >= 0 || bad.indexOf('hcap') >= 0 || bad.indexOf('floors') >= 0 || bad.indexOf('far') >= 0) { const pl = (c.plates || new Array(c.N).fill(c.b)).slice(0, -1); if (!pl.length) break; c = Object.assign({}, c, { N: pl.length, plates: pl }); }
        else if (bad.indexOf('bcr') >= 0 || bad.indexOf('inside') >= 0 || bad.indexOf('setback') >= 0 || bad.indexOf('bline') >= 0) { const mg = ev.r.site.geo.E ? Math.min.apply(null, ev.r.site.geo.E.map((e) => (isFinite(e.margin) ? e.margin : 0))) : 0, def = Math.max(0.5, Math.min(6, -mg + 0.3)) * 2; if (c.sv - def / c.b >= sLo - 1e-6 || c.su - def / c.a >= sLo - 1e-6) { const ku = c.su - def / c.a >= sLo - 1e-6 ? def / c.a : 0, kv = c.sv - def / c.b >= sLo - 1e-6 ? def / c.b : 0; const su2 = Math.floor((c.su - ku) * 20) / 20, sv2 = Math.floor((c.sv - kv) * 20) / 20; c = Object.assign({}, c, { su: su2, sv: sv2, uA: c.uA + (c.su - su2) * c.a / 2, vA: c.vA + (sunOn ? 0 : (c.sv - sv2) * c.b / 2), fp: (c.a * su2 + 0.3) * (c.b * sv2 + 0.3) }); } else if (c.b > 1) { const pl = (c.plates || new Array(c.N).fill(c.b)).map((b) => Math.min(b, c.b - 1)); c = Object.assign({}, c, { b: c.b - 1, plates: pl, fp: c.a * c.su * (c.b - 1) * c.sv }); } else if (c.a > 1) c = Object.assign({}, c, { a: c.a - 1, uA: c.uA + c.su / 2, fp: (c.a - 1) * c.su * c.b * c.sv }); else break; if (typeof process !== 'undefined' && process.env && process.env.GEN_DEBUG) console.log('  shrink', bad.join(','), c.a + 'x' + c.b, R1(c.su), R1(c.sv)); }
      }
      return out;
    };
    const kpiOf = (o) => { const f = o.ev.f, r = o.ev.r, gfa = f.gfaA + f.gfaB; return { gfaA: f.gfaA, gfaB: f.gfaB, gfa, fp: f.fpA, floors: f.nAbove, nb: f.nBelow, H: f.H, bcr: f.fpA / Aeff * 100, far: f.gfaA / Aeff * 100, cost: r.co.total, costM2: r.co.perM2, months: r.sc.months, riskHigh: +r.rk.high || 0, riskMid: +r.rk.mid || 0, over80: r.rk.p80, delay80: r.rk.d80, bad: o.bad, cars: o.spec._cars, carsGround: o.spec._ground, carsUnder: Math.max(0, o.spec._cars - o.spec._ground), carsShort: o.spec._short, sys: o.spec.sys }; };
    // 2) 최대 규모형: 같은 평면으로 올린 것과 위층을 줄여 가며 올린 것 가운데 연면적이 가장 큰 것(같으면 평면이 덜 바뀌는 쪽)
    await tick(++step, total, '최대 규모형을 짜는 중');
    // 연면적이 가장 큰 값의 95% 이상인 안 가운데: 같은 평면으로 올리는 안이 있으면 그 가운데 층수가 가장 적은 것, 없으면 위층을 줄이는 안 가운데 층수가 가장 적은 것
    const steps = []; for (let k0 = 1; k0 <= Nu; k0++) { const c = stepped(k0); if (c && c.plates.some((b) => b !== c.plates[0])) steps.push(c); }
    const gBest = Math.max.apply(null, uni.concat(steps).map((c) => c.gfa));
    const okU = uni.filter((c) => c.gfa >= gBest * 0.95), okS = steps.filter((c) => c.gfa >= gBest * 0.95);
    let cA = (okU.length ? okU : okS).slice().sort((x, y) => x.N - y.N || y.gfa - x.gfa)[0], stepUsed = !okU.length;
    let oA = await settle(cA, 'max', null, '최대 규모형');
    if (!oA) return { ok: false, why: '설계안을 계산하지 못했습니다.' };
    // 대지 분석을 실제 규모로 다시 돌린 값으로 한계를 고쳐 잡고(띄울 거리가 규모·용도에 따라 달라지는 조례가 있다), 그 한계로 한 번 더 짠다
    g = oA.ev.r.site.geo; HF = field(g); maskMemo = new Map();
    { uni.length = 0; Nu = 0; for (let N = 1, miss = 0; N <= Ncap && miss < 3; N++) { const c = uniform(N); if (!c) { miss++; continue; } miss = 0; uni.push(c); Nu = N; }
      if (!uni.length) return { ok: false, why: '이 용도와 규모에 필요한 띄울 거리를 지키면 기둥 한 칸이 들어갈 자리가 없습니다.' };
      const st2 = []; for (let k0 = 1; k0 <= Nu; k0++) { const c = stepped(k0); if (c && c.plates.some((b) => b !== c.plates[0])) st2.push(c); }
      const gB = Math.max.apply(null, uni.concat(st2).map((c) => c.gfa)), u2 = uni.filter((c) => c.gfa >= gB * 0.95), s2 = st2.filter((c) => c.gfa >= gB * 0.95);
      cA = (u2.length ? u2 : s2).slice().sort((x, y) => x.N - y.N || y.gfa - x.gfa)[0]; stepUsed = !u2.length;
      await tick(++step, total, '최대 규모형을 다시 맞추는 중');
      const o2 = await settle(cA, 'max', null, '최대 규모형'); if (o2 && (!o2.bad.length || oA.bad.length)) oA = o2; }
    const kA = kpiOf(oA);
    // 3) 공사비 최소형·공기 최단형: 같은 평면을 그대로 올리는 안들 가운데(최대 규모형보다 높지 않고, 지상 연면적이 그 절반 이상인 것)
    const pool = uni.filter((c) => c.N <= oA.c.N && c.gfa >= kA.gfaA * 0.5 - 1 && !(c.N === oA.c.N && !stepUsed));
    const pickN = pool.length <= 5 ? pool : [0, 0.25, 0.5, 0.75, 1].map((q) => pool[Math.round(q * (pool.length - 1))]).filter((c, i, a) => a.indexOf(c) === i);
    const scan = [{ o: oA, k: kA }];
    for (const c of pickN) { await tick(++step, total, c.N + '층 안을 견주는 중'); const o = await settle(c, 'eco', null, c.N + '층'); if (o && !o.bad.length) scan.push({ o, k: kpiOf(o) }); }
    const byCost = scan.slice().sort((x, y) => x.k.costM2 - y.k.costM2 || y.k.gfaA - x.k.gfaA)[0], byTime0 = scan.slice().sort((x, y) => x.k.months - y.k.months || y.k.gfaA - x.k.gfaA)[0];
    // 공기 최단형은 구조 형식도 견준다: 이 용도에 맞고 기둥 간격·층수가 경제 범위 안인 형식 가운데 층당 골조 일수가 짧은 둘
    let byTime = byTime0;
    const altSys = D.SYSTEMS.filter((x) => x.id !== byTime0.k.sys && (!x.only || x.only.indexOf(use.id) >= 0) && (!x.fit || !x.fit.length || x.fit.indexOf(use.id) >= 0) && !(x.avoid && (Array.isArray(x.avoid) ? x.avoid.indexOf(use.id) >= 0 : x.avoid[use.id])) && Math.max(byTime0.o.c.su, byTime0.o.c.sv) <= x.ecoHi + 1e-6 && Math.min(byTime0.o.c.su, byTime0.o.c.sv) >= x.ecoLo - 1e-6 && byTime0.k.floors <= x.ecoFloors && x.cycle < sys0.cycle).sort((x, y) => x.cycle - y.cycle).slice(0, 2);
    for (const x of altSys) { await tick(++step, total, x.short + '로 공기를 견주는 중'); const o = await settle(byTime0.o.c, 'eco', x.id, byTime0.k.floors + '층 · ' + x.short); if (o && !o.bad.length) { const k = kpiOf(o); if (k.months < byTime.k.months - 0.05) byTime = { o, k }; } }
    await tick(total, total, '안을 정리하는 중');
    // 4) 안 정리: 같은 안이 두 기준에서 함께 뽑히면 한 장으로 묶는다(이름표 둘)
    const sysName = (id) => (sysOf(id) || {}).short || id;
    const uniq = [];
    const put = (tag, x) => { let e = uniq.find((q) => q.x === x); if (!e) { e = { x, tags: [] }; uniq.push(e); } e.tags.push(tag); };
    put('max', scan.slice().sort((x, y) => y.k.gfaA - x.k.gfaA || x.k.floors - y.k.floors)[0]); put('cost', byCost); put('time', byTime);
    const TAG = { max: '최대 규모형', cost: '공사비 최소형', time: '공기 최단형' };
    const list = uniq.map((e) => {
      const o = e.x.o, k = e.x.k, sp = o.spec, c = o.c, sy = sysOf(sp.sys), plates = sp.plates, N = plates.length, varies = plates.some((b) => b !== plates[0]);
      const lead = e.tags.map((t) => (t === 'max' ? (k.far >= lim.far * 0.9 ? '법이 허용하는 연면적을 거의 다 채우면서 층수가 가장 적은 안' : '네모 평면 하나로 지을 수 있는 가장 큰 안(용적률 ' + R1(k.far) + '%로, 한도 ' + lim.far + '%의 ' + Math.round(k.far / lim.far * 100) + '%). 필지 모양과 띄울 거리·높이 제한 때문에 더 채우려면 평면을 꺾거나 동을 나눠야 합니다') + (varies ? '(일조 높이 제한에 맞춰 위층의 정북 쪽 칸을 줄임)' : '') : t === 'cost' ? '견준 ' + scan.length + '가지(' + scan.map((x) => x.k.floors + '층').join('·') + ') 가운데 ㎡당 공사비가 가장 낮은 안' : '견준 안 가운데 공사 기간이 가장 짧은 안' + (k.sys !== sys0.id ? '(구조를 ' + sysName(k.sys) + '로 바꿔 층당 골조 일수를 줄임)' : ''))).join(' · ');
      const why = [lead,
        '평면 ' + R1(sp.nu * sp.su) + ' × ' + R1(plates[0] * sp.sv) + ' m · 기둥 간격 ' + R1(sp.su) + (Math.abs(sp.su - sp.sv) > 0.05 ? ' × ' + R1(sp.sv) : '') + ' m(' + (Math.abs(s0 - use.span) > 0.05 ? sy.short + '의 경제 범위 ' + sys0.ecoLo + '~' + sys0.ecoHi + ' m 안에서 용도의 대표 간격 ' + R1(use.span) + ' m에 가장 가까운 ' + R1(s0) + ' m를' : use.name.replace(/\s*\(.*\)/, '') + '의 대표 간격 ' + R1(use.span) + ' m를') + ' 자리에 맞춰 나눔) · ' + sp.nu + ' × ' + plates[0] + '칸',
        '지상 ' + N + '층 · 층고 ' + (Math.round(sp.fh * 100) / 100) + ' m' + (sp.fh > use.fh + 0.01 ? '(대표 층고 ' + R1(use.fh) + ' m에서, 보 아래로 천장고 ' + R1(use.ceil) + ' m가 나오도록 올림)' : '') + ' · 높이 ' + R1(k.H) + ' m' + (varies ? ' · ' + (plates.findIndex((b) => b !== plates[0]) + 1) + '층부터 정북 쪽 칸을 줄임(일조 높이 제한)' : ' · 모든 층이 같은 평면'),
        '건폐율 ' + R1(k.bcr) + '% / 한도 ' + lim.bcr + '% · 용적률 ' + R1(k.far) + '% / 한도 ' + lim.far + '%',
        '주차 ' + int(k.cars) + '대 필요(' + (per ? '시설면적 ' + per + '㎡당 1대' : home ? '세대당 1대로 가정' : '300㎡당 1대로 가정') + ') → 지상 ' + int(k.carsGround) + '대 · 지하 ' + int(k.carsUnder) + '대' + (k.nb ? ' → 지하 ' + k.nb + '개 층' : ' → 지하층 없음') + (k.carsShort ? ' · ' + int(k.carsShort) + '대가 모자람(지하 4개 층까지만 잡음)' : ''),
        '구조 ' + sy.name + ' · 직통계단 ' + sp.cores + '곳 · 보 춤 ' + Math.round((sp.bd || 0) * 1000) + ' mm · 슬래브 ' + Math.round((sp.tS || 0.2) * 1000) + ' mm · 기둥 ' + Math.round((sp.col || 0.7) * 1000) + ' mm · 코어 벽 ' + Math.round((sp.wallT || 0.3) * 1000) + ' mm(구조 계산의 필요 단면에 맞춤)'];
      const program = []; for (let b = k.nb; b >= 1; b--) program.push({ name: 'B' + b, use: b === 1 ? '주차장 · 기계·전기실' : '주차장', area: (sp.nu * sp.su + 2) * (plates[0] * sp.sv + 2), fh: sp.bh });
      for (let i = 0; i < N; i++) program.push({ name: (i + 1) + 'F', use: i === 0 && N > 1 ? floor1(use) : use.name.replace(/\s*\(.*\)/, ''), area: (sp.nu * sp.su + 0.3) * (plates[i] * sp.sv + 0.3), fh: sp.fh });
      o.ev.model.name = '설계 제안 · ' + use.name.replace(/\s*\(.*\)/, '') + ' · ' + e.tags.map((t) => TAG[t]).join(' · ');
      return { key: e.tags.join('+'), tags: e.tags, name: e.tags.map((t) => TAG[t]).join(' · '), spec: sp, place: placeOf(c), model: o.ev.model, kpi: k, why, program };
    });
    const best = { gfa: Math.max.apply(null, list.map((x) => x.kpi.gfaA)), cost: Math.min.apply(null, list.map((x) => x.kpi.costM2)), mon: Math.min.apply(null, list.map((x) => x.kpi.months)), risk: Math.min.apply(null, list.map((x) => x.kpi.riskHigh)) };
    for (const x of list) { const k = x.kpi; x.score = (k.gfaA / best.gfa + best.cost / k.costM2 + best.mon / k.months + (best.risk + 1) / (k.riskHigh + 1)) / 4 - (k.bad.length ? 0.5 : 0) - (k.carsShort ? 0.1 : 0); }
    const pick = list.slice().sort((x, y) => y.score - x.score)[0].key;
    return { ok: true, alts: list, pick, base: { use: use.name, useId: use.id, zone: Z.name, bcr: lim.bcr, far: lim.far, limSrc: lim.src, area: Aeff, fpMax, gfaMax, span: s0, fh, deg: th, sys: sys0.name, sunOn, Hcap: isFinite(g.Hcap) ? g.Hcap : null, kCap: isFinite(kCap) ? kCap : null, permit: permit ? { status: permit.status, value: permit.value } : null, per, home,
      scan: scan.map((x) => ({ floors: x.k.floors, nb: x.k.nb, gfa: x.k.gfaA, costM2: x.k.costM2, months: x.k.months, sys: x.k.sys })).sort((x, y) => x.floors - y.floors) } };
  }
  // 1층에 흔히 두는 것(층별 용도 배분의 표기용)
  function floor1(use) {
    const m = { office: '로비 · 근린생활시설', retail: '판매 · 출입 홀', hotel: '로비 · 식음', apt: '출입 홀 · 주민공동시설', house: '출입 홀 · 주차', museum: '로비 · 전시', hall: '로비 · 객석 출입', hospital: '외래 · 로비', lab: '로비 · 실험 지원', school: '출입 홀 · 관리', library: '로비 · 열람', gym: '로비 · 경기장', religion: '로비 · 집회', mixed: '판매 · 로비', factory: '생산 · 하역', logistics: '하역 · 보관', datacenter: '로비 · 전기실', fab: '생산 지원', battery: '생산', bio: '생산 지원', chem: '제어 · 지원', power: '터빈 · 지원', water: '기계 · 관리' };
    return m[use.id] || use.name;
  }

  const api = { design, build, largestRect, mainDir };
  if (node) module.exports = api; else root.BimGen = api;
})(typeof self !== 'undefined' ? self : this);
