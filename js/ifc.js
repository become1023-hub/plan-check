/* ifc.js — 순수 자바스크립트 IFC(STEP) 판독기.
   건물 요소(벽·슬래브·기둥·보 등)의 형상을 삼각형으로 풀어 미터 단위, Y축이 위인 좌표로 돌려준다.
   돌출(Extrusion)·B-rep·삼각망·매핑 형상을 처리하고, 불리언 절단과 개구부는 무시한다(개략 검토용). */
(function (root) {
  'use strict';

  function Ref(id) { this.id = id; }
  function Enum(v) { this.v = v; }

  // ───────────────────────── STEP 스캔 ─────────────────────────
  function scanStep(text) {
    const ents = new Map();
    const byType = new Map();
    const n = text.length;
    let i = text.indexOf('DATA;');
    i = i < 0 ? 0 : i + 5;
    while (i < n) {
      const h = text.indexOf('#', i);
      if (h < 0) break;
      let j = h + 1, id = 0, c = text.charCodeAt(j);
      while (c >= 48 && c <= 57) { id = id * 10 + (c - 48); c = text.charCodeAt(++j); }
      while (c === 32 || c === 9 || c === 10 || c === 13) c = text.charCodeAt(++j);
      if (c !== 61 || j === h + 1) { i = j > h ? j : h + 1; continue; }
      j++;
      c = text.charCodeAt(j);
      while (c === 32 || c === 9 || c === 10 || c === 13) c = text.charCodeAt(++j);
      const ts = j;
      while (j < n && c !== 40 && c !== 59) c = text.charCodeAt(++j);
      if (c !== 40) { i = j + 1; continue; }
      const type = text.substring(ts, j).trim().toUpperCase();
      let depth = 0, inStr = false, k = j;
      for (; k < n; k++) {
        c = text.charCodeAt(k);
        if (inStr) { if (c === 39) inStr = false; }
        else if (c === 39) inStr = true;
        else if (c === 40) depth++;
        else if (c === 41) { depth--; if (depth === 0) break; }
      }
      if (type) {
        ents.set(id, { t: type, s: j + 1, e: k, p: null });
        let list = byType.get(type);
        if (!list) byType.set(type, list = []);
        list.push(id);
      }
      i = k + 1;
    }
    return { ents, byType };
  }

  function parseArgs(text, s, e) {
    const stack = [];
    let cur = [];
    let i = s;
    while (i < e) {
      const c = text.charCodeAt(i);
      if (c === 32 || c === 44 || c === 10 || c === 13 || c === 9) { i++; continue; }
      if (c === 35) {
        let id = 0, d;
        i++;
        while ((d = text.charCodeAt(i)) >= 48 && d <= 57) { id = id * 10 + d - 48; i++; }
        cur.push(new Ref(id));
        continue;
      }
      if (c === 39) {
        let j = i + 1;
        for (;;) {
          j = text.indexOf("'", j);
          if (j < 0 || j >= e) { j = e; break; }
          if (text.charCodeAt(j + 1) === 39) { j += 2; continue; }
          break;
        }
        cur.push(text.substring(i + 1, j));
        i = j + 1;
        continue;
      }
      if (c === 40) { stack.push(cur); const nl = []; cur.push(nl); cur = nl; i++; continue; }
      if (c === 41) { cur = stack.pop() || cur; i++; continue; }
      if (c === 36 || c === 42) { cur.push(null); i++; continue; }
      if (c === 46) {
        const j = text.indexOf('.', i + 1);
        if (j < 0 || j >= e) { i++; continue; }
        cur.push(new Enum(text.substring(i + 1, j)));
        i = j + 1;
        continue;
      }
      if ((c >= 48 && c <= 57) || c === 45 || c === 43) {
        let j = i + 1;
        while (j < e) {
          const d = text.charCodeAt(j);
          if ((d >= 48 && d <= 57) || d === 46 || d === 69 || d === 101 || d === 45 || d === 43) j++; else break;
        }
        cur.push(parseFloat(text.substring(i, j)));
        i = j;
        continue;
      }
      if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) {
        let j = i + 1;
        while (j < e && text.charCodeAt(j) !== 40) j++;
        const nl = [];
        nl.typed = text.substring(i, j).trim().toUpperCase();
        stack.push(cur); cur.push(nl); cur = nl;
        i = j + 1;
        continue;
      }
      i++;
    }
    while (stack.length) cur = stack.pop();
    return cur;
  }

  function decodeStr(s) {
    if (typeof s !== 'string' || s.indexOf('\\') < 0) return s;
    return s
      .replace(/\\X2\\([0-9A-Fa-f]+)\\X0\\/g, (m, hex) => {
        let out = '';
        for (let i = 0; i + 4 <= hex.length; i += 4) out += String.fromCharCode(parseInt(hex.substr(i, 4), 16));
        return out;
      })
      .replace(/\\X\\([0-9A-Fa-f]{2})/g, (m, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/\\S\\(.)/g, (m, ch) => String.fromCharCode(ch.charCodeAt(0) + 128))
      .replace(/\\\\/g, '\\');
  }

  // ───────────────────────── 행렬 (열 X,Y,Z + 이동 T, 12개 값) ─────────────────────────
  const IDENT = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
  function mmul(a, b) {
    const o = new Array(12);
    for (let c = 0; c < 3; c++) {
      const x = b[c * 3], y = b[c * 3 + 1], z = b[c * 3 + 2];
      o[c * 3] = a[0] * x + a[3] * y + a[6] * z;
      o[c * 3 + 1] = a[1] * x + a[4] * y + a[7] * z;
      o[c * 3 + 2] = a[2] * x + a[5] * y + a[8] * z;
    }
    const x = b[9], y = b[10], z = b[11];
    o[9] = a[0] * x + a[3] * y + a[6] * z + a[9];
    o[10] = a[1] * x + a[4] * y + a[7] * z + a[10];
    o[11] = a[2] * x + a[5] * y + a[8] * z + a[11];
    return o;
  }
  function norm3(v) {
    const l = Math.hypot(v[0], v[1], v[2]);
    return l > 1e-12 ? [v[0] / l, v[1] / l, v[2] / l] : null;
  }
  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function frame(loc, zd, xd) {
    let Z = norm3(zd || [0, 0, 1]) || [0, 0, 1];
    let X = xd || [1, 0, 0];
    const d = X[0] * Z[0] + X[1] * Z[1] + X[2] * Z[2];
    X = norm3([X[0] - d * Z[0], X[1] - d * Z[1], X[2] - d * Z[2]]);
    if (!X) X = norm3(cross(Math.abs(Z[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0], Z)) || [1, 0, 0];
    const Y = cross(Z, X);
    return [X[0], X[1], X[2], Y[0], Y[1], Y[2], Z[0], Z[1], Z[2], loc[0], loc[1], loc[2]];
  }

  class Buf {
    constructor() { this.a = new Float32Array(1024); this.n = 0; }
    need(k) {
      if (this.n + k > this.a.length) {
        let len = this.a.length * 2;
        while (len < this.n + k) len *= 2;
        const b = new Float32Array(len);
        b.set(this.a.subarray(0, this.n));
        this.a = b;
      }
    }
    done() { return this.a.slice(0, this.n); }
  }

  // ───────────────────────── 요소 분류표 ─────────────────────────
  const CAT = {
    IFCCOLUMN: 'column', IFCCOLUMNSTANDARDCASE: 'column',
    IFCBEAM: 'beam', IFCBEAMSTANDARDCASE: 'beam',
    IFCSLAB: 'slab', IFCSLABSTANDARDCASE: 'slab', IFCSLABELEMENTEDCASE: 'slab',
    IFCWALL: 'wall', IFCWALLSTANDARDCASE: 'wall', IFCWALLELEMENTEDCASE: 'wall',
    IFCROOF: 'roof', IFCFOOTING: 'found', IFCPILE: 'found',
    IFCSTAIR: 'stair', IFCSTAIRFLIGHT: 'stair', IFCRAMP: 'stair', IFCRAMPFLIGHT: 'stair',
    IFCCURTAINWALL: 'env', IFCPLATE: 'env', IFCPLATESTANDARDCASE: 'env', IFCWINDOW: 'env', IFCWINDOWSTANDARDCASE: 'env',
    IFCSHADINGDEVICE: 'env', IFCMEMBER: 'member', IFCMEMBERSTANDARDCASE: 'member',
    IFCDOOR: 'other', IFCDOORSTANDARDCASE: 'other', IFCRAILING: 'other', IFCCOVERING: 'other', IFCCHIMNEY: 'other',
    IFCBUILDINGELEMENTPROXY: null, IFCBUILDINGELEMENTPART: null, IFCELEMENTASSEMBLY: null,
    IFCSITE: 'site'
  };
  const PRETTY = {
    IFCCOLUMN: 'IfcColumn', IFCBEAM: 'IfcBeam', IFCSLAB: 'IfcSlab', IFCWALL: 'IfcWall', IFCROOF: 'IfcRoof', IFCFOOTING: 'IfcFooting', IFCPILE: 'IfcPile',
    IFCSTAIR: 'IfcStair', IFCSTAIRFLIGHT: 'IfcStairFlight', IFCRAMP: 'IfcRamp', IFCRAMPFLIGHT: 'IfcRampFlight', IFCCURTAINWALL: 'IfcCurtainWall',
    IFCPLATE: 'IfcPlate', IFCWINDOW: 'IfcWindow', IFCSHADINGDEVICE: 'IfcShadingDevice', IFCMEMBER: 'IfcMember', IFCDOOR: 'IfcDoor', IFCRAILING: 'IfcRailing',
    IFCCOVERING: 'IfcCovering', IFCCHIMNEY: 'IfcChimney', IFCBUILDINGELEMENTPROXY: 'IfcBuildingElementProxy', IFCBUILDINGELEMENTPART: 'IfcBuildingElementPart',
    IFCELEMENTASSEMBLY: 'IfcElementAssembly', IFCSITE: 'IfcSite'
  };
  const SKIP_COUNT = /^IFC(FLOW|DISTRIBUTION|FURNI|SYSTEMFURN|ENERGY|ELECTRIC|SANITARY|LAMP|LIGHT|AIRTERMINAL|PIPE|DUCT|CABLE|REINFORCING|TENDON|MECHANICALFASTENER|FASTENER|DISCRETEACCESSORY|TRANSPORT)/;
  const LABEL = {
    column: '기둥', beam: '보', slab: '슬래브', wall: '벽', roof: '지붕', found: '기초', stair: '계단·경사로',
    env: '외장·창호', member: '부재(멀리언·가새)', other: '기타'
  };

  async function parseIFC(text, opts) {
    opts = opts || {};
    const tri2d = opts.triangulate;
    const tick = opts.tick || (async () => {});
    const { ents, byType } = scanStep(text);
    await tick(0.15, 'IFC 구문 분석');
    const warnings = [];
    const unsupported = new Map();

    const A = (id) => {
      const e = ents.get(id);
      if (!e) return null;
      return e.p || (e.p = parseArgs(text, e.s, e.e));
    };
    const T = (id) => { const e = ents.get(id); return e ? e.t : ''; };
    const rid = (x) => (x instanceof Ref ? x.id : 0);
    const num = (x, d) => (typeof x === 'number' ? x : (Array.isArray(x) && typeof x[0] === 'number' ? x[0] : (d === undefined ? 0 : d)));
    const coords = (id) => { const a = A(id); return a && Array.isArray(a[0]) ? a[0] : null; };
    const p3 = (id) => { const c = coords(id); return c ? [c[0] || 0, c[1] || 0, c[2] || 0] : [0, 0, 0]; };
    const dir3 = (id) => { const c = coords(id); return c ? [c[0] || 0, c[1] || 0, c[2] || 0] : null; };

    // 단위
    let scale = 1, angleFactor = 1;
    const ua = byType.get('IFCUNITASSIGNMENT');
    if (ua) {
      const units = A(ua[0])[0] || [];
      for (const u of units) {
        const id = rid(u), t = T(id), a = A(id);
        if (!a) continue;
        if (t === 'IFCSIUNIT') {
          const ut = a[1] instanceof Enum ? a[1].v : '';
          if (ut === 'LENGTHUNIT') {
            const pf = a[2] instanceof Enum ? a[2].v : '';
            scale = pf === 'MILLI' ? 0.001 : pf === 'CENTI' ? 0.01 : pf === 'DECI' ? 0.1 : pf === 'KILO' ? 1000 : 1;
          }
        } else if (t === 'IFCCONVERSIONBASEDUNIT') {
          const ut = a[1] instanceof Enum ? a[1].v : '';
          const mw = A(rid(a[3]));
          if (!mw) continue;
          const f = num(mw[0], 1);
          if (ut === 'LENGTHUNIT') {
            let si = 1;
            const sa = A(rid(mw[1]));
            if (sa && sa[2] instanceof Enum) si = sa[2].v === 'MILLI' ? 0.001 : sa[2].v === 'CENTI' ? 0.01 : 1;
            scale = f * si;
          } else if (ut === 'PLANEANGLEUNIT') {
            angleFactor = f;
          }
        }
      }
    }

    // 배치
    const axisCache = new Map();
    function axis3(id) {
      if (!id) return IDENT;
      let m = axisCache.get(id);
      if (m) return m;
      const t = T(id), a = A(id);
      if (!a) return IDENT;
      if (t === 'IFCAXIS2PLACEMENT3D') {
        m = frame(p3(rid(a[0])), a[1] ? dir3(rid(a[1])) : null, a[2] ? dir3(rid(a[2])) : null);
      } else if (t === 'IFCAXIS2PLACEMENT2D') {
        const l = p3(rid(a[0]));
        const d = a[1] ? dir3(rid(a[1])) : [1, 0, 0];
        m = frame([l[0], l[1], 0], [0, 0, 1], [d[0], d[1], 0]);
      } else m = IDENT;
      axisCache.set(id, m);
      return m;
    }
    const placeCache = new Map();
    function placement(id, depth) {
      if (!id) return IDENT;
      let m = placeCache.get(id);
      if (m) return m;
      const a = A(id);
      if (!a || T(id) !== 'IFCLOCALPLACEMENT' || (depth || 0) > 64) return IDENT;
      const rel = axis3(rid(a[1]));
      m = a[0] ? mmul(placement(rid(a[0]), (depth || 0) + 1), rel) : rel;
      placeCache.set(id, m);
      return m;
    }
    function operator3(id) {
      const a = A(id);
      if (!a) return IDENT;
      const o = a[2] ? p3(rid(a[2])) : [0, 0, 0];
      let X = a[0] ? dir3(rid(a[0])) : null, Y = a[1] ? dir3(rid(a[1])) : null, Z = a[4] ? dir3(rid(a[4])) : null;
      const s = a[3] == null ? 1 : num(a[3], 1);
      const s2 = a.length > 5 && a[5] != null ? num(a[5], s) : s;
      const s3 = a.length > 6 && a[6] != null ? num(a[6], s) : s;
      Z = norm3(Z || [0, 0, 1]) || [0, 0, 1];
      X = norm3(X || [1, 0, 0]) || [1, 0, 0];
      Y = Y ? (norm3(Y) || cross(Z, X)) : cross(Z, X);
      return [X[0] * s, X[1] * s, X[2] * s, Y[0] * s2, Y[1] * s2, Y[2] * s2, Z[0] * s3, Z[1] * s3, Z[2] * s3, o[0], o[1], o[2]];
    }

    // 2D 변환 [a,b,c,d,tx,ty]
    function place2(id) {
      const a = id ? A(id) : null;
      if (!a) return null;
      const l = p3(rid(a[0]));
      const d = a[1] ? dir3(rid(a[1])) : [1, 0, 0];
      const n = Math.hypot(d[0], d[1]) || 1;
      return [d[0] / n, d[1] / n, -d[1] / n, d[0] / n, l[0], l[1]];
    }
    function tf2(pts, m) {
      if (!m) return pts;
      for (let i = 0; i < pts.length; i += 2) {
        const x = pts[i], y = pts[i + 1];
        pts[i] = m[0] * x + m[2] * y + m[4];
        pts[i + 1] = m[1] * x + m[3] * y + m[5];
      }
      return pts;
    }

    function arcPts(cx, cy, rx, ry, a1, a2, m, out) {
      const n = Math.max(2, Math.ceil(Math.abs(a2 - a1) / (Math.PI / 10)));
      for (let i = 0; i <= n; i++) {
        const t = a1 + (a2 - a1) * i / n;
        const x = cx + rx * Math.cos(t), y = cy + ry * Math.sin(t);
        if (m) out.push(m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]); else out.push(x, y);
      }
    }
    function append(dst, src) {
      let s = 0;
      if (dst.length >= 2 && src.length >= 2 &&
        Math.abs(dst[dst.length - 2] - src[0]) < 1e-7 && Math.abs(dst[dst.length - 1] - src[1]) < 1e-7) s = 2;
      for (let i = s; i < src.length; i++) dst.push(src[i]);
    }
    function reverse2(p) {
      const o = [];
      for (let i = p.length - 2; i >= 0; i -= 2) o.push(p[i], p[i + 1]);
      return o;
    }
    function curve2(id, depth) {
      const t = T(id), a = A(id), out = [];
      if (!a || (depth || 0) > 16) return out;
      if (t === 'IFCPOLYLINE') {
        for (const r of a[0] || []) { const c = coords(rid(r)); if (c) out.push(c[0] || 0, c[1] || 0); }
      } else if (t === 'IFCCOMPOSITECURVE' || t === 'IFC2DCOMPOSITECURVE') {
        for (const r of a[0] || []) {
          const s = A(rid(r));
          if (!s) continue;
          let p = curve2(rid(s[2]), (depth || 0) + 1);
          if (s[1] instanceof Enum && s[1].v === 'F') p = reverse2(p);
          append(out, p);
        }
      } else if (t === 'IFCTRIMMEDCURVE') {
        const bid = rid(a[0]), bt = T(bid), b = A(bid);
        const sense = !(a[3] instanceof Enum && a[3].v === 'F');
        const trim = (lst) => {
          let par = null, pt = null;
          for (const x of lst || []) {
            if (x instanceof Ref) { const c = coords(x.id); if (c) pt = [c[0] || 0, c[1] || 0]; }
            else if (typeof x === 'number') par = x;
            else if (Array.isArray(x) && typeof x[0] === 'number') par = x[0];
          }
          return { par, pt };
        };
        const t1 = trim(a[1]), t2 = trim(a[2]);
        if (b && (bt === 'IFCCIRCLE' || bt === 'IFCELLIPSE')) {
          const m = place2(rid(b[0]));
          const rx = num(b[1]), ry = bt === 'IFCELLIPSE' ? num(b[2]) : rx;
          const ang = (tr) => {
            if (tr.par != null) return tr.par * angleFactor;
            if (tr.pt) {
              let x = tr.pt[0], y = tr.pt[1];
              if (m) { const dx = x - m[4], dy = y - m[5]; x = dx * m[0] + dy * m[1]; y = dx * m[2] + dy * m[3]; }
              return Math.atan2(y / (ry || 1), x / (rx || 1));
            }
            return 0;
          };
          let a1 = ang(t1), a2 = ang(t2);
          if (sense) { while (a2 <= a1 + 1e-9) a2 += Math.PI * 2; } else { while (a2 >= a1 - 1e-9) a2 -= Math.PI * 2; }
          arcPts(0, 0, rx, ry, a1, a2, m, out);
        } else if (b && bt === 'IFCLINE') {
          const o = p3(rid(b[0]));
          const v = A(rid(b[1]));
          const d = v ? dir3(rid(v[0])) || [1, 0, 0] : [1, 0, 0];
          const mag = v ? num(v[1], 1) : 1;
          const at = (tr) => tr.pt ? tr.pt : [o[0] + d[0] * mag * (tr.par || 0), o[1] + d[1] * mag * (tr.par || 0)];
          const q1 = at(t1), q2 = at(t2);
          out.push(q1[0], q1[1], q2[0], q2[1]);
        } else {
          const p = curve2(bid, (depth || 0) + 1);
          append(out, p);
        }
      } else if (t === 'IFCCIRCLE' || t === 'IFCELLIPSE') {
        const m = place2(rid(a[0]));
        const rx = num(a[1]), ry = t === 'IFCELLIPSE' ? num(a[2]) : rx;
        arcPts(0, 0, rx, ry, 0, Math.PI * 2 * (31 / 32), m, out);
      } else if (t === 'IFCINDEXEDPOLYCURVE') {
        const pl = A(rid(a[0]));
        const P = pl ? pl[0] || [] : [];
        const push = (i) => { const c = P[i - 1]; if (c) append(out, [c[0] || 0, c[1] || 0]); };
        if (!a[1]) { for (let i = 1; i <= P.length; i++) push(i); }
        else {
          for (const seg of a[1]) {
            const idx = Array.isArray(seg) ? (Array.isArray(seg[0]) ? seg[0] : seg) : [];
            if (seg.typed === 'IFCARCINDEX' && idx.length === 3) {
              const p0 = P[idx[0] - 1], p1 = P[idx[1] - 1], p2 = P[idx[2] - 1];
              const arc = p0 && p1 && p2 ? arc3(p0, p1, p2) : null;
              if (arc) append(out, arc); else idx.forEach(push);
            } else idx.forEach(push);
          }
        }
      } else if (t.indexOf('IFCBSPLINECURVE') === 0 || t === 'IFCRATIONALBSPLINECURVEWITHKNOTS') {
        for (const r of a[1] || []) { const c = coords(rid(r)); if (c) out.push(c[0] || 0, c[1] || 0); }
      } else if (t === 'IFCOFFSETCURVE2D') {
        append(out, curve2(rid(a[0]), (depth || 0) + 1));
      }
      return out;
    }
    function arc3(p0, p1, p2) {
      const ax = p0[0], ay = p0[1], bx = p1[0], by = p1[1], cx = p2[0], cy = p2[1];
      const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
      if (Math.abs(d) < 1e-12) return null;
      const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d;
      const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d;
      const r = Math.hypot(ax - ux, ay - uy);
      let a1 = Math.atan2(ay - uy, ax - ux), am = Math.atan2(by - uy, bx - ux), a2 = Math.atan2(cy - uy, cx - ux);
      const ccw = ((am - a1 + Math.PI * 4) % (Math.PI * 2)) < ((a2 - a1 + Math.PI * 4) % (Math.PI * 2));
      if (ccw) { while (a2 <= a1) a2 += Math.PI * 2; } else { while (a2 >= a1) a2 -= Math.PI * 2; }
      const out = [];
      arcPts(ux, uy, r, r, a1, a2, null, out);
      return out;
    }
    function closeLoop(p) {
      const n = p.length;
      if (n >= 4 && Math.abs(p[0] - p[n - 2]) < 1e-7 && Math.abs(p[1] - p[n - 1]) < 1e-7) p.length = n - 2;
      return p;
    }
    const rect = (w, h) => [-w / 2, -h / 2, w / 2, -h / 2, w / 2, h / 2, -w / 2, h / 2];

    // 프로파일 → [{outer:[x,y..], holes:[[..]]}]
    function profile(id, depth) {
      const t = T(id), a = A(id);
      if (!a || (depth || 0) > 8) return [];
      if (t === 'IFCARBITRARYCLOSEDPROFILEDEF') return [{ outer: closeLoop(curve2(rid(a[2]))), holes: [] }];
      if (t === 'IFCARBITRARYPROFILEDEFWITHVOIDS') {
        return [{ outer: closeLoop(curve2(rid(a[2]))), holes: (a[3] || []).map((r) => closeLoop(curve2(rid(r)))).filter((h) => h.length >= 6) }];
      }
      if (t === 'IFCCOMPOSITEPROFILEDEF') {
        let out = [];
        for (const r of a[2] || []) out = out.concat(profile(rid(r), (depth || 0) + 1));
        return out;
      }
      if (t === 'IFCDERIVEDPROFILEDEF' || t === 'IFCMIRROREDPROFILEDEF') {
        const regs = profile(rid(a[2]), (depth || 0) + 1);
        let m = [1, 0, 0, 1, 0, 0];
        if (t === 'IFCMIRROREDPROFILEDEF') m = [-1, 0, 0, 1, 0, 0];
        else {
          const o = A(rid(a[3]));
          if (o) {
            const X = o[0] ? dir3(rid(o[0])) : [1, 0, 0], Y = o[1] ? dir3(rid(o[1])) : null;
            const l = o[2] ? p3(rid(o[2])) : [0, 0, 0], s = o[3] == null ? 1 : num(o[3], 1);
            const yx = Y ? Y[0] : -X[1], yy = Y ? Y[1] : X[0];
            m = [X[0] * s, X[1] * s, yx * s, yy * s, l[0], l[1]];
          }
        }
        for (const r of regs) { tf2(r.outer, m); r.holes.forEach((h) => tf2(h, m)); }
        return regs;
      }
      // 매개변수형
      const m = place2(rid(a[2]));
      let outer = null, holes = [];
      const d = (i) => num(a[i]);
      if (t === 'IFCRECTANGLEPROFILEDEF' || t === 'IFCROUNDEDRECTANGLEPROFILEDEF') outer = rect(d(3), d(4));
      else if (t === 'IFCRECTANGLEHOLLOWPROFILEDEF') {
        outer = rect(d(3), d(4));
        const w = d(5);
        if (w > 0 && d(3) > 2 * w && d(4) > 2 * w) holes = [rect(d(3) - 2 * w, d(4) - 2 * w)];
      } else if (t === 'IFCCIRCLEPROFILEDEF' || t === 'IFCCIRCLEHOLLOWPROFILEDEF') {
        outer = []; arcPts(0, 0, d(3), d(3), 0, Math.PI * 2 * (23 / 24), null, outer);
        outer.length = 48;
        if (t === 'IFCCIRCLEHOLLOWPROFILEDEF' && d(4) > 0 && d(3) > d(4)) {
          const h = []; arcPts(0, 0, d(3) - d(4), d(3) - d(4), 0, Math.PI * 2 * (23 / 24), null, h); h.length = 48; holes = [h];
        }
      } else if (t === 'IFCELLIPSEPROFILEDEF') {
        outer = []; arcPts(0, 0, d(3), d(4), 0, Math.PI * 2 * (23 / 24), null, outer); outer.length = 48;
      } else if (t === 'IFCISHAPEPROFILEDEF' || t === 'IFCASYMMETRICISHAPEPROFILEDEF') {
        const w = d(3) / 2, h = d(4) / 2, tw = d(5) / 2, tf = d(6);
        outer = [-w, -h, w, -h, w, -h + tf, tw, -h + tf, tw, h - tf, w, h - tf, w, h, -w, h, -w, h - tf, -tw, h - tf, -tw, -h + tf, -w, -h + tf];
      } else if (t === 'IFCLSHAPEPROFILEDEF') {
        const h = d(3), w = a[4] == null ? h : d(4), tk = d(5);
        outer = [-w / 2, -h / 2, w / 2, -h / 2, w / 2, -h / 2 + tk, -w / 2 + tk, -h / 2 + tk, -w / 2 + tk, h / 2, -w / 2, h / 2];
      } else if (t === 'IFCUSHAPEPROFILEDEF' || t === 'IFCCSHAPEPROFILEDEF') {
        const h = d(3) / 2, w = d(4) / 2, tw = d(5), tf = t === 'IFCCSHAPEPROFILEDEF' ? d(5) : d(6);
        outer = [-w, -h, w, -h, w, -h + tf, -w + tw, -h + tf, -w + tw, h - tf, w, h - tf, w, h, -w, h];
      } else if (t === 'IFCTSHAPEPROFILEDEF') {
        const h = d(3) / 2, w = d(4) / 2, tw = d(5) / 2, tf = d(6);
        outer = [-tw, -h, tw, -h, tw, h - tf, w, h - tf, w, h, -w, h, -w, h - tf, -tw, h - tf];
      } else if (t === 'IFCZSHAPEPROFILEDEF') {
        const h = d(3) / 2, w = d(4), tw = d(5) / 2, tf = d(6);
        outer = [-tw, -h, w - tw, -h, w - tw, -h + tf, tw, -h + tf, tw, h, -w + tw, h, -w + tw, h - tf, -tw, h - tf];
      } else if (t === 'IFCTRAPEZIUMPROFILEDEF') {
        const b = d(3), tp = d(4), y = d(5), off = d(6);
        outer = [-b / 2, -y / 2, b / 2, -y / 2, -b / 2 + off + tp, y / 2, -b / 2 + off, y / 2];
      } else if (typeof a[3] === 'number' && typeof a[4] === 'number') {
        outer = rect(d(3), d(4));
      }
      if (!outer || outer.length < 6) { note(t); return []; }
      tf2(outer, m); holes.forEach((h) => tf2(h, m));
      return [{ outer, holes }];
    }

    function note(t) { unsupported.set(t, (unsupported.get(t) || 0) + 1); }

    // 삼각형 추가 (로컬 좌표 → 행렬 적용)
    function tri(buf, m, ax, ay, az, bx, by, bz, cx, cy, cz) {
      buf.need(9);
      const o = buf.a; let n = buf.n;
      o[n++] = m[0] * ax + m[3] * ay + m[6] * az + m[9]; o[n++] = m[1] * ax + m[4] * ay + m[7] * az + m[10]; o[n++] = m[2] * ax + m[5] * ay + m[8] * az + m[11];
      o[n++] = m[0] * bx + m[3] * by + m[6] * bz + m[9]; o[n++] = m[1] * bx + m[4] * by + m[7] * bz + m[10]; o[n++] = m[2] * bx + m[5] * by + m[8] * bz + m[11];
      o[n++] = m[0] * cx + m[3] * cy + m[6] * cz + m[9]; o[n++] = m[1] * cx + m[4] * cy + m[7] * cz + m[10]; o[n++] = m[2] * cx + m[5] * cy + m[8] * cz + m[11];
      buf.n = n;
    }
    function triangulate2(outer, holes) {
      const n = outer.length / 2;
      if (!holes.length && n === 3) return [0, 1, 2];
      if (!holes.length && n === 4) return [0, 1, 2, 0, 2, 3];
      if (tri2d) {
        try { return tri2d(outer, holes); } catch (e) { /* fall through */ }
      }
      const out = [];
      for (let i = 1; i < n - 1; i++) out.push(0, i, i + 1);
      return out;
    }

    function extrude(buf, m, a) {
      const regs = profile(rid(a[0]));
      if (!regs.length) return;
      const pm = a[1] ? axis3(rid(a[1])) : IDENT;
      const M = mmul(m, pm);
      const dv = norm3(a[2] ? dir3(rid(a[2])) || [0, 0, 1] : [0, 0, 1]) || [0, 0, 1];
      const depth = num(a[3]);
      const ex = dv[0] * depth, ey = dv[1] * depth, ez = dv[2] * depth;
      for (const r of regs) {
        if (r.outer.length < 6) continue;
        const all = r.outer.slice();
        for (const h of r.holes) for (let i = 0; i < h.length; i++) all.push(h[i]);
        const idx = triangulate2(r.outer, r.holes);
        for (let i = 0; i + 2 < idx.length; i += 3) {
          const p = idx[i] * 2, q = idx[i + 1] * 2, s = idx[i + 2] * 2;
          tri(buf, M, all[p], all[p + 1], 0, all[s], all[s + 1], 0, all[q], all[q + 1], 0);
          tri(buf, M, all[p] + ex, all[p + 1] + ey, ez, all[q] + ex, all[q + 1] + ey, ez, all[s] + ex, all[s + 1] + ey, ez);
        }
        const side = (lp) => {
          const n = lp.length / 2;
          for (let i = 0; i < n; i++) {
            const j = (i + 1) % n;
            const x0 = lp[i * 2], y0 = lp[i * 2 + 1], x1 = lp[j * 2], y1 = lp[j * 2 + 1];
            tri(buf, M, x0, y0, 0, x1, y1, 0, x1 + ex, y1 + ey, ez);
            tri(buf, M, x0, y0, 0, x1 + ex, y1 + ey, ez, x0 + ex, y0 + ey, ez);
          }
        };
        side(r.outer); r.holes.forEach(side);
      }
    }

    function polyLoop3(id) {
      const t = T(id), a = A(id), out = [];
      if (!a) return out;
      if (t === 'IFCPOLYLOOP') {
        for (const r of a[0] || []) { const c = coords(rid(r)); if (c) out.push(c[0] || 0, c[1] || 0, c[2] || 0); }
      } else if (t === 'IFCEDGELOOP') {
        for (const r of a[0] || []) {
          const oe = A(rid(r));
          if (!oe) continue;
          const ed = A(rid(oe[2]));
          if (!ed) continue;
          const fwd = !(oe[3] instanceof Enum && oe[3].v === 'F');
          const v = A(rid(fwd ? ed[0] : ed[1]));
          if (v) { const c = coords(rid(v[0])); if (c) out.push(c[0] || 0, c[1] || 0, c[2] || 0); }
        }
      }
      return out;
    }
    function face(buf, m, fid) {
      const a = A(fid);
      if (!a) return;
      let outer = null;
      const holes = [];
      for (const r of a[0] || []) {
        const bt = T(rid(r)), b = A(rid(r));
        if (!b) continue;
        const lp = polyLoop3(rid(b[0]));
        if (lp.length < 9) continue;
        if (bt === 'IFCFACEOUTERBOUND' && !outer) outer = lp; else holes.push(lp);
      }
      if (!outer) { if (!holes.length) return; outer = holes.shift(); }
      poly3(buf, m, outer, holes);
    }
    function poly3(buf, m, outer, holes) {
      const n = outer.length / 3;
      if (!holes.length && n === 3) {
        tri(buf, m, outer[0], outer[1], outer[2], outer[3], outer[4], outer[5], outer[6], outer[7], outer[8]);
        return;
      }
      // Newell 법선 → 가장 큰 성분 축을 버리고 2D 투영
      let nx = 0, ny = 0, nz = 0;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const x0 = outer[i * 3], y0 = outer[i * 3 + 1], z0 = outer[i * 3 + 2];
        const x1 = outer[j * 3], y1 = outer[j * 3 + 1], z1 = outer[j * 3 + 2];
        nx += (y0 - y1) * (z0 + z1); ny += (z0 - z1) * (x0 + x1); nz += (x0 - x1) * (y0 + y1);
      }
      const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
      let u = 0, v = 1;
      if (ax >= ay && ax >= az) { u = 1; v = 2; } else if (ay >= ax && ay >= az) { u = 0; v = 2; }
      const flat = (lp) => { const o = []; for (let i = 0; i < lp.length; i += 3) o.push(lp[i + u], lp[i + v]); return o; };
      const all = outer.slice();
      for (const h of holes) for (let i = 0; i < h.length; i++) all.push(h[i]);
      const idx = triangulate2(flat(outer), holes.map(flat));
      for (let i = 0; i + 2 < idx.length; i += 3) {
        const p = idx[i] * 3, q = idx[i + 1] * 3, s = idx[i + 2] * 3;
        tri(buf, m, all[p], all[p + 1], all[p + 2], all[q], all[q + 1], all[q + 2], all[s], all[s + 1], all[s + 2]);
      }
    }
    function shell(buf, m, id) {
      const a = A(id);
      if (!a) return;
      for (const r of a[0] || []) face(buf, m, rid(r));
    }

    const mapCache = new Map();
    function item(buf, m, id, depth) {
      if ((depth || 0) > 12) return;
      const t = T(id), a = A(id);
      if (!a) return;
      switch (t) {
        case 'IFCEXTRUDEDAREASOLID':
        case 'IFCEXTRUDEDAREASOLIDTAPERED':
          extrude(buf, m, a); break;
        case 'IFCBOOLEANCLIPPINGRESULT':
        case 'IFCBOOLEANRESULT':
          item(buf, m, rid(a[1]), (depth || 0) + 1);
          if (a[0] instanceof Enum && a[0].v === 'UNION') item(buf, m, rid(a[2]), (depth || 0) + 1);
          break;
        case 'IFCMAPPEDITEM': {
          const src = rid(a[0]);
          let local = mapCache.get(src);
          if (!local) {
            const rm = A(src);
            const b = new Buf();
            if (rm) {
              const origin = axis3(rid(rm[0]));
              const rep = A(rid(rm[1]));
              if (rep) for (const r of rep[3] || []) item(b, origin, rid(r), (depth || 0) + 1);
            }
            local = b.done();
            mapCache.set(src, local);
          }
          const M = a[1] ? mmul(m, operator3(rid(a[1]))) : m;
          buf.need(local.length);
          const o = buf.a; let n = buf.n;
          for (let i = 0; i < local.length; i += 3) {
            const x = local[i], y = local[i + 1], z = local[i + 2];
            o[n++] = M[0] * x + M[3] * y + M[6] * z + M[9];
            o[n++] = M[1] * x + M[4] * y + M[7] * z + M[10];
            o[n++] = M[2] * x + M[5] * y + M[8] * z + M[11];
          }
          buf.n = n;
          break;
        }
        case 'IFCFACETEDBREP':
        case 'IFCFACETEDBREPWITHVOIDS':
        case 'IFCADVANCEDBREP':
        case 'IFCADVANCEDBREPWITHVOIDS':
          shell(buf, m, rid(a[0])); break;
        case 'IFCFACEBASEDSURFACEMODEL':
        case 'IFCSHELLBASEDSURFACEMODEL':
          for (const r of a[0] || []) shell(buf, m, rid(r)); break;
        case 'IFCCLOSEDSHELL': case 'IFCOPENSHELL': case 'IFCCONNECTEDFACESET':
          shell(buf, m, id); break;
        case 'IFCTRIANGULATEDFACESET': {
          const pl = A(rid(a[0]));
          const P = pl ? pl[0] || [] : [];
          const pn = Array.isArray(a[4]) && a[4].length && typeof a[4][0] === 'number' ? a[4] : null;
          for (const f of a[3] || []) {
            const g = (k) => P[(pn ? pn[f[k] - 1] : f[k]) - 1];
            const p = g(0), q = g(1), s = g(2);
            if (p && q && s) tri(buf, m, p[0], p[1], p[2], q[0], q[1], q[2], s[0], s[1], s[2]);
          }
          break;
        }
        case 'IFCPOLYGONALFACESET': {
          const pl = A(rid(a[0]));
          const P = pl ? pl[0] || [] : [];
          const pn = Array.isArray(a[3]) && a[3].length ? a[3] : null;
          const loop = (ix) => { const o = []; for (const k of ix) { const c = P[(pn ? pn[k - 1] : k) - 1]; if (c) o.push(c[0], c[1], c[2]); } return o; };
          for (const r of a[2] || []) {
            const f = A(rid(r));
            if (!f) continue;
            const outer = loop(f[0] || []);
            const holes = (f[1] || []).map(loop).filter((h) => h.length >= 9);
            if (outer.length >= 9) poly3(buf, m, outer, holes);
          }
          break;
        }
        case 'IFCBLOCK': {
          const M = mmul(m, a[0] ? axis3(rid(a[0])) : IDENT);
          const x = num(a[1]), y = num(a[2]), z = num(a[3]);
          const c = [[0, 0, 0], [x, 0, 0], [x, y, 0], [0, y, 0], [0, 0, z], [x, 0, z], [x, y, z], [0, y, z]];
          const q = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
          for (const f of q) {
            tri(buf, M, ...c[f[0]], ...c[f[1]], ...c[f[2]]);
            tri(buf, M, ...c[f[0]], ...c[f[2]], ...c[f[3]]);
          }
          break;
        }
        case 'IFCSHAPEREPRESENTATION':
          for (const r of a[3] || []) item(buf, m, rid(r), (depth || 0) + 1);
          break;
        case 'IFCSTYLEDITEM': case 'IFCPOLYLINE': case 'IFCCOMPOSITECURVE': case 'IFCTRIMMEDCURVE':
        case 'IFCBOUNDINGBOX': case 'IFCGEOMETRICSET': case 'IFCGEOMETRICCURVESET': case 'IFCCARTESIANPOINT':
        case 'IFCTEXTLITERALWITHEXTENT': case 'IFCANNOTATIONFILLAREA': case 'IFCLINE': case 'IFCCIRCLE':
          break;
        default:
          note(t);
      }
    }

    function elementGeometry(a) {
      const buf = new Buf();
      const pds = A(rid(a[6]));
      if (!pds || !Array.isArray(pds[2])) return null;
      const m = placement(rid(a[5]));
      const reps = pds[2].map((r) => A(rid(r))).filter(Boolean);
      const isBody = (r) => /^(body|facetation)$/i.test(String(r[1] || ''));
      let use = reps.filter(isBody);
      if (!use.length) use = reps.filter((r) => !/^(axis|footprint|box|annotation|profile|cog|clearance|lighting|plan|surface|reference|curve)/i.test(String(r[1] || '')) && !/^(curve2d|curve3d|geometriccurveset|annotation2d|boundingbox|point)/i.test(String(r[2] || '')));
      for (const r of use) for (const it of r[3] || []) item(buf, m, rid(it), 0);
      return buf.n ? buf : null;
    }

    // 집합 관계 (커튼월 부품 등)
    const parentOf = new Map();
    for (const id of byType.get('IFCRELAGGREGATES') || []) {
      const a = A(id);
      if (!a) continue;
      const p = rid(a[4]);
      for (const r of a[5] || []) parentOf.set(rid(r), p);
    }

    // 층
    const storeys = [];
    for (const id of byType.get('IFCBUILDINGSTOREY') || []) {
      const a = A(id);
      if (!a) continue;
      let el = typeof a[9] === 'number' ? a[9] : null;
      if (el == null) el = placement(rid(a[5]))[11];
      storeys.push({ name: decodeStr(a[2] || a[7] || ''), elevation: el * scale });
    }
    storeys.sort((x, y) => x.elevation - y.elevation);

    // 재료 힌트
    const mat = { concrete: 0, steel: 0, timber: 0 };
    for (const id of byType.get('IFCMATERIAL') || []) {
      const a = A(id);
      const nm = a ? String(decodeStr(a[0]) || '').toLowerCase() : '';
      if (/concrete|콘크리트|beton|rc\b|cast/.test(nm)) mat.concrete++;
      if (/steel|강재|철골|stahl|metal - steel|ss\d|sm\d|sn\d/.test(nm)) mat.steel++;
      if (/wood|timber|목재|glulam|clt|holz|집성/.test(nm)) mat.timber++;
    }

    const types = [];
    let total = 0, skippedMep = 0;
    for (const [t, ids] of byType) {
      if (t in CAT) { types.push(t); total += ids.length; }
      else if (SKIP_COUNT.test(t)) skippedMep += ids.length;
    }

    const objects = [];
    let done = 0, triCount = 0, empty = 0;
    const TRI_CAP = opts.triCap || 4000000;
    // 구조 부재를 먼저 읽어 삼각형 한도에 걸려도 핵심은 남긴다
    const order = { column: 0, beam: 1, slab: 2, wall: 3, found: 4, roof: 5, stair: 6, member: 7, env: 8, other: 9 };
    types.sort((x, y) => (order[CAT[x]] ?? 9) - (order[CAT[y]] ?? 9));
    let capped = false;
    for (const t of types) {
      for (const id of byType.get(t)) {
        done++;
        if (done % 400 === 0) await tick(0.15 + 0.8 * done / total, '형상 변환 ' + done + ' / ' + total);
        if (triCount > TRI_CAP) { capped = true; continue; }
        const a = A(id);
        if (!a || a.length < 7) continue;
        let buf = null;
        try { buf = elementGeometry(a); } catch (e) { note('오류:' + t); }
        if (!buf) { empty++; continue; }
        let cat = CAT[t];
        const pid = parentOf.get(id), pt = pid ? T(pid) : '';
        if (t.indexOf('IFCSLAB') === 0) {
          const pd = a[8] instanceof Enum ? a[8].v : '';
          if (pd === 'ROOF') cat = 'roof'; else if (pd === 'LANDING') cat = 'stair'; else if (pd === 'BASESLAB') cat = 'found';
          if (pt === 'IFCROOF') cat = 'roof';
          if (pt.indexOf('IFCSTAIR') === 0 || pt.indexOf('IFCRAMP') === 0) cat = 'stair';
        } else if (cat === 'member') {
          cat = pt === 'IFCCURTAINWALL' || pt === 'IFCWINDOW' || pt === 'IFCRAILING' ? 'env' : pt.indexOf('IFCSTAIR') === 0 ? 'stair' : pt === 'IFCROOF' ? 'roof' : 'beam';
        } else if (cat === null && pid) {
          cat = CAT[pt] || null;
        }
        // 미터, Y축 위 좌표로
        const src = buf.a, n = buf.n;
        const pos = new Float32Array(n);
        for (let i = 0; i < n; i += 3) {
          pos[i] = src[i] * scale;
          pos[i + 1] = src[i + 2] * scale;
          pos[i + 2] = -src[i + 1] * scale;
        }
        triCount += n / 9;
        objects.push({ id, name: decodeStr(a[2] || ''), layer: PRETTY[t.replace(/(STANDARD|ELEMENTED)CASE$/, '')] || t, cat, pos, ifcType: t });
      }
    }
    if (capped) warnings.push('모델이 커서 삼각형 ' + TRI_CAP.toLocaleString() + '개까지만 읽었습니다. 마감·가구 요소 일부가 빠졌을 수 있습니다.');
    if (skippedMep) warnings.push('설비·가구 요소 ' + skippedMep.toLocaleString() + '개는 검토 대상이 아니어서 제외했습니다.');
    const un = [...unsupported].filter(([k]) => k.indexOf('오류') !== 0).sort((x, y) => y[1] - x[1]).slice(0, 4);
    if (un.length) warnings.push('일부 형상 유형은 읽지 못했습니다: ' + un.map(([k, v]) => k + ' ' + v + '개').join(', '));

    // 정북 방향: 표현 맥락의 TrueNorth(프로젝트 +Y에서 시계 방향 각도)
    let north = 0;
    for (const id of byType.get('IFCGEOMETRICREPRESENTATIONCONTEXT') || []) {
      const a = A(id), r = a && a[5];
      if (!(r instanceof Ref)) continue;
      const dd = A(r.id), v = dd && dd[0];
      if (Array.isArray(v) && v.length >= 2 && Math.abs(+v[0]) + Math.abs(+v[1]) > 1e-9) { north = Math.atan2(+v[0], +v[1]) * 180 / Math.PI; break; }
    }
    let projectName = '';
    const pj = byType.get('IFCPROJECT');
    if (pj) { const a = A(pj[0]); projectName = decodeStr((a && (a[5] || a[2])) || ''); }

    await tick(1, '완료');
    return { objects, storeys, materialHint: mat, warnings, projectName, north, unitScale: scale, stats: { elements: total, meshed: objects.length, empty, triangles: triCount } };
  }

  const api = { parseIFC, scanStep, parseArgs, LABEL };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.IfcLite = api;
})(typeof self !== 'undefined' ? self : this);
