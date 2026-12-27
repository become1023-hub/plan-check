/* loaders.js — 모델 파일을 읽어 { objects:[{name, layer, cat, pos}] } 형태로 바꾼다.
   pos는 삼각형당 9개 값(미터, Y축이 위). IFC는 ifc.js가, 3DM은 rhino3dm이, SKP는 openskp(js/vendor/openskp.js)가 읽는다. */
(function (root) {
  'use strict';
  const CDN = 'https://cdn.jsdelivr.net/npm/';
  const THREE_PKG = CDN + 'three@0.147.0/';
  const RHINO_PKG = CDN + 'rhino3dm@8.4.0/';

  // 받는 형식: Rhino(.3dm), SketchUp(.skp), Revit에서 내보낸 IFC(.ifc). .rvt와 .dwg는 아래 안내를 보여 준다
  const FORMATS = { '3dm': 'Rhino 3DM', skp: 'SketchUp SKP', rvt: 'Revit RVT', dwg: 'AutoCAD DWG', dxf: 'AutoCAD DXF', ifc: 'IFC(Revit 내보내기)' };
  // 아직 직접 읽지 못하는 형식과 그때 할 일
  const EXPORT_GUIDE = {
    rfa: { app: 'Revit 패밀리', steps: ['패밀리 파일은 건물 모델이 아닙니다. 프로젝트(.rvt)를 열어 파일 > 내보내기 > IFC로 저장한 뒤 올려 주세요.'] },
    obj: { app: 'OBJ', steps: ['Rhino(.3dm), SketchUp(.skp), Revit(.rvt 또는 내보낸 .ifc), AutoCAD(.dwg) 파일을 받습니다. 원본 프로그램의 파일을 그대로 올려 주세요.'] },
    dae: { app: 'COLLADA', steps: ['SketchUp 파일은 이제 .skp를 그대로 읽습니다. 내보내지 말고 .skp를 올려 주세요.'] },
    glb: { app: 'glTF', steps: ['Rhino(.3dm), SketchUp(.skp), Revit(.rvt 또는 내보낸 .ifc), AutoCAD(.dwg) 파일을 받습니다. 원본 프로그램의 파일을 그대로 올려 주세요.'] },
    gltf: { app: 'glTF', steps: ['Rhino(.3dm), SketchUp(.skp), Revit(.rvt 또는 내보낸 .ifc), AutoCAD(.dwg) 파일을 받습니다. 원본 프로그램의 파일을 그대로 올려 주세요.'] },
    pln: { app: 'ArchiCAD', steps: ['파일 > 다른 이름으로 저장에서 형식을 IFC로 고릅니다.', '저장한 .ifc 파일을 여기에 올립니다.'] },
    gh: { app: 'Grasshopper', steps: ['결과 형상을 Rhino로 굽고(Bake) .3dm으로 저장한 뒤 올려 주세요.'] }
  };

  const scripts = {};
  function loadScript(url) {
    if (!scripts[url]) {
      scripts[url] = new Promise((res, rej) => {
        const s = document.createElement('script');
        s.src = url;
        s.onload = () => res();
        s.onerror = () => { delete scripts[url]; rej(new Error('필요한 읽기 모듈을 불러오지 못했습니다. 네트워크 연결을 확인하세요.')); };
        document.head.appendChild(s);
      });
    }
    return scripts[url];
  }
  const extOf = (name) => { const m = /\.([a-z0-9]+)$/i.exec(name || ''); return m ? m[1].toLowerCase() : ''; };

  function tri2d(outer, holes) {
    const c = [];
    for (let i = 0; i < outer.length; i += 2) c.push({ x: outer[i], y: outer[i + 1] });
    const hs = holes.map((h) => { const o = []; for (let i = 0; i < h.length; i += 2) o.push({ x: h[i], y: h[i + 1] }); return o; });
    const out = [];
    for (const t of THREE.ShapeUtils.triangulateShape(c, hs)) out.push(t[0], t[1], t[2]);
    return out;
  }

  // ───────── OBJ ─────────
  function parseOBJ(text) {
    const V = [];
    const objects = [];
    let cur = null, name = '', group = '', mtl = '';
    const start = () => { cur = { name: name || group || 'object', layer: group || mtl || name || '', buf: [] }; objects.push(cur); };
    let i = 0;
    const n = text.length;
    while (i < n) {
      let j = text.indexOf('\n', i);
      if (j < 0) j = n;
      const c0 = text.charCodeAt(i), c1 = text.charCodeAt(i + 1);
      if (c0 === 118 && c1 === 32) { // v
        const p = text.substring(i + 2, j).trim().split(/\s+/);
        V.push(+p[0], +p[1], +p[2]);
      } else if (c0 === 102 && c1 === 32) { // f
        if (!cur) start();
        const p = text.substring(i + 2, j).trim().split(/\s+/);
        const idx = [];
        for (const tok of p) {
          let k = parseInt(tok, 10);
          if (!isFinite(k)) continue;
          k = k < 0 ? V.length / 3 + k : k - 1;
          idx.push(k);
        }
        for (let k = 1; k < idx.length - 1; k++) {
          const a = idx[0] * 3, b = idx[k] * 3, c = idx[k + 1] * 3;
          cur.buf.push(V[a], V[a + 1], V[a + 2], V[b], V[b + 1], V[b + 2], V[c], V[c + 1], V[c + 2]);
        }
      } else if ((c0 === 111 || c0 === 103) && c1 === 32) { // o, g
        const v = text.substring(i + 2, j).trim();
        if (c0 === 111) name = v; else group = v;
        cur = null;
      } else if (c0 === 117 && text.startsWith('usemtl', i)) {
        mtl = text.substring(i + 6, j).trim();
        if (cur && cur.buf.length && !group) cur = null;
      }
      i = j + 1;
    }
    return objects.filter((o) => o.buf.length).map((o) => ({ name: o.name, layer: o.layer, cat: null, pos: Float32Array.from(o.buf, (x) => (Number.isFinite(x) ? x : 0)) }));
  }

  // ───────── STL ─────────
  function parseSTL(buffer) {
    const dv = new DataView(buffer);
    const nTri = buffer.byteLength >= 84 ? dv.getUint32(80, true) : 0;
    if (buffer.byteLength >= 84 && 84 + nTri * 50 === buffer.byteLength) {
      const pos = new Float32Array(nTri * 9);
      for (let t = 0; t < nTri; t++) {
        const o = 84 + t * 50 + 12;
        for (let k = 0; k < 9; k++) pos[t * 9 + k] = dv.getFloat32(o + k * 4, true);
      }
      return [{ name: 'STL', layer: '', cat: null, pos }];
    }
    const text = new TextDecoder().decode(buffer);
    const out = [];
    const re = /vertex\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)/g;
    let m;
    while ((m = re.exec(text))) out.push(+m[1], +m[2], +m[3]);
    out.length -= out.length % 9;
    return [{ name: 'STL', layer: '', cat: null, pos: new Float32Array(out) }];
  }

  // ───────── three.js 장면 → 객체 ─────────
  function fromScene(scene) {
    const objects = [];
    scene.updateMatrixWorld(true);
    const v = new THREE.Vector3();
    scene.traverse((m) => {
      if (!m.isMesh || !m.geometry || !m.geometry.attributes || !m.geometry.attributes.position) return;
      const g = m.geometry, pa = g.attributes.position, ix = g.index;
      const cnt = ix ? ix.count : pa.count;
      const pos = new Float32Array((cnt - (cnt % 3)) * 3);
      const e = m.matrixWorld;
      for (let i = 0; i < pos.length / 3; i++) {
        const k = ix ? ix.getX(i) : i;
        v.set(pa.getX(k), pa.getY(k), pa.getZ(k)).applyMatrix4(e);
        pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z;
      }
      let top = m;
      while (top.parent && top.parent !== scene && top.parent.parent) top = top.parent;
      const mat = Array.isArray(m.material) ? m.material[0] : m.material;
      const names = [];
      for (let p = m; p && p !== scene; p = p.parent) if (p.name) names.push(p.name);
      objects.push({ name: names.join(' / ') || 'mesh', layer: (mat && mat.name) || (top !== m ? top.name : '') || '', cat: null, pos });
    });
    return objects;
  }

  // ───────── SketchUp SKP ─────────
  // openskp가 만든 장면(미터, Y축이 위, 삼각형 목록)을 그룹·컴포넌트 배치마다 한 객체로 묶는다.
  // 태그(레이어)가 꺼진 것은 뺀다. 그룹에 넣지 않은 낱면은 태그별로 모은 뒤 떨어진 덩어리로 나눈다.
  function readSkp(O, bytes) {
    const skp = O.SkpFile.fromBuffer(bytes), raw = skp.parse();
    // 컴포넌트가 겹겹이 놓여 면 수가 폭증하는 파일은 펼치기 전에 걸러 낸다(탭이 멈추는 것을 막는다)
    const memo = new Map();
    const faces = (def, depth) => {
      if (!def || depth > 60) return 0;
      if (memo.has(def)) return memo.get(def);
      let n = def.faces ? def.faces.length : 0; memo.set(def, n);
      for (const it of def.instances || []) { n += faces(raw.definitions.get(it.refIdx), depth + 1); if (n > 1e7) break; }
      memo.set(def, n); return n;
    };
    const est = faces(raw.root, 0);
    if (est > 2000000) throw new Error('면이 약 ' + Math.round(est / 10000) + '만 개로 너무 많습니다. 가구·나무·주변 건물을 지우거나 숨긴 뒤 다시 저장해 주세요');
    const scene = skp.buildScene({ includeCurveSets: false }), idx = scene.meshIndex || {}, hidden = scene.layerHidden || {};
    const groups = new Map(), warnings = [];
    let skipped = 0;
    for (const pr of scene.glbPrimitives || []) {
      const meta = idx[pr.geomName] || {}, layer = meta.layer || '';
      if (hidden[layer]) { skipped++; continue; }
      const p = pr.positions, o = pr.origin || [0, 0, 0], ix = pr.indices, n = ix ? ix.length : p.length / 3;
      if (!p || n < 3) continue;
      const path = String(meta.path || 'ROOT'), loose = path === 'ROOT';
      const key = loose ? 'ROOT|' + layer : path + '|' + (meta.positionMm || []).join(',') + '|' + layer;
      let g = groups.get(key);
      if (!g) { g = { name: loose ? (layer || '낱면') : path.replace(/^ROOT \/ /, ''), layer, loose, chunks: [], len: 0 }; groups.set(key, g); }
      const out = new Float32Array((n - (n % 3)) * 3);
      for (let i = 0; i < out.length / 3; i++) { const k = ix ? ix[i] : i; out[i * 3] = p[k * 3] + o[0]; out[i * 3 + 1] = p[k * 3 + 1] + o[1]; out[i * 3 + 2] = p[k * 3 + 2] + o[2]; }
      g.chunks.push(out); g.len += out.length;
    }
    const objects = [];
    for (const g of groups.values()) {
      const pos = new Float32Array(g.len); let at = 0;
      for (const c of g.chunks) { pos.set(c, at); at += c.length; }
      if (g.loose) {
        const parts = splitComponents(pos);
        if (parts && parts.length > 1 && parts.length <= 4000) { parts.forEach((q, i) => objects.push({ name: g.name + ' #' + (i + 1), layer: g.layer, cat: null, pos: q })); continue; }
      }
      objects.push({ name: g.name, layer: g.layer, cat: null, pos });
    }
    if (skipped) warnings.push('꺼져 있는 태그의 형상 ' + skipped + '개는 읽지 않았습니다.');
    if (scene.unreadRootEntities) warnings.push('읽지 못한 개체가 ' + scene.unreadRootEntities + '개 있습니다.');
    return { objects, warnings, version: String(raw.version || '') };
  }

  // ───────── Rhino 3DM ─────────
  let rhinoPromise = null;
  function getRhino() {
    if (!rhinoPromise) {
      rhinoPromise = loadScript(RHINO_PKG + 'rhino3dm.min.js').then(() => {
        if (typeof rhino3dm !== 'function') throw new Error('Rhino 읽기 모듈을 시작하지 못했습니다.');
        return rhino3dm({ locateFile: (f) => RHINO_PKG + f });
      }).catch((e) => { rhinoPromise = null; throw e; });
    }
    return rhinoPromise;
  }
  const RHINO_UNITS = { 1: 1e-6, 2: 0.001, 3: 0.01, 4: 1, 5: 1000, 6: 2.54e-8, 7: 2.54e-5, 8: 0.0254, 9: 0.3048, 10: 1609.344 };
  // Revit·AutoCAD 읽기 모듈은 그 형식의 파일을 처음 올릴 때만 불러온다
  let rvtPromise = null, dwgPromise = null;
  const DWG_PKG = 'https://cdn.jsdelivr.net/npm/@mlightcad/libredwg-web@0.9.16/';
  function getRvt() {
    if (!rvtPromise) rvtPromise = import(new URL('js/vendor/rvt/rvt.js', document.baseURI).href).then((m) => m.default({ module_or_path: new URL('js/vendor/rvt/rvt_bg.wasm', document.baseURI) }).then(() => m));
    return rvtPromise.catch((e) => { rvtPromise = null; throw e; });
  }
  function getDwg() {
    if (!dwgPromise) dwgPromise = import(DWG_PKG + 'dist/libredwg-web.js').then((m) => m.LibreDwg.create(DWG_PKG + 'wasm').then((lib) => ({ lib, T: m.Dwg_File_Type })));
    return dwgPromise.catch((e) => { dwgPromise = null; throw e; });
  }
  // 3DM 읽기는 두 단계다. read3dmPart가 문서 하나(파일 전체 또는 잘라 만든 묶음)에서 개체를 꺼내 상태에 쌓고,
  // finish3dm이 블록 참조를 풀어 결과를 만든다. 작은 파일은 한 번에, 큰 파일은 묶음마다 read3dmPart를 부른다.
  const lc = (v) => String(v || '').toLowerCase();
  const newState3dm = () => ({ slots: [], members: new Map(), idefs: null, scale: null, noMesh: 0, hidden: 0, boxed: 0 });
  const mul4 = (a, b) => { // 4x4 행 우선
    const o = new Array(16).fill(0);
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) for (let k = 0; k < 4; k++) o[r * 4 + c] += a[r * 4 + k] * b[k * 4 + c];
    return o;
  };
  const xfSoup = (src, xf) => {
    if (!xf) return src;
    const out = new Float32Array(src.length);
    for (let k = 0; k < src.length; k += 3) {
      const x = src[k], y = src[k + 1], z = src[k + 2];
      out[k] = xf[0] * x + xf[1] * y + xf[2] * z + xf[3]; out[k + 1] = xf[4] * x + xf[5] * y + xf[6] * z + xf[7]; out[k + 2] = xf[8] * x + xf[9] * y + xf[10] * z + xf[11];
    }
    return out;
  };
  const joinParts = (parts) => {
    if (parts.length === 1) return parts[0];
    let len = 0; for (const q of parts) len += q.length;
    const pos = new Float32Array(len); let o = 0;
    for (const q of parts) { pos.set(q, o); o += q.length; }
    return pos;
  };
  function read3dmPart(rhino, bytes, st) {
    const doc = rhino.File3dm.fromByteArray(bytes);
    if (!doc) throw new Error('3DM 파일을 열 수 없습니다. Rhino에서 다시 저장해 보세요.');
    const free = (o) => { try { if (o && typeof o.delete === 'function') o.delete(); } catch (e) { /* 이미 돌려준 것 */ } };
    if (st.scale == null) {
      let scale = 0.001;
      try { const us = doc.settings().modelUnitSystem; const val = us && us.value != null ? us.value : us; if (RHINO_UNITS[val]) scale = RHINO_UNITS[val]; } catch (e) { /* 기본 mm */ }
      st.scale = scale;
    }
    if (!st.idefs) {
      st.idefs = new Map();
      try {
        const idefs = doc.instanceDefinitions();
        for (let i = 0; i < idefs.count; i++) {
          const d = idefs.get(i);
          if (!d) continue;
          let ids = [];
          try { ids = d.getObjectIds() || []; } catch (e) { ids = []; }
          st.idefs.set(lc(d.id), Array.from(ids, lc));
          free(d);
        }
      } catch (e) { /* 블록 정의 없음 */ }
    }
    const layers = doc.layers();
    const layerName = (idx) => {
      try { const l = layers.get(idx); return { name: l.fullPath || l.name || '', visible: l.visible !== false }; } catch (e) { return { name: '', visible: true }; }
    };
    const OT = rhino.ObjectType;
    const meshSoup = (mesh) => {
      let P = null, I = null;
      try {
        const j = mesh.toThreejsJSON();
        P = j.data.attributes.position.array;
        I = j.data.index ? j.data.index.array : null;
      } catch (e) {
        const vs = mesh.vertices(), fs = mesh.faces();
        P = [];
        for (let i = 0; i < vs.count; i++) { const q = vs.get(i); P.push(q[0], q[1], q[2]); }
        I = [];
        for (let i = 0; i < fs.count; i++) { const f = fs.get(i); I.push(f[0], f[1], f[2]); if (f[3] !== f[2]) I.push(f[0], f[2], f[3]); }
      }
      const cnt = I ? I.length : P.length / 3;
      const out = new Float32Array((cnt - (cnt % 3)) * 3);
      for (let i = 0; i < out.length / 3; i++) {
        const k = (I ? I[i] : i) * 3;
        out[i * 3] = P[k]; out[i * 3 + 1] = P[k + 1]; out[i * 3 + 2] = P[k + 2];
      }
      return out;
    };
    // 곡선 → 점 목록(xyz). 폴리라인이면 꼭짓점 그대로, 아니면 촘촘히 나눠 읽는다.
    const curvePoints = (geo) => {
      let pts = [];
      try { if (geo && typeof geo.pointCount === 'number' && typeof geo.point === 'function') for (let i = 0; i < geo.pointCount; i++) pts.push(geo.point(i)); } catch (e) { pts = []; }
      if (pts.length < 3) {
        pts = [];
        try {
          const pl = typeof geo.tryGetPolyline === 'function' ? geo.tryGetPolyline() : null;
          if (pl && pl.count >= 3) for (let i = 0; i < pl.count; i++) pts.push(pl.get(i));
        } catch (e) { pts = []; }
      }
      if (pts.length < 3) {
        pts = [];
        try { const d = geo.domain, t0 = d[0], t1 = d[1], N = 960; for (let i = 0; i < N; i++) pts.push(geo.pointAt(t0 + (t1 - t0) * i / N)); } catch (e) { pts = []; }
      }
      if (pts.length < 3) return null;
      const out = new Float32Array(pts.length * 3);
      pts.forEach((q, i) => { out[i * 3] = q[0]; out[i * 3 + 1] = q[1]; out[i * 3 + 2] = q[2] || 0; });
      return out;
    };
    const collect = (geo, parts) => {
      const t = geo.objectType;
      if (t === OT.Mesh) parts.push(meshSoup(geo));
      else if (t === OT.Brep) {
        const faces = geo.faces();
        let got = 0;
        for (let i = 0; i < faces.count; i++) {
          const face = faces.get(i);
          const m = face.getMesh(rhino.MeshType.Any);
          if (m) { parts.push(meshSoup(m)); got++; free(m); }
          free(face);
        }
        free(faces);
        if (!got) st.noMesh++;
      } else if (t === OT.Extrusion) {
        const m = geo.getMesh(rhino.MeshType.Any);
        if (m) { parts.push(meshSoup(m)); free(m); } else st.noMesh++;
      } else if (t === OT.SubD) {
        st.noMesh++;
      }
    };
    const table = doc.objects();
    for (let i = 0; i < table.count; i++) {
      const ro = table.get(i);
      const attr = ro.attributes();
      const an = { idef: attr.isInstanceDefinitionObject, layer: attr.layerIndex, visible: attr.visible, name: attr.name, id: lc(attr.id) };
      free(attr);
      const geo = ro.geometry();
      try {
        let ref = null;
        if (geo.objectType === OT.InstanceReference) {
          let m = null;
          try { m = geo.xform.toFloatArray(true); } catch (e) { m = null; }
          ref = { idef: lc(geo.parentIdefId), xf: m };
        }
        if (an.idef) { // 블록 정의에 속한 개체: 형상만 보관해 두었다가 참조를 풀 때 쓴다
          if (ref) st.members.set(an.id, { ref });
          else { const parts = []; try { collect(geo, parts); } catch (e) { /* 다음 개체 */ } st.members.set(an.id, { parts }); }
          continue;
        }
        const lay = layerName(an.layer);
        if (!lay.visible || an.visible === false) { st.hidden++; continue; }
        if (ref) { st.slots.push({ name: an.name, layer: lay.name, ref }); continue; }
        const parts = [];
        try { collect(geo, parts); } catch (e) { /* 다음 개체 */ }
        let len = 0;
        for (const q of parts) len += q.length;
        if (!len) {
          const hint = root.BimModel && root.BimModel.hintCat;
          if (hint && (hint(lay.name) === 'site' || hint(an.name) === 'site')) {
            const line = curvePoints(geo);
            if (line) st.slots.push({ obj: { name: an.name || lay.name || 'site', layer: lay.name, cat: 'site', pos: new Float32Array(0), line } });
          }
          continue;
        }
        st.slots.push({ obj: { name: an.name || lay.name || 'object', layer: lay.name, cat: null, pos: joinParts(parts) } });
      } finally { free(geo); free(ro); }
    }
    try { doc.delete(); } catch (e) { /* 무시 */ }
  }
  // 블록 참조를 풀어 개체 목록을 만든다. 참조를 푼 형상이 지나치게 커지면(같은 블록을 수없이 복사한 경우) 그 참조는 상자로 대신한다.
  const REF_BUDGET = 240e6; // 참조를 풀어 생기는 좌표 값의 상한(약 1 GB)
  function finish3dm(st) {
    const objects = [];
    let spent = 0;
    const sizeOf = (ref, depth) => { // 풀었을 때의 좌표 값 개수
      if (depth >= 4) return 0;
      const ids = st.idefs && st.idefs.get(ref.idef);
      if (!ids) return 0;
      let n = 0;
      for (const id of ids) { const m = st.members.get(id); if (!m) continue; if (m.ref) n += sizeOf(m.ref, depth + 1); else for (const q of m.parts) n += q.length; }
      return n;
    };
    const expand = (ref, xf, parts, depth) => {
      if (depth >= 4) return;
      const next = ref.xf ? (xf ? mul4(xf, ref.xf) : ref.xf) : xf;
      const ids = st.idefs && st.idefs.get(ref.idef);
      if (!ids) return;
      for (const id of ids) {
        const m = st.members.get(id);
        if (!m) continue;
        if (m.ref) expand(m.ref, next, parts, depth + 1);
        else for (const q of m.parts) parts.push(xfSoup(q, next));
      }
    };
    const boxOf = (parts) => { // 점 묶음들의 경계 상자를 삼각형 12개로
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
      for (const q of parts) for (let k = 0; k < q.length; k += 3) { const x = q[k], y = q[k + 1], z = q[k + 2]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z; }
      if (!(x1 >= x0)) return null;
      const P = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
      const F = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
      const out = new Float32Array(108);
      F.forEach((f, i) => f.forEach((v, j) => { out[i * 9 + j * 3] = P[v][0]; out[i * 9 + j * 3 + 1] = P[v][1]; out[i * 9 + j * 3 + 2] = P[v][2]; }));
      return out;
    };
    for (const sl of st.slots) {
      if (sl.obj) { objects.push(sl.obj); continue; }
      const need = sizeOf(sl.ref, 0);
      if (!need) continue;
      let pos;
      if (spent + need > REF_BUDGET) { // 한 번만 풀어 상자를 잰 뒤 버린다
        const one = []; expand(sl.ref, null, one, 0);
        pos = boxOf(one); st.boxed++;
        if (!pos) continue;
      } else {
        const parts = []; expand(sl.ref, null, parts, 0);
        pos = joinParts(parts); spent += pos.length;
      }
      objects.push({ name: sl.name || sl.layer || 'object', layer: sl.layer, cat: null, pos });
    }
    st.slots = []; st.members = new Map();
    const warnings = [];
    if (st.noMesh) warnings.push('메시가 저장되지 않은 개체 ' + st.noMesh + '개는 읽지 못했습니다. Rhino에서 음영(Shaded) 뷰로 한 번 본 뒤 저장하면 렌더 메시가 함께 저장됩니다.');
    if (st.hidden) warnings.push('숨긴 레이어의 개체 ' + st.hidden + '개는 제외했습니다.');
    if (st.boxed) warnings.push('같은 블록이 매우 많이 복사돼 있어, 블록 ' + st.boxed + '개는 상자 모양으로만 읽었습니다.');
    return { objects, scale: st.scale == null ? 0.001 : st.scale, warnings };
  }
  function read3dm(rhino, bytes) {
    const st = newState3dm();
    read3dmPart(rhino, bytes, st);
    return finish3dm(st);
  }

  // ───────── 큰 3DM: 개체 표를 잘라 조금씩 읽는다 ─────────
  // 읽기 모듈은 메모리를 2 GB까지만 쓸 수 있고, 파일을 통째로 열면 파일 크기의 다섯 배쯤이 든다(137 MB → 약 700 MB).
  // 그래서 파일의 차례(표 목록)만 먼저 훑고, 개체 표의 레코드를 수십 MB씩 묶어 나머지 표(레이어·블록 정의 등)와 함께
  // 작은 3DM으로 다시 짜서 차례로 읽는다. 한 번에 드는 메모리는 묶음 크기로 정해지므로 파일 전체 크기와 무관하다.
  const T3 = { OBJ_TABLE: 0x10000013, OBJ_REC: 0x20008070, USER_TABLE: 0x10000017, BITMAP_TABLE: 0x10000016, HISTORY_TABLE: 0x10000026, EOF: 0x00007FFF, END_TABLE: 0xFFFFFFFF, SHORT: 0x80000000 };
  const CFG3DM = { batch: 40e6, whole: 96e6 }; // 묶음 크기, 통째로 읽는 한계
  // 파일을 조금씩 읽는 창(연속해서 읽을 때 디스크를 덜 건드린다)
  function fileWindow(file, span) {
    let a = 0, buf = null;
    return async (pos, n) => {
      if (!buf || pos < a || pos + n > a + buf.byteLength) { a = pos; buf = await file.slice(pos, Math.min(file.size, pos + Math.max(n, span))).arrayBuffer(); }
      if (pos + n > a + buf.byteLength) return null;
      return new DataView(buf, pos - a, n);
    };
  }
  async function scan3dm(file) {
    const size = file.size, rd = fileWindow(file, 65536);
    const h = await rd(0, 32);
    if (!h) return null;
    let sig = ''; for (let i = 0; i < 32; i++) sig += String.fromCharCode(h.getUint8(i));
    if (sig.slice(0, 24) !== '3D Geometry File Format ') return null;
    const ver = parseInt(sig.slice(24).trim(), 10);
    if (!(ver >= 50)) return null; // 옛 형식(길이 4바이트)은 통째로 읽는다
    const head = async (pos) => {
      const d = await rd(pos, 12);
      if (!d) return null;
      const tc = d.getUint32(0, true), lo = d.getUint32(4, true), hi = d.getInt32(8, true);
      const short = tc >= T3.SHORT, len = short ? 0 : hi * 4294967296 + lo;
      if (len < 0 || pos + 12 + len > size) return null;
      return { pos, tc, len };
    };
    const tops = []; let pos = 32, ot = null, eof = null;
    while (pos + 12 <= size) {
      const c = await head(pos);
      if (!c) return null;
      tops.push(c);
      if (c.tc === T3.OBJ_TABLE && !ot) ot = c;
      if (c.tc === T3.EOF) { eof = c; break; }
      pos += 12 + c.len;
    }
    if (!ot || !eof) return null;
    const recs = []; let q = ot.pos + 12; const end = q + ot.len;
    while (q + 12 <= end) {
      const c = await head(q);
      if (!c) return null;
      if (c.tc === T3.END_TABLE) break;
      recs.push({ pos: q, len: 12 + c.len });
      q += 12 + c.len;
    }
    return { ver, tops, ot, eof, recs };
  }
  const le64 = (dv, off, v) => { dv.setUint32(off, v % 4294967296, true); dv.setUint32(off + 4, Math.floor(v / 4294967296), true); };
  const emptyTable = (tc) => { const b = new Uint8Array(24), d = new DataView(b.buffer); d.setUint32(0, tc, true); le64(d, 4, 12); d.setUint32(12, T3.END_TABLE, true); return b; };
  async function read3dmFile(file, newRhino, tick) {
    const toc = await scan3dm(file);
    if (!toc) return null;
    const bytesOf = async (a, n) => new Uint8Array(await file.slice(a, a + n).arrayBuffer());
    // 개체 표 앞뒤의 나머지 표. 플러그인 자료(사용자 표)·기록·큰 그림 표는 읽는 데 쓰지 않으므로 뺀다.
    const pre = [], post = [];
    const otEnd = toc.ot.pos + 12 + toc.ot.len;
    pre.push(await bytesOf(0, 32));
    for (const c of toc.tops) {
      if (c === toc.ot || c === toc.eof) continue;
      const to = c.pos < toc.ot.pos ? pre : post;
      if (c.tc === T3.USER_TABLE || c.tc === T3.HISTORY_TABLE) { if (c.tc === T3.HISTORY_TABLE) to.push(emptyTable(c.tc)); continue; }
      if (c.tc === T3.BITMAP_TABLE && c.len > 4e6) { to.push(emptyTable(c.tc)); continue; }
      to.push(await bytesOf(c.pos, 12 + c.len));
    }
    const preLen = pre.reduce((n, b) => n + b.length, 0), postLen = post.reduce((n, b) => n + b.length, 0);
    const mini = async (a, n) => { // 레코드 구간 [a, a+n)만 담은 3DM
      const total = preLen + 12 + n + 12 + postLen + 20, out = new Uint8Array(total), dv = new DataView(out.buffer);
      let o = 0;
      for (const b of pre) { out.set(b, o); o += b.length; }
      dv.setUint32(o, T3.OBJ_TABLE, true); le64(dv, o + 4, n + 12); o += 12;
      if (n) { out.set(await bytesOf(a, n), o); o += n; }
      dv.setUint32(o, T3.END_TABLE, true); o += 12;
      for (const b of post) { out.set(b, o); o += b.length; }
      dv.setUint32(o, T3.EOF, true); le64(dv, o + 4, 8); le64(dv, o + 12, total);
      return out;
    };
    // 레코드를 차례대로 묶는다(한 레코드가 묶음보다 크면 혼자 한 묶음)
    const groups = [];
    let g = null;
    for (const r of toc.recs) {
      if (g && g.n + r.len > CFG3DM.batch) { groups.push(g); g = null; }
      if (!g) g = { a: r.pos, n: 0 };
      g.n += r.len;
    }
    if (g) groups.push(g);
    if (!groups.length) groups.push({ a: toc.ot.pos + 12, n: 0 });
    const st = newState3dm();
    let rhino = await newRhino(), done = 0;
    const totalBytes = groups.reduce((n, x) => n + x.n, 0) || 1;
    for (let i = 0; i < groups.length; i++) {
      const x = groups[i];
      // 읽기 모듈의 메모리는 줄지 않으므로, 많이 불었으면 새로 띄운다
      if (rhino.HEAPU8 && (rhino.HEAPU8.length > 5e8 || rhino.HEAPU8.length + x.n * 10 > 1.7e9)) rhino = await newRhino();
      let bytes = await mini(x.a, x.n);
      read3dmPart(rhino, bytes, st);
      bytes = null; done += x.n;
      if (tick) await tick(0.3 + 0.5 * done / totalBytes, '3DM 형상 변환 · ' + Math.round(done / 1e6) + ' / ' + Math.round(totalBytes / 1e6) + ' MB');
    }
    rhino = null;
    return finish3dm(st);
  }

  // AutoCAD 파일(DWG·DXF) → LibreDWG가 읽은 db. 모델 읽기와 도면 읽기가 함께 쓴다
  async function cadDb(file) {
    let D;
    try { D = await getDwg(); } catch (e) { throw new Error('AutoCAD 읽기 모듈을 불러오지 못했습니다. 네트워크 연결을 확인한 뒤 다시 올려 주세요.'); }
    const isDxf = /\.dxf$/i.test(file.name || '');
    let db = null;
    try { const h = D.lib.dwg_read_data(await file.arrayBuffer(), isDxf ? D.T.DXF : D.T.DWG); if (h) { db = D.lib.convert(h); D.lib.dwg_free(h); } } catch (e) { db = null; }
    if (!db) throw new Error((isDxf ? 'DXF' : 'DWG') + ' 파일을 읽지 못했습니다. AutoCAD에서 2018 형식 이하로 다시 저장해 올려 보세요.');
    return db;
  }
  // 여러 모델 파일을 하나로: 같은 원점을 쓴다고 보고 개체를 그대로 합친다
  function mergeModels(list) {
    if (!list.length) return null;
    if (list.length === 1) return list[0];
    const a = list[0], m = Object.assign({}, a, { name: a.name + ' 외 ' + (list.length - 1) + '개', bytes: 0, objects: [], warnings: [], parts: [] });
    for (const q of list) {
      m.bytes += q.bytes || 0; m.parts.push({ name: q.name, n: q.objects.length, format: q.format });
      for (const o of q.objects) { o.file = q.name; m.objects.push(o); }
      for (const w of (q.warnings || [])) m.warnings.push(q.name + ': ' + w);
      if (!m.storeys && q.storeys) m.storeys = q.storeys;
      if (!m.materialHint && q.materialHint) m.materialHint = q.materialHint;
    }
    m.format = Array.from(new Set(list.map((q) => q.format))).join(' + ');
    return m;
  }

  // ───────── 한 덩어리 메시를 연결 요소로 분리 ─────────
  function splitComponents(pos) {
    const nV = pos.length / 3;
    if (nV < 24 || nV > 1200000) return null;
    const ids = new Int32Array(nV);
    const map = new Map();
    let uniq = 0;
    for (let i = 0; i < nV; i++) {
      const k = Math.round(pos[i * 3] * 1000) + '_' + Math.round(pos[i * 3 + 1] * 1000) + '_' + Math.round(pos[i * 3 + 2] * 1000);
      let id = map.get(k);
      if (id === undefined) { id = uniq++; map.set(k, id); }
      ids[i] = id;
    }
    const parent = new Int32Array(uniq);
    for (let i = 0; i < uniq; i++) parent[i] = i;
    const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
    const nT = nV / 3;
    for (let t = 0; t < nT; t++) {
      const a = find(ids[t * 3]), b = find(ids[t * 3 + 1]), c = find(ids[t * 3 + 2]);
      if (a !== b) parent[b] = a;
      const a2 = find(a);
      if (a2 !== c) parent[find(c)] = a2;
    }
    const groups = new Map();
    for (let t = 0; t < nT; t++) {
      const r = find(ids[t * 3]);
      let g = groups.get(r);
      if (!g) groups.set(r, g = []);
      g.push(t);
    }
    if (groups.size < 2 || groups.size > 4000) return null;
    const out = [];
    for (const g of groups.values()) {
      const p = new Float32Array(g.length * 9);
      for (let i = 0; i < g.length; i++) p.set(pos.subarray(g[i] * 9, g[i] * 9 + 9), i * 9);
      out.push(p);
    }
    return out;
  }

  // ───────── 단위·축 ─────────
  function extent(objects) {
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const o of objects) {
      const p = o.pos;
      for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) { const v = p[i + k]; if (v < b[k]) b[k] = v; if (v > b[k + 3]) b[k + 3] = v; }
    }
    return b;
  }
  function guessScale(objects) {
    const b = extent(objects);
    const d = Math.max(b[3] - b[0], b[4] - b[1], b[5] - b[2]);
    if (!isFinite(d)) return 1;
    return d > 2500 ? 0.001 : d > 400 ? 0.0254 : 1;
  }
  function scaleBy(model, k) {
    if (k === 1) return;
    for (const o of model.objects) { const p = o.pos; for (let i = 0; i < p.length; i++) p[i] *= k; if (o.line) for (let i = 0; i < o.line.length; i++) o.line[i] *= k; }
  }
  function setUnit(model, scale) {
    scaleBy(model, scale / model.unitScale);
    model.unitScale = scale;
  }
  function setUp(model, up) {
    if (up === model.up) return;
    for (const o of model.objects) {
      for (const p of o.line ? [o.pos, o.line] : [o.pos]) {
        for (let i = 0; i < p.length; i += 3) {
          const y = p[i + 1], z = p[i + 2];
          if (up === 'z') { p[i + 1] = z; p[i + 2] = -y; } else { p[i + 1] = -z; p[i + 2] = y; }
        }
      }
    }
    model.up = up;
  }
  // 아주 먼 좌표(측량 좌표 등)는 원점 근처로 옮긴다
  function recenter(model) {
    const b = extent(model.objects);
    if (!isFinite(b[0])) return;
    const cx = (b[0] + b[3]) / 2, cz = (b[2] + b[5]) / 2;
    const far = Math.abs(cx) > 500 || Math.abs(cz) > 500;
    const highY = Math.abs(b[1]) > 200;
    if (!far && !highY) return;
    const dy = highY ? b[1] : 0;
    for (const o of model.objects) { const p = o.pos; for (let i = 0; i < p.length; i += 3) { p[i] -= cx; p[i + 1] -= dy; p[i + 2] -= cz; } }
    if (model.storeys) for (const s of model.storeys) s.elevation -= dy;
    model.shifted = true;
  }

  async function load(file, onProgress) {
    const ext = extOf(file.name);
    const tick = async (p, msg) => { if (onProgress) onProgress(p, msg); await new Promise((r) => setTimeout(r, 0)); };
    if (EXPORT_GUIDE[ext]) { const e = new Error('guide'); e.guide = EXPORT_GUIDE[ext]; e.ext = ext; throw e; }
    if (!FORMATS[ext]) throw new Error('.' + (ext || '?') + ' 형식은 받지 않습니다. Rhino(.3dm), SketchUp(.skp), Revit(.rvt), AutoCAD(.dwg·.dxf) 파일이나 IFC(.ifc)를 올려 주세요.');
    const model = { name: file.name, bytes: file.size || 0, format: FORMATS[ext], ext, objects: [], storeys: null, warnings: [], materialHint: null, unitScale: 1, up: 'y', unitKnown: true };
    await tick(0.02, '파일 읽는 중');
    if (ext === 'ifc') {
      const text = await file.text();
      if (text.indexOf('ISO-10303-21') < 0 && text.indexOf('IFC') < 0) throw new Error('IFC 파일 형식이 아닙니다. 압축 형식(.ifczip)이라면 풀어서 .ifc 파일을 올려 주세요.');
      const r = await root.IfcLite.parseIFC(text, { triangulate: tri2d, tick });
      model.objects = r.objects; model.storeys = r.storeys; model.warnings = r.warnings; model.materialHint = r.materialHint;
      if (r.projectName) model.project = r.projectName;
      if (r.north) model.north = r.north;
      if (!r.objects.length) throw new Error('IFC 파일에서 건물 요소를 찾지 못했습니다. 내보낼 때 3D 형상(Body)이 포함됐는지 확인하세요.');
    } else if (ext === '3dm') {
      await tick(0.1, 'Rhino 읽기 모듈 준비');
      const mb = Math.round((file.size || 0) / 1e6);
      const newRhino = async () => { rhinoPromise = null; try { return await getRhino(); } finally { rhinoPromise = null; } };
      const explain = (e, where) => {
        const why = String((e && (e.message || e.name)) || e || '');
        if (/3DM 파일을 열 수 없습니다/.test(why)) return e;
        if (e && /NotReadable|NotFound|Security/i.test(e.name || '')) return new Error('파일을 열지 못했습니다(' + mb + ' MB). 파일이 클라우드에만 있는 상태(OneDrive·iCloud의 온라인 전용)이거나 옮겨졌을 수 있습니다. 컴퓨터에 내려받은 뒤 다시 넣어 주세요. [' + e.name + ']');
        if (/memory|alloc|abort|range|out of|grow|null function|unreachable/i.test(why) || mb >= 60) return new Error('모델이 커서(' + mb + ' MB) 브라우저 메모리가 모자랐습니다' + where + '. 다른 탭과 프로그램을 닫고 이 화면을 새로고침한 뒤 다시 넣어 보세요. 그래도 안 되면 Rhino에서 건물만 골라 내보내기(Export Selected)로 지형·등고선·가구·나무를 뺀 파일을 넣어 주세요. [' + why.slice(0, 120) + ']');
        return new Error('3DM 파일을 읽는 중 멈췄습니다. Rhino에서 다른 이름으로 다시 저장해 넣어 보세요. [' + why.slice(0, 120) + ']');
      };
      let r = null;
      if (file.size > CFG3DM.whole && typeof file.slice === 'function') {
        // 큰 파일: 개체 표를 잘라 차례로 읽는다
        let rh0;
        try { rh0 = await getRhino(); } catch (e) { throw new Error('Rhino 읽기 모듈을 불러오지 못했습니다. 네트워크 연결을 확인한 뒤 다시 올려 주세요.'); }
        rh0 = null;
        await tick(0.3, '3DM 형상 변환');
        try { r = await read3dmFile(file, newRhino, tick); } catch (e) { rhinoPromise = null; throw explain(e, '(나눠 읽는 중)'); }
      }
      if (!r) {
        let rhino;
        try { rhino = await getRhino(); } catch (e) {
          throw new Error('Rhino 읽기 모듈을 불러오지 못했습니다. 네트워크 연결을 확인한 뒤 다시 올려 주세요.');
        }
        await tick(0.3, '3DM 형상 변환');
        let bytes;
        try { bytes = new Uint8Array(await file.arrayBuffer()); } catch (e) {
          rhinoPromise = null;
          throw new Error('파일을 열지 못했습니다(' + mb + ' MB). 파일이 클라우드에만 있는 상태(OneDrive·iCloud의 온라인 전용)이거나 옮겨졌을 수 있습니다. 컴퓨터에 내려받은 뒤 다시 넣어 주세요. [' + ((e && (e.name || e.message)) || '읽기 오류') + ']');
        }
        try { r = read3dm(rhino, bytes); } catch (e) { rhinoPromise = null; throw explain(e, ''); } finally { bytes = null; }
      }
      rhinoPromise = null; // 읽기 모듈이 잡은 메모리는 줄어들지 않으므로, 다 읽었으면 통째로 버린다
      model.objects = r.objects; model.warnings = r.warnings;
      model.unitScale = 1; scaleBy(model, r.scale); setUp(model, 'z');
    } else if (ext === 'rvt') {
      // Revit 파일: rvt-rs(Apache-2.0)를 웹어셈블리로 빌드한 모듈이 IFC 글자로 바꾸고, 그것을 이 도구의 IFC 읽기로 읽는다
      if (file.size > 200e6) throw new Error('Revit 파일이 200 MB를 넘습니다. Revit에서 파일 > 내보내기 > IFC로 저장한 .ifc를 올려 주세요.');
      await tick(0.08, 'Revit 읽기 모듈 준비(처음 한 번, 약 12 MB)');
      let R;
      try { R = await getRvt(); } catch (e) { throw new Error('Revit 읽기 모듈을 불러오지 못했습니다. 네트워크 연결을 확인한 뒤 다시 올려 주세요.'); }
      await tick(0.3, 'Revit 파일 해석(파일이 크면 수십 초 걸립니다)');
      const bytes = new Uint8Array(await file.arrayBuffer());
      let step = null, ver = '';
      try { const md = R.fileMetadata(bytes); ver = md && md.revit_version ? String(md.revit_version) : ''; } catch (e) { /* 버전을 몰라도 계속 */ }
      for (const mode of ['geometry', 'scaffold']) { try { const r = R.openRvtBytesWithDiagnosticsMode(bytes, mode); step = R.modelToIfcStep(r.model); if (step) break; } catch (e) { step = null; } }
      const hint = ' Revit에서 파일 > 내보내기 > IFC로 저장한 .ifc를 올리면 읽을 수 있습니다.';
      if (!step) throw new Error('이 Revit 파일' + (ver ? '(Revit ' + ver + ')' : '') + '에서 부재를 읽지 못했습니다.' + hint);
      await tick(0.6, '형상 변환');
      const r = await root.IfcLite.parseIFC(step, { triangulate: tri2d, tick });
      if (!r.objects.length) throw new Error('이 Revit 파일' + (ver ? '(Revit ' + ver + ')' : '') + '에서 형상이 있는 부재를 찾지 못했습니다.' + hint);
      model.objects = r.objects; model.storeys = r.storeys;
      // 재료 추정: 파일에 든 재료 목록 전체가 아니라 기둥·보·벽·바닥의 유형 이름으로 센다
      const mh = { concrete: 0, steel: 0, timber: 0 };
      for (const o of r.objects) { if (!/^(column|beam|wall|slab)$/.test(o.cat || '')) continue; const nm = String(o.name || '').toLowerCase(); if (/concrete|콘크리트|철근|rc\b/.test(nm)) mh.concrete++; else if (/steel|강재|철골|h형강|강관/.test(nm)) mh.steel++; else if (/wood|timber|목재|glulam|clt|집성/.test(nm)) mh.timber++; }
      model.materialHint = mh.concrete + mh.steel + mh.timber ? mh : null;
      model.format = 'Revit RVT' + (ver ? ' ' + ver : '');
      model.warnings = ['Revit 파일을 직접 읽는 기능은 시험 단계입니다. 부재는 위치와 크기를 맞춘 단순한 형태(상자·돌출)로 읽히고, 경사진 벽·곡면·개구부는 정확하지 않을 수 있습니다. 결과가 이상하면 IFC로 내보내 올려 주세요.'].concat(r.warnings || []);
      if (r.projectName) model.project = r.projectName;
      if (r.north) model.north = r.north;
    } else if (ext === 'dwg' || ext === 'dxf') {
      // AutoCAD 파일: LibreDWG(GPL-3.0)가 파일을 읽고, dwg.js가 3차원 개체를 메시로 바꾼다
      await tick(0.08, 'AutoCAD 읽기 모듈 준비(처음 한 번, 약 8 MB)');
      const db = await cadDb(file);
      await tick(0.6, 'DWG 형상 변환');
      const r = root.BimDwg.convert(db, tri2d);
      let objs = r.objects.slice();
      for (const s of r.soup) { const parts = s.pos.length / 9 <= 400000 ? splitComponents(s.pos) : null; if (parts && parts.length > 1 && parts.length <= 4000) parts.forEach((q, i) => objs.push({ name: s.name + ' #' + (i + 1), layer: s.layer, cat: null, pos: q })); else objs.push(s); }
      if (!objs.length) { const er = new Error('이 파일에는 입체 형상이 없습니다(2차원 개체 ' + (r.stats.flat || 0) + '개). 평면 도면이면 도면 칸에 넣어 주세요.'); er.flat2d = true; throw er; }
      model.objects = objs; model.warnings = r.warnings;
      model.unitScale = 1; scaleBy(model, r.scale); setUp(model, 'z'); model.unitKnown = r.unitKnown;
    } else if (ext === 'skp') {
      await tick(0.1, 'SketchUp 읽기 모듈 준비');
      if (!root.OpenSkp) await loadScript('js/vendor/openskp.js');
      await tick(0.3, 'SKP 형상 변환');
      let r;
      try { r = readSkp(root.OpenSkp, new Uint8Array(await file.arrayBuffer())); } catch (e) {
        throw new Error('SketchUp 파일을 읽지 못했습니다. SketchUp에서 다시 저장한 뒤 올려 보세요. (' + String(e && e.message || e).slice(0, 80) + ')');
      }
      model.objects = r.objects; model.warnings = r.warnings;
    }
    model.objects = model.objects.filter((o) => o.pos && o.pos.length >= 9);
    if (!model.objects.length) throw new Error('파일에서 3D 형상을 찾지 못했습니다. 메시나 솔리드가 들어 있는지 확인하세요.');
    if (!model.unitKnown) { const k = guessScale(model.objects); scaleBy(model, k); model.unitScale = k; }
    // 그룹 없이 한 덩어리로 내보낸 모델은 떨어져 있는 조각별로 나눈다
    if (model.objects.length <= 3) {
      await tick(0.85, '부재 분리');
      const next = [];
      for (const o of model.objects) {
        const parts = splitComponents(o.pos);
        if (parts) parts.forEach((p, i) => next.push({ name: o.name + ' #' + (i + 1), layer: o.layer, cat: null, pos: p }));
        else next.push(o);
      }
      if (next.length > model.objects.length) { model.split = next.length; model.objects = next; }
    }
    recenter(model);
    await tick(1, '완료');
    return model;
  }

  const api = { load, setUnit, setUp, FORMATS, EXPORT_GUIDE, extOf, parseOBJ, parseSTL, read3dm, read3dmFile, scan3dm, CFG3DM, cadDb, mergeModels, readSkp, splitComponents, extent, tri2d };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BimLoaders = api;
})(typeof self !== 'undefined' ? self : this);
