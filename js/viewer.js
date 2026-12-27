/* viewer.js — 3D 보기와 공정 재생(4D). three.js r147 전역(THREE)을 쓴다. */
(function (root) {
  'use strict';
  const D = root.BimData;
  const V = {};
  let host, renderer, scene, camera, controls, labelLayer;
  let groups = [], lines = [], labels = [], grid = null;
  let dirty = true, ready = false, mass = false, clip = null, bounds = null;
  let lastModel = null, lastFacts = null;
  let simSig = '', simT = null, simAll = true, simClock = 0, lastTs = 0, fly = null, clipF = null; // 공정 시뮬레이션: 만든 장면의 표식, 지금 시점, 장비 시계, 시점 이동, 기초 타설 단면
  let hi = false, onPick = null, picked = null, pickMesh = null; // 추정 강조 켬/끔, 객체를 눌렀을 때 부를 함수, 고른 객체

  // 모노톤: 건물은 흰색~회색, 지금 하는 일은 먹색, 문제는 빨강 하나
  const PAL = {
    light: { bg: 0xffffff, grid: 0xdcdcdc, grid2: 0xececec, active: 0x111111, bad: 0xc8402a, edge: 0x111111, guess: 0x8a8a8a, none: 0xc8402a, user: 0x111111, dim: 0xe6e6e6, pick: 0xc8402a,
      cat: { column: 0x9a9a9a, beam: 0xb4b4b4, slab: 0xf2f2f2, wall: 0xd2d2d2, roof: 0xe4e4e4, found: 0x8a8a8a, stair: 0xc4c4c4, env: 0xbfc6cc, other: 0xeaeaea, mass: 0xdedede },
      sim: { ground: 0xf3f3f3, soil: 0xcfc8bd, steel: 0x4a4a4a, wall: 0xa8a8a8, equip: 0x1a1a1a, dark: 0x3a3a3a, conc: 0xd8d8d8, form: 0x111111, pour: 0x6f6f6f, fence: 0xfafafa, duct: 0x6a6a6a, fin: 0xffffff, tree: 0x8f8f8f, load: 0xc8402a, tent: 0x9a9a9a, scaf: 0x6a6a6a } },
    dark: { bg: 0x0d0d0d, grid: 0x2a2a2a, grid2: 0x1a1a1a, active: 0xededed, bad: 0xe2664c, edge: 0x000000, guess: 0x8a8a8a, none: 0xe2664c, user: 0xededed, dim: 0x2a2a2a, pick: 0xe2664c,
      cat: { column: 0x8a8a8a, beam: 0x6f6f6f, slab: 0x2e2e2e, wall: 0x4a4a4a, roof: 0x3a3a3a, found: 0x777777, stair: 0x555555, env: 0x5a6066, other: 0x333333, mass: 0x444444 },
      sim: { ground: 0x161616, soil: 0x4a443c, steel: 0xb4b4b4, wall: 0x6a6a6a, equip: 0xededed, dark: 0xc8c8c8, conc: 0x505050, form: 0xededed, pour: 0x9a9a9a, fence: 0x222222, duct: 0x9a9a9a, fin: 0x444444, tree: 0x6a6a6a, load: 0xe2664c, tent: 0x8a8a8a, scaf: 0x9a9a9a } }
  };
  function theme() {
    const t = document.documentElement.getAttribute('data-theme');
    if (t === 'dark' || t === 'light') return t;
    return root.matchMedia && root.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  const pal = () => PAL[theme()];

  V.init = function (el) {
    host = el;
    if (!root.THREE) return false;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: true });
    } catch (e) { return false; }
    renderer.setPixelRatio(Math.min(2, root.devicePixelRatio || 1));
    renderer.localClippingEnabled = true;
    host.appendChild(renderer.domElement);
    labelLayer = document.createElement('div');
    labelLayer.className = 'vp-labels';
    host.appendChild(labelLayer);
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(32, 1, 0.5, 5000);
    camera.position.set(60, 45, 80);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8a94a6, 0.82));
    const sun = new THREE.DirectionalLight(0xffffff, 0.55);
    sun.position.set(0.6, 1, 0.45);
    scene.add(sun);
    if (THREE.OrbitControls) {
      controls = new THREE.OrbitControls(camera, renderer.domElement);
      controls.enableDamping = false;
      // 보통의 투시(3점). 2점 투시를 켜면 위아래로 끌 때 눈높이만 바뀌도록 각을 제한한다
      controls.minPolarAngle = TWO_POINT ? Math.PI * 52 / 180 : 0.02;
      controls.maxPolarAngle = Math.PI * 97 / 180;
      controls.addEventListener('change', () => { dirty = true; });
    }
    // 끌지 않고 눌렀다 뗀 것만 '고르기'로 본다(끌면 화면 회전)
    let down = null;
    renderer.domElement.addEventListener('pointerdown', (e) => { down = e.button === 0 ? { x: e.clientX, y: e.clientY, t: Date.now() } : null; });
    renderer.domElement.addEventListener('pointerup', (e) => {
      const d = down; down = null;
      if (!d || !onPick || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5 || Date.now() - d.t > 700) return;
      let o = null; try { o = pickAt(e); } catch (err) { o = null; }
      picked = o; showPick(); dirty = true;
      onPick(o);
    });
    clip = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1e6);
    clipF = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 1e9);
    if (controls) controls.addEventListener('start', () => { fly = null; });
    const ro = new ResizeObserver(() => resize());
    ro.observe(host);
    resize();
    const mo = new MutationObserver(() => V.retheme());
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    if (root.matchMedia) {
      const mq = root.matchMedia('(prefers-color-scheme: dark)');
      if (mq.addEventListener) mq.addEventListener('change', () => V.retheme());
    }
    ready = true;
    (function loop(ts) {
      const dt = Math.min(0.1, Math.max(0, ((ts || 0) - lastTs) / 1000)); lastTs = ts || 0;
      if (fly) flyStep(ts || 0);
      // 공정 시점을 보고 있는 동안에는 장비가 계속 움직인다
      if (!simAll && root.BimSim && root.BimSim.ready() && !document.hidden) { simClock += dt; root.BimSim.apply(simT, simClock, false); dirty = true; }
      if (dirty) { dirty = false; twoPoint(); renderer.render(scene, camera); placeLabels(); }
      requestAnimationFrame(loop);
    })();
    return true;
  };

  // 2점 투시: 카메라는 늘 수평을 보고(건물의 수직선이 화면에서도 수직), 렌즈를 위아래로 밀어 건물을 화면 가운데에 둔다.
  // 카메라 위치는 그대로 두고 시선만 수평으로 돌린 뒤 투영 행렬의 세로 이동 항을 고친다(건축 사진의 시프트 렌즈와 같은 원리)
  function twoPoint() {
    if (!camera || !TWO_POINT) return;
    const t = controls ? controls.target : fitC;
    const p = camera.position;
    const gl = lastFacts && isFinite(lastFacts.gl) ? lastFacts.gl : 0;
    if (bounds && p.y < gl + 1.5) p.y = gl + 1.5; // 눈높이는 지면 위 1.5 m보다 낮아지지 않게
    const hd = Math.max(1e-4, Math.hypot(p.x - t.x, p.z - t.z));
    camera.up.set(0, 1, 0);
    camera.lookAt(t.x, p.y, t.z);
    camera.updateProjectionMatrix();
    const e = camera.projectionMatrix.elements;
    e[9] = -e[5] * (p.y - t.y) / hd;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    camera.updateMatrixWorld(true);
  }
  const fitC = { x: 0, y: 0, z: 0 };
  const TWO_POINT = false; // 2점 투시(수직선을 수직으로)는 꺼 두고 보통의 투시로 본다
  // 시점을 부드럽게 옮긴다. fo = { x, y, z(보는 곳), r(담을 크기), el(내려다보는 각, 도) }. 보는 방향(방위)은 그대로 둔다
  V.flyTo = function (fo, ms) {
    if (!fo || !camera || !controls) return;
    const tg = controls.target, p = camera.position;
    const az = Math.atan2(p.x - tg.x, p.z - tg.z), el = (fo.el != null ? fo.el : 20) * Math.PI / 180;
    const half = camera.fov * Math.PI / 360, halfH = Math.atan(Math.tan(half) * Math.min(1, camera.aspect));
    const dist = fo.r / Math.sin(Math.min(half, halfH)) * 1.12;
    fly = { t0: null, ms: ms || 900, dist, a: [tg.x, tg.y, tg.z, p.x, p.y, p.z], b: [fo.x, fo.y, fo.z, fo.x + Math.sin(az) * Math.cos(el) * dist, fo.y + Math.sin(el) * dist, fo.z + Math.cos(az) * Math.cos(el) * dist] };
    dirty = true;
  };
  function flyStep(ts) {
    if (fly.t0 == null) fly.t0 = ts;
    let k = Math.min(1, (ts - fly.t0) / fly.ms); k = k * k * (3 - 2 * k);
    const a = fly.a, b = fly.b, L = (i) => a[i] + (b[i] - a[i]) * k;
    controls.target.set(L(0), L(1), L(2)); camera.position.set(L(3), L(4), L(5));
    if (k >= 1) { camera.near = Math.max(0.1, fly.dist / 300); camera.far = Math.max(camera.far, fly.dist * 30); fly = null; }
    controls.update();
    dirty = true;
  }

  function resize() {
    if (!renderer) return;
    const w = Math.max(50, host.clientWidth), h = Math.max(50, host.clientHeight);
    renderer.setSize(w, h, false);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    dirty = true;
  }

  function dropPick() { if (pickMesh) { scene.remove(pickMesh); pickMesh.geometry.dispose(); pickMesh.material.dispose(); pickMesh = null; } }
  function showPick() {
    dropPick();
    const o = picked;
    if (!o || !o.tris || o.c === 'exclude' || o.c === 'site') return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(o.pos.subarray(0, o.tris * 9), 3));
    pickMesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: pal().pick, side: THREE.DoubleSide, transparent: true, opacity: 0.78, depthTest: false }));
    pickMesh.renderOrder = 9;
    scene.add(pickMesh);
  }
  // 누른 자리의 객체: 합쳐 그린 메시의 삼각형 번호로 원래 객체를 찾는다
  function pickAt(ev) {
    twoPoint();
    const r = renderer.domElement.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    const m = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    const rc = new THREE.Raycaster();
    rc.setFromCamera(m, camera);
    const hits = rc.intersectObjects(groups.filter((g) => g.mesh.visible).map((g) => g.mesh), false);
    for (const h of hits) {
      if (mass && clip && clip.distanceToPoint(h.point) < 0) continue;
      const g = groups.find((x) => x.mesh === h.object);
      if (!g || h.faceIndex == null) continue;
      let lo = 0, up = g.ends.length - 1;
      while (lo < up) { const mid = (lo + up) >> 1; if (g.ends[mid] > h.faceIndex) up = mid; else lo = mid + 1; }
      return g.list[lo] || null;
    }
    return null;
  }
  function clear() {
    for (const g of groups) { scene.remove(g.mesh); g.mesh.geometry.dispose(); g.mesh.material.dispose(); if (g.edges) { scene.remove(g.edges); g.edges.geometry.dispose(); g.edges.material.dispose(); } }
    for (const l of lines) { scene.remove(l); l.geometry.dispose(); l.material.dispose(); }
    if (grid) { scene.remove(grid); grid.geometry.dispose(); grid.material.dispose(); grid = null; }
    dropPick();
    groups = []; lines = []; labels = [];
    if (labelLayer) labelLayer.innerHTML = '';
  }

  const hiColor = (src) => { const p = pal(); return src === 'shape' ? p.guess : src === 'none' ? p.none : src === 'user' ? p.user : p.dim; };
  function material(cat, special, src) {
    const p = pal();
    let color = special === 'transfer' ? p.bad : p.cat[cat] != null ? p.cat[cat] : p.cat.other;
    if (hi) color = hiColor(src);
    const m = new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    if (cat === 'env' && !(hi && src !== 'type' && src !== 'name')) { m.transparent = true; m.opacity = 0.24; m.depthWrite = false; }
    if (cat === 'mass') { m.clippingPlanes = [clip]; }
    if (cat === 'found') { m.clippingPlanes = [clipF]; }
    return m;
  }

  // 모델 → (분류, 층)별로 합친 메시
  V.setModel = function (model, facts, keepView) {
    if (!ready) return;
    lastModel = model; lastFacts = facts;
    clear();
    if (root.BimSim) { root.BimSim.dispose(scene); simSig = ''; }
    const buckets = new Map();
    let total = 0;
    const b = { x0: Infinity, y0: Infinity, z0: Infinity, x1: -Infinity, y1: -Infinity, z1: -Infinity };
    for (const o of model.objects) {
      if (o.c === 'exclude' || o.c === 'site' || !o.tris) continue;
      const src = hi ? (o.src === 'shape' || o.src === 'none' || o.src === 'user' ? o.src : 'name') : '';
      const key = (o.transfer && !hi ? 'transfer' : o.c) + '|' + o.fi + '|' + src;
      let bk = buckets.get(key);
      if (!bk) buckets.set(key, bk = { cat: o.c, fi: o.fi, special: o.transfer && !hi ? 'transfer' : null, src, list: [], n: 0 });
      bk.list.push(o); bk.n += o.tris * 9;
      total += o.tris;
      if (o.bb.x0 < b.x0) b.x0 = o.bb.x0; if (o.bb.x1 > b.x1) b.x1 = o.bb.x1;
      if (o.bb.y0 < b.y0) b.y0 = o.bb.y0; if (o.bb.y1 > b.y1) b.y1 = o.bb.y1;
      if (o.bb.z0 < b.z0) b.z0 = o.bb.z0; if (o.bb.z1 > b.z1) b.z1 = o.bb.z1;
    }
    if (!isFinite(b.x0)) { dirty = true; return; }
    bounds = b;
    mass = facts && facts.mode === 'mass';
    const withEdges = total <= 160000;
    for (const bk of buckets.values()) {
      const pos = new Float32Array(bk.n), nor = new Float32Array(bk.n);
      let k = 0;
      const ends = [];
      for (const o of bk.list) { pos.set(o.pos.subarray(0, o.tris * 9), k); k += o.tris * 9; ends.push(k / 9); }
      for (let i = 0; i < bk.n; i += 9) {
        const ux = pos[i + 3] - pos[i], uy = pos[i + 4] - pos[i + 1], uz = pos[i + 5] - pos[i + 2];
        const vx = pos[i + 6] - pos[i], vy = pos[i + 7] - pos[i + 1], vz = pos[i + 8] - pos[i + 2];
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const l = Math.hypot(nx, ny, nz) || 1;
        nx /= l; ny /= l; nz /= l;
        for (let j = 0; j < 9; j += 3) { nor[i + j] = nx; nor[i + j + 1] = ny; nor[i + j + 2] = nz; }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      const mesh = new THREE.Mesh(geo, material(bk.cat, bk.special, bk.src));
      mesh.renderOrder = bk.cat === 'env' ? 2 : 1;
      scene.add(mesh);
      const g = { cat: bk.cat, fi: bk.fi, special: bk.special, src: bk.src, mesh, edges: null, list: bk.list, ends };
      if (withEdges && bk.cat !== 'env') {
        const eg = new THREE.EdgesGeometry(geo, 28);
        const em = new THREE.LineBasicMaterial({ color: pal().edge, transparent: true, opacity: theme() === 'dark' ? 0.7 : 0.42 });
        if (bk.cat === 'mass') em.clippingPlanes = [clip];
        if (bk.cat === 'found') em.clippingPlanes = [clipF];
        g.edges = new THREE.LineSegments(eg, em);
        scene.add(g.edges);
      }
      groups.push(g);
    }
    // 지반면 격자
    const cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2;
    const size = Math.max(b.x1 - b.x0, b.z1 - b.z0) * 2.2;
    const step = size > 400 ? 20 : size > 120 ? 10 : size > 40 ? 5 : 1;
    const div = Math.max(4, Math.round(size / step));
    grid = new THREE.GridHelper(div * step, div, pal().grid, pal().grid2);
    grid.position.set(cx, (facts ? facts.gl : b.y0) - 0.02, cz);
    grid.material.transparent = true; grid.material.opacity = 0.7;
    scene.add(grid);
    renderer.setClearColor(pal().bg, 1);
    buildMarkers(facts);
    if (!keepView) V.fit();
    clip.constant = 1e6;
    dirty = true;
  };

  function addLabel(text, pos, cls) {
    const el = document.createElement('div');
    el.className = 'vp-label ' + (cls || '');
    el.textContent = text;
    labelLayer.appendChild(el);
    labels.push({ el, pos: new THREE.Vector3(pos[0], pos[1], pos[2]) });
  }
  function buildMarkers(facts) {
    if (!facts) return;
    for (const m of facts.markers || []) {
      const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...m.a), new THREE.Vector3(...m.b)]);
      const mat = new THREE.LineBasicMaterial({ color: m.type === 'span' ? pal().bad : pal().active, depthTest: false, transparent: true });
      const ln = new THREE.Line(geo, mat);
      ln.renderOrder = 10;
      scene.add(ln); lines.push(ln);
      for (const p of [m.a, m.b]) {
        const s = new THREE.Mesh(new THREE.SphereGeometry(Math.max(0.25, (bounds.y1 - bounds.y0) / 140), 10, 8), new THREE.MeshBasicMaterial({ color: mat.color, depthTest: false, transparent: true }));
        s.position.set(p[0], p[1], p[2]); s.renderOrder = 10;
        scene.add(s); lines.push(s);
      }
      addLabel(m.label, [(m.a[0] + m.b[0]) / 2, m.a[1], (m.a[2] + m.b[2]) / 2], m.type === 'span' ? 'is-bad' : 'is-warn');
    }
    const tr = (lastModel ? lastModel.objects : []).filter((o) => o.transfer && o.c !== 'exclude' && o.c !== 'site');
    if (tr.length) {
      const o = tr[0];
      addLabel('받침 없는 기둥 ' + tr.length + '개', [(o.bb.x0 + o.bb.x1) / 2, o.bb.y0, (o.bb.z0 + o.bb.z1) / 2], 'is-bad');
    }
    // 층 레벨 표기(건물 한쪽 모서리)
    const fl = facts.floors || [];
    const stepN = Math.max(1, Math.ceil(fl.length / 10));
    fl.forEach((f, i) => {
      if (i % stepN && !(f.name === '1F')) return;
      const dy = f.y0 - facts.gl;
      addLabel('▽ ' + f.name + '  ' + (dy >= 0 ? '+' : '−') + Math.abs(dy).toFixed(1), [bounds.x0, f.y0, bounds.z1], 'is-level');
    });
  }
  function placeLabels() {
    if (!labels.length) return;
    const w = host.clientWidth, h = host.clientHeight;
    const v = new THREE.Vector3();
    for (const l of labels) {
      v.copy(l.pos).project(camera);
      const vis = v.z > -1 && v.z < 1 && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05;
      l.el.style.display = vis ? '' : 'none';
      if (vis) l.el.style.transform = 'translate(' + ((v.x * 0.5 + 0.5) * w).toFixed(1) + 'px,' + ((-v.y * 0.5 + 0.5) * h).toFixed(1) + 'px)';
    }
  }

  V.fit = function () {
    if (!bounds || !camera) return;
    const b = bounds;
    const c = new THREE.Vector3((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, (b.z0 + b.z1) / 2);
    const r = 0.5 * Math.hypot(b.x1 - b.x0, b.y1 - b.y0, b.z1 - b.z0);
    const half = (camera.fov * Math.PI / 180) / 2;
    const halfH = Math.atan(Math.tan(half) * Math.min(1, camera.aspect));
    const dist = r / Math.sin(Math.min(half, halfH)) * 1.02;
    const dir = new THREE.Vector3(-0.72, 0.5, 1).normalize();
    fitC.x = c.x; fitC.y = c.y; fitC.z = c.z;
    // 2점 투시에서는 화면 아래쪽이 더 늘어나 보이므로, 상자의 여덟 꼭짓점을 실제로 투영해 보고 거리와 화면 가운데를 맞춘다
    const tg = controls ? controls.target : fitC;
    let d = dist;
    const v = new THREE.Vector3();
    for (let it = 0; it < 6; it++) {
      if (controls) controls.target.copy(c); else { fitC.x = c.x; fitC.y = c.y; fitC.z = c.z; }
      camera.position.copy(c).addScaledVector(dir, d);
      camera.near = Math.max(0.1, d / 200); camera.far = d * 20;
      if (TWO_POINT) twoPoint(); else { camera.up.set(0, 1, 0); camera.lookAt(c); camera.updateProjectionMatrix(); camera.updateMatrixWorld(true); }
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (let k = 0; k < 8; k++) {
        v.set(k & 1 ? b.x1 : b.x0, k & 2 ? b.y1 : b.y0, k & 4 ? b.z1 : b.z0).project(camera);
        if (v.x < x0) x0 = v.x; if (v.x > x1) x1 = v.x; if (v.y < y0) y0 = v.y; if (v.y > y1) y1 = v.y;
      }
      const ext = Math.max((x1 - x0) / 2, (y1 - y0) / 2);
      if (!isFinite(ext) || ext <= 0) break;
      const hd = Math.hypot(camera.position.x - c.x, camera.position.z - c.z);
      c.y += ((y0 + y1) / 2) * hd / camera.projectionMatrix.elements[5];
      d *= ext / 0.84;
    }
    if (controls) { controls.target.copy(c); controls.update(); }
    dirty = true;
  };

  // 공정 재생: t(일) 시점에 지어진 부분만 보이고, 짓는 중인 부분은 강조
  let lastSet = null;
  V.setTime = function (t, sc, facts, res) {
    if (!ready || !sc || !facts) return;
    lastSet = [t, sc, facts, res];
    const p = pal(), Sim = root.BimSim;
    const all = t == null || t >= sc.total - 0.5;
    // 가설물·장비 장면: 모델·공정·고른 공법·화면 색이 바뀌면 다시 만든다
    if (Sim && lastModel && res && !mass) {
      const pl = (res.d && res.d.plan && res.d.plan.list) || [];
      const sig = [lastModel.name, lastModel.objects.length, facts.tris, sc.total.toFixed(1), sc.tasks.map((k) => k.id + Math.round(k.start)).join(','), pl.map((x) => x.id).join(','), theme()].join('|');
      if (sig !== simSig) { simSig = sig; try { Sim.build(THREE, scene, { model: lastModel, facts, res, pal: p.sim }); } catch (e) { Sim.dispose(scene); if (root.console) console.warn('sim', e); } }
    }
    simT = t; simAll = all || mass;
    if (Sim && Sim.ready()) Sim.apply(t, simClock, simAll);
    const ftBy = new Map();
    for (const ft of sc.floorTimes) ftBy.set(ft.i, ft);
    const nFl = facts.floors.length;
    const gi = facts.floors.findIndex((f) => !f.below);
    const nA = Math.max(1, nFl - Math.max(0, gi));
    const tk = {};
    for (const k of sc.tasks) tk[k.id] = k;
    const span = (fi, a, b) => { const k = clampN((fi - gi) / nA, 0, 1); const d = (b - a) / nA; return [a + k * (b - a), a + k * (b - a) + d]; };
    // 기초는 한쪽부터 타설되는 모습으로(단면을 밀어 가며 드러낸다)
    const pour = !all && Sim && Sim.ready() ? Sim.pourAt(t) : null;
    if (pour && pour.k >= 0) { clipF.normal.set(-pour.ax.ux, 0, -pour.ax.uz); clipF.constant = pour.ax.u0 - 2 + (pour.ax.u1 - pour.ax.u0 + 4) * pour.k; }
    else { clipF.normal.set(-1, 0, 0); clipF.constant = 1e9; }
    for (const g of groups) {
      let st = 0, en = 0, state = '';
      if (g.cat === 'mass' && mass) { g.mesh.visible = true; if (g.edges) g.edges.visible = true; continue; }
      if (g.cat === 'found' || g.fi < 0) {
        st = tk.found.start; en = tk.found.end;
        if (pour && g.cat === 'found') { if (pour.k <= 0) st = Infinity; else if (t < en + 3) state = 'pour'; }
      }
      else if (g.cat === 'env') { const a = g.fi < gi ? [tk.sub ? tk.sub.start : sc.supStart, sc.supStart] : span(g.fi, sc.envStart, sc.envEnd); st = a[0]; en = a[1]; }
      else if (g.cat === 'other') { const a = span(Math.max(g.fi, gi), sc.finStart, sc.finEnd); st = a[0]; en = a[1]; }
      else {
        const ft = ftBy.get(g.fi);
        if (ft) {
          // 한 층: 기둥·벽 거푸집 → 타설 → 슬래브·보 거푸집 → 타설
          const d = ft.end - ft.start, horiz = g.cat === 'slab' || g.cat === 'beam' || g.cat === 'roof';
          st = horiz ? ft.start + d * 0.55 : ft.start; en = ft.end;
          const k = horiz ? (t - st) / (d * 0.45) : (t - st) / (d * 0.55);
          if (t >= st && k < 1) state = k < 0.62 ? 'form' : 'pour';
        }
        else { st = sc.frameEnd - 10; en = sc.frameEnd; }
      }
      const vis = all || t >= st;
      const active = !all && t >= st && t < en;
      g.mesh.visible = vis;
      if (g.edges) g.edges.visible = vis;
      const base = hi ? hiColor(g.src) : g.special === 'transfer' ? p.bad : (p.cat[g.cat] != null ? p.cat[g.cat] : p.cat.other);
      g.mesh.material.color.setHex(all ? base : state === 'form' ? p.sim.form : state === 'pour' ? p.sim.pour : active && (g.cat === 'env' || g.cat === 'other') ? p.active : base);
      if (g.cat === 'env' && g.mesh.material.transparent) g.mesh.material.opacity = active ? 0.7 : 0.24;
    }
    if (mass && clip) {
      if (all) clip.constant = 1e6;
      else {
        let y = facts.yMin - 0.01;
        for (const ft of sc.floorTimes) {
          const f = facts.floors[ft.i];
          if (!f) continue;
          if (t >= ft.end) y = Math.max(y, f.y1);
          else if (t >= ft.start) y = Math.max(y, f.y0 + (f.y1 - f.y0) * (t - ft.start) / (ft.end - ft.start));
        }
        clip.constant = y;
      }
    }
    for (const l of labels) l.el.style.opacity = all ? '' : '0';
    for (const l of lines) l.visible = all;
    if (grid) grid.visible = all || mass || !(Sim && Sim.ready());
    dirty = true;
  };
  // 보고서용 그림: 시점 t(일, null이면 완성)의 장면을 view 시점에서 한 장 그려 JPEG 주소로 돌려준다. 화면의 시점과 시각은 그대로 되돌린다
  V.snap = function (t, view, sc, facts, res) {
    if (!ready || !controls) return '';
    const keep = lastSet ? lastSet[0] : null, cp = camera.position.clone(), tg = controls.target.clone(), near = camera.near, far = camera.far, wasFly = fly;
    let url = '';
    try {
      fly = null;
      V.setTime(t, sc, facts, res);
      const Sim = root.BimSim, fo = t != null && Sim && Sim.ready() ? Sim.focus(view) : null;
      if (fo) {
        const az = Math.atan2(cp.x - tg.x, cp.z - tg.z), el = fo.el * Math.PI / 180, half = camera.fov * Math.PI / 360, halfH = Math.atan(Math.tan(half) * Math.min(1, camera.aspect));
        const dist = fo.r / Math.sin(Math.min(half, halfH)) * 1.12;
        controls.target.set(fo.x, fo.y, fo.z); camera.position.set(fo.x + Math.sin(az) * Math.cos(el) * dist, fo.y + Math.sin(el) * dist, fo.z + Math.cos(az) * Math.cos(el) * dist);
        camera.near = Math.max(0.1, dist / 300); camera.far = Math.max(far, dist * 30); camera.updateProjectionMatrix(); controls.update();
        Sim.apply(t, 37 + (t % 11), false); // 장비가 움직이는 한 순간
      } else V.fit();
      twoPoint(); renderer.render(scene, camera);
      url = renderer.domElement.toDataURL('image/jpeg', 0.86);
    } catch (e) { url = ''; }
    camera.position.copy(cp); controls.target.copy(tg); camera.near = near; camera.far = far; camera.updateProjectionMatrix(); controls.update(); fly = wasFly;
    V.setTime(keep, sc, facts, res);
    return url;
  };
  // 공정 단계에 맞는 시점으로 옮긴다(view: 'site' 대지 전체, 'pit' 지하, 'bldg' 건물)
  V.focusPhase = function (view) { const Sim = root.BimSim; if (Sim && Sim.ready()) V.flyTo(Sim.focus(view)); };
  const clampN = (x, a, b) => Math.max(a, Math.min(b, x));

  V.retheme = function () {
    if (!ready || !lastModel) return;
    const cp = camera.position.clone(), tg = controls ? controls.target.clone() : null;
    V.setModel(lastModel, lastFacts, true);
    camera.position.copy(cp);
    if (controls && tg) { controls.target.copy(tg); controls.update(); }
    if (lastSet && lastSet[2] === lastFacts) V.setTime(lastSet[0], lastSet[1], lastSet[2], lastSet[3]);
    dirty = true;
  };
  V.onPick = function (fn) { onPick = fn; };
  V.select = function (o) { picked = o || null; if (ready) { showPick(); dirty = true; } };
  V.setHighlight = function (on) {
    hi = !!on;
    if (!ready || !lastModel) return;
    const cp = camera.position.clone(), tg = controls ? controls.target.clone() : null, keep = picked;
    V.setModel(lastModel, lastFacts, true);
    camera.position.copy(cp);
    if (controls && tg) { controls.target.copy(tg); controls.update(); }
    picked = keep; showPick(); dirty = true;
  };
  V.highlight = () => hi;
  V.hiLegend = function () {
    const p = pal(), hex = (c) => '#' + c.toString(16).padStart(6, '0'), has = new Set();
    for (const g of groups) has.add(g.src);
    return [['shape', '모양으로 추정', p.guess], ['none', '알 수 없음', p.none], ['user', '직접 지정', p.user], ['name', '이름·종류로 알아봄', p.dim]].filter((r) => has.has(r[0])).map((r) => ({ id: r[0], name: r[1], color: hex(r[2]) }));
  };
  V.present = function () {
    const set = new Set();
    for (const g of groups) set.add(g.cat);
    return D.CATS.filter((c) => set.has(c.id)).map((c) => ({ id: c.id, name: c.name, color: '#' + (pal().cat[c.id] || 0).toString(16).padStart(6, '0') }));
  };
  V.colors = function () { const p = pal(); return { active: '#' + p.active.toString(16).padStart(6, '0'), bad: '#' + p.bad.toString(16).padStart(6, '0') }; };
  V.ok = () => ready;
  V.redraw = () => { dirty = true; };

  // ───────── 대지 분석 겹쳐 보기: 대지 경계, 도로, 건축 가능 범위 ─────────
  let siteGroup = null, siteOn = false;
  V.setSite = function (g, facts) {
    if (!ready) return;
    if (siteGroup) { scene.remove(siteGroup); siteGroup.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); siteGroup = null; }
    if (!g || !g.ok) { dirty = true; return; }
    const y = (facts ? facts.gl : 0) + 0.04, P = (p, h) => { const q = g.inv(p); return [q[0], y + (h || 0), q[1]]; };
    siteGroup = new THREE.Group();
    const line = (poly, color, dashed, h) => {
      const v = []; for (let i = 0; i <= poly.length; i++) { const q = P(poly[i % poly.length], h); v.push(q[0], q[1], q[2]); }
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
      const ln = new THREE.Line(geo, dashed ? new THREE.LineDashedMaterial({ color, dashSize: 1.2, gapSize: 0.8 }) : new THREE.LineBasicMaterial({ color }));
      if (dashed) ln.computeLineDistances();
      siteGroup.add(ln);
    };
    const flat = (quads, color, opacity) => {
      const v = []; for (const q of quads) for (const k of [0, 1, 2, 0, 2, 3]) { const c = q[k]; v.push(c[0], c[1], c[2]); }
      if (!v.length) return;
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false }));
      m.renderOrder = 3; siteGroup.add(m);
    };
    const ink = theme() === 'dark' ? 0xe7ecf4 : 0x16202e;
    line(g.poly, ink, false);
    const roads = [], opens = [];
    for (const e of g.E) if (e.t !== 'lot') { const w = Math.min(e.w || 3, 14), a = e.a, b = e.b; (e.t === 'road' ? roads : opens).push([P(a), P(b), P([b[0] + e.ox * w, b[1] + e.oy * w]), P([a[0] + e.ox * w, a[1] + e.oy * w])]); }
    flat(roads, theme() === 'dark' ? 0x66738a : 0x8f9bad, 0.45); flat(opens, 0x3fa35a, 0.3);
    if (g.buildP) line(g.buildP, 0x1f55d6, true);
    // 건축 가능 범위: 격자 높이면과 옆면
    // 높이 한계가 없으면(일조·최고높이 모두 해당 없음) 바닥의 건축 가능 영역만 칠한다
    const G = g.grid, Hshow = (facts ? facts.H : 20) * 1.2 + 3, capped = g.sunOn || isFinite(g.Hcap), hh = (i) => (G.h[i] < 0 ? -1 : capped ? Math.min(G.h[i], Hshow) : 0.03);
    const top = [], side = [];
    for (let iy = 0; iy < G.ny; iy++) for (let ix = 0; ix < G.nx; ix++) {
      const h = hh(iy * G.nx + ix); if (h < 0) continue;
      const x0 = G.x0 + ix * G.cs, y0 = G.y0 + iy * G.cs, x1 = x0 + G.cs, y1 = y0 + G.cs;
      top.push([P([x0, y0], h), P([x1, y0], h), P([x1, y1], h), P([x0, y1], h)]);
      const nb = [[ix - 1, iy, [x0, y0], [x0, y1]], [ix + 1, iy, [x1, y0], [x1, y1]], [ix, iy - 1, [x0, y0], [x1, y0]], [ix, iy + 1, [x0, y1], [x1, y1]]];
      for (const [jx, jy, a, b] of nb) {
        const hn = jx < 0 || jy < 0 || jx >= G.nx || jy >= G.ny ? -1 : hh(jy * G.nx + jx);
        if (hn < h - 0.01) side.push([P(a, Math.max(hn, 0)), P(b, Math.max(hn, 0)), P(b, h), P(a, h)]);
      }
    }
    flat(top, 0x1f55d6, capped ? 0.16 : 0.22); if (capped) flat(side, 0x1f55d6, 0.1);
    siteGroup.visible = siteOn;
    scene.add(siteGroup);
    dirty = true;
  };
  V.showSite = function (on) { siteOn = !!on; if (siteGroup) siteGroup.visible = siteOn; dirty = true; };

  root.BimViewer = V;
})(typeof self !== 'undefined' ? self : this);
