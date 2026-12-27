/* sim.js — 공정 시뮬레이션. 공정표(sc)와 고른 공법(plan)에 맞춰 가설물·장비를 만들고, 시점 t(일)에 따라 보여 주고 움직인다.
   viewer.js가 부른다. 모델에 없는 것(울타리·흙막이·버팀·장비·비계 등)은 건물 외곽선에서 만들어 낸 그림이며, 수량 계산에는 쓰지 않는다. */
(function (root) {
  'use strict';
  const S = {};
  let T = null, G = null, C = null, parts = [], mats = [], geos = [];
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const lerp = (a, b, k) => a + (b - a) * k;
  const prog = (t, a, b) => (b > a ? clamp((t - a) / (b - a), 0, 1) : t >= b ? 1 : 0);
  const ease = (k) => k * k * (3 - 2 * k);

  // ───────── 평면 도형 ─────────
  function hull(pts) {
    const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (p.length < 3) return p;
    const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
    for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
    lo.pop(); up.pop();
    return lo.concat(up);
  }
  // 거의 일직선인 꼭짓점과 아주 짧은 변을 지운다
  function tidy(poly, minEdge) {
    let p = poly.slice();
    for (let pass = 0; pass < 6 && p.length > 4; pass++) {
      const out = []; let changed = false;
      for (let i = 0; i < p.length; i++) {
        const a = out.length ? out[out.length - 1] : p[p.length - 1], b = p[i], c = p[(i + 1) % p.length];
        const l1 = Math.hypot(b[0] - a[0], b[1] - a[1]), l2 = Math.hypot(c[0] - b[0], c[1] - b[1]);
        const sin = Math.abs((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])) / ((l1 * l2) || 1);
        if ((l1 < minEdge || sin < 0.05) && out.length + (p.length - i) - 1 >= 4) { changed = true; continue; }
        out.push(b);
      }
      p = out;
      if (!changed) break;
    }
    return p;
  }
  const areaOf = (p) => { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; } return a / 2; };
  function ccw(p) { return areaOf(p) < 0 ? p.slice().reverse() : p; }
  // 볼록 다각형을 d만큼 바깥으로(음수면 안으로)
  function offset(poly, d) {
    const n = poly.length, out = [];
    for (let i = 0; i < n; i++) {
      const a = poly[(i + n - 1) % n], b = poly[i], c = poly[(i + 1) % n];
      let e1x = b[0] - a[0], e1z = b[1] - a[1], e2x = c[0] - b[0], e2z = c[1] - b[1];
      const l1 = Math.hypot(e1x, e1z) || 1, l2 = Math.hypot(e2x, e2z) || 1;
      e1x /= l1; e1z /= l1; e2x /= l2; e2z /= l2;
      const n1x = e1z, n1z = -e1x, n2x = e2z, n2z = -e2x;
      const k = d / Math.max(0.35, 1 + n1x * n2x + n1z * n2z);
      out.push([b[0] + (n1x + n2x) * k, b[1] + (n1z + n2z) * k]);
    }
    return out;
  }
  function inside(poly, x, z) {
    for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; if ((b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0]) < -1e-9) return false; }
    return true;
  }
  // 둘레를 따라 걷기
  function walker(poly) {
    const seg = []; let L = 0;
    for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; const l = Math.hypot(b[0] - a[0], b[1] - a[1]); seg.push({ a, b, l, s: L }); L += l; }
    return { L, seg, at(s) {
      s = ((s % L) + L) % L;
      let g = seg[seg.length - 1];
      for (const q of seg) if (s < q.s + q.l) { g = q; break; }
      const k = g.l ? (s - g.s) / g.l : 0, tx = (g.b[0] - g.a[0]) / (g.l || 1), tz = (g.b[1] - g.a[1]) / (g.l || 1);
      return { x: lerp(g.a[0], g.b[0], k), z: lerp(g.a[1], g.b[1], k), tx, tz, nx: tz, nz: -tx };
    } };
  }
  function centroid(poly) { let x = 0, z = 0; for (const p of poly) { x += p[0]; z += p[1]; } return [x / poly.length, z / poly.length]; }
  // 가장 긴 변의 방향을 긴 축으로
  function axes(poly) {
    let best = 0, ux = 1, uz = 0;
    for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; const l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > best) { best = l; ux = (b[0] - a[0]) / l; uz = (b[1] - a[1]) / l; } }
    const vx = -uz, vz = ux; let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of poly) { const u = p[0] * ux + p[1] * uz, v = p[0] * vx + p[1] * vz; if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v; }
    return { ux, uz, vx, vz, u0, u1, v0, v1, pt: (u, v) => [u * ux + v * vx, u * uz + v * vz] };
  }
  // 직선 u = 일정 이 볼록 다각형을 지나는 v 구간
  function cut(poly, ax, u) {
    const vs = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const ua = a[0] * ax.ux + a[1] * ax.uz, ub = b[0] * ax.ux + b[1] * ax.uz;
      if ((ua - u) * (ub - u) > 0 || ua === ub) continue;
      const k = (u - ua) / (ub - ua);
      vs.push(lerp(a[0] * ax.vx + a[1] * ax.vz, b[0] * ax.vx + b[1] * ax.vz, k));
    }
    return vs.length >= 2 ? [Math.min(...vs), Math.max(...vs)] : null;
  }

  // ───────── 만들기 도구 ─────────
  function mat(color, o) { const m = new T.MeshLambertMaterial(Object.assign({ color }, o || {})); mats.push(m); return m; }
  function lmat(color, o) { const m = new T.LineBasicMaterial(Object.assign({ color }, o || {})); mats.push(m); return m; }
  function keep(g) { geos.push(g); return g; }
  let unitBox = null, unitCyl = null;
  function box(w, h, d, m) { const o = new T.Mesh(unitBox, m); o.scale.set(w, h, d); return o; }
  function cyl(r, h, m) { const o = new T.Mesh(unitCyl, m); o.scale.set(r, h, r); return o; }
  // 두 점을 잇는 막대
  const _x = { v: null, d: null };
  function bar(a, b, th, m) {
    const o = new T.Mesh(unitBox, m);
    setBar(o, a, b, th);
    return o;
  }
  function setBar(o, a, b, th) {
    if (!_x.v) { _x.v = new T.Vector3(1, 0, 0); _x.d = new T.Vector3(); }
    _x.d.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const l = _x.d.length() || 1e-6;
    o.position.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
    o.quaternion.setFromUnitVectors(_x.v, _x.d.multiplyScalar(1 / l));
    o.scale.set(l, th, th);
  }
  function polyShape(poly) { const s = new T.Shape(); poly.forEach((p, i) => (i ? s.lineTo(p[0], -p[1]) : s.moveTo(p[0], -p[1]))); s.closePath(); return s; }
  function add(o, parent) { (parent || G).add(o); return o; }
  // 격자 기둥(타워크레인·리프트 마스트): 네 모서리 기둥 + 가로대 + 대각선을 선으로
  function lattice(w, h, step, m) {
    const p = [], a = w / 2, n = Math.max(1, Math.round(h / step)), dh = h / n;
    const c = [[-a, -a], [a, -a], [a, a], [-a, a]];
    for (const q of c) p.push(q[0], 0, q[1], q[0], h, q[1]);
    for (let i = 0; i <= n; i++) for (let k = 0; k < 4; k++) { const q = c[k], r = c[(k + 1) % 4]; p.push(q[0], i * dh, q[1], r[0], i * dh, r[1]); if (i < n) p.push(q[0], i * dh, q[1], r[0], (i + 1) * dh, r[1]); }
    const g = keep(new T.BufferGeometry()); g.setAttribute('position', new T.Float32BufferAttribute(p, 3));
    return new T.LineSegments(g, m);
  }

  S.dispose = function (scene) {
    if (G && scene) scene.remove(G);
    for (const m of mats) m.dispose();
    for (const g of geos) g.dispose();
    G = null; C = null; parts = []; mats = []; geos = [];
  };

  // ───────── 장면 만들기 ─────────
  // o = { model, facts, res, pal }  pal = 색(viewer의 PAL[theme].sim)
  S.build = function (THREE, scene, o) {
    S.dispose(scene);
    T = THREE;
    const f = o.facts, res = o.res, sc = res && res.sc, d = (res && res.d) || {}, P = d.plan || {}, col = o.pal;
    if (!f || !sc || !o.model) return false;
    if (!unitBox) { unitBox = new T.BoxGeometry(1, 1, 1); unitCyl = new T.CylinderGeometry(1, 1, 1, 10); }
    G = new T.Group(); G.visible = false; scene.add(G);
    const gl = isFinite(f.gl) ? f.gl : 0;
    const tk = {}; for (const k of sc.tasks) tk[k.id] = k;
    const pick = (id, def) => (P[id] ? P[id].id : def);

    // 외곽선: 지면 아래·위 꼭짓점을 따로 모아 볼록 외곽선을 만든다
    const pa = [], pb = [];
    for (const ob of o.model.objects) {
      if (ob.c === 'exclude' || ob.c === 'site' || !ob.tris || !ob.pos) continue;
      const n = ob.tris * 3, step = Math.max(1, Math.floor(n / 30));
      for (let i = 0; i < n; i += step) { const y = ob.pos[i * 3 + 1]; (y < gl - 0.4 ? pb : pa).push([ob.pos[i * 3], ob.pos[i * 3 + 2]]); }
    }
    if (pa.length < 3 && pb.length < 3) return false;
    const hA = ccw(tidy(hull(pa.length >= 3 ? pa : pb), 0.6));
    const hasB = pb.length >= 3 && (f.nBelow > 0 || f.depth > 1);
    const hB = ccw(tidy(hull(hasB ? pb : pa), 0.6));
    const wallId = pick('wall', hasB ? 'cip' : 'slope'), supId0 = pick('support', 'self'), supId = supId0 === 'topdown' && !d.topdown ? 'strut' : supId0;
    const foundId = pick('found', 'mat'), formId = pick('form', 'euro'), craneId = pick('crane', 'towerT'), envId = pick('env', 'scaffold');
    const geoId = pick('geo', 'boring'), surveyId = pick('survey', 'ts'), winterId = pick('winter', 'heat');
    const pit = offset(hB, wallId === 'slope' ? 1.6 : 1.0);
    const yb = Math.min(gl - 1.2, Math.max(isFinite(f.yMin) ? f.yMin : gl - 1.2, gl - (f.depth || 0) - 3.2));
    const dep = gl - yb;
    const all = hull(pa.concat(pb)), ext = axes(ccw(all));
    const size = Math.max(ext.u1 - ext.u0, ext.v1 - ext.v0);
    const fence = offset(ccw(tidy(all, 1)), clamp(size * 0.16, 5, 14));
    const cA = centroid(hA), cP = centroid(pit), axP = axes(pit), axA = axes(hA);
    const wkF = walker(fence), wkP = walker(pit);
    const floors = f.floors || [], gi = Math.max(0, floors.findIndex((x) => !x.below));
    const ftBy = new Map(); for (const ft of sc.floorTimes) ftBy.set(ft.i, ft);
    const topY = isFinite(f.yMax) ? f.yMax : gl + (f.H || 10);
    // 그 시점에 골조가 올라온 높이
    const frameTop = (t) => { let y = gl; for (const ft of sc.floorTimes) { const fl = floors[ft.i]; if (!fl || fl.below || t < ft.start) continue; y = Math.max(y, lerp(fl.y0, fl.y1, prog(t, ft.start, ft.end))); } return y; };
    // 흙 윗면 높이
    const E = tk.earth || tk.found || { start: 0, end: 0 };
    const soilTop = (t) => {
      if (!d.topdown) return lerp(gl, yb, tk.earth ? prog(t, tk.earth.start, tk.earth.end) : prog(t, E.start, E.start + 1));
      let y = gl;
      for (const ft of sc.floorTimes) { const fl = floors[ft.i]; if (!fl || !fl.below || t < ft.start) continue; y = Math.min(y, lerp(fl.y1, fl.y0, prog(t, ft.start, lerp(ft.start, ft.end, 0.6)))); }
      const lastB = sc.floorTimes.filter((x) => floors[x.i] && floors[x.i].below).reduce((m, x) => Math.max(m, x.end), 0);
      if (lastB && t >= lastB - 1) y = yb;
      return Math.max(yb, y);
    };
    C = { f, sc, tk, gl, yb, dep, hA, hB, pit, fence, cA, cP, size, topY, frameTop, soilTop, col, ids: { wallId, supId, foundId, formId, craneId, envId, geoId, surveyId, winterId } };

    const M = {
      ground: mat(col.ground, { side: T.DoubleSide, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2 }),
      soil: mat(col.soil), steel: mat(col.steel), wall: mat(col.wall), equip: mat(col.equip), dark: mat(col.dark),
      conc: mat(col.conc), form: mat(col.form), fence: mat(col.fence, { side: T.DoubleSide }), duct: mat(col.duct), fin: mat(col.fin, { side: T.DoubleSide }),
      tree: mat(col.tree), load: mat(col.load), tent: mat(col.tent, { transparent: true, opacity: 0.22, depthWrite: false, side: T.DoubleSide }),
      line: lmat(col.steel, { transparent: true, opacity: 0.85 }), scaf: lmat(col.scaf, { transparent: true, opacity: 0.55 }), ray: lmat(col.load, { transparent: true, opacity: 0.8 })
    };
    const P_ = (fn) => parts.push(fn); // fn(t, clock, all)

    // ── 지면(구덩이 자리는 비움)과 흙 ──
    {
      const R = size * 1.1 + 30, s = new T.Shape();
      s.moveTo(cA[0] - R, -(cA[1] - R)); s.lineTo(cA[0] + R, -(cA[1] - R)); s.lineTo(cA[0] + R, -(cA[1] + R)); s.lineTo(cA[0] - R, -(cA[1] + R)); s.closePath();
      const hole = new T.Path(); pit.slice().reverse().forEach((p, i) => (i ? hole.lineTo(p[0], -p[1]) : hole.moveTo(p[0], -p[1]))); hole.closePath(); s.holes.push(hole);
      const g = keep(new T.ShapeGeometry(s)); g.rotateX(-Math.PI / 2);
      const m = add(new T.Mesh(g, M.ground)); m.position.y = gl - 0.06;
      const eg = keep(new T.ExtrudeGeometry(polyShape(offset(pit, -0.06)), { depth: 1, bevelEnabled: false })); eg.rotateX(-Math.PI / 2);
      const soil = add(new T.Mesh(eg, M.soil)); soil.position.y = yb;
      // 파기 전에는 지면과 같은 색의 덮개로 덮어 둔다
      const lg = keep(new T.ShapeGeometry(polyShape(pit))); lg.rotateX(-Math.PI / 2);
      const lid = add(new T.Mesh(lg, M.ground)); lid.position.y = gl - 0.04;
      const dig0 = d.topdown ? Math.min(...sc.floorTimes.filter((x) => floors[x.i] && floors[x.i].below).map((x) => x.start).concat([E.start])) : E.start;
      const fill = tk.sub ? tk.sub.end + 4 : (tk.found ? tk.found.end + 4 : E.end + 4); C.fill = fill; // 되메우기가 끝나는 때
      P_((t) => { const h = soilTop(t) - yb; lid.visible = t < dig0 + 0.5 || t >= fill; soil.visible = !lid.visible && h > 0.02; soil.scale.y = Math.max(0.02, h); });
    }

    // ── 준비: 가설 울타리·사무실, 지반 조사, 측량 ──
    {
      const pr = tk.prep || { start: 0, end: 1 }, last = tk.close || tk.land || { start: sc.total - 10, end: sc.total };
      const n = Math.max(8, Math.min(120, Math.round(wkF.L / 4))), gate = Math.floor(n * 0.06);
      const im = add(new T.InstancedMesh(unitBox, M.fence, n)); const mx = new T.Matrix4(), q = new T.Quaternion(), yAx = new T.Vector3(0, 1, 0), ps = new T.Vector3(), scv = new T.Vector3();
      for (let i = 0; i < n; i++) {
        const a = wkF.at((i + 0.5) / n * wkF.L);
        q.setFromAxisAngle(yAx, -Math.atan2(a.tz, a.tx)); ps.set(a.x, gl + 1.2, a.z); scv.set(i < gate ? 0.001 : wkF.L / n * 0.98, 2.4, 0.08);
        im.setMatrixAt(i, mx.compose(ps, q, scv));
      }
      const g0 = wkF.at(gate / 2 / n * wkF.L), gateP = [g0.x, g0.z], inP = [g0.x - g0.nx * 6, g0.z - g0.nz * 6];
      C.gate = gateP; C.gateIn = inP; C.gateOut = [g0.x + g0.nx * 16, g0.z + g0.nz * 16];
      const office = add(new T.Group());
      const o1 = add(box(6, 2.6, 2.4, M.conc), office); o1.position.y = 1.3; const o2 = add(box(6, 2.6, 2.4, M.wall), office); o2.position.y = 3.95;
      const oa = wkF.at((gate + 2.5) / n * wkF.L); office.position.set(oa.x - oa.nx * 3, gl, oa.z - oa.nz * 3); office.rotation.y = -Math.atan2(oa.tz, oa.tx);
      P_((t) => {
        const up = prog(t, pr.start, lerp(pr.start, pr.end, 0.3)), down = prog(t, lerp(last.start, last.end, 0.3), lerp(last.start, last.end, 0.8));
        im.count = Math.round(n * up * (1 - down)); im.visible = im.count > 0;
        office.visible = t >= lerp(pr.start, pr.end, 0.25) && down < 0.5;
      });
      // 지반 조사
      const a0 = lerp(pr.start, pr.end, 0.04), a1 = lerp(pr.start, pr.end, 0.42);
      const base = hasB ? hB : hA, bc = centroid(base), bp = [bc].concat(offset(base, -Math.min(3, size * 0.08)).filter((_, i, arr) => i % Math.max(1, Math.ceil(arr.length / 4)) === 0)).slice(0, geoId === 'boring' ? 4 : 5);
      const rig = add(new T.Group());
      const rb = add(box(2.4, 0.9, 1.6, geoId === 'pit' ? M.equip : M.dark), rig); rb.position.y = 0.6;
      const mast = add(box(0.25, geoId === 'pit' ? 0.01 : 5.5, 0.25, M.equip), rig); mast.position.set(0.9, 3.2, 0);
      const rod = add(cyl(0.06, 5, M.steel), rig); rod.position.set(1.15, 2.5, 0);
      const marks = bp.map((p) => { const m = geoId === 'pit' ? add(box(2, 0.05, 2, M.soil)) : add(cyl(0.18, 0.5, M.steel)); m.position.set(p[0], gl + (geoId === 'pit' ? 0.03 : 0.25), p[1]); return m; });
      let geoLine = null;
      if (geoId === 'boringGeo') { const a = ext.pt(ext.u0 - 2, (ext.v0 + ext.v1) / 2), b = ext.pt(ext.u1 + 2, (ext.v0 + ext.v1) / 2); const gg = keep(new T.BufferGeometry()); const arr = []; for (let i = 0; i < 24; i++) { const k0 = i / 24, k1 = (i + 0.55) / 24; arr.push(lerp(a[0], b[0], k0), gl + 0.15, lerp(a[1], b[1], k0), lerp(a[0], b[0], k1), gl + 0.15, lerp(a[1], b[1], k1)); } gg.setAttribute('position', new T.Float32BufferAttribute(arr, 3)); geoLine = add(new T.LineSegments(gg, M.ray)); }
      P_((t, ck) => {
        const k = prog(t, a0, a1), on = t >= a0 && t < a1, i = Math.min(bp.length - 1, Math.floor(k * bp.length)), kk = k * bp.length - i;
        rig.visible = on; if (on) { rig.position.set(bp[i][0] - 1.15, gl, bp[i][1]); rod.position.y = 2.5 - 2.2 * ease(clamp(kk * 1.2, 0, 1)) + Math.sin(ck * 9) * 0.05; rod.rotation.y = ck * 6; }
        marks.forEach((m, j) => { m.visible = t >= a0 && t < (tk.earth ? tk.earth.start : E.start) && (j < i || (j === i && kk > 0.8) || k >= 1); });
        if (geoLine) geoLine.visible = on && k > 0.5;
      });
      // 측량
      const s0 = lerp(pr.start, pr.end, 0.45), s1 = lerp(pr.start, pr.end, 0.82);
      const tri = add(new T.Group());
      for (let i = 0; i < 3; i++) { const a = i * 2.094; add(bar([0, 1.5, 0], [Math.cos(a) * 0.55, 0, Math.sin(a) * 0.55], 0.05, M.dark), tri); }
      const head = add(box(0.3, 0.3, 0.3, M.equip), tri); head.position.y = 1.62;
      const fa = wkF.at(wkF.L * 0.3); tri.position.set(fa.x - fa.nx * 2.5, gl, fa.z - fa.nz * 2.5); tri.scale.setScalar(2.2);
      const sight = add(new T.Line(keep(new T.BufferGeometry().setFromPoints([new T.Vector3(), new T.Vector3()])), M.ray));
      const pole = add(cyl(0.09, 4, M.equip)); const prism = add(box(0.25, 0.25, 0.25, M.load), pole); prism.position.y = 0.5; prism.scale.set(0.5 / 0.09, 0.125, 0.5 / 0.09);
      const drone = add(new T.Group()); add(box(0.9, 0.18, 0.9, M.dark), drone);
      const rot = [[-0.6, -0.6], [0.6, -0.6], [0.6, 0.6], [-0.6, 0.6]].map((p) => { const r = add(cyl(0.42, 0.03, M.equip), drone); r.position.set(p[0], 0.14, p[1]); return r; });
      const coneG = keep(new T.ConeGeometry(1, 1, 4, 1, true)); const view = add(new T.Mesh(coneG, M.tent), drone);
      const fan = add(new T.LineSegments(keep(new T.BufferGeometry()), M.ray)); { const arr = []; for (let i = 0; i < 9; i++) { const a = (i - 4) * 0.12; arr.push(0, 1.6, 0, Math.cos(a) * size * 0.6, 1.6 + Math.sin(a * 2.2) * size * 0.18, Math.sin(a) * size * 0.6); } fan.geometry.setAttribute('position', new T.Float32BufferAttribute(arr, 3)); }
      const fex = axes(fence), rows = 5;
      P_((t, ck) => {
        const on = t >= s0 && t < s1, k = prog(t, s0, s1);
        tri.visible = on && surveyId !== 'drone'; sight.visible = pole.visible = on && surveyId === 'ts'; drone.visible = on && surveyId === 'drone'; fan.visible = on && surveyId === 'scan';
        if (!on) return;
        if (surveyId === 'ts') {
          const a = wkF.at(wkF.L * (0.3 + 0.08 + 0.84 * k) + Math.sin(ck * 1.3) * 0.4);
          pole.position.set(a.x - a.nx * 0.6, gl + 2, a.z - a.nz * 0.6);
          const pp = sight.geometry.attributes.position; pp.setXYZ(0, tri.position.x, gl + 3.5, tri.position.z); pp.setXYZ(1, pole.position.x, gl + 3.9, pole.position.z); pp.needsUpdate = true;
        } else if (surveyId === 'drone') {
          const r = k * rows, ri = Math.min(rows - 1, Math.floor(r)), rk = r - ri, v = lerp(fex.v0, fex.v1, (ri + 0.5) / rows), u = ri % 2 ? lerp(fex.u1, fex.u0, rk) : lerp(fex.u0, fex.u1, rk), p = fex.pt(u, v), h = Math.max(18, size * 0.45);
          drone.position.set(p[0], gl + h + Math.sin(ck * 3) * 0.25, p[1]); drone.rotation.y = Math.atan2(-fex.uz, fex.ux) + (ri % 2 ? Math.PI : 0);
          rot.forEach((r2) => { r2.rotation.y = ck * 40; }); view.scale.set(h * 0.42, h, h * 0.42); view.position.y = -h / 2; view.rotation.y = Math.PI / 4;
        } else { fan.position.copy(tri.position); fan.rotation.y = ck * 1.6 + k * 12; }
      });
    }

    // ── 흙막이 벽 ──
    if (tk.wall && wallId !== 'slope') {
      const W = tk.wall, spec = { hpile: [1.8, 0.3, 0.3], sheet: [0.6, 0.6, 0.14], pip: [0.5, 0.22, 0.22], cip: [0.8, 0.4, 0.4], scw: [0.9, 0.9, 0.55], slurry: [6, 5.9, 0.8] }[wallId] || [0.8, 0.4, 0.4];
      let sp = spec[0]; let n = Math.ceil(wkP.L / sp); if (n > 480) { n = 480; sp = wkP.L / n; }
      const round = wallId === 'cip' || wallId === 'pip', hgt = dep + 2.4, im = add(new T.InstancedMesh(round ? unitCyl : unitBox, wallId === 'hpile' || wallId === 'sheet' ? M.steel : M.wall, n));
      const mx = new T.Matrix4(), q = new T.Quaternion(), yAx = new T.Vector3(0, 1, 0), ps = new T.Vector3(), scv = new T.Vector3();
      for (let i = 0; i < n; i++) {
        const a = wkP.at((i + 0.5) * sp); q.setFromAxisAngle(yAx, -Math.atan2(a.tz, a.tx));
        const zig = wallId === 'sheet' ? (i % 2 ? 0.12 : -0.12) : 0;
        ps.set(a.x + a.nx * (0.3 + zig), gl + 0.3 - hgt / 2, a.z + a.nz * (0.3 + zig)); scv.set(round ? spec[1] : Math.min(spec[1], sp * 0.98), hgt, spec[2]);
        im.setMatrixAt(i, mx.compose(ps, q, scv));
      }
      // H형강 말뚝 사이 토류판: 흙을 파 내려가면서 끼운다
      let lag = null;
      if (wallId === 'hpile') {
        lag = add(new T.InstancedMesh(unitBox, M.form, n));
        for (let i = 0; i < n; i++) { const a = wkP.at((i + 1) * sp); q.setFromAxisAngle(yAx, -Math.atan2(a.tz, a.tx)); ps.set(a.x + a.nx * 0.22, 0, a.z + a.nz * 0.22); scv.set(sp, 1, 0.08); lag.setMatrixAt(i, mx.compose(ps, q, scv)); }
      }
      const rig = add(new T.Group());
      const b1 = add(box(4.2, 1.1, 2.8, M.dark), rig); b1.position.y = 0.6; const cab = add(box(1.6, 1.4, 1.6, M.equip), rig); cab.position.set(-0.8, 1.8, 0);
      const ms = add(box(0.5, Math.min(22, hgt + 4), 0.5, M.equip), rig); ms.position.set(1.9, Math.min(22, hgt + 4) / 2 + 0.6, 0);
      const aug = add(cyl(round || wallId === 'scw' ? 0.32 : 0.18, 8, M.steel), rig); aug.position.set(2.5, 6, 0);
      P_((t, ck) => {
        const k = prog(t, W.start, W.end); im.count = Math.round(n * k); im.visible = im.count > 0 && t < C.fill;
        if (lag) { const h = gl - soilTop(t); lag.visible = h > 0.2 && k >= 1 && t < C.fill; lag.position.y = gl - h / 2; lag.scale.y = Math.max(0.05, h); }
        rig.visible = t >= W.start && t < W.end;
        if (rig.visible) { const a = wkP.at(k * wkP.L); rig.position.set(a.x + a.nx * 3.2, gl, a.z + a.nz * 3.2); rig.rotation.y = Math.atan2(a.nz, -a.nx); aug.position.y = 6 - 3.5 * (0.5 + 0.5 * Math.sin(ck * 2.2)); aug.rotation.y = ck * 8; }
      });
    }

    // ── 버팀(지보): 파 내려가는 깊이에 맞춰 단마다 설치, 지하층이 올라오면 해체 ──
    if (tk.earth && supId !== 'self' && supId !== 'topdown' && wallId !== 'slope' && dep > 3.2) {
      const levels = []; for (let y = gl - 1.2; y > yb + 1.8 && levels.length < 8; y -= 3) levels.push(y);
      const inner = offset(pit, -0.45), wkI = walker(inner);
      const belowEnd = (y) => { let e = tk.sub ? tk.sub.end : sc.total; for (const ft of sc.floorTimes) { const fl = floors[ft.i]; if (fl && fl.below && fl.y1 >= y - 0.2 && fl.y0 < y) e = Math.min(e, lerp(ft.start, ft.end, 0.35)); } return e; };
      levels.forEach((y, li) => {
        const g = add(new T.Group());
        for (const sg of wkI.seg) add(bar([sg.a[0], y, sg.a[1]], [sg.b[0], y, sg.b[1]], 0.32, M.steel), g);
        if (supId === 'strut') {
          const nS = Math.max(1, Math.floor((axP.u1 - axP.u0) / 6));
          for (let i = 1; i <= nS; i++) { const u = lerp(axP.u0, axP.u1, i / (nS + 1)), c = cut(inner, axP, u); if (!c) continue; const a = axP.pt(u, c[0]), b = axP.pt(u, c[1]); add(bar([a[0], y, a[1]], [b[0], y, b[1]], 0.36, M.steel), g); if (li === 0) { const mid = axP.pt(u, (c[0] + c[1]) / 2); const post = add(box(0.3, dep + 1.5, 0.3, M.steel)); post.position.set(mid[0], gl - (dep + 1.5) / 2 + 0.4, mid[1]); P_((t) => { post.visible = t >= lerp(tk.earth.start, tk.earth.end, 0.05) && t < belowEnd(yb + 2); }); } }
          const nL = Math.max(0, Math.floor((axP.v1 - axP.v0) / 14));
          for (let i = 1; i <= nL; i++) { const v = lerp(axP.v0, axP.v1, i / (nL + 1)); const a = axP.pt(axP.u0 + 0.5, v), b = axP.pt(axP.u1 - 0.5, v); if (inside(inner, a[0], a[1]) && inside(inner, b[0], b[1])) add(bar([a[0], y - 0.36, a[1]], [b[0], y - 0.36, b[1]], 0.3, M.steel), g); }
        } else {
          const nH = Math.min(160, Math.floor(wkI.L / (supId === 'raker' ? 4 : 2.6)));
          for (let i = 0; i < nH; i++) {
            const a = wkI.at((i + 0.5) / nH * wkI.L);
            if (supId === 'anchor') { const h = add(box(0.5, 0.5, 0.35, M.dark), g); h.position.set(a.x - a.nx * 0.05, y, a.z - a.nz * 0.05); h.rotation.y = -Math.atan2(a.tz, a.tx); }
            else if (li === 0) { const run = Math.min((y - yb) * 0.9, 7); add(bar([a.x, y, a.z], [a.x - a.nx * run, yb + 0.3, a.z - a.nz * run], 0.28, M.steel), g); }
          }
        }
        const off = belowEnd(y);
        P_((t) => { g.visible = soilTop(t) < y - (supId === 'raker' ? 2.2 : 0.5) && t < off; });
      });
    }

    // ── 터파기 장비: 굴착기와 덤프트럭 ──
    if (tk.earth) {
      const Ea = tk.earth, nEx = (f.fpB || f.fpA || 0) > 1800 ? 2 : 1, exs = [];
      for (let i = 0; i < nEx; i++) {
        const g = add(new T.Group()), up = add(new T.Group(), g);
        const tr = add(box(3.4, 0.7, 2.6, M.dark), g); tr.position.y = 0.35;
        const body = add(box(3, 1.2, 2.3, M.equip), up); body.position.set(-0.3, 1.35, 0); const cab = add(box(1.1, 1.2, 1, M.dark), up); cab.position.set(0.5, 2.3, 0.55);
        const boom = add(new T.Group(), up); boom.position.set(1.1, 1.6, 0); const b1 = add(box(4.2, 0.36, 0.36, M.equip), boom); b1.position.x = 2.1;
        const stick = add(new T.Group(), boom); stick.position.x = 4.2; const s1 = add(box(2.6, 0.3, 0.3, M.equip), stick); s1.position.x = 1.3; const bk = add(box(0.9, 0.8, 1, M.dark), stick); bk.position.set(2.7, -0.3, 0);
        exs.push({ g, up, boom, stick, ph: i * 2.1 });
      }
      const inner = offset(pit, -Math.min(4, (axP.v1 - axP.v0) * 0.25));
      const trucks = [0, 1].map((i) => { const g = add(new T.Group()); const c = add(box(1.9, 1.9, 2.3, M.dark), g); c.position.set(3, 1.35, 0); const bed = add(box(4.6, 1.5, 2.4, M.equip), g); bed.position.set(-0.4, 1.6, 0); const ld = add(box(4.2, 0.5, 2, M.soil), g); ld.position.set(-0.4, 2.5, 0); return { g, ld, ph: i * 0.5 }; });
      const edge = wkP.at(0); let near = [edge.x + edge.nx * 4, edge.z + edge.nz * 4], best = Infinity;
      for (let i = 0; i < 40; i++) { const a = wkP.at(i / 40 * wkP.L), dd = Math.hypot(a.x - C.gateIn[0], a.z - C.gateIn[1]); if (dd < best) { best = dd; near = [a.x + a.nx * 4, a.z + a.nz * 4]; } }
      C.pitEdge = near;
      const wI = walker(inner);
      P_((t, ck) => {
        const on = t >= Ea.start && t < Ea.end, y = soilTop(t);
        exs.forEach((e, i) => {
          e.g.visible = on; if (!on) return;
          const a = wI.at((ck * 0.9 + i * wI.L / exs.length + e.ph * 3)); e.g.position.set(a.x, y, a.z); e.g.rotation.y = -Math.atan2(a.tz, a.tx);
          const c = ck * 1.1 + e.ph; e.up.rotation.y = Math.sin(c * 0.5) * 1.3; e.boom.rotation.z = 0.45 + Math.sin(c) * 0.3; e.stick.rotation.z = -1.5 + Math.cos(c) * 0.45;
        });
        trucks.forEach((k) => {
          k.g.visible = on; if (!on) return;
          const u = (ck * 0.11 + k.ph) % 1, go = u < 0.5, kk = go ? u * 2 : (1 - u) * 2, p0 = C.gateOut, p1 = near, e2 = ease(clamp(kk * 1.25, 0, 1));
          k.g.position.set(lerp(p0[0], p1[0], e2), gl, lerp(p0[1], p1[1], e2)); k.g.rotation.y = Math.atan2(-(p1[1] - p0[1]), p1[0] - p0[0]) + (go ? 0 : Math.PI); k.ld.visible = !go;
        });
      });
    }

    // ── 기초: 말뚝 → 철근 → 한쪽부터 타설 ──
    {
      const F = tk.found || E, piled = foundId === 'phc' || foundId === 'castpile' || foundId === 'steelpile', base = offset(hasB ? hB : hA, -0.6), ax = axes(base);
      const k1 = piled ? 0.5 : 0.12; // 말뚝·철근이 끝나고 타설이 시작되는 비율
      if (piled) {
        const want = clamp(Math.round(+d.piles || (f.fpB || f.fpA || 400) / 9), 9, 260), stp = Math.sqrt(Math.max(1, Math.abs(areaOf(base))) / want), pts = [];
        for (let u = ax.u0 + stp / 2; u < ax.u1; u += stp) for (let v = ax.v0 + stp / 2; v < ax.v1; v += stp) { const p = ax.pt(u, v); if (inside(base, p[0], p[1])) pts.push(p); }
        const len = foundId === 'castpile' ? 14 : 11, r = foundId === 'castpile' ? 0.5 : foundId === 'steelpile' ? 0.2 : 0.25, im = add(new T.InstancedMesh(unitCyl, foundId === 'steelpile' ? M.steel : M.wall, Math.max(1, pts.length)));
        const mx = new T.Matrix4(); pts.forEach((p, i) => im.setMatrixAt(i, mx.makeScale(r, len, r).setPosition(p[0], yb + 0.4 - len / 2, p[1])));
        const rig = add(new T.Group()); const rb = add(box(4, 1, 2.8, M.dark), rig); rb.position.y = 0.5; const ld = add(box(0.5, 16, 0.5, M.equip), rig); ld.position.set(1.8, 8.5, 0); const ham = add(box(0.7, 1.6, 0.7, M.dark), rig); ham.position.set(2.3, 10, 0); const pl = add(cyl(r, 8, M.wall), rig); pl.position.set(2.3, 5, 0);
        P_((t, ck) => {
          const k = prog(t, F.start, lerp(F.start, F.end, k1)); im.count = Math.floor(pts.length * k); im.visible = im.count > 0;
          rig.visible = t >= F.start && k < 1 && pts.length > 0;
          if (rig.visible) { const p = pts[Math.min(pts.length - 1, Math.floor(pts.length * k))]; rig.position.set(p[0] - 2.3, yb, p[1]); const kk = (pts.length * k) % 1; pl.position.y = 5 - 4.5 * kk; ham.position.y = 10 - 4.5 * kk + Math.abs(Math.sin(ck * 10)) * 0.5; }
        });
      }
      // 철근 격자
      { const arr = [], st = 1.2, y = yb + 0.35; for (let u = ax.u0; u <= ax.u1; u += st) { const c = cut(base, ax, u); if (!c) continue; const a = ax.pt(u, c[0]), b = ax.pt(u, c[1]); arr.push(a[0], y, a[1], b[0], y, b[1]); }
        const rv = { ux: ax.vx, uz: ax.vz, vx: ax.ux, vz: ax.uz }; for (let v = ax.v0; v <= ax.v1; v += st) { const c = cut(base, rv, v); if (!c) continue; const a = [c[0] * ax.ux + v * ax.vx, c[0] * ax.uz + v * ax.vz], b = [c[1] * ax.ux + v * ax.vx, c[1] * ax.uz + v * ax.vz]; arr.push(a[0], y, a[1], b[0], y, b[1]); }
        const gg = keep(new T.BufferGeometry()); gg.setAttribute('position', new T.Float32BufferAttribute(arr, 3)); const rebar = add(new T.LineSegments(gg, M.line));
        P_((t) => { rebar.visible = t >= lerp(F.start, F.end, piled ? 0.4 : 0.02) && t < lerp(F.start, F.end, 0.92); }); }
      C.pour = { F, k1, ax, base };
    }

    // ── 타워크레인(또는 이동식 크레인) ──
    {
      const up = tk.tcup, dn = tk.tcdown, FR = tk.frame || tk.sub || E, s0 = up ? up.start : FR.start, s1 = up ? up.end : FR.start + 1, e0 = dn ? dn.start : FR.end, e1 = dn ? dn.end : FR.end + 1;
      let bi = 0, bl = 0; const wA = walker(hA); wA.seg.forEach((sg, i) => { if (sg.l > bl) { bl = sg.l; bi = i; } });
      const sg = wA.seg[bi], mid = [(sg.a[0] + sg.b[0]) / 2, (sg.a[1] + sg.b[1]) / 2], nx = (sg.b[1] - sg.a[1]) / (sg.l || 1), nz = -(sg.b[0] - sg.a[0]) / (sg.l || 1), base = [mid[0] + nx * 3.2, mid[1] + nz * 3.2];
      const reach = clamp(Math.max(...hA.map((p) => Math.hypot(p[0] - base[0], p[1] - base[1]))) + 3, 18, 70);
      const by = inside(pit, base[0], base[1]) ? yb + 0.4 : gl; // 구덩이 안이면 기초 위에 세운다
      const g = add(new T.Group()); g.position.set(base[0], by, base[1]); C.crane = base;
      if (craneId === 'mobile') {
        const car = add(box(9, 1.6, 2.8, M.dark), g); car.position.y = 1; const cab = add(box(2, 1.6, 2.6, M.equip), g); cab.position.set(3.4, 2.4, 0);
        const sl = add(new T.Group(), g); sl.position.y = 2; const bm = add(new T.Group(), sl); const bb = add(box(1, 0.8, 0.8, M.equip), bm); bb.position.x = 0.5;
        const cable = add(box(0.06, 1, 0.06, M.dark), sl), load = add(box(1.6, 0.5, 1.6, M.load), sl);
        P_((t, ck) => {
          g.visible = t >= s0 && t < e1; if (!g.visible) return;
          const top = frameTop(t), L = Math.max(14, Math.hypot(reach * 0.7, top - by + 10)), ang = Math.atan2(top - by + 9, reach * 0.55);
          bm.rotation.z = ang; bb.scale.x = L; bb.position.x = L / 2; sl.rotation.y = Math.atan2(nz, -nx) + Math.sin(ck * 0.35) * 0.8;
          const tx = Math.cos(ang) * L, ty = Math.sin(ang) * L, hy = lerp(2, top - by + 1.5, 0.5 + 0.5 * Math.sin(ck * 0.5));
          cable.scale.y = Math.max(0.1, ty - hy); cable.position.set(tx, hy + (ty - hy) / 2, 0); load.position.set(tx, hy - 0.3, 0);
        });
      } else {
        const mast = add(lattice(1.7, 1, 0.035, M.line), g), core = add(box(0.5, 1, 0.5, M.equip), g);
        const head = add(new T.Group(), g), jib = add(new T.Group(), head);
        const j1 = add(bar([0, 0.9, 0], [reach, 0.9, 0], 0.3, M.equip), jib); const j2 = add(bar([0, 0, 0], [reach, 0, 0], 0.22, M.equip), jib);
        for (let i = 0; i < Math.floor(reach / 3); i++) add(bar([i * 3, 0, 0], [i * 3 + 1.5, 0.9, 0], 0.08, M.equip), jib), add(bar([i * 3 + 1.5, 0.9, 0], [i * 3 + 3, 0, 0], 0.08, M.equip), jib);
        const cj = add(bar([0, 0.3, 0], [-reach * 0.28, 0.3, 0], 0.4, M.equip), head), cw = add(box(2.4, 1.8, 1.6, M.dark), head); cw.position.set(-reach * 0.25, -0.4, 0);
        const cab = add(box(1.3, 1.6, 1.3, M.dark), head); cab.position.set(0.9, -0.6, 0.9); const apex = add(bar([0, 0, 0], [0, 5, 0], 0.3, M.equip), head);
        add(bar([0, 5, 0], [reach * 0.6, 0.9, 0], 0.05, M.dark), jib); add(bar([0, 5, 0], [-reach * 0.26, 0.3, 0], 0.05, M.dark), head);
        const trolley = add(box(1, 0.3, 0.8, M.dark), head), cable = add(box(0.06, 1, 0.06, M.dark), head), load = add(box(1.8, 0.5, 1.8, M.load), head);
        P_((t, ck) => {
          g.visible = t >= s0 && t < e1; if (!g.visible) return;
          const hF = Math.max(0, frameTop(t) - by), Hm = Math.max(18, hF + 13) * (t < s1 ? ease(prog(t, s0, s1)) : 1) * (t >= e0 ? 1 - ease(prog(t, e0, e1)) * 0.98 : 1);
          mast.scale.y = Hm; core.scale.y = Hm; core.position.y = Hm / 2; head.position.y = Hm;
          const work = t >= s1 && t < e0, c = work ? ck : 0;
          head.rotation.y = Math.atan2(nz, -nx) + Math.sin(c * 0.28) * 1.25;
          const luff = craneId === 'towerL' ? 0.5 + Math.sin(c * 0.2) * 0.22 : 0; jib.rotation.z = luff;
          // 갈고리: 수평 지브는 트롤리가 오가고, 기복 지브는 지브 끝에서 내린다
          const r = luff ? reach * Math.cos(luff) : reach * (0.35 + 0.5 * (0.5 + 0.5 * Math.sin(c * 0.37 + 1))), y0 = luff ? reach * Math.sin(luff) : -0.25;
          const drop = work ? Math.max(4, y0 + Hm - hF - 1.5 + (0.5 + 0.5 * Math.sin(c * 0.56)) * hF) : 4;
          trolley.visible = !luff; trolley.position.set(r, y0, 0); cable.scale.y = drop; cable.position.set(r, y0 - drop / 2, 0); load.position.set(r, y0 - drop - 0.25, 0); load.visible = work;
        });
      }
    }

    // ── 건설용 리프트 ──
    if (tk.frame && f.nAbove >= 3) {
      const wA = walker(hA), a = wA.at(wA.L * 0.62), bx = a.x + a.nx * 1.4, bz = a.z + a.nz * 1.4, g = add(new T.Group()); g.position.set(bx, gl, bz); g.rotation.y = -Math.atan2(a.tz, a.tx);
      const ms = add(lattice(0.8, 1, 0.025, M.line), g), cage = add(box(1.5, 2.4, 1.3, M.equip), g); cage.position.x = 1.2;
      const s0 = lerp(tk.frame.start, tk.frame.end, 0.25), e0 = tk.fin ? lerp(tk.fin.start, tk.fin.end, 0.85) : sc.total - 30;
      P_((t, ck) => { g.visible = t >= s0 && t < e0; if (!g.visible) return; const h = Math.max(6, frameTop(t) - gl + 2); ms.scale.y = h; cage.position.y = 1.4 + (h - 4) * (0.5 + 0.5 * Math.sin(ck * 0.7)); });
    }

    // ── 지상 골조: 동바리, 펌프카, 겨울철 보양 ──
    if (tk.frame || tk.sub) {
      const shore = formId === 'euro' || formId === 'alform' || formId === 'table', cap = 700, im = add(new T.InstancedMesh(unitCyl, M.form, cap)); im.count = 0;
      const pump = add(new T.Group()), pb1 = add(box(8, 1.6, 2.6, M.dark), pump); pb1.position.y = 1.1; const pc = add(box(2, 1.4, 2.5, M.equip), pump); pc.position.set(3.2, 2.5, 0);
      const segs = [0, 1, 2, 3].map(() => add(box(1, 0.3, 0.3, M.equip)));
      const mixer = add(new T.Group()), mb = add(box(7, 1.2, 2.5, M.dark), mixer); mb.position.y = 0.9; const drum = add(cyl(1.3, 4, M.conc), mixer); drum.rotation.z = Math.PI / 2 - 0.18; drum.position.set(-0.8, 2.6, 0); const mc = add(box(1.8, 1.6, 2.4, M.equip), mixer); mc.position.set(2.7, 2.2, 0);
      const tent = add(box(1, 1, 1, M.tent));
      const pb = C.pitEdge || [C.cA[0] + size * 0.5, C.cA[1]], dirIn = Math.atan2(-(cA[1] - pb[1]), cA[0] - pb[0]);
      pump.position.set(pb[0], gl, pb[1]); pump.rotation.y = dirIn; mixer.position.set(pb[0] - Math.cos(dirIn) * 9, gl, pb[1] + Math.sin(dirIn) * 9); mixer.rotation.y = dirIn;
      const mx = new T.Matrix4(); let curF = -9;
      const cold = (t) => { if (!sc.start || !sc.start.m) return false; const m = ((sc.start.m - 1 + Math.floor(t / 30.44)) % 12) + 1; return m === 12 || m <= 2; };
      P_((t, ck) => {
        // 지금 슬래브 거푸집을 짜거나 타설하는 층
        let act = null, pour = false;
        for (const ft of sc.floorTimes) { const fl = floors[ft.i]; if (!fl) continue; const k = prog(t, ft.start, ft.end); if (t >= ft.start && t < ft.end && k >= 0.45) { act = fl; pour = k >= 0.85; } }
        const F = C.pour.F, kf = prog(t, F.start, F.end), fPour = tk.found && t >= F.start && t < F.end && kf >= C.pour.k1;
        if (shore && act && act.i !== curF) {
          curF = act.i; const hp = act.below ? offset(hB, -0.8) : offset(hA, -0.8), ax = axes(hp), st = Math.max(1.8, Math.sqrt(Math.abs(areaOf(hp)) / cap) * 1.05); let n = 0;
          for (let u = ax.u0 + st / 2; u < ax.u1 && n < cap; u += st) for (let v = ax.v0 + st / 2; v < ax.v1 && n < cap; v += st) { const p = ax.pt(u, v); if (!inside(hp, p[0], p[1])) continue; const h = Math.max(0.5, act.y1 - act.y0 - 0.3); im.setMatrixAt(n++, mx.makeScale(0.05, h, 0.05).setPosition(p[0], act.y0 + h / 2, p[1])); }
          im.count = n; im.instanceMatrix.needsUpdate = true;
        }
        im.visible = shore && !!act; if (!act) curF = -9;
        const on = pour || fPour; pump.visible = mixer.visible = on; segs.forEach((s) => { s.visible = on; });
        if (on) {
          let tx, ty, tz;
          if (pour) { tx = cA[0] + Math.sin(ck * 0.6) * size * 0.12; tz = cA[1] + Math.cos(ck * 0.45) * size * 0.1; ty = act.y1 + 1.2; }
          else { const ax = C.pour.ax, kk = prog(kf, C.pour.k1, 1), c = cut(C.pour.base, ax, lerp(ax.u0 + 0.5, ax.u1 - 0.5, kk)) || [ax.v0, ax.v1], p = ax.pt(lerp(ax.u0 + 0.5, ax.u1 - 0.5, kk), lerp(c[0], c[1], 0.5 + 0.35 * Math.sin(ck * 1.4))); tx = p[0]; tz = p[1]; ty = yb + 1.6; }
          const p0 = [pb[0], gl + 2.6, pb[1]], hi = Math.max(gl + 9, ty + 6), p1 = [lerp(p0[0], tx, 0.12), hi, lerp(p0[2], tz, 0.12)], p2 = [lerp(p0[0], tx, 0.62), hi + 1.5, lerp(p0[2], tz, 0.62)], p3 = [tx, ty + 3, tz], p4 = [tx, ty, tz];
          setBar(segs[0], p0, p1, 0.32); setBar(segs[1], p1, p2, 0.28); setBar(segs[2], p2, p3, 0.24); setBar(segs[3], p3, p4, 0.16); drum.rotation.x = ck * 2;
        }
        const tn = winterId === 'heat' && act && !act.below && cold(t); tent.visible = !!tn;
        if (tn) { const w = axA.u1 - axA.u0 + 2, l = axA.v1 - axA.v0 + 2, c = axA.pt((axA.u0 + axA.u1) / 2, (axA.v0 + axA.v1) / 2); tent.scale.set(w, act.y1 - act.y0 + 2.4, l); tent.position.set(c[0], (act.y0 + act.y1) / 2 + 1.2, c[1]); tent.rotation.y = -Math.atan2(axA.uz, axA.ux); }
      });
    }

    // ── 외장: 비계 / 곤돌라 ──
    if (tk.env && tk.frame) {
      const EN = tk.env, FR = tk.frame, sh = offset(hA, 1.3), wS = walker(sh);
      if (envId === 'scaffold') {
        const arr = [], H = topY - gl + 1.5, n = Math.max(4, Math.min(160, Math.round(wS.L / 1.8))), rows = Math.max(1, Math.round(H / 1.9));
        for (let i = 0; i < n; i++) { const a = wS.at(i / n * wS.L), b = wS.at((i + 1) / n * wS.L); arr.push(a.x, gl, a.z, a.x, gl + H, a.z); for (let r = 1; r <= rows; r++) { const y = gl + r * H / rows; arr.push(a.x, y, a.z, b.x, y, b.z); } if (i % 3 === 0) arr.push(a.x, gl, a.z, b.x, gl + H, b.z); }
        const gg = keep(new T.BufferGeometry()); gg.setAttribute('position', new T.Float32BufferAttribute(arr, 3));
        const plane = new T.Plane(new T.Vector3(0, -1, 0), gl), m = lmat(col.scaf, { transparent: true, opacity: 0.6, clippingPlanes: [plane] }), ls = add(new T.LineSegments(gg, m));
        P_((t) => { const off = prog(t, EN.end, EN.end + 12); ls.visible = t >= FR.start && off < 1; plane.constant = lerp(Math.min(topY + 1.5, frameTop(t) + 1.6), gl, ease(off)); });
      } else if (envId === 'gondola') {
        const gs = [0.12, 0.62].map((k) => { const g = add(new T.Group()); const b = add(box(3, 1.1, 0.8, M.equip), g); const c1 = add(box(0.05, 1, 0.05, M.dark), g), c2 = add(box(0.05, 1, 0.05, M.dark), g); return { g, c1, c2, k }; });
        P_((t, ck) => {
          const on = t >= EN.start && t < EN.end, kk = prog(t, EN.start, EN.end);
          gs.forEach((o2, i) => { o2.g.visible = on; if (!on) return; const a = wS.at((o2.k + kk * 0.5) * wS.L), H = topY - gl, y = gl + 1 + (H - 2) * (0.5 + 0.5 * Math.sin(ck * 0.5 + i * 2)); o2.g.position.set(a.x - a.nx * 0.5, y, a.z - a.nz * 0.5); o2.g.rotation.y = -Math.atan2(a.tz, a.tx); const l = topY + 0.5 - y; o2.c1.scale.y = o2.c2.scale.y = l; o2.c1.position.set(-1.3, l / 2 + 0.5, 0); o2.c2.position.set(1.3, l / 2 + 0.5, 0); });
        });
      }
    }

    // ── 설비: 층마다 덕트·배관 주 경로 ──
    if (tk.mep) {
      const ME = tk.mep, list = floors.filter((fl) => fl.y1 - fl.y0 > 2.2), items = [];
      list.forEach((fl, i) => {
        const hp = offset(fl.below ? hB : hA, -1.5), ax = axes(hp), g = add(new T.Group()), y = fl.y1 - 0.75;
        [0.34, 0.66].forEach((k, j) => { const v = lerp(ax.v0, ax.v1, k), a = ax.pt(ax.u0 + 0.5, v), b = ax.pt(ax.u1 - 0.5, v); if (inside(hp, a[0], a[1]) && inside(hp, b[0], b[1])) add(bar([a[0], y - j * 0.1, a[1]], [b[0], y - j * 0.1, b[1]], j ? 0.28 : 0.5, M.duct), g); });
        const nB = Math.min(10, Math.max(1, Math.floor((ax.u1 - ax.u0) / 7)));
        for (let q = 1; q <= nB; q++) { const u = lerp(ax.u0, ax.u1, q / (nB + 1)), c = cut(hp, ax, u); if (!c) continue; const a = ax.pt(u, c[0] + 0.3), b = ax.pt(u, c[1] - 0.3); add(bar([a[0], y - 0.35, a[1]], [b[0], y - 0.35, b[1]], 0.22, M.duct), g); }
        items.push({ g, a: lerp(ME.start, ME.end, i / list.length), });
      });
      P_((t) => { for (const it of items) it.g.visible = t >= it.a; });
    }

    // ── 마감: 층마다 바닥 마감 ──
    if (tk.fin) {
      const FI = tk.fin, list = floors.slice(), items = [], planBy = {}; ((f.plan && f.plan.floors) || []).forEach((p) => { planBy[p.name] = p; });
      list.forEach((fl, i) => {
        const pf = planBy[fl.name], polys = pf && pf.polys && pf.polys.length ? pf.polys.map((pl) => pl.map((p) => [p[0], -p[1]])) : [offset(fl.below ? hB : hA, -0.4)], g = add(new T.Group());
        const ms = [];
        for (const pl of polys) { if (pl.length < 3) continue; const gg = keep(new T.ShapeGeometry(polyShape(pl))); gg.rotateX(-Math.PI / 2); const m = add(new T.Mesh(gg, M.fin), g); m.position.y = fl.y0 + 0.06; ms.push(m); }
        items.push({ g, ms, a: lerp(FI.start, FI.end, i / list.length), b: lerp(FI.start, FI.end, (i + 1) / list.length) });
      });
      // 마감 중인 층은 강조색, 끝난 층은 마감색
      P_((t) => { for (const it of items) { it.g.visible = t >= it.a; const act = t < it.b; for (const m of it.ms) m.material = act ? M.form : M.fin; } });
    }

    // ── 조경 ──
    if (tk.land) {
      const LA = tk.land, ring = offset(fence, -2.2), wR = walker(ring), n = Math.max(6, Math.min(60, Math.round(wR.L / 7))), cone = keep(new T.ConeGeometry(1, 1, 7));
      const tr = add(new T.InstancedMesh(unitCyl, M.dark, n)), cr = add(new T.InstancedMesh(cone, M.tree, n)), mx = new T.Matrix4();
      for (let i = 0; i < n; i++) { const a = wR.at((i + 0.5) / n * wR.L + 3), h = 3.2 + (i * 7 % 5) * 0.35; tr.setMatrixAt(i, mx.makeScale(0.14, 1.6, 0.14).setPosition(a.x, gl + 0.8, a.z)); cr.setMatrixAt(i, mx.makeScale(1.3, h, 1.3).setPosition(a.x, gl + 1.4 + h / 2, a.z)); }
      P_((t) => { const k = prog(t, LA.start, LA.end); tr.count = cr.count = Math.round(n * k); tr.visible = cr.visible = tr.count > 0; });
    }
    return true;
  };

  // t 시점의 모습. clock = 장비가 움직이는 시계(초). 완성 상태(all)에서는 가설물을 모두 숨긴다
  S.apply = function (t, clock, all) {
    if (!G) return;
    G.visible = !all;
    if (all) return;
    for (const fn of parts) fn(t, clock || 0);
  };
  S.ready = () => !!G;
  S.ctx = () => C;

  // 기초 타설이 어디까지 왔는지(0~1): viewer가 기초 부재를 한쪽부터 드러낼 때 쓴다
  S.pourAt = function (t) {
    if (!C || !C.pour) return null;
    const p = C.pour, k = prog(t, p.F.start, p.F.end);
    if (t < p.F.start) return { k: -1, ax: p.ax };
    return { k: k < p.k1 ? 0 : prog(k, p.k1, 0.96), ax: p.ax, rebar: k < p.k1 };
  };

  // ───────── 공정 단계(화면의 단추) ─────────
  const PHASES = [
    ['prep', '준비·조사', ['prep'], 'site'], ['wall', '흙막이', ['wall'], 'pit'], ['earth', '터파기', ['earth'], 'pit'], ['found', '기초', ['found'], 'pit'],
    ['sub', '지하 골조', ['sub'], 'pit'], ['frame', '지상 골조', ['frame'], 'bldg'], ['env', '외장', ['env'], 'bldg'], ['mep', '설비', ['mep', 'mepE', 'elev'], 'bldg'],
    ['fin', '마감', ['fin'], 'bldg'], ['land', '조경·준공', ['land', 'comm', 'close'], 'site']
  ];
  S.phases = function (sc) {
    const out = [];
    for (const p of PHASES) {
      const ts = sc.tasks.filter((k) => p[2].includes(k.id));
      if (!ts.length) continue;
      out.push({ key: p[0], name: p[1], start: Math.min(...ts.map((k) => k.start)), end: Math.max(...ts.map((k) => k.end)), view: p[3], tasks: ts.map((k) => k.name) });
    }
    return out;
  };
  // 공법 단계 → 보여 줄 공정 단계와 그 안의 구간(비율)
  const STAGE = { geo: ['prep', 0.02, 0.44], survey: ['prep', 0.43, 0.84], wall: ['wall', 0, 1], support: ['earth', 0, 1], found: ['found', 0, 1], form: ['frame', 0, 0.55], crane: ['frame', 0, 0.55], winter: ['frame', 0, 1], env: ['env', 0, 1], fin: ['fin', 0, 1] };
  S.stageWindow = function (sc, stageId) {
    const m = STAGE[stageId]; if (!m) return null;
    let ph = S.phases(sc).find((p) => p.key === m[0]);
    if (!ph && m[0] === 'wall') ph = S.phases(sc).find((p) => p.key === 'earth');
    if (!ph && m[0] === 'earth') ph = S.phases(sc).find((p) => p.key === 'found');
    if (!ph) return null;
    return { key: ph.key, name: ph.name, view: ph.view, start: lerp(ph.start, ph.end, m[1]), end: lerp(ph.start, ph.end, m[2]) };
  };
  // 그 단계를 볼 때의 시점: 보는 곳(가운데), 크기(반지름), 올려다보는 각
  S.focus = function (view) {
    if (!C) return null;
    const c = C;
    if (view === 'pit') {
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const q of c.pit) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < z0) z0 = q[1]; if (q[1] > z1) z1 = q[1]; }
      return { x: c.cP[0], y: c.gl - c.dep * 0.3, z: c.cP[1], r: Math.max(0.5 * Math.hypot(x1 - x0, z1 - z0) * 1.18 + 8, c.dep * 1.8), el: 32 };
    }
    if (view === 'site') return { x: c.cA[0], y: c.gl + (c.topY - c.gl) * 0.3, z: c.cA[1], r: c.size * 0.62 + 16, el: 30 };
    return { x: c.cA[0], y: (c.gl + c.topY) / 2, z: c.cA[1], r: 0.5 * Math.hypot(c.size, c.topY - c.gl) + 8, el: 17 };
  };

  root.BimSim = S;
  if (typeof module !== 'undefined' && module.exports) module.exports = S;
})(typeof window !== 'undefined' ? window : globalThis);
