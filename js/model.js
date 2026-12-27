/* model.js — 3D 모델(삼각형 묶음)에서 계획안의 규모·구조 정보를 읽어낸다.
   입력 객체: { name, layer, cat(선택), pos: Float32Array(삼각형당 9개 값, 미터, Y축이 위) } */
(function (root) {
  'use strict';
  const D = typeof module !== 'undefined' && module.exports ? require('./data.js') : root.BimData;
  const ST = root.BimSite || require('./site.js');
  const HALF = Math.PI / 2;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const byId = (list, id) => list.find((x) => x.id === id) || list[0];
  function median(a) {
    if (!a.length) return 0;
    const s = a.slice().sort((x, y) => x - y);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  // ───────────── 1. 객체별 기하 통계 + 건물의 주 방향 ─────────────
  function prep(model) {
    const objs = model.objects;
    const hist = new Float64Array(90), hang = new Float64Array(90); // 방향별 면적, 그 방향 칸 안의 각도 합(면적 가중)
    let tris = 0;
    for (const o of objs) {
      const p = o.pos, n = p.length - (p.length % 9);
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
      const ox = n ? p[0] : 0, oz = n ? p[2] : 0;
      let sx = 0, sz = 0, sxx = 0, szz = 0, sxz = 0, wsum = 0, proj = 0, sgn = 0;
      for (let i = 0; i < n; i += 9) {
        const ax = p[i], ay = p[i + 1], az = p[i + 2], bx = p[i + 3], by = p[i + 4], bz = p[i + 5], cx = p[i + 6], cy = p[i + 7], cz = p[i + 8];
        if (ax < x0) x0 = ax; if (bx < x0) x0 = bx; if (cx < x0) x0 = cx;
        if (ax > x1) x1 = ax; if (bx > x1) x1 = bx; if (cx > x1) x1 = cx;
        if (ay < y0) y0 = ay; if (by < y0) y0 = by; if (cy < y0) y0 = cy;
        if (ay > y1) y1 = ay; if (by > y1) y1 = by; if (cy > y1) y1 = cy;
        if (az < z0) z0 = az; if (bz < z0) z0 = bz; if (cz < z0) z0 = cz;
        if (az > z1) z1 = az; if (bz > z1) z1 = bz; if (cz > z1) z1 = cz;
        const lax = ax - ox, laz = az - oz, lbx = bx - ox, lbz = bz - oz, lcx = cx - ox, lcz = cz - oz;
        const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const a2 = Math.sqrt(nx * nx + ny * ny + nz * nz);
        if (a2 < 1e-9) continue;
        // 평면 위 퍼짐(공분산)은 꼭짓점 개수가 아니라 면의 넓이로 가중한다. 삼각형을 어떻게 나눴는지에 따라 주 방향이 틀어지지 않게.
        // 삼각형 위 적분: ∫x = A·(Σx)/3, ∫x² = A·(Σx² + (Σx)²)/12
        { const w = a2 / 2, tx = lax + lbx + lcx, tz = laz + lbz + lcz;
          sx += w * tx / 3; sz += w * tz / 3; wsum += w;
          sxx += w * (lax * lax + lbx * lbx + lcx * lcx + tx * tx) / 12; szz += w * (laz * laz + lbz * lbz + lcz * lcz + tz * tz) / 12; sxz += w * (lax * laz + lbx * lbz + lcx * lcz + tx * tz) / 12; }
        proj += Math.abs(ny); sgn += ny;
        if (Math.abs(ny) < 0.3 * a2) {
          let ang = Math.atan2(nz, nx) % HALF;
          if (ang < 0) ang += HALF;
          let b = Math.floor(ang / HALF * 90);
          if (b > 89) b = 89;
          hist[b] += a2; hang[b] += a2 * ang;
        }
      }
      o.tris = n / 9;
      tris += o.tris;
      o.bb = { x0, y0, z0, x1, y1, z1 };
      o.h = n ? y1 - y0 : 0;
      // 닫힌 입체는 윗면과 아랫면이 겹쳐 투영되므로 절반, 한 겹짜리 면은 그대로.
      // 위·아래 방향 면적이 상쇄되는 정도로 닫힘 여부를 가린다.
      o.proj = proj * 0.25 * (1 + (proj > 0 ? Math.abs(sgn) / proj : 0));
      o._cov = { ox, oz, sx, sz, sxx, szz, sxz, cnt: wsum };
    }
    // 주 방향: 수직면 법선의 방향 분포에서 가장 두드러진 각
    let total = 0, best = 0, bi = 0;
    for (let i = 0; i < 90; i++) total += hist[i];
    for (let i = 0; i < 90; i++) {
      let s = 0;
      for (let k = -2; k <= 2; k++) s += hist[(i + k + 90) % 90];
      if (s > best) { best = s; bi = i; }
    }
    let G = 0, irrFaces = 0;
    if (total > 0) {
      let ws = 0, wsum = 0, near = 0;
      // 칸의 가운데 각이 아니라 칸 안 면들의 실제 각도 평균을 쓴다(축에 나란한 건물이 0.5° 틀어지지 않게)
      for (let k = -3; k <= 3; k++) { const j = (bi + k + 90) % 90, w = hist[j]; if (w <= 0) continue; ws += hang[j] + w * (bi + k < 0 ? -HALF : bi + k > 89 ? HALF : 0); wsum += w; }
      for (let k = -8; k <= 8; k++) near += hist[(bi + k + 90) % 90];
      G = wsum > 0 ? ws / wsum : 0;
      if (G > HALF / 2) G -= HALF;
      irrFaces = clamp(1 - near / total, 0, 1);
    }
    const cg = Math.cos(G), sg = Math.sin(G);
    for (const o of objs) {
      const c = o._cov, p = o.pos, n = o.tris * 9;
      let th = G;
      if (c.cnt > 0) {
        const mx = c.sx / c.cnt, mz = c.sz / c.cnt;
        const cxx = c.sxx / c.cnt - mx * mx, czz = c.szz / c.cnt - mz * mz, cxz = c.sxz / c.cnt - mx * mz;
        const tr = cxx + czz, det = cxx * czz - cxz * cxz;
        const dd = Math.sqrt(Math.max(0, tr * tr / 4 - det));
        const l1 = tr / 2 + dd, l2 = tr / 2 - dd;
        if (l2 <= 1e-9 || l1 / l2 > 1.5) th = 0.5 * Math.atan2(2 * cxz, cxx - czz);
      }
      const co = Math.cos(th), so = Math.sin(th);
      let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity, a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (let i = 0; i < n; i += 3) {
        const x = p[i], z = p[i + 2];
        const u = x * cg + z * sg, v = -x * sg + z * cg;
        if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v;
        const a = x * co + z * so, b = -x * so + z * co;
        if (a < a0) a0 = a; if (a > a1) a1 = a; if (b < b0) b0 = b; if (b > b1) b1 = b;
      }
      if (!n) { u0 = u1 = v0 = v1 = a0 = a1 = b0 = b1 = 0; }
      const da = a1 - a0, db = b1 - b0;
      o.len = Math.max(da, db); o.thk = Math.min(da, db);
      o.ang = da >= db ? th : th + HALF;
      o.r = { u0, u1, v0, v1 };
      delete o._cov;
    }
    model.angle = G;
    model.irrFaces = irrFaces;
    model.tris = tris;
    return model;
  }

  // ───────────── 2. 요소 분류 ─────────────
  // 도면층·객체 이름의 낱말로 부재를 가린다. 위에서부터 먼저 맞는 것을 쓴다.
  // 영어 약어(COLS·FNDN·FLOR·GLAZ·STRS·HRAL·CLNG 등)는 AIA CAD 도면층 지침의 낱말이고, Revit이 DWG로 내보낼 때 쓰는 이름이다.
  // 한 글자 구조 부호(C1·G1·B1·S1)는 'B1 = 지하 1층'처럼 뜻이 겹쳐 쓰지 않는다.
  const T = (w) => '(^|[^a-z])(' + w + ')([^a-z]|$)'; // 앞뒤가 영문자가 아닌 낱말
  const KEY = [
    // 건물이 아닌 것: 주변·조경·사람·가구, 도면 요소
    ['exclude', new RegExp('(terrain|topo|context|surround|neighbo|entourage|tree|shrub|landscap|lawn|grass|vehicle|people|person|human|furni|casework|cabinet|appliance|annotation|dimension|centerline|hatch|underlay|floor\\s*plan|site\\s*plan|' +
      T('plants?(?!\\s*room)|planter|planting|cars?|dims?|text|grids?|axis|axes|anno|furn|plnt|cswk|road|street|sidewalk|image|jpe?g|png') +
      '|지형|땅|지반면|지표면|등고선?|콘타|contour|흙막이|가시설|외부\\s*바닥|바닥\\s*포장|포장|paving|pavement|주변|인접\\s*(건물|대지)|수목|나무|식재|조경|잔디|차량|자동차|사람|인물|가구|집기|치수|문자|주석|그리드|축선|중심선|해치|도곽|배경|도로|보도|평면도|입면도|단면도|배치도|이미지)', 'i')],
    // 대지 경계: 건물 계산에서는 빼고 대지 분석에서 읽는다
    ['site', /((^|[^a-z])(site|lot|parcel)([^a-z]|$)|ifcsite|대지|부지|필지|지적)/i],
    // 구조가 아닌 마감·개구부·난간: '벽 단열', '바닥 마감', '계단 난간'처럼 구조 낱말과 함께 나와도 구조로 보지 않는다
    ['other', new RegExp('(railing|handrail|guardrail|balust|ceiling|flooring|finish|insulat|plaster|gypsum|membrane|waterproof|carpet|' +
      T('doors?|hral|clng|paint(ing|ed)?|tiles?') +
      '|난간|핸드레일|천장|천정|도어|출입문|방화문|^문$|마감|단열|미장|석고|방수|도장|타일|장식|몰딩|철물|브라켓|브래킷|앵커|볼트|ornament|decor|molding|moulding|hardware|bracket|' + T('trim') + ')', 'i')],
    ['column', new RegExp('(column|pillar|' + T('cols?|posts?') + '|기둥)', 'i')],
    ['slab', /fram[\s_\-:]+deck/i],
    ['beam', new RegExp('(beam|girder|joist|truss|rafter|purlin|lintel|bracing|framing|' + T('braces?|fram|jois|brac') + '|거더|트러스|가새|브레이스|서까래|구조\\s*프레임|큰\\s*보|작은\\s*보|테두리\\s*보|(^|[\\s_\\-:/])보($|[\\s_\\-:/\\d]))', 'i')],
    ['stair', new RegExp('(stair|' + T('ramps?|steps?|strs') + '|계단|경사로|램프)', 'i')],
    ['slab', new RegExp('(slab|floor|' + T('decks?|decking|flor') + '|슬래브|슬라브|바닥|데크)', 'i')],
    ['roof', /((^|[^p])roof|지붕|옥상)/i],
    ['found', new RegExp('(foundation|footing|' + T('fndn|ftng|piles?|raft') + '|기초|말뚝|파일)', 'i')],
    ['env', new RegExp('(glass|glaz|curtain\\s*(wall|panel|system|grid)|curtainwall|window|mullion|fa[cç]ade|louver|louvre|panel|clad|' + T('skin|sash') + '|유리|창호|창문|창틀|^창$|커튼월|커튼\\s*패널|외장|외피|루버|패널|멀리언|새시|샤시|샷시)', 'i')],
    ['wall', /(wall|core|partition|벽|코어|칸막이|파티션)/i],
    // 설비·기기: 구조 낱말이 없을 때만('강관 기둥'은 기둥)
    ['other', new RegExp('(' + T('ducts?|pipes?|piping|hvac|mep|plumbing|sprinklers?|eqpm|fixt|lite|lifts?|ev') + '|lighting|fixture|equipment|sanitary|elevator|escalator|덕트|배관|위생기구|조명기구|스프링클러|엘베|엘리베이터|승강기|에스컬레이터)', 'i')],
    ['mass', /(mass|volume|매스|볼륨)/i]
  ];
  function hintCat(text) {
    if (!text) return null;
    const t = String(text).trim();
    for (const [cat, re] of KEY) if (re.test(t)) return cat;
    return null;
  }
  // 알아본 방법: type(파일이 알려 준 종류) · name(도면층·객체 이름) · shape(모양으로 추정) · none(알 수 없음)
  function guess(o) {
    if (o.cat) return { cat: o.cat, by: 'type' };
    const full = hintCat(o.layer), leaf = o.layer && String(o.layer).indexOf('::') >= 0 ? hintCat(String(o.layer).split('::').pop()) : null;
    const hint = (full === 'exclude' || full === 'site' ? full : leaf || full) || hintCat(o.name);
    if (hint) return { cat: hint, by: 'name' };
    const h = o.h, L = o.len, t = o.thk;
    let c = 'other';
    if (h <= 0.9 && t >= 1.2 && L >= 1.5 && o.proj >= 2) c = 'slab';
    else if (h >= 1.8 && L <= 1.8 && t >= 0.1 && L / Math.max(t, 0.01) <= 4.5) c = 'column';
    else if (h >= 1.5 && t < 0.07 && L >= 0.6) c = 'env';
    else if (h >= 1.8 && t <= 0.9 && L >= 1.0 && L / Math.max(t, 0.01) >= 2.5) c = 'wall';
    else if (h <= 1.8 && t <= 1.2 && L >= 2.0 && L / Math.max(t, h) >= 3) c = 'beam';
    else if (h >= 2.5 && t >= 3) c = 'mass';
    return { cat: c, by: c === 'other' ? 'none' : 'shape' };
  }
  function guessCat(o) { return guess(o).cat; }
  function layerKey(o) { return o.layer || '(레이어 없음)'; }
  // catMap: 도면층 이름 → 분류, objMap: 객체 번호 → 분류(3D 화면에서 하나씩 고친 것, 도면층보다 먼저)
  function assignCats(model, catMap, objMap) {
    catMap = catMap || {}; objMap = objMap || {};
    model.objects.forEach((o, i) => {
      const g = guess(o), one = objMap[i], m = catMap[layerKey(o)];
      o.i = i; o.auto = g.cat; o.by = g.by;
      if (one && one !== 'auto') { o.c = one; o.src = 'user'; }
      else if (m && m !== 'auto') { o.c = m; o.src = 'user'; }
      else { o.c = o.auto; o.src = o.by; }
    });
    // 본체에서 멀리 떨어진 요소(옆에 빼 둔 부품·복사본)는 뺀다: 평면에서 가까운 요소끼리 묶어, 가장 큰 묶음에서 15 m 넘게 떨어진 작은 묶음(요소의 2% 이하)을 제외로 돌린다. 직접 분류한 것은 건드리지 않는다
    model.far = 0;
    const act = model.objects.filter((o) => o.c !== 'exclude' && o.c !== 'site' && o.tris && o.bb);
    if (act.length >= 20) {
      const g = 6, cells = new Map(), par = act.map((_, i) => i);
      const find = (i) => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
      act.forEach((o, i) => {
        const x0 = Math.floor((o.bb.x0 - 3) / g), x1 = Math.floor((o.bb.x1 + 3) / g), z0 = Math.floor((o.bb.z0 - 3) / g), z1 = Math.floor((o.bb.z1 + 3) / g);
        if ((x1 - x0 + 1) * (z1 - z0 + 1) > 4000) return;
        for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) { const k = x + ',' + z, j = cells.get(k); if (j == null) cells.set(k, i); else { const a = find(i), b = find(j); if (a !== b) par[a] = b; } }
      });
      const cl = new Map();
      act.forEach((o, i) => { const r = find(i); let c = cl.get(r); if (!c) cl.set(r, c = { n: 0, x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity, list: [] }); c.n++; c.list.push(o); if (o.bb.x0 < c.x0) c.x0 = o.bb.x0; if (o.bb.x1 > c.x1) c.x1 = o.bb.x1; if (o.bb.z0 < c.z0) c.z0 = o.bb.z0; if (o.bb.z1 > c.z1) c.z1 = o.bb.z1; });
      let main = null; for (const c of cl.values()) if (!main || c.n > main.n) main = c;
      for (const c of cl.values()) {
        if (c === main || c.n > Math.max(3, 0.02 * act.length)) continue;
        const gap = Math.max(0, c.x0 - main.x1, main.x0 - c.x1, c.z0 - main.z1, main.z0 - c.z1);
        if (gap <= 15) continue;
        for (const o of c.list) { if (o.src === 'user') continue; o.c = 'exclude'; o.src = 'far'; model.far++; }
      }
    }
  }
  function layersOf(model) {
    const map = new Map();
    for (const o of model.objects) {
      const k = layerKey(o);
      let e = map.get(k);
      if (!e) map.set(k, e = { key: k, count: 0, tris: 0, cats: {}, bys: {} });
      e.count++; e.tris += o.tris;
      e.cats[o.auto] = (e.cats[o.auto] || 0) + 1;
      e.bys[o.by] = (e.bys[o.by] || 0) + 1;
    }
    const out = [...map.values()];
    const top = (m) => Object.keys(m).sort((a, b) => m[b] - m[a])[0];
    for (const e of out) { e.auto = top(e.cats); e.by = top(e.bys); e.mixed = Object.keys(e.cats).length > 1; }
    out.sort((a, b) => b.count - a.count);
    return out;
  }
  // 알아본 방법별 객체 수(대지·제외는 빼고 센다)
  function recogOf(model) {
    const r = { total: 0, type: 0, name: 0, shape: 0, none: 0, user: 0 };
    for (const o of model.objects) { if (!o.tris && o.c !== 'site') continue; r.total++; r[o.src] = (r[o.src] || 0) + 1; }
    return r;
  }

  // ───────────── 3. 단면 래스터(매스 모델의 층 면적) ─────────────
  function sectionRaster(objs, y, G, ext) {
    const cg = Math.cos(G), sg = Math.sin(G);
    const span = Math.max(ext.u1 - ext.u0, ext.v1 - ext.v0, 1);
    const c = clamp(span / 320, 0.15, 1.5);
    const W = Math.ceil((ext.u1 - ext.u0) / c) + 4, Hh = Math.ceil((ext.v1 - ext.v0) / c) + 4;
    const g = new Uint8Array(W * Hh);
    const line = (ua, va, ub, vb) => {
      const steps = Math.max(1, Math.ceil(Math.max(Math.abs(ub - ua), Math.abs(vb - va)) / (c * 0.5)));
      for (let k = 0; k <= steps; k++) {
        const t = k / steps;
        const iu = Math.floor((ua + (ub - ua) * t - ext.u0) / c) + 2, iv = Math.floor((va + (vb - va) * t - ext.v0) / c) + 2;
        if (iu >= 0 && iu < W && iv >= 0 && iv < Hh) g[iv * W + iu] = 1;
      }
    };
    for (const o of objs) {
      if (o.bb.y0 > y || o.bb.y1 < y) continue;
      const p = o.pos, n = o.tris * 9;
      for (let i = 0; i < n; i += 9) {
        const ya = p[i + 1], yb = p[i + 4], yc = p[i + 7];
        if ((ya > y && yb > y && yc > y) || (ya < y && yb < y && yc < y)) continue;
        const pts = [];
        const edge = (j, k) => {
          const y1 = p[i + j * 3 + 1], y2 = p[i + k * 3 + 1];
          if ((y1 - y) * (y2 - y) >= 0) return;
          const t = (y - y1) / (y2 - y1);
          const x = p[i + j * 3] + (p[i + k * 3] - p[i + j * 3]) * t, z = p[i + j * 3 + 2] + (p[i + k * 3 + 2] - p[i + j * 3 + 2]) * t;
          pts.push(x * cg + z * sg, -x * sg + z * cg);
        };
        edge(0, 1); edge(1, 2); edge(2, 0);
        if (pts.length >= 4) line(pts[0], pts[1], pts[2], pts[3]);
      }
    }
    // 바깥에서 채워 들어가 닿지 않는 칸이 내부
    const stack = new Int32Array(W * Hh);
    let sp = 0;
    stack[sp++] = 0; g[0] = 2;
    while (sp) {
      const k = stack[--sp];
      const iu = k % W, iv = (k / W) | 0;
      if (iu > 0 && g[k - 1] === 0) { g[k - 1] = 2; stack[sp++] = k - 1; }
      if (iu < W - 1 && g[k + 1] === 0) { g[k + 1] = 2; stack[sp++] = k + 1; }
      if (iv > 0 && g[k - W] === 0) { g[k - W] = 2; stack[sp++] = k - W; }
      if (iv < Hh - 1 && g[k + W] === 0) { g[k + W] = 2; stack[sp++] = k + W; }
    }
    let cells = 0, edges = 0, iu0 = W, iu1 = -1, iv0 = Hh, iv1 = -1;
    for (let iv = 1; iv < Hh - 1; iv++) {
      for (let iu = 1; iu < W - 1; iu++) {
        const k = iv * W + iu;
        if (g[k] === 2) continue;
        cells++;
        if (iu < iu0) iu0 = iu; if (iu > iu1) iu1 = iu; if (iv < iv0) iv0 = iv; if (iv > iv1) iv1 = iv;
        if (g[k - 1] === 2) edges++; if (g[k + 1] === 2) edges++; if (g[k - W] === 2) edges++; if (g[k + W] === 2) edges++;
      }
    }
    if (!cells) return { area: 0, perim: 0, r: null };
    const perim = edges * c * 0.96;
    const area = Math.max(0, cells * c * c - 0.5 * c * perim);
    return {
      area, perim,
      r: { u0: ext.u0 + (iu0 - 2) * c, u1: ext.u0 + (iu1 - 1) * c, v0: ext.v0 + (iv0 - 2) * c, v1: ext.v0 + (iv1 - 1) * c }
    };
  }

  // 수평 판(슬래브·바닥 마감)들의 평면 투영을 격자에 칠해 겹침 없는 면적을 구한다
  function plateRaster(list, G, ext) {
    const m = plateMask(list, G, ext), g = m.g, W = m.W, Hh = m.Hh, c = m.c;
    let cells = 0, edges = 0, i0 = W, i1 = -1, j0 = Hh, j1 = -1;
    for (let j = 0; j < Hh; j++) for (let k = 0; k < W; k++) {
      if (!g[j * W + k]) continue;
      cells++;
      if (k < i0) i0 = k; if (k > i1) i1 = k; if (j < j0) j0 = j; if (j > j1) j1 = j;
      if (k === 0 || !g[j * W + k - 1]) edges++; if (k === W - 1 || !g[j * W + k + 1]) edges++;
      if (j === 0 || !g[(j - 1) * W + k]) edges++; if (j === Hh - 1 || !g[(j + 1) * W + k]) edges++;
    }
    if (!cells) return null;
    return { area: cells * c * c, perim: edges * c * 0.97, r: { u0: ext.u0 + i0 * c, u1: ext.u0 + (i1 + 1) * c, v0: ext.v0 + j0 * c, v1: ext.v0 + (j1 + 1) * c } };
  }
  // 평면 격자에 판이 덮는 칸을 표시한다
  function plateMask(list, G, ext, into) {
    const cg = Math.cos(G), sg = Math.sin(G);
    const span = Math.max(ext.u1 - ext.u0, ext.v1 - ext.v0, 1);
    const c = clamp(span / 420, 0.1, 0.6);
    const W = Math.ceil((ext.u1 - ext.u0) / c) + 2, Hh = Math.ceil((ext.v1 - ext.v0) / c) + 2;
    const g = into && into.length === W * Hh ? into : new Uint8Array(W * Hh);
    for (const o of list) {
      const p = o.pos, n = o.tris * 9;
      for (let i = 0; i < n; i += 9) {
        const ux = p[i + 3] - p[i], uy = p[i + 4] - p[i + 1], uz = p[i + 5] - p[i + 2];
        const vx = p[i + 6] - p[i], vy = p[i + 7] - p[i + 1], vz = p[i + 8] - p[i + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        if (ny * ny < 0.49 * (nx * nx + ny * ny + nz * nz) || ny === 0) continue;
        const au = (p[i] * cg + p[i + 2] * sg - ext.u0) / c, av = (-p[i] * sg + p[i + 2] * cg - ext.v0) / c;
        const bu = (p[i + 3] * cg + p[i + 5] * sg - ext.u0) / c, bv = (-p[i + 3] * sg + p[i + 5] * cg - ext.v0) / c;
        const cu = (p[i + 6] * cg + p[i + 8] * sg - ext.u0) / c, cv = (-p[i + 6] * sg + p[i + 8] * cg - ext.v0) / c;
        const den = (bv - cv) * (au - cu) + (cu - bu) * (av - cv);
        if (Math.abs(den) < 1e-12) continue;
        const i0 = Math.max(0, Math.floor(Math.min(au, bu, cu))), i1 = Math.min(W - 1, Math.ceil(Math.max(au, bu, cu)));
        const j0 = Math.max(0, Math.floor(Math.min(av, bv, cv))), j1 = Math.min(Hh - 1, Math.ceil(Math.max(av, bv, cv)));
        for (let j = j0; j <= j1; j++) {
          const y = j + 0.5;
          for (let k = i0; k <= i1; k++) {
            const x = k + 0.5;
            const l1 = ((bv - cv) * (x - cu) + (cu - bu) * (y - cv)) / den;
            const l2 = ((cv - av) * (x - cu) + (au - cu) * (y - cv)) / den;
            if (l1 >= -1e-6 && l2 >= -1e-6 && l1 + l2 <= 1 + 1e-6) g[j * W + k] = 1;
          }
        }
      }
    }
    return { g, W, Hh, c };
  }

  // 층 묶기: 높이가 다른 슬래브 묶음(levels)을 '층'으로 묶는다.
  // 평면에서 겹쳐 쌓인 슬래브만 서로 다른 층으로 센다. 옆으로 나란히 놓여 높이만 다른 슬래브(스플릿 레벨, 동마다 다른 바닥 높이)는 같은 층이다.
  // 위·아래 층 사이에 끼어 있고 둘보다 훨씬 좁은 판은 중층으로 보고 아래층에 붙인다(면적은 더하되 층수는 늘리지 않는다).
  function stackLevels(levels, G, ext, note, covers) {
    const HMIN = 2.2;
    // 칸 표시와 함께 채워진 칸의 번호 목록을 만들어 두고, 겹침은 짧은 쪽 목록으로 센다
    const L = levels.map((l) => { const m = plateMask(l.objs, G, ext), ix = []; for (let i = 0; i < m.g.length; i++) if (m.g[i]) ix.push(i); return { l, m, ix, a: ix.length * m.c * m.c, y: l.y, rank: -1, mezz: null }; });
    const ovC = new Map();
    const ov = (p, q) => { const key = p.y < q.y ? p.y + '|' + q.y : q.y + '|' + p.y; let v = ovC.get(key); if (v != null) return v; const S2 = p.ix.length <= q.ix.length ? p : q, B = (S2 === p ? q : p).m.g; let n = 0; for (let i = 0; i < S2.ix.length; i++) if (B[S2.ix[i]]) n++; v = n * p.m.c * p.m.c; ovC.set(key, v); return v; };
    // 중층
    if (typeof process !== 'undefined' && process.env && process.env.LVDBG) console.log('levels', L.map((q) => q.y.toFixed(2) + ':' + Math.round(q.a)).join(' '));
    for (let i = 1; i < L.length - 1; i++) {
      const m = L[i]; let lo = null, hi = null;
      for (let j = i - 1; j >= 0; j--) if (ov(L[j], m) >= 0.5 * m.a) { lo = L[j]; break; }
      for (let j = i + 1; j < L.length; j++) if (ov(L[j], m) >= 0.3 * m.a) { hi = L[j]; break; }
      if (lo && hi && !lo.mezz && m.y - lo.y < 3.4 && hi.y - m.y < 3.4 && m.a <= 0.5 * Math.min(lo.a, hi.a) && ov(lo, hi) >= 0.3 * Math.min(lo.a, hi.a)) m.mezz = lo;
    }
    const S = L.filter((q) => !q.mezz);
    // 위가 덮였는지: 그 판보다 1.5 m 이상 높은 곳에 덮개가 평면의 1/4도 없으면 낮은 부분의 지붕이나 테라스로 본다
    // 덮개는 슬래브만이 아니라 그 위에 있는 모든 것의 수평 면(지붕 패널·유리 지붕·천장)으로 본다. 위에서부터 내려오며 한 번씩만 그려 넣는다
    const ups = (covers || []).slice().sort((a2, b2) => b2.bb.y0 - a2.bb.y0), U = new Uint8Array(L.length ? L[0].m.g.length : 0);
    let ui = 0;
    for (const q of L.slice().sort((a2, b2) => b2.y - a2.y)) {
      const add = []; while (ui < ups.length && ups[ui].bb.y0 >= q.y + 1.5) add.push(ups[ui++]);
      if (add.length) plateMask(add, G, ext, U);
      let hit = 0; for (let i = 0; i < q.ix.length; i++) if (U[q.ix[i]]) hit++;
      q.cover = q.ix.length ? hit / q.ix.length : 0;
    }
    if (typeof process !== 'undefined' && process.env && process.env.LVDBG) console.log('cover', L.map((q) => q.y.toFixed(2) + ':' + q.cover.toFixed(2)).join(' '));
    // 층 번호: 아래에 겹쳐 있는 슬래브보다 HMIN 이상 높으면 한 층 위
    for (let i = 0; i < S.length; i++) {
      const c = S[i]; let r = -1, any = false;
      for (let j = 0; j < i; j++) { const a2 = S[j]; if (ov(a2, c) >= Math.max(2, 0.1 * Math.min(a2.a, c.a))) { any = true; r = Math.max(r, a2.rank + (c.y - a2.y >= HMIN ? 1 : 0)); } }
      if (!any && i > 0) { let bd = Infinity; for (let j = 0; j < i; j++) { const d = Math.abs(S[j].y - c.y); if (d < bd) { bd = d; r = S[j].rank + (c.y - S[j].y >= HMIN && d === c.y - S[j].y && bd >= HMIN && j === i - 1 ? 0 : 0); } } }
      c.rank = Math.max(0, r);
    }
    // 아래에 겹친 슬래브가 없는 판(다른 동의 바닥·튀어나온 판)은 높이가 가장 가까운 층에 붙였다. 층마다 가장 넓은 판의 높이를 그 층의 높이로 쓴다
    const by = new Map();
    for (const c of S) { if (!by.has(c.rank)) by.set(c.rank, []); by.get(c.rank).push(c); }
    let out = [], split = 0;
    for (const k of Array.from(by.keys()).sort((a2, b2) => a2 - b2)) {
      const g = by.get(k), main = g.slice().sort((a2, b2) => b2.a - a2.a)[0];
      // 위가 열린 판(낮은 부분의 지붕·테라스)은 바닥면적에서 뺀다. 그 층의 판이 모두 열려 있으면(맨 위 지붕) 그대로 둔다
      const inn = g.filter((q) => q.cover >= 0.25), use = inn.length ? inn : g; if (inn.length) note.open = (note.open || 0) + (g.length - inn.length);
      const objs = [].concat.apply([], use.map((q) => q.l.objs));
      const r = g.reduce((r2, q) => ({ u0: Math.min(r2.u0, q.l.r.u0), u1: Math.max(r2.u1, q.l.r.u1), v0: Math.min(r2.v0, q.l.r.v0), v1: Math.max(r2.v1, q.l.r.v1) }), { u0: Infinity, u1: -Infinity, v0: Infinity, v1: -Infinity });
      const ys = g.map((q) => q.y); if (Math.max.apply(null, ys) - Math.min.apply(null, ys) >= 0.6) split++;
      const mz = L.filter((q) => q.mezz && g.indexOf(q.mezz) >= 0);
      out.push({ y: main.y, top: main.l.top, area: g.reduce((n, q) => n + q.a, 0), objs, r, parts: g.map((q) => ({ y: q.y, a: q.a })), mezzA: mz.reduce((n, q) => n + q.a, 0), mezzN: mz.length, cover: main.a });
    }
    // 높이가 뒤집히거나 너무 붙은 층은 합친다
    const fin = [];
    for (const l of out) { const q = fin[fin.length - 1]; if (q && l.y - q.y < 1.5) { q.objs = q.objs.concat(l.objs); q.area = Math.max(q.area, l.area); q.mezzA += l.mezzA; q.mezzN += l.mezzN; q.r = { u0: Math.min(q.r.u0, l.r.u0), u1: Math.max(q.r.u1, l.r.u1), v0: Math.min(q.r.v0, l.r.v0), v1: Math.max(q.r.v1, l.r.v1) }; } else fin.push(l); }
    note.split = split; note.mezz = L.filter((q) => q.mezz).length;
    return fin;
  }

  // 모델에 그린 대지(면)에서 지표면 높이를 읽는다.
  // 평면을 격자로 나눠 칸마다 가장 높은 면의 높이를 잡고(두께가 있는 덩어리는 윗면만 남는다), 칸들의 가운데 값을 쓴다.
  // 가운데 값이라 터파기 구덩이처럼 좁게 꺼진 곳에 끌려가지 않는다. 건축법의 가중평균 지표면을 어림한 값이다
  function groundOf(model) {
    const site = model.objects.filter((o) => o.c === 'site' && o.tris && o.pos);
    let z0 = Infinity, z1 = -Infinity, zs = 0, n = 0, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const o of site) { const p = o.pos; for (let i = 0; i < o.tris * 9; i += 3) {
      const y = p[i + 1]; if (y < z0) z0 = y; if (y > z1) z1 = y; zs += y; n++;
      if (p[i] < x0) x0 = p[i]; if (p[i] > x1) x1 = p[i]; if (p[i + 2] < y0) y0 = p[i + 2]; if (p[i + 2] > y1) y1 = p[i + 2]; } }
    if (n < 3) return null;
    if (z1 - z0 <= 0.3) return { g: zs / n, kind: 'flat', relief: z1 - z0 };
    const c = Math.max((x1 - x0), (y1 - y0), 1) / 48, W = Math.ceil((x1 - x0) / c) + 1, H = Math.ceil((y1 - y0) / c) + 1;
    const top = new Float32Array(W * H).fill(-Infinity);
    const put = (gx, gy, h) => { if (gx >= 0 && gy >= 0 && gx < W && gy < H) { const k = gy * W + gx; if (h > top[k]) top[k] = h; } };
    for (const o of site) { const p = o.pos; for (let i = 0; i < o.tris * 9; i += 9) {
      const ax = (p[i] - x0) / c, ay = (p[i + 2] - y0) / c, bx = (p[i + 3] - x0) / c, by = (p[i + 5] - y0) / c, cx = (p[i + 6] - x0) / c, cy = (p[i + 8] - y0) / c;
      const ah = p[i + 1], bh = p[i + 4], ch = p[i + 7];
      const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
      put(Math.floor((ax + bx + cx) / 3), Math.floor((ay + by + cy) / 3), (ah + bh + ch) / 3);
      if (Math.abs(den) < 1e-9) continue; // 세로로 선 면
      const gx0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), gx1 = Math.min(W - 1, Math.ceil(Math.max(ax, bx, cx)));
      const gy0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), gy1 = Math.min(H - 1, Math.ceil(Math.max(ay, by, cy)));
      for (let gy = gy0; gy <= gy1; gy++) for (let gx = gx0; gx <= gx1; gx++) {
        const px = gx + 0.5, py = gy + 0.5;
        const l1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / den, l2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / den, l3 = 1 - l1 - l2;
        if (l1 >= -1e-6 && l2 >= -1e-6 && l3 >= -1e-6) put(gx, gy, l1 * ah + l2 * bh + l3 * ch);
      } } }
    const hs = []; for (let k = 0; k < top.length; k++) if (top[k] > -Infinity) hs.push(top[k]);
    if (!hs.length) return { g: zs / n, kind: 'terrain', relief: z1 - z0 };
    hs.sort((a, b) => a - b);
    const g = hs[Math.floor(hs.length / 2)];
    const relief = hs[Math.floor(hs.length * 0.95)] - hs[Math.floor(hs.length * 0.05)];
    return { g, kind: relief <= 0.3 ? 'box' : 'terrain', relief };
  }

  // ───────────── 4. 계획안 요약 ─────────────
  const BASEMENT_RE = /^\s*(b\s*-?\d|지하|base|basement|keller|ug\b|u\d|sous|cellar|sub|lower\s*level|-\d)/i;

  function summarize(model, s) {
    const G = model.angle || 0;
    const cg = Math.cos(G), sg = Math.sin(G);
    const use = byId(D.USES, s.use);
    const ov = s.ov || {};
    const objs = model.objects.filter((o) => o.c !== 'exclude' && o.c !== 'site' && o.tris > 0);
    const counts = {};
    for (const o of objs) counts[o.c] = (counts[o.c] || 0) + 1;
    if (!objs.length) return null;

    let yMin = Infinity, yMax = -Infinity;
    const ext = { u0: Infinity, u1: -Infinity, v0: Infinity, v1: -Infinity };
    for (const o of objs) {
      if (o.bb.y0 < yMin) yMin = o.bb.y0;
      if (o.bb.y1 > yMax) yMax = o.bb.y1;
      if (o.r.u0 < ext.u0) ext.u0 = o.r.u0; if (o.r.u1 > ext.u1) ext.u1 = o.r.u1;
      if (o.r.v0 < ext.v0) ext.v0 = o.r.v0; if (o.r.v1 > ext.v1) ext.v1 = o.r.v1;
    }
    const world = (u, v) => [u * cg - v * sg, u * sg + v * cg];

    // 레벨: 슬래브 윗면 높이를 묶는다
    const plates = objs.filter((o) => (o.c === 'slab' && o.proj >= 1) || (o.c === 'roof' && o.h <= 1.2 && o.proj >= 4) || (o.c === 'found' && o.proj >= 20));
    plates.sort((a, b) => a.bb.y1 - b.bb.y1);
    let levels = [];
    for (const o of plates) {
      const t = o.bb.y1;
      const c = levels[levels.length - 1];
      if (c && t - c.top <= 0.45) {
        c.area += o.proj; c.ys += t * o.proj; c.top = Math.max(c.top, t); c.objs.push(o);
        c.r.u0 = Math.min(c.r.u0, o.r.u0); c.r.u1 = Math.max(c.r.u1, o.r.u1); c.r.v0 = Math.min(c.r.v0, o.r.v0); c.r.v1 = Math.max(c.r.v1, o.r.v1);
      } else levels.push({ top: t, area: o.proj, ys: t * o.proj, objs: [o], r: { u0: o.r.u0, u1: o.r.u1, v0: o.r.v0, v1: o.r.v1 } });
    }
    const maxA = levels.reduce((m, l) => Math.max(m, l.area), 0);
    const lvNote = { plates: plates.length, raw: levels.length, small: 0, merged: 0, src: 'slab' };
    levels = levels.filter((l) => l.area >= Math.max(0.08 * maxA, 8));
    lvNote.small = lvNote.raw - levels.length;
    levels.forEach((l) => { l.y = l.ys / l.area; });
    const rawLv = levels.slice(); // 묶기 전의 슬래브 높이 묶음(도면 레벨과 맞출 때 쓴다)
    {
      // 층 묶기는 형상과 분류에만 달려 있으므로(검토 조건과 무관) 한 번 계산한 결과를 모델에 적어 두고 다시 쓴다
      const before = levels.length;
      if (levels.length >= 2) {
        const covers = objs.filter((o) => o.tris > 0 && o.proj >= 4 && (o.c === 'slab' || o.c === 'roof' || o.c === 'env' || o.c === 'other' || o.c === 'found' || o.c === 'stair'));
        const key = levels.map((l) => l.y.toFixed(3) + ':' + l.objs.length + ':' + Math.round(l.area)).join('|') + '#' + covers.length + '#' + G.toFixed(5) + '#' + [ext.u0, ext.u1, ext.v0, ext.v1].map((v) => v.toFixed(2)).join(',');
        let hit = model._stk && model._stk.key === key ? model._stk : null;
        if (!hit) { const nt = {}; hit = model._stk = { key, fin: stackLevels(levels, G, ext, nt, covers), nt }; }
        levels = hit.fin.map((l) => Object.assign({}, l, { objs: l.objs.slice(), r: Object.assign({}, l.r) }));
        lvNote.split = hit.nt.split || 0; lvNote.mezz = hit.nt.mezz || 0; lvNote.open = hit.nt.open || 0;
      }
      lvNote.merged = before - levels.length;
    }

    // 도면(PDF)에서 읽은 층 레벨이 있으면 그 레벨로 층을 나눈다.
    // 도면 높이(±0 기준)와 모델 높이의 차이는 도면에 적힌 레벨 표기들이 모델의 슬래브 높이와 가장 많이 겹치는 값으로 맞춘다(직접 넣은 값이 있으면 그 값).
    const dw = model.dwg && !model.sample && model.dwg.on !== false && model.dwg.levels && model.dwg.levels.length >= 2 ? model.dwg : null;
    if (dw && rawLv.length >= 2) {
      const marks = dw.marks && dw.marks.length ? dw.marks : dw.levels.map((x) => [x.z, 1]);
      const scoreOf = (off) => { let sc = 0, hit = 0; for (const mk of marks) { let bd = Infinity; for (const c of rawLv) { const d2 = Math.abs(c.y - (mk[0] + off)); if (d2 < bd) bd = d2; } if (bd <= 0.25) { sc += mk[1] * (1 - bd / 0.5); hit += mk[1]; } } return { sc, hit }; };
      let off = dw.off, auto = false, best = null;
      if (off == null || off === '' || !isFinite(off)) {
        auto = true;
        for (const c of rawLv) for (const mk of marks) { const o2 = c.y - mk[0], r2 = scoreOf(o2); if (!best || r2.sc > best.sc + 1e-9) best = { off: o2, sc: r2.sc, hit: r2.hit }; }
        // 같은 점수대의 후보를 평균해 다듬는다
        if (best) { let so = 0, sn = 0; for (const c of rawLv) for (const mk of marks) { const o2 = c.y - mk[0]; if (Math.abs(o2 - best.off) <= 0.12) { so += o2 * mk[1]; sn += mk[1]; } } const o3 = sn ? so / sn : best.off, r3 = scoreOf(o3); if (r3.sc >= best.sc) best = { off: o3, sc: r3.sc, hit: r3.hit }; }
        off = best ? best.off : 0;
      } else off = +off;
      const total = marks.reduce((a, mk) => a + mk[1], 0), sc0 = scoreOf(off);
      const dl = dw.levels.map((x) => ({ name: x.name, z: x.z, y: x.z + off, roof: !!x.roof, below: !!x.below })).sort((a, b) => a.y - b.y);
      const outL = dl.map((x) => ({ y: x.y, area: 0, ys: 0, objs: [], r: null, dname: x.name, dz: x.z, droof: x.roof, dbelow: x.below, snapA: 0, snapY: null, nearD: Infinity, nearY: null, lo: Infinity }));
      for (const c of rawLv) {
        // 그 판이 속한 층: 판보다 낮거나 1.2 m 안에 있는 도면 레벨 가운데 가장 높은 층(단차로 내려앉은 바닥은 아래층에 넣지 않고 그 층에 둔다)
        let bi = 0;
        outL.forEach((o2, i) => { if (dl[i].y <= c.y + 1.2) bi = i; });
        const o2 = outL[bi], bd = Math.abs(c.y - dl[bi].y);
        o2.objs = o2.objs.concat(c.objs); o2.area = Math.max(o2.area, c.area) + 0.5 * Math.min(o2.area, c.area);
        o2.r = o2.r ? { u0: Math.min(o2.r.u0, c.r.u0), u1: Math.max(o2.r.u1, c.r.u1), v0: Math.min(o2.r.v0, c.r.v0), v1: Math.max(o2.r.v1, c.r.v1) } : { u0: c.r.u0, u1: c.r.u1, v0: c.r.v0, v1: c.r.v1 };
        if (bd <= 1.2 && c.area > o2.snapA) { o2.snapA = c.area; o2.snapY = c.y; }
        if (bd <= 0.3 && bd < o2.nearD) { o2.nearD = bd; o2.nearY = c.y; }
        if (c.y < o2.lo) o2.lo = c.y;
      }
      // 층 바닥 높이: 도면 레벨과 0.3 m 안에서 맞는 판이 있으면 그 판, 없으면 1.2 m 안의 가장 넓은 판. 맨 아래층은 가장 낮은 판(그 층의 부재가 모두 들어오게)
      outL.forEach((o2, i) => { if (o2.nearY != null) o2.snapY = o2.nearY; o2.snapped = o2.snapY != null; o2.y = i === 0 && isFinite(o2.lo) ? Math.min(o2.lo, o2.snapY != null ? o2.snapY : o2.lo) : (o2.snapY != null ? o2.snapY : o2.y); if (!o2.r) o2.r = ext; });
      const useL = []; for (const o2 of outL) { if (!useL.length || o2.y - useL[useL.length - 1].y >= 1.6) useL.push(o2); }
      if (useL.length >= 2 && (!auto || sc0.hit >= Math.max(2, 0.3 * total))) {
        for (const o2 of useL) { if (!o2.objs.length) { o2.virtual = true; o2.area = (o2.r.u1 - o2.r.u0) * (o2.r.v1 - o2.r.v0) * 0.8; o2.perim = 2 * ((o2.r.u1 - o2.r.u0) + (o2.r.v1 - o2.r.v0)); } }
        levels = useL; lvNote.src = 'dwg';
        lvNote.dwg = { off, auto, hit: sc0.hit, total, rows: useL.map((o2) => ({ name: o2.dname, z: o2.dz, y: o2.y, snapped: !!o2.snapped })) };
      } else lvNote.dwg = { off, auto, hit: sc0.hit, total, failed: true };
    }

    const cols = objs.filter((o) => o.c === 'column');
    const walls = objs.filter((o) => o.c === 'wall' && o.thk >= 0.1 && o.len >= 0.8);
    const beams = objs.filter((o) => o.c === 'beam' && o.len >= 1.5);

    // 슬래브가 없는 골조 모델: 보 윗면으로 레벨을 추정
    if (levels.length < 2 && beams.length >= 4) {
      const bs = beams.slice().sort((a, b) => a.bb.y1 - b.bb.y1);
      let cl = [];
      for (const o of bs) {
        const c = cl[cl.length - 1];
        if (c && o.bb.y1 - c.top <= 0.45) {
          c.w += o.len; c.ys += o.bb.y1 * o.len; c.top = Math.max(c.top, o.bb.y1); c.objs.push(o);
          c.r.u0 = Math.min(c.r.u0, o.r.u0); c.r.u1 = Math.max(c.r.u1, o.r.u1); c.r.v0 = Math.min(c.r.v0, o.r.v0); c.r.v1 = Math.max(c.r.v1, o.r.v1);
        } else cl.push({ top: o.bb.y1, w: o.len, ys: o.bb.y1 * o.len, objs: [o], r: { u0: o.r.u0, u1: o.r.u1, v0: o.r.v0, v1: o.r.v1 } });
      }
      const mw = cl.reduce((m, c) => Math.max(m, c.w), 0);
      cl = cl.filter((c) => c.w >= 0.15 * mw);
      const lv2 = [];
      for (const c of cl) {
        c.y = c.ys / c.w;
        const p = lv2[lv2.length - 1];
        if (p && c.y - p.y < 2.0) { p.r = { u0: Math.min(p.r.u0, c.r.u0), u1: Math.max(p.r.u1, c.r.u1), v0: Math.min(p.r.v0, c.r.v0), v1: Math.max(p.r.v1, c.r.v1) }; if (c.w > p.w) { p.y = c.y; p.w = c.w; } }
        else lv2.push(c);
      }
      const vert = cols.concat(walls);
      const baseY = vert.length ? Math.min(...vert.map((o) => o.bb.y0)) : yMin;
      if (lv2.length && lv2[0].y - baseY >= 2.0) lv2.unshift({ y: baseY, r: lv2[0].r, objs: [], virtual: true });
      for (const l of lv2) { l.virtual = true; l.area = (l.r.u1 - l.r.u0) * (l.r.v1 - l.r.v0) * 0.92; l.perim = 2 * ((l.r.u1 - l.r.u0) + (l.r.v1 - l.r.v0)); }
      if (lv2.length >= 2) { levels = lv2; lvNote.src = 'beam'; }
    }
    // 겹침 없는 층 면적: 슬래브와 그 위 바닥 마감층의 평면 투영을 합친다
    const finPlates = objs.filter((o) => (o.c === 'other' || o.c === 'stair') && o.h <= 0.35 && o.proj >= 8 && o.thk >= 1.5);
    for (const l of levels) {
      if (l.virtual) continue;
      const list = l.objs.concat(finPlates.filter((o) => o.bb.y1 >= l.y - 0.1 && o.bb.y1 <= l.y + 0.4));
      const ra = plateRaster(list, G, ext);
      if (ra) { l.area = ra.area + (l.mezzA || 0); l.r = ra.r; }
      // 외피 둘레는 외곽 상자 기준(직각으로 꺾인 평면은 상자 둘레와 같다)
      l.perim = 2 * ((l.r.u1 - l.r.u0) + (l.r.v1 - l.r.v0));
    }

    const mode = levels.length >= 2 ? 'frame' : 'mass';
    let floors = [];
    let gi = 0, roofArea = 0, top = yMax;
    let glSrc = 'mass', glRef = null; const storeyDiff = [];

    if (mode === 'frame') {
      for (let i = 0; i < levels.length - 1; i++) {
        const l = levels[i];
        floors.push({ y0: l.y, y1: levels[i + 1].y, area: l.area, r: l.r, lv: i });
      }
      // 맨 위 층의 바닥(= 옥상 슬래브)보다 그 위 지붕이 훨씬 좁으면, 지붕이 덮인 부분만 그 층의 바닥으로 본다(옥상에 선 계단탑·기계실)
      if (lvNote.src !== 'dwg' && levels.length >= 3) {
        const tl = levels[levels.length - 1], tf = floors[floors.length - 1], capR = plateRaster(tl.objs, G, ext);
        if (tf && capR && capR.area <= 0.5 * tf.area) { tf.area = capR.area; tf.r = capR.r; tf.mtop = true; }
      }
      const last = levels[levels.length - 1];
      const hasAbove = objs.some((o) => (o.c === 'column' || o.c === 'wall' || o.c === 'env' || o.c === 'mass') && o.bb.y0 < last.y + 1 && o.bb.y1 > last.y + 2.2);
      if (yMax - last.y >= 2.4 && hasAbove) {
        floors.push({ y0: last.y, y1: yMax, area: last.area, r: last.r, lv: levels.length - 1, dtop: !!last.droof });
        roofArea = last.area;
        // 옥상 슬래브 위에 좁은 지붕만 있으면(계단탑·기계실) 그 지붕이 덮은 부분만 이 층의 바닥으로 본다
        if (lvNote.src !== 'dwg' && !last.droof) { const caps = plates.filter((o) => o.bb.y1 > last.y + 1.5), cr = caps.length ? plateRaster(caps, G, ext) : null; if (cr && cr.area <= 0.5 * last.area) { const tf = floors[floors.length - 1]; tf.area = cr.area; tf.mtop = true; } }
        // 도면에서 옥상으로 읽은 레벨 위의 부분(옥탑): 지붕이 덮인 곳만 바닥면적으로 본다
        if (last.droof) { const caps = plates.filter((o) => o.bb.y1 > last.y + 1.5); const ra = caps.length ? plateRaster(caps, G, ext) : null; floors[floors.length - 1].area = ra ? ra.area : Math.min(last.area, 0.1 * maxA); floors[floors.length - 1].dtopArea = true; }
      } else {
        top = last.y;
        roofArea = last.area;
      }
      // 지상 1층 찾기: 파일의 레벨 이름은 쓰지 않는다(3-나). 직접 입력 → 대지(지표면) 높이 → 높이 0 → 맨 아래 슬래브.
      // 지하층은 바닥에서 지표면까지의 높이가 그 층 높이의 1/2 이상인 층(건축법 제2조 제1항 제5호)
      const gr = groundOf(model);
      const byLaw = (g) => { let k = 0; while (k < floors.length - 1 && g - floors[k].y0 >= 0.5 * (floors[k].y1 - floors[k].y0)) k++; return k; };
      const dgi = lvNote.src === 'dwg' ? levels.findIndex((l) => !l.dbelow) : -1;
      if (ov.nBelow != null && ov.nBelow !== '' && isFinite(ov.nBelow) && ov.nBelow <= floors.length - 1) { gi = Math.max(0, Math.round(ov.nBelow)); glSrc = 'user'; }
      else if (dgi >= 0 && dgi <= floors.length - 1) { gi = dgi; glSrc = 'dwg'; glRef = lvNote.dwg.off; }
      else if (gr) { gi = byLaw(gr.g); glSrc = 'site'; glRef = gr.g; }
      else if (floors[0].y0 <= 1.0) { gi = byLaw(0); glSrc = 'zero'; glRef = 0; }
      else { gi = 0; glSrc = 'lowest'; }
      // 파일의 레벨 이름은 대조용으로만 붙인다
      if (model.storeys && model.storeys.length) {
        floors.forEach((f, i) => {
          let bs = null, bd = 0.7;
          for (const st of model.storeys) { const d = Math.abs(st.elevation - f.y0); if (d < bd) { bd = d; bs = st; } }
          if (bs) { f.storey = bs.name; if (BASEMENT_RE.test(bs.name) !== (i < gi)) storeyDiff.push({ i, name: bs.name }); }
        });
      }
      floors.forEach((f) => { f.perim = levels[f.lv].perim; });
    } else {
      const fh = ov.fhTyp || use.fh;
      const gl = yMin < -2.5 && yMax > 3 ? 0 : yMin;
      const nA = ov.nAbove ? Math.max(1, Math.round(ov.nAbove)) : Math.max(1, Math.round((yMax - gl) / fh));
      const hA = (yMax - gl) / nA;
      const nB = gl - yMin > 2 ? Math.max(1, Math.round((gl - yMin) / 4.2)) : 0;
      const hB = nB ? (gl - yMin) / nB : 0;
      for (let i = 0; i < nB; i++) floors.push({ y0: yMin + i * hB, y1: yMin + (i + 1) * hB });
      for (let i = 0; i < nA; i++) floors.push({ y0: gl + i * hA, y1: gl + (i + 1) * hA });
      gi = nB;
      for (const f of floors) {
        const sec = sectionRaster(objs, (f.y0 + f.y1) / 2, G, ext);
        f.area = sec.area; f.perim = sec.perim; f.r = sec.r;
      }
      // 단면이 열려 있어 면적을 못 구한 층은 가까운 층 값을 쓴다
      for (let i = 0; i < floors.length; i++) {
        if (floors[i].area >= 1) continue;
        let j = -1;
        for (let k = 1; k < floors.length && j < 0; k++) {
          if (floors[i + k] && floors[i + k].area >= 1) j = i + k;
          else if (floors[i - k] && floors[i - k].area >= 1) j = i - k;
        }
        if (j >= 0) { floors[i].area = floors[j].area; floors[i].perim = floors[j].perim; floors[i].r = floors[j].r; floors[i].guess = true; }
        else { floors[i].area = (ext.u1 - ext.u0) * (ext.v1 - ext.v0) * 0.8; floors[i].perim = 2 * ((ext.u1 - ext.u0) + (ext.v1 - ext.v0)); floors[i].r = ext; floors[i].guess = true; }
      }
      const boxA = (ext.u1 - ext.u0) * (ext.v1 - ext.v0);
      const sumA = floors.reduce((a, f) => a + f.area, 0);
      if (sumA < 0.12 * boxA * floors.length && (cols.length + walls.length + beams.length) >= 4) {
        for (const f of floors) { f.area = boxA * 0.85; f.perim = 2 * ((ext.u1 - ext.u0) + (ext.v1 - ext.v0)); f.r = ext; f.guess = true; }
      }
      const tf = floors[floors.length - 1];
      roofArea = tf.area;
      for (let i = gi; i < floors.length - 1; i++) roofArea += Math.max(0, floors[i].area - floors[i + 1].area);
    }

    floors.forEach((f, i) => {
      f.i = i; f.h = f.y1 - f.y0; f.below = i < gi;
      f.name = f.below ? 'B' + (gi - i) : (i - gi + 1) + 'F';
      // 도면에서 읽은 층은 도면의 이름을 쓴다. 옥상 레벨 위에 올라온 부분은 옥탑
      if (lvNote.src === 'dwg' && mode === 'frame') { const l = levels[f.lv]; if (f.dtop) f.name = '옥탑'; else if (l && l.dname && !l.droof) f.name = l.dname; }
    });
    const gl = floors[gi].y0;
    const above = floors.filter((f) => !f.below), below = floors.filter((f) => f.below);
    if (mode === 'frame') {
      for (let i = gi; i < floors.length - 1; i++) roofArea += Math.max(0, floors[i].area - floors[i + 1].area);
    }

    // 객체 → 층 (4D 재생용)
    for (const o of model.objects) {
      if (o.c === 'exclude' || o.c === 'site' || !o.tris) { o.fi = -2; continue; }
      let yr;
      if (o.c === 'slab' || o.c === 'beam' || (o.c === 'roof' && o.h <= 1.2)) yr = o.bb.y1 - 0.6;
      else if (o.c === 'column' || o.c === 'wall' || o.c === 'stair') yr = o.bb.y0 + 0.5;
      else yr = (o.bb.y0 + o.bb.y1) / 2;
      let fi = -1;
      if (o.c === 'found') fi = -1;
      else if (yr >= floors[floors.length - 1].y1) fi = floors.length - 1;
      else for (let i = 0; i < floors.length; i++) if (yr >= floors[i].y0 && yr < floors[i].y1) { fi = i; break; }
      o.fi = fi;
    }

    // 지지점(기둥·벽)과 스팬
    const allSpans = [];
    for (const f of floors) {
      const ym = f.y0 + f.h * 0.5;
      const P = [];
      for (const o of cols) if (o.bb.y0 < ym && o.bb.y1 > ym) P.push({ u: (o.r.u0 + o.r.u1) / 2, v: (o.r.v0 + o.r.v1) / 2, kind: 0, o, dir: null });
      f.wallList = [];
      for (const o of walls) {
        if (!(o.bb.y0 < ym && o.bb.y1 > ym) || o.h < Math.min(2.0, f.h * 0.6)) continue;
        f.wallList.push(o);
        if (o.thk < 0.15) continue;
        const cu = (o.r.u0 + o.r.u1) / 2, cv = (o.r.v0 + o.r.v1) / 2;
        const dl = o.ang - G, du = Math.cos(dl), dv = Math.sin(dl);
        const dir = Math.abs(du) > 0.94 ? 'u' : Math.abs(dv) > 0.94 ? 'v' : null;
        const n = Math.max(1, Math.round(o.len / 1.5));
        for (let k = 0; k <= n; k++) {
          const t = -o.len / 2 + k * o.len / n;
          P.push({ u: cu + du * t, v: cv + dv * t, kind: 1, o, dir });
        }
      }
      f.pts = P;
      if (P.length < 2) continue;
      const tol = 1.0;
      const rows = new Map(), colm = new Map();
      const push = (m, k, i) => { let l = m.get(k); if (!l) m.set(k, l = []); l.push(i); };
      P.forEach((p, i) => { push(rows, Math.round(p.v / tol), i); push(colm, Math.round(p.u / tol), i); });
      const ceil = mode === 'frame' && levels[f.lv + 1] && !levels[f.lv + 1].virtual ? levels[f.lv + 1].objs : null;
      const covered = (u, v) => {
        if (!ceil) return true;
        for (const sl of ceil) if (u >= sl.r.u0 - 0.2 && u <= sl.r.u1 + 0.2 && v >= sl.r.v0 - 0.2 && v <= sl.r.v1 + 0.2) return true;
        return false;
      };
      const search = (p, axis, sign) => {
        const key = Math.round((axis === 'u' ? p.v : p.u) / tol);
        const map = axis === 'u' ? rows : colm;
        let best = Infinity, bq = null;
        for (let k = key - 1; k <= key + 1; k++) {
          const lst = map.get(k);
          if (!lst) continue;
          for (const j of lst) {
            const q = P[j];
            if (q.o === p.o) continue;
            const lat = axis === 'u' ? q.v - p.v : q.u - p.u;
            if (Math.abs(lat) > tol) continue;
            const d = (axis === 'u' ? q.u - p.u : q.v - p.v) * sign;
            if (d > 1.2 && d < best) { best = d; bq = q; }
          }
        }
        if (bq && best <= 150 && covered((p.u + bq.u) / 2, (p.v + bq.v) / 2)) allSpans.push({ d: best, p, q: bq, f, col: p.kind === 0 });
      };
      for (const p of P) {
        if (p.kind === 0) { search(p, 'u', 1); search(p, 'u', -1); search(p, 'v', 1); search(p, 'v', -1); }
        else if (p.dir === 'u') { search(p, 'v', 1); search(p, 'v', -1); }
        else if (p.dir === 'v') { search(p, 'u', 1); search(p, 'u', -1); }
      }
    }
    const colSp = allSpans.filter((x) => x.col), wallSp = allSpans.filter((x) => !x.col);
    const pick = (list, q, qMax) => {
      if (list.length < 3) return null;
      const srt = list.slice().sort((a, b) => a.d - b.d);
      const mx = srt[Math.min(srt.length - 1, Math.floor(srt.length * qMax))];
      return { typ: srt[Math.min(srt.length - 1, Math.floor(srt.length * q))].d, max: mx.d, rec: mx };
    };
    const cs = pick(colSp, 0.5, 1), ws = pick(wallSp, 0.7, 0.9);
    const markers = [];
    let typSpan, maxSpan, spanSrc = 'model', spanRec = null;
    const sp = cs || ws;
    if (sp) { typSpan = sp.typ; maxSpan = sp.max; spanRec = sp.rec; }
    else if (beams.length >= 3) { typSpan = median(beams.map((b) => b.len)); maxSpan = Math.max(...beams.map((b) => b.len)); spanSrc = 'beam'; }
    else { typSpan = use.span; maxSpan = use.span; spanSrc = 'assume'; }
    if (spanRec) {
      const a = world(spanRec.p.u, spanRec.p.v), b = world(spanRec.q.u, spanRec.q.v);
      markers.push({ type: 'span', a: [a[0], spanRec.f.y1, a[1]], b: [b[0], spanRec.f.y1, b[1]], label: '최대 스팬 ' + maxSpan.toFixed(1) + ' m', floor: spanRec.f.name });
    }

    // 전이(하부에 받침이 없는 기둥)
    const transferCols = [];
    let based = 0;
    for (let fi = 1; fi < floors.length; fi++) {
      const f = floors[fi], fb = floors[fi - 1];
      if (!fb.pts || fb.pts.length < 2) continue;
      for (const o of cols) {
        if (!(o.bb.y0 >= f.y0 - 0.7 && o.bb.y0 < f.y0 + 0.5 * f.h)) continue;
        const cu = (o.r.u0 + o.r.u1) / 2, cv = (o.r.v0 + o.r.v1) / 2;
        // 지하층 범위 밖에 선 기둥은 자체 기초 위에 놓인 것으로 본다
        if (fb.below && fb.r && (cu < fb.r.u0 - 0.5 || cu > fb.r.u1 + 0.5 || cv < fb.r.v0 - 0.5 || cv > fb.r.v1 + 0.5)) continue;
        based++;
        let ok = false;
        for (const q of fb.pts) {
          const tol = q.kind ? 1.1 : 0.8;
          if (Math.abs(q.u - cu) <= tol && Math.abs(q.v - cv) <= tol) { ok = true; break; }
        }
        if (!ok) { transferCols.push(o); o.transfer = f.name; }
      }
    }
    for (const o of model.objects) if (transferCols.indexOf(o) < 0) o.transfer = null;

    // 캔틸레버(내민 길이)
    let cant = 0, cantAt = null;
    for (let fi = Math.max(1, gi + 1); fi <= floors.length; fi++) {
      let plate, sup;
      if (mode === 'frame') {
        const lv = levels[fi < floors.length ? floors[fi].lv : floors[fi - 1].lv + 1];
        const fb = floors[fi - 1];
        if (!lv || !fb || !fb.pts || fb.pts.length < 3) continue;
        plate = lv.r;
        sup = { u0: Infinity, u1: -Infinity, v0: Infinity, v1: -Infinity };
        for (const q of fb.pts) { if (q.u < sup.u0) sup.u0 = q.u; if (q.u > sup.u1) sup.u1 = q.u; if (q.v < sup.v0) sup.v0 = q.v; if (q.v > sup.v1) sup.v1 = q.v; }
        sup = { u0: sup.u0 - 0.3, u1: sup.u1 + 0.3, v0: sup.v0 - 0.3, v1: sup.v1 + 0.3 };
      } else {
        if (fi >= floors.length || !floors[fi].r || !floors[fi - 1].r || floors[fi].guess || floors[fi - 1].guess) continue;
        plate = floors[fi].r; sup = floors[fi - 1].r;
      }
      const sides = [[sup.u0 - plate.u0, 'u0'], [plate.u1 - sup.u1, 'u1'], [sup.v0 - plate.v0, 'v0'], [plate.v1 - sup.v1, 'v1']];
      for (const [d, side] of sides) {
        if (d > cant) {
          cant = d;
          const y = fi < floors.length ? floors[fi].y0 : floors[fi - 1].y1;
          const um = (plate.u0 + plate.u1) / 2, vm = (plate.v0 + plate.v1) / 2;
          const pa = side === 'u0' ? [plate.u0, vm] : side === 'u1' ? [plate.u1, vm] : side === 'v0' ? [um, plate.v0] : [um, plate.v1];
          const pb = side === 'u0' ? [sup.u0, vm] : side === 'u1' ? [sup.u1, vm] : side === 'v0' ? [um, sup.v0] : [um, sup.v1];
          cantAt = { y, pa, pb, floor: fi < floors.length ? floors[fi].name : '지붕' };
        }
      }
    }
    if (cant < 0.6) { cant = 0; cantAt = null; }
    if (cantAt) {
      const a = world(cantAt.pa[0], cantAt.pa[1]), b = world(cantAt.pb[0], cantAt.pb[1]);
      markers.push({ type: 'cant', a: [a[0], cantAt.y, a[1]], b: [b[0], cantAt.y, b[1]], label: '캔틸레버 ' + cant.toFixed(1) + ' m', floor: cantAt.floor });
    }

    // 규모
    const g0 = above[0];
    const du = g0.r ? g0.r.u1 - g0.r.u0 : ext.u1 - ext.u0, dv = g0.r ? g0.r.v1 - g0.r.v0 : ext.v1 - ext.v0;
    const fhs = above.map((f) => f.h);
    let fhMaxF = above[0];
    for (const f of above) if (f.h > fhMaxF.h) fhMaxF = f;
    const areas = above.map((f) => f.area);
    const aMed = median(areas);
    // 반복률: 면적이 서로 4% 안에 드는 가장 큰 층 묶음의 비율
    let rep = 1;
    if (above.length >= 3) {
      let bestN = 1;
      for (const a of areas) bestN = Math.max(bestN, areas.filter((b) => Math.abs(a - b) / Math.max(a, 1) < 0.04).length);
      rep = bestN / above.length;
    }

    // 벽량(지상 1층, 두께 180mm 이상)
    let wu = 0, wv = 0;
    for (const o of g0.wallList || []) {
      if (o.thk < 0.18) continue;
      const dl = o.ang - G;
      if (Math.abs(Math.cos(dl)) > 0.94) wu += o.len * o.thk; else if (Math.abs(Math.sin(dl)) > 0.94) wv += o.len * o.thk;
    }

    // 비정형 비율
    let irr;
    if (mode === 'frame') {
      let tot = 0, bad = 0;
      for (const o of walls.concat(beams)) {
        if (o.len < 1.5 || o.len / Math.max(o.thk, 0.01) < 3) continue;
        tot += o.len;
        const skew = Math.abs(Math.sin(2 * (o.ang - G))) > 0.342;
        const curved = o.c === 'wall' && o.proj / Math.max(o.len * o.thk, 1e-6) < 0.55;
        if (skew || curved) bad += o.len;
      }
      irr = tot > 0 ? bad / tot : (model.irrFaces || 0) * 0.6;
    } else irr = model.irrFaces || 0;

    const auto = {
      nAbove: above.length, nBelow: below.length,
      gfaA: areas.reduce((a, b) => a + b, 0), gfaB: below.reduce((a, f) => a + f.area, 0),
      fpA: Math.max(...areas), fpB: below.length ? Math.max(...below.map((f) => f.area)) : 0,
      H: top - gl, depth: below.length ? gl - floors[0].y0 : 0,
      fhTyp: median(fhs), fhMax: fhMaxF.h,
      typSpan, maxSpan, cant, transfers: transferCols.length, irr: irr * 100, rep: rep * 100
    };
    const f = Object.assign({}, auto);
    for (const k of Object.keys(auto)) if (ov[k] != null && ov[k] !== '' && isFinite(ov[k])) f[k] = +ov[k];
    f.irr = clamp(f.irr / 100, 0, 1); f.rep = clamp(f.rep / 100, 0, 1);
    auto.irr = auto.irr; auto.rep = auto.rep;
    // 사용자가 층수만 바꾼 경우 면적·높이를 비례 조정
    if (ov.nAbove != null && ov.gfaA == null && auto.nAbove > 0 && mode === 'frame') f.gfaA = auto.gfaA * f.nAbove / auto.nAbove;
    if (ov.nAbove != null && ov.H == null && auto.nAbove > 0 && mode === 'frame') f.H = auto.H * f.nAbove / auto.nAbove;
    if (f.nBelow !== auto.nBelow) {
      const base = auto.fpB || f.fpA;
      if (ov.fpB == null) f.fpB = f.nBelow > 0 ? base : 0;
      if (ov.gfaB == null) f.gfaB = f.fpB * f.nBelow;
      if (ov.depth == null) f.depth = f.nBelow * (auto.nBelow ? auto.depth / auto.nBelow : 4.2);
    }
    if (f.nBelow > 0 && !f.fpB) f.fpB = f.fpA;
    const pScale = Math.sqrt(Math.max(f.fpA, 1) / Math.max(auto.fpA, 1));
    const envAuto = above.reduce((a, fl) => a + fl.perim * fl.h, 0);
    f.auto = auto;
    f.mode = mode; f.gl = gl; f.angle = G;
    // 층을 어떻게 알아봤는지: 화면에 그대로 보여 준다
    f.lv = { src: mode === 'mass' ? 'mass' : lvNote.src, dwg: lvNote.dwg || null, plates: lvNote.plates, small: lvNote.small, merged: lvNote.merged, split: lvNote.split || 0, mezz: lvNote.mezz || 0, open: lvNote.open || 0, glSrc, glRef: glRef == null ? null : glRef - gl, glKind: glSrc === 'site' ? groundOf(model).kind : null, storeyDiff, hasStoreys: !!(model.storeys && model.storeys.length) };
    // 대지 분석용: 지상 층별 평면 윤곽, 모델에 그려 온 대지 경계, 정북 방향
    f.plan = ST.outlines(model, floors, gl); f.siteRaw = ST.siteFromModel(model); f.northModel = model.north || 0;
    f.W = Math.min(du, dv) * pScale; f.L = Math.max(du, dv) * pScale;
    f.perimG = g0.perim * pScale;
    f.perimB = below.length ? below[0].perim : f.perimG * Math.sqrt(Math.max(f.fpB, 1) / Math.max(f.fpA, 1));
    f.envArea = envAuto * pScale * (auto.H > 0 ? f.H / auto.H : 1);
    f.roofArea = roofArea * pScale * pScale;
    f.fhMaxFloor = fhMaxF.name;
    f.spanSrc = ov.typSpan != null || ov.maxSpan != null ? 'user' : spanSrc;
    if (f.maxSpan < f.typSpan) f.maxSpan = f.typSpan;
    f.wallSpan = ws ? ws.typ : null;
    f.cantFloor = cantAt ? cantAt.floor : null;
    f.based = based;
    f.transferRatio = based > 0 ? clamp(f.transfers / based, 0, 1) : (f.transfers > 0 ? 0.1 : 0);
    // 옥탑: 맨 위에서부터, 그 층에 실제로 서 있는 형상의 윤곽 면적이 건축면적의 1/8 이하인 층(영 제119조①5호 다목·9호).
    // 층의 바닥판은 아래층 지붕이라 넓게 잡히므로, 층을 잘라 얻은 윤곽(f.plan)으로 본다
    f.pent = null;
    if (above.length >= 2 && auto.fpA > 0 && f.plan && f.plan.floors && f.plan.floors.length === above.length) {
      let k = 0, ph = 0, pa = 0, foot = 0;
      for (let i = above.length - 1; i >= 1; i--) {
        const pf = f.plan.floors[i], hull = pf.hull, ar = pf.area > 0 ? pf.area : hull && hull.length >= 3 ? Math.abs(ST.area2(hull)) : Infinity;
        if (ar <= auto.fpA / 8 + 0.5) { k++; ph += above[i].h; pa += above[i].area; foot = Math.max(foot, ar); } else break;
      }
      if (k) f.pent = { floors: k, h: ph, area: pa * pScale * pScale, foot: foot * pScale * pScale, name: above[above.length - k].name };
    }
    // 도면에서 옥상 위로 읽은 부분이 건축면적의 1/8 이하이면 옥탑으로 본다(층수·높이에서 뺌)
    { const tf = floors[floors.length - 1]; if (!f.pent && tf && (tf.dtop || tf.mtop) && above.length >= 2 && tf.area <= auto.fpA / 8 + 0.5) f.pent = { floors: 1, h: tf.h, area: tf.area * pScale * pScale, foot: tf.area * pScale * pScale, name: tf.name, src: tf.dtop ? 'dwg' : 'model' }; }
    // 대지 지표면의 높낮이: 모델에 그린 대지(면)의 높이를 1층 바닥 기준으로 읽는다
    f.siteZ = null;
    { let z0 = Infinity, z1 = -Infinity, zs = 0, zn = 0;
      for (const o of model.objects) { if (o.c !== 'site' || !o.tris || !o.pos) continue; for (let i = 1; i < o.tris * 9; i += 3) { const y = o.pos[i]; if (y < z0) z0 = y; if (y > z1) z1 = y; zs += y; zn++; } }
      if (zn >= 3 && z1 - z0 > 0.3) f.siteZ = { min: z0 - gl, max: z1 - gl, avg: zs / zn - gl, diff: z1 - z0 }; }
    // 계단: 평면에서 4 m 안에 있는 계단 조각끼리 한 계단실로 묶고, 지상 1층에서 맨 위층 바닥까지 이어지면 직통계단으로 센다
    const stairObjs = objs.filter((o) => o.c === 'stair' && o.r && o.bb);
    f.stairAuto = null;
    if (stairObjs.length) {
      const cl = [];
      for (const o of stairObjs) {
        const cu = (o.r.u0 + o.r.u1) / 2, cv = (o.r.v0 + o.r.v1) / 2;
        let c = cl.find((x) => Math.abs(x.u - cu) <= 4 && Math.abs(x.v - cv) <= 4);
        if (!c) { c = { u: cu, v: cv, y0: o.bb.y0, y1: o.bb.y1 }; cl.push(c); }
        c.y0 = Math.min(c.y0, o.bb.y0); c.y1 = Math.max(c.y1, o.bb.y1);
      }
      const yG = above.length ? above[0].y0 : gl, yTop = above.length ? above[above.length - 1].y0 : yMax, need = Math.max(2, (yTop - yG) * 0.8);
      f.stairAuto = { cores: cl.length, direct: above.length <= 1 ? cl.length : cl.filter((c) => c.y1 - Math.max(c.y0, yG) >= need).length };
    }
    // 필로티: 지상 1층에 기둥은 있는데 벽·외장의 길이가 위층의 1/4에 못 미친다
    f.pilotisAuto = null;
    const encl = objs.filter((o) => (o.c === 'wall' || o.c === 'env') && o.bb && o.len >= 0.8);
    if (above.length >= 2 && encl.length >= 4) {
      const lenAt = (fl) => { const ym = fl.y0 + fl.h * 0.5; let s2 = 0; for (const o of encl) if (o.bb.y0 < ym && o.bb.y1 > ym) s2 += o.len; return s2; };
      const ym0 = above[0].y0 + above[0].h * 0.5, l0 = lenAt(above[0]), ups = above.slice(1).map(lenAt).sort((a, b) => a - b), med = ups[Math.floor(ups.length / 2)];
      const colsG = cols.filter((o) => o.bb.y0 < ym0 && o.bb.y1 > ym0).length;
      if (med > 1) f.pilotisAuto = { open: colsG >= 4 && l0 < 0.25 * med, ratio: l0 / med, cols: colsG };
    }
    // 부재 묶음: 스팬(0.5 m 단위), 길이별 보, 층별 기둥, 벽 두께 — 구조 탭의 부재별 계산표에 쓴다
    const sgm = new Map();
    for (const x of (cs ? colSp : ws ? wallSp : [])) { const k = Math.round(x.d * 2), g = sgm.get(k) || { L: 0, n: 0 }; g.L = Math.max(g.L, x.d); g.n += 0.5; sgm.set(k, g); }
    f.spanGroups = Array.from(sgm.values()).map((g) => ({ L: Math.round(g.L * 10) / 10, n: Math.max(1, Math.round(g.n)) })).sort((a, b) => b.L - a.L);
    const bgm = new Map();
    for (const o of beams) { if (!(o.len > 1.2)) continue; const k = Math.round(o.len * 2), g = bgm.get(k) || { L: 0, n: 0, hs: [] }; g.L = Math.max(g.L, o.len); g.n++; g.hs.push(o.h); bgm.set(k, g); }
    f.beamGroups = Array.from(bgm.values()).map((g) => ({ L: Math.round(g.L * 10) / 10, n: g.n, h: median(g.hs) })).sort((a, b) => b.L - a.L);
    f.colTiers = floors.map((fl, i) => { const cl = cols.filter((o) => o.fi === i); return { i, name: fl.name, below: !!fl.below, n: cl.length, size: cl.length ? median(cl.map((o) => o.thk)) : null }; });
    const bw = walls.filter((o) => o.thk >= 0.1 && o.thk < 1.5);
    f.wallThk = bw.length >= 3 ? median(bw.map((o) => o.thk)) : null;
    f.colCount = cols.length;
    f.colSize = cols.length >= 3 ? median(cols.map((o) => o.thk)) : null;
    f.beamCount = beams.length;
    f.beamDepth = beams.length >= 3 ? median(beams.map((o) => o.h)) : null;
    f.beamMaxLen = beams.length ? Math.max(...beams.map((o) => o.len)) : null;
    const slabs = objs.filter((o) => o.c === 'slab' && o.proj >= 4);
    f.slabT = slabs.length ? median(slabs.map((o) => o.h)) : null;
    f.wallCount = walls.length;
    f.wallRatioU = g0.area > 0 ? wu / g0.area : 0; f.wallRatioV = g0.area > 0 ? wv / g0.area : 0;
    f.counts = counts; f.tris = model.tris;
    f.markers = markers;
    f.floors = floors.map((fl) => ({ i: fl.i, name: fl.name, y0: fl.y0, y1: fl.y1, h: fl.h, area: fl.area, below: fl.below, storey: fl.storey || '', guess: !!fl.guess,
      nSlab: mode === 'frame' && levels[fl.lv] && !levels[fl.lv].virtual ? levels[fl.lv].objs.length : 0 }));
    f.yMin = yMin; f.yMax = yMax;
    f.softStory = above.length >= 3 && auto.fhMax >= 1.5 * auto.fhTyp ? fhMaxF.name : null;
    let setback = null, overhang = null;
    for (let i = 1; i < above.length; i++) {
      if (above[i].area < 0.6 * above[i - 1].area && !setback) setback = above[i].name;
      if (above[i].area > 1.12 * above[i - 1].area && !overhang) overhang = above[i].name;
    }
    f.setback = setback; f.overhang = overhang;
    return f;
  }

  // ───────────── 5. 예시 계획안 ─────────────
  function box(x0, x1, y0, y1, z0, z1) {
    const c = [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]];
    const q = [[0, 1, 2, 3], [4, 7, 6, 5], [0, 4, 5, 1], [1, 5, 6, 2], [2, 6, 7, 3], [3, 7, 4, 0]];
    const out = new Float32Array(108);
    let n = 0;
    for (const f of q) for (const k of [0, 1, 2, 0, 2, 3]) { const v = c[f[k]]; out[n++] = v[0]; out[n++] = v[1]; out[n++] = v[2]; }
    return out;
  }
  function sampleModel() {
    const objs = [];
    const add = (cat, layer, x0, x1, y0, y1, z0, z1) => objs.push({ name: layer, layer, cat, pos: box(x0, x1, y0, y1, z0, z1) });
    const xs = [0, 8.4, 16.8, 25.2, 33.6, 42], zs = [0, 8.4, 16.8, 25.2];
    const lv = [-8.4, -4.2, 0, 6.0, 10.5, 15.0, 19.5, 24.0, 28.5, 33.0, 37.5];
    add('found', '기초(매트)', -1.5, 43.5, -9.8, -8.4, -1.5, 26.7);
    for (let i = 1; i < lv.length; i++) {
      const y = lv[i], bsm = y < 0;
      const x1 = y >= 19.5 ? 47 : 42;
      if (bsm) add('slab', '슬래브', -1, 43, y - 0.25, y, -1, 26.2);
      else add('slab', '슬래브', 0, x1, y - 0.2, y, 0, 25.2);
    }
    for (let i = 0; i < lv.length - 1; i++) {
      const y0 = lv[i], y1 = lv[i + 1] - 0.2;
      const lobby = i === 2, hall = i >= 8;
      for (const x of xs) for (const z of zs) {
        if (lobby && z === 0 && (x === 8.4 || x === 33.6)) continue;
        if (hall && x === 25.2 && z === 8.4) continue;
        add('column', '기둥', x - 0.35, x + 0.35, y0, y1, z - 0.35, z + 0.35);
      }
      // 코어 벽 2곳
      for (const cx of [0.6, 34.2]) {
        add('wall', '코어 벽', cx, cx + 7.2, y0, y1, 8.9, 9.2);
        add('wall', '코어 벽', cx, cx + 7.2, y0, y1, 16.0, 16.3);
        add('wall', '코어 벽', cx, cx + 0.3, y0, y1, 9.2, 16.0);
        add('wall', '코어 벽', cx + 6.9, cx + 7.2, y0, y1, 9.2, 16.0);
      }
      if (lv[i] < 0) {
        add('wall', '지하 외벽', -1, 43, y0, y1, -1, -0.6); add('wall', '지하 외벽', -1, 43, y0, y1, 25.8, 26.2);
        add('wall', '지하 외벽', -1, -0.6, y0, y1, -0.6, 25.8); add('wall', '지하 외벽', 42.6, 43, y0, y1, -0.6, 25.8);
      } else {
        const x1 = lv[i] >= 19.5 ? 47 : 42, yt = lv[i + 1];
        add('env', '외장', 0, x1, y0, yt, -0.15, 0); add('env', '외장', 0, x1, y0, yt, 25.2, 25.35);
        add('env', '외장', -0.15, 0, y0, yt, 0, 25.2); add('env', '외장', x1, x1 + 0.15, y0, yt, 0, 25.2);
      }
      // 보: 층 윗면 레벨 아래
      const yt = lv[i + 1] - 0.2;
      for (const z of zs) for (let k = 0; k < xs.length - 1; k++) add('beam', '보', xs[k] + 0.35, xs[k + 1] - 0.35, yt - 0.6, yt, z - 0.25, z + 0.25);
      for (const x of xs) for (let k = 0; k < zs.length - 1; k++) add('beam', '보', x - 0.25, x + 0.25, yt - 0.6, yt, zs[k] + 0.35, zs[k + 1] - 0.35);
      if (lv[i + 1] >= 19.5) for (const z of zs) add('beam', '보', 42.35, 47, yt - 0.6, yt, z - 0.25, z + 0.25);
    }
    // 대지 경계(가상의 대지 60 × 40 m = 2,400㎡). 실제 파일에서도 '대지' 레이어에 이렇게 그려 오면 읽는다.
    objs.push({ name: '대지 경계', layer: '대지', cat: 'site', pos: box(-6, 54, -0.05, 0, -6.4, 33.6) });
    return {
      name: '예시 계획안 · 도서관', format: 'sample', sample: true, objects: objs, storeys: null,
      warnings: [], materialHint: { concrete: 1, steel: 0, timber: 0 },
      defaults: { use: 'library', system: 'rcframe', envelope: 'metal', law: { zone: 'rs', ord: 'seoul', northRes: true, dup: false, stairs: 2, sprinkler: true, pilotis: false, edgeDir: { 남: { t: 'road', w: 20 }, 서: { t: 'road', w: 6 } } } }
    };
  }

  const api = { prep, assignCats, layersOf, recogOf, groundOf, summarize, sampleModel, guessCat, guess, hintCat, box, median, clamp, byId, layerKey };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BimModel = api;
})(typeof self !== 'undefined' ? self : this);
