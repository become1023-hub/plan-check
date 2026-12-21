/* mech.js — 역학 계산.
   올려 주신 구조역학 교재의 순서(하중 → 반력·단면력 → 단면의 성질 → 응력 → 처짐 → 좌굴)를 따라 계산하고,
   하중·재료 강도·한계값은 KDS에서 가져온다. 계산마다 steps(계산 과정)를 함께 돌려주어 화면에 그대로 보여 준다.
   단위: 길이 m(단면은 mm), 하중 kN·kN/m·kN/㎡, 모멘트 kN·m, 응력 MPa. */
(function (root) {
  'use strict';
  const D = root.BimData || require('./data.js');
  const LW = root.BimLaw || require('./law.js');
  const MT = D.MATERIALS, LIM = D.LIMITS, EQ = D.SEISMIC;
  const PI2 = Math.PI * Math.PI;
  const r1 = (x) => Math.round(x * 10) / 10, r2 = (x) => Math.round(x * 100) / 100, r3 = (x) => Math.round(x * 1000) / 1000;
  const n0 = (x) => Math.round(x).toLocaleString('en-US');
  const up = (x, u) => Math.ceil(x / u - 1e-9) * u;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const BK = (n) => '교재 ' + n + '장';

  // ───────── 교재 3장: 단면의 성질 (mm) ─────────
  function rect(b, h) { return { b, h, A: b * h, I: b * h * h * h / 12, Z: b * h * h / 6, r: h / Math.sqrt(12), name: n0(b) + ' × ' + n0(h) }; }
  function hsec(H, B, tw, tf, built) {
    const hw = H - 2 * tf, A = 2 * B * tf + hw * tw;
    const I = (B * H * H * H - (B - tw) * hw * hw * hw) / 12, Iy = (2 * tf * B * B * B + hw * tw * tw * tw) / 12;
    return { H, B, tw, tf, h: H, A, I, Z: I / (H / 2), Zp: B * tf * (H - tf) + tw * hw * hw / 4, r: Math.sqrt(I / A), ry: Math.sqrt(Iy / A), built: !!built, name: (built ? '조립 ' : '') + 'H-' + H + '×' + B + '×' + tw + '×' + tf };
  }
  function box(a, t) { const i = a - 2 * t, A = a * a - i * i, I = (Math.pow(a, 4) - Math.pow(i, 4)) / 12; return { a, t, A, I, r: Math.sqrt(I / A), name: '□-' + a + '×' + a + '×' + t }; }
  function hList() {
    const out = D.HBEAMS.map((x) => hsec(x[0], x[1], x[2], x[3]));
    for (let H = 1000; H <= 3000; H += 100) { const B = clamp(up(H * 0.35, 50), 350, 700); out.push(hsec(H, B, Math.max(16, up(H / 70, 2)), Math.max(28, up(B / 14, 2)), true)); }
    return out;
  }
  const HS = hList();

  // ───────── 교재 5·6·7·10장: 보 공식 ─────────
  // m: 등분포 최대 모멘트 계수(wL²×), mp: 중앙 집중하중 모멘트 계수(PL×), v: 전단 계수(wL×), dk·dp: 처짐 계수(wL⁴/EI·PL³/EI)
  const BEAM = {
    simple: { name: '단순보', m: 1 / 8, mTxt: 'wL²/8', mp: 1 / 4, mpTxt: 'PL/4', v: 1 / 2, dk: 5 / 384, dTxt: '5wL⁴/384EI', dp: 1 / 48, dpTxt: 'PL³/48EI', ch: 6, dch: 7, where: '중앙' },
    fixed: { name: '양단 고정보', m: 1 / 12, mTxt: 'wL²/12', mMid: 1 / 24, mp: 1 / 8, mpTxt: 'PL/8', v: 1 / 2, dk: 1 / 384, dTxt: 'wL⁴/384EI', dp: 1 / 192, dpTxt: 'PL³/192EI', ch: 10, dch: 10, where: '양 끝' },
    cant: { name: '캔틸레버', m: 1 / 2, mTxt: 'wL²/2', mp: 1, mpTxt: 'PL', v: 1, dk: 1 / 8, dTxt: 'wL⁴/8EI', dp: 1 / 3, dpTxt: 'PL³/3EI', ch: 5, dch: 7, where: '뿌리' }
  };
  // w kN/m(= N/mm), L m, E MPa, I mm⁴ → mm
  const deflW = (kind, w, L, E, I) => BEAM[kind].dk * w * Math.pow(L * 1000, 4) / (E * I);
  const deflP = (kind, P, L, E, I) => BEAM[kind].dp * P * 1000 * Math.pow(L * 1000, 3) / (E * I);
  // 구조 형식별 보의 지지 조건
  function kindOf(sys) { return sys.id === 'rcframe' || sys.id === 'src' || sys.id === 'rcwall' || sys.id === 'flat' ? 'fixed' : 'simple'; }
  function kindWhy(sys) {
    if (sys.id === 'rcframe' || sys.id === 'rcwall' || sys.id === 'flat') return '기둥·벽과 한 몸으로 타설하므로 양 끝이 고정된 보로 본다';
    if (sys.id === 'src') return '기둥에 강접합하므로 양 끝이 고정된 보로 본다';
    if (sys.id === 'pc') return '공장에서 만든 보를 기둥 턱에 얹으므로 단순보로 본다';
    if (sys.id === 'timber') return '철물로 기둥에 걸치므로 단순보로 본다';
    return '기둥에 볼트로 핀 접합하므로 단순보로 본다';
  }

  // ───────── 재료 ─────────
  const fckOf = (n) => (n <= 10 ? 27 : n <= 20 ? 35 : n <= 35 ? 45 : 60);
  const EcOf = (fck) => 8500 * Math.cbrt(fck + 4);
  const RnOf = (fck, rho) => rho * MT.conc.fy * (1 - 0.59 * rho * MT.conc.fy / fck);

  // ───────── 하중 (KDS 41 12 00) ─────────
  function loads(use, sys, slabT) {
    const lv = D.LIVE[use.id] || { L: 3.0, row: '표에 없는 용도', prov: '값을 가정' };
    let slab, slabTxt;
    if (sys.id === 'modular') { slab = D.DEAD.modular; slabTxt = '모듈 바닥·천장 구조(가정)'; }
    else if (sys.id === 'timber') { slab = MT.glulam.gamma * slabT + D.DEAD.timberTop; slabTxt = 'CLT ' + n0(slabT * 1000) + ' mm × ' + MT.glulam.gamma + ' kN/㎥ + 차음 토핑 ' + D.DEAD.timberTop; }
    else { const k = D.DEAD.slabK[sys.id] || 1; slab = MT.conc.gamma * slabT * k; slabTxt = '두께 ' + n0(slabT * 1000) + ' mm × ' + MT.conc.gamma + ' kN/㎥' + (k < 1 ? ' × ' + k + '(골·중공 부분 제외, 가정)' : ''); }
    const part = lv.part ? 1.0 : 0;
    const o = { lv, slab, slabTxt, fin: D.DEAD.fin, vert: D.DEAD.vert[sys.id] || 0, part, Lb: lv.L, L: lv.L + part, pub: !!lv.pub };
    o.D0 = o.slab + o.fin;                       // 보가 받는 바닥 고정하중(보 자중 제외)
    return o;
  }
  // 활하중 저감계수: 영향면적 36 ㎡ 이상에서 C = 0.3 + 4.2/√A
  function liveRed(ld, AI, multi) {
    if (AI < 36) return { C: 1, why: '영향면적 36 ㎡ 미만' };
    if (ld.pub && ld.Lb <= 5) return { C: 1, why: '공중집회 용도는 저감하지 않음' };
    if (ld.Lb > 5) return multi ? { C: 0.8, why: '5 kN/㎡ 초과 활하중은 2개 층 이상을 받칠 때 0.8까지' } : { C: 1, why: '5 kN/㎡ 초과 활하중은 저감하지 않음' };
    const lo = multi ? 0.4 : 0.5, c = 0.3 + 4.2 / Math.sqrt(AI);
    return { C: Math.max(lo, Math.min(1, c)), why: 'C = 0.3 + 4.2/√A, 하한 ' + lo };
  }

  // ───────── 부재 설계 ─────────
  // 철근콘크리트 보: 강도설계. Mu ≤ φ·Rn·b·d², Rn = ρ·fy·(1 − 0.59ρ·fy/fck)
  function rcSize(Mu, fck, hMin, bFix) {
    const Rn = RnOf(fck, MT.conc.rho);
    let h = Math.max(0.4, hMin), b = 0.3, d = 0;
    for (let i = 0; i < 8; i++) {
      b = bFix || Math.max(0.3, up(0.5 * h, 0.05));
      d = Math.sqrt(Mu * 1e6 / (MT.conc.phiB * Rn * b * 1000)) / 1000;
      h = Math.max(up(d + 0.065, 0.05), up(hMin, 0.05));
    }
    return { b, h, d, Rn, sec: rect(b * 1000, h * 1000) };
  }
  // 철골 보: φ·Fy·Zp ≥ Mu, 활하중 처짐 ≤ L/360
  function steelPick(Mu, kind, wL, PL, L, lim) {
    const need = Mu * 1e6 / (MT.steel.phiB * MT.steel.Fy);
    for (const s of HS) {
      if (s.Zp < need) continue;
      const dl = deflW(kind, wL, L, MT.steel.E, s.I) + (PL ? deflP(kind, PL, L, MT.steel.E, s.I) : 0);
      if (dl <= L * 1000 / lim) return { sec: s, need, dl, byDefl: s !== HS.find((x) => x.Zp >= need) };
    }
    const s = HS[HS.length - 1];
    return { sec: s, need, dl: deflW(kind, wL, L, MT.steel.E, s.I), over: true };
  }
  // 집성재 보: 허용응력설계. f = M/Z ≤ Fb, 처짐 ≤ L/360(활하중)·L/240(전체)
  function glPick(Ms, kind, ws, wL, L, limL, limT) {
    const g = MT.glulam;
    let h = 0.3, b = 0.15, sec, dL, dT;
    for (let i = 0; i < 80; i++) {
      b = clamp(up(0.4 * h, 0.01), 0.15, 0.45); sec = rect(b * 1000, h * 1000);
      dL = deflW(kind, wL, L, g.E, sec.I); dT = deflW(kind, ws, L, g.E, sec.I);
      if (Ms * 1e6 / sec.Z <= g.Fb && dL <= L * 1000 / limL && dT <= L * 1000 / limT) break;
      h += 0.03;
    }
    return { b, h, sec, dL, dT, f: Ms * 1e6 / sec.Z };
  }

  // 보 하나를 설계한다. o: { L, B, kind, P(중앙 집중하중: {u, s, l}), label }
  function beam(sys, ld, fck, slabT, o) {
    const kind = o.kind, K = BEAM[kind], L = o.L, B = o.B, st = [];
    const mat = sys.mat === 'timber' ? 'timber' : (sys.mat === 'steel' || sys.mat === 'src') ? 'steel' : 'rc';
    const P = o.P || null;
    let self = mat === 'rc' ? 4 : mat === 'steel' ? 1.2 : 1.0, res = null, wD, wL, wu, ws, Mu, Vu, Ms;
    const hMin = mat === 'rc' ? L / (kind === 'cant' ? LIM.rcBeam.cant : kind === 'fixed' ? LIM.rcBeam.both : LIM.rcBeam.simple) : 0;
    for (let it = 0; it < 4; it++) {
      wD = ld.D0 * B + self; wL = ld.L * B; wu = 1.2 * wD + 1.6 * wL; ws = wD + wL;
      Mu = K.m * wu * L * L + (P ? K.mp * P.u * L : 0); Vu = K.v * wu * L + (P ? (kind === 'cant' ? P.u : P.u / 2) : 0);
      Ms = K.m * ws * L * L + (P ? K.mp * P.s * L : 0);
      if (mat === 'rc') { res = rcSize(Mu, fck, hMin); self = MT.conc.gamma * res.b * Math.max(0.1, res.h - slabT); }
      else if (mat === 'steel') { res = steelPick(Mu, kind, wL, P ? P.l : 0, L, kind === 'cant' ? LIM.cantDefl : LIM.liveDefl); self = MT.steel.gamma * res.sec.A / 1e6; }
      else { res = glPick(Ms, kind, ws, wL, L, kind === 'cant' ? LIM.cantDefl : LIM.liveDefl, kind === 'cant' ? LIM.cantDefl / 1.5 : LIM.totalDefl); self = MT.glulam.gamma * res.b * res.h; }
    }
    const h = mat === 'steel' ? res.sec.H / 1000 : res.h;
    st.push({ k: '고정하중', f: 'D = 바닥 ' + r1(ld.D0) + ' kN/㎡ × 부담 폭 ' + r1(B) + ' m + 보 자중 ' + r1(self), v: r1(wD) + ' kN/m', ref: '가정' });
    st.push({ k: '활하중', f: 'L = ' + r1(ld.L) + ' kN/㎡ × ' + r1(B) + ' m', v: r1(wL) + ' kN/m', ref: 'KDS 41 12 00' });
    st.push({ k: '계수하중', f: 'w = 1.2D + 1.6L', v: r1(wu) + ' kN/m', ref: 'KDS 41 12 00' });
    if (P) st.push({ k: '집중하중', f: o.Ptxt || '위층 기둥이 전하는 축력', v: 'P = ' + n0(P.u) + ' kN', ref: BK(5) });
    st.push({ k: '휨모멘트', f: 'M = ' + K.mTxt + (P ? ' + ' + K.mpTxt : '') + ' (' + K.name + ', ' + K.where + ')', v: n0(Mu) + ' kN·m', ref: BK(K.ch) });
    st.push({ k: '전단력', f: kind === 'cant' ? 'V = wL' + (P ? ' + P' : '') : 'V = wL/2' + (P ? ' + P/2' : ''), v: n0(Vu) + ' kN', ref: BK(5) });
    const out = { kind, K, L, B, wD, wL, wu, ws, Mu, Vu, Ms, P, mat, self, h, steps: st };
    if (mat === 'rc') {
      out.sec = res.sec; out.b = res.b; out.hMin = hMin;
      st.push({ k: '필요한 춤', f: 'd = √(M / (φ·Rn·b)), Rn = ρ·fy·(1 − 0.59ρ·fy/fck) = ' + r2(res.Rn) + ' MPa', v: 'd = ' + n0(res.d * 1000) + ' mm → 보 ' + n0(res.b * 1000) + ' × ' + n0(res.h * 1000), ref: '강도설계(φ 0.85, 철근비 1.1% 가정)' });
      st.push({ k: '처짐', f: '처짐을 계산하지 않아도 되는 최소 춤 L/' + (kind === 'cant' ? LIM.rcBeam.cant : kind === 'fixed' ? LIM.rcBeam.both : LIM.rcBeam.simple), v: n0(hMin * 1000) + ' mm ' + (res.h >= hMin + 0.049 ? '< ' + n0(res.h * 1000) + ' 만족' : '이 춤을 결정'), ref: 'KDS 14 20 30' });
      out.byDefl = res.h < hMin + 0.049 && res.d + 0.065 < hMin - 0.02;
    } else if (mat === 'steel') {
      const s = res.sec; out.sec = s; out.dl = res.dl; out.over = !!res.over; out.byDefl = !!res.byDefl;
      const lim = kind === 'cant' ? LIM.cantDefl : LIM.liveDefl;
      st.push({ k: '필요한 단면', f: 'Zp ≥ M / (φ·Fy) = M / (0.9 × ' + MT.steel.Fy + ')', v: n0(res.need / 1000) + ' cm³ → ' + s.name + ' (Zp ' + n0(s.Zp / 1000) + ')', ref: '강도설계(SM355)' });
      st.push({ k: '단면 2차 모멘트', f: 'I = [B·H³ − (B − tw)(H − 2tf)³] / 12', v: n0(s.I / 1e4) + ' cm⁴', ref: BK(3) });
      st.push({ k: '휨응력', f: 'f = M / Z (사용하중)', v: n0(Ms * 1e6 / s.Z) + ' MPa (항복강도 ' + MT.steel.Fy + '의 ' + n0(Ms * 1e6 / s.Z / MT.steel.Fy * 100) + '%)', ref: BK(6) });
      st.push({ k: '처짐', f: 'δ = ' + K.dTxt + (P ? ' + ' + K.dpTxt : '') + ' (활하중)', v: r1(res.dl) + ' mm ' + (res.dl <= L * 1000 / lim ? '≤' : '>') + ' L/' + lim + ' = ' + r1(L * 1000 / lim) + ' mm' + (res.byDefl ? ' — 처짐이 단면을 결정' : ''), ref: BK(K.dch) + ' · 한계는 건축구조기준' });
    } else {
      out.sec = res.sec; out.b = res.b; out.dl = res.dL; out.dT = res.dT; out.f = res.f;
      const lim = kind === 'cant' ? LIM.cantDefl : LIM.liveDefl;
      st.push({ k: '휨응력', f: 'f = M / Z, Z = bh²/6 (사용하중 D + L)', v: n0(res.b * 1000) + ' × ' + n0(res.h * 1000) + ' → ' + r1(res.f) + ' MPa ≤ 허용 ' + MT.glulam.Fb + ' MPa', ref: BK(6) + ' · KDS 41 50 10' });
      st.push({ k: '처짐', f: 'δ = ' + K.dTxt + ', E = ' + n0(MT.glulam.E) + ' MPa', v: '활하중 ' + r1(res.dL) + ' mm ≤ L/' + lim + ' = ' + r1(L * 1000 / lim) + ' mm', ref: BK(K.dch) });
      out.byDefl = res.f < 0.85 * MT.glulam.Fb;
    }
    out.ratio = L / h;
    return out;
  }

  // 슬래브(1 m 폭 띠): 벽식·무량판
  function slab(sys, use, ld0, L, fck) {
    const st = [], c = MT.conc;
    if (sys.id === 'flat') {
      const h = Math.max(up(L / LIM.flat, 0.01), sys.slabMin);
      st.push({ k: '최소 두께', f: '보가 없는 슬래브 ln/' + LIM.flat + ' (지판 없음, 바깥 패널, 철근 400 MPa)', v: n0(L / LIM.flat * 1000) + ' mm → ' + n0(h * 1000) + ' mm', ref: 'KDS 14 20 30' });
      st.push({ k: '뚫림 전단', f: '기둥 둘레에서 슬래브가 뚫리는 전단 검토가 두께를 좌우', v: '구조 설계에서 확인', ref: '판정 제외' });
      return { h, steps: st };
    }
    let h = Math.max(sys.slabMin, up(L / LIM.rcSlab.both, 0.01));
    const wD = c.gamma * h + D.DEAD.fin, wu = 1.2 * wD + 1.6 * ld0.L, Mu = wu * L * L / 12;
    const Rn = RnOf(fck, 0.005), d = Math.sqrt(Mu * 1e6 / (c.phiB * Rn * 1000)) / 1000;
    h = Math.max(h, up(d + 0.03, 0.01));
    st.push({ k: '하중', f: 'w = 1.2D + 1.6L (폭 1 m)', v: '1.2 × ' + r1(wD) + ' + 1.6 × ' + r1(ld0.L) + ' = ' + r1(wu) + ' kN/m', ref: 'KDS 41 12 00' });
    st.push({ k: '휨모멘트', f: 'M = wL²/12 (양 끝이 벽에 고정된 슬래브)', v: r1(Mu) + ' kN·m', ref: BK(10) });
    st.push({ k: '필요한 두께', f: 'd = √(M / (φ·Rn·b)), 철근비 0.5% 가정', v: n0(d * 1000) + ' + 피복 30 mm', ref: '강도설계' });
    st.push({ k: '처짐', f: '최소 두께 L/' + LIM.rcSlab.both + ' (양단 연속 1방향 슬래브)', v: n0(L / LIM.rcSlab.both * 1000) + ' mm', ref: 'KDS 14 20 30' });
    if (sys.slabMin >= 0.21) st.push({ k: '차음', f: '공동주택 바닥 슬래브의 통상 두께', v: n0(sys.slabMin * 1000) + ' mm 이상', ref: '사례' });
    return { h, Mu, wu, steps: st };
  }

  // 트러스: 현재(弦材) 축력 N = M/d (절단법)
  function truss(sys, ld, L, B) {
    const d = L / sys.beam, wD = (ld.D0) * B + 0.25 * L / 10 * B, wL = ld.L * B, wu = 1.2 * wD + 1.6 * wL;
    const Mu = wu * L * L / 8, N = Mu / d, A = N * 1000 / (MT.steel.phiB * MT.steel.Fy);
    const st = [
      { k: '계수하중', f: 'w = (1.2D + 1.6L) × 트러스 간격 ' + r1(B) + ' m', v: r1(wu) + ' kN/m', ref: 'KDS 41 12 00' },
      { k: '휨모멘트', f: 'M = wL²/8 (단순 지지)', v: n0(Mu) + ' kN·m', ref: BK(6) },
      { k: '트러스 춤', f: 'd = L/' + sys.beam, v: r2(d) + ' m', ref: '문헌' },
      { k: '현재 축력', f: 'N = M / d (중앙을 잘라 모멘트 평형)', v: n0(N) + ' kN (위 압축, 아래 인장)', ref: BK(8) },
      { k: '필요한 단면적', f: 'A = N / (φ·Fy)', v: n0(A / 100) + ' cm²', ref: '강도설계(SM355)' }
    ];
    return { L, B, d, wu, Mu, N, A, h: d, steps: st, ratio: sys.beam, kind: 'simple', K: BEAM.simple, wD, wL, ws: wD + wL, Vu: wu * L / 2 };
  }

  // ───────── 교재 9장: 기둥 ─────────
  function column(sys, ld, o) {
    // o: { trib, n, beamSelfKpa, fck, lu, braced, colSize }
    const st = [], n = Math.max(1, o.n), AI = 4 * o.trib * n, red = liveRed(ld, AI, n >= 2);
    const Dk = ld.D0 + o.beamSelfKpa + ld.vert, Lk = ld.L * red.C;
    const Pu = n * o.trib * (1.2 * Dk + 1.6 * Lk), Ps = n * o.trib * (Dk + Lk);
    st.push({ k: '부담 면적', f: '기둥 하나가 받치는 바닥', v: n0(o.trib) + ' ㎡ × ' + n + '개 층', ref: BK(5) });
    st.push({ k: '층당 하중', f: 'D = 바닥 ' + r1(ld.D0) + ' + 보 ' + r1(o.beamSelfKpa) + ' + 기둥·벽 ' + r1(ld.vert) + ' / L = ' + r1(ld.L) + ' × 저감 ' + r2(red.C), v: 'D ' + r1(Dk) + ' · L ' + r1(Lk) + ' kN/㎡', ref: 'KDS 41 12 00 (' + red.why + ')' });
    st.push({ k: '축력', f: 'P = 층수 × 면적 × (1.2D + 1.6L)', v: 'Pu = ' + n0(Pu) + ' kN (사용하중 ' + n0(Ps) + ' kN)', ref: 'KDS 41 12 00' });
    const out = { Pu, Ps, Dk, Lk, red, steps: st, lu: o.lu, fck: o.fck };
    const k = 1.0, lk = k * o.lu;
    if (sys.mat === 'rc' || sys.mat === 'src') {
      const c = MT.conc, rs = sys.mat === 'src' ? 0.04 : 0;
      const sig = 0.80 * c.phiC * (0.85 * o.fck * (1 - c.rhoCol - rs) + c.fy * c.rhoCol + MT.steel.Fy * rs);
      const side = Math.max(0.4, up(Math.sqrt(Pu / (sig * 1000)), 0.05));
      const sec = rect(side * 1000, side * 1000), Ec = EcOf(o.fck);
      const lam = lk * 1000 / (0.3 * side * 1000), lim = o.braced ? LIM.colBraced : LIM.colSway;
      const Pcr = PI2 * 0.4 * Ec * sec.I / Math.pow(lk * 1000, 2) / 1000;
      st.push({ k: '필요한 단면', f: 'Pu ≤ 0.80φ[0.85fck(Ag − Ast) + fy·Ast]' + (rs ? ' + 내장 철골 4%(가정)' : ''), v: '콘크리트 ' + o.fck + ' MPa, 철근 2% → ' + n0(side * 1000) + ' × ' + n0(side * 1000) + ' mm', ref: '강도설계(φ 0.65)' });
      st.push({ k: '압축응력', f: 'σ = P / A (사용하중)', v: r1(Ps * 1000 / sec.A) + ' MPa', ref: BK(4) });
      st.push({ k: '세장비', f: 'λ = k·l / r, r = 0.3h, k = 1.0 (양 끝 힌지로 봄)', v: r1(lk) + ' m / ' + n0(0.3 * side * 1000) + ' mm = ' + r1(lam) + (lam <= lim ? ' ≤ ' : ' > ') + lim, ref: BK(9) + ' · 한계는 KDS 14 20 20' });
      st.push({ k: '좌굴하중', f: 'Pcr = π²EI / (k·l)², EI = 0.4·Ec·Ig', v: n0(Pcr) + ' kN = 축력의 ' + r1(Pcr / Pu) + '배', ref: BK(9) });
      Object.assign(out, { side, sec, lam, lim, Pcr, sig, slender: lam > lim, unit: '정사각 기둥 한 변', mat: 'rc' });
      if (o.colSize) { out.lamModel = lk * 1000 / (0.3 * o.colSize * 1000); }
    } else if (sys.mat === 'steel') {
      const s = MT.steel; let pick = null;
      for (let a = 300; a <= 1600; a += 50) {
        const b = box(a, Math.max(12, up(a / 20, 2))), lam = lk * 1000 / b.r, Fe = PI2 * s.E / (lam * lam);
        const Fcr = lam <= 4.71 * Math.sqrt(s.E / s.Fy) ? Math.pow(0.658, s.Fy / Fe) * s.Fy : 0.877 * Fe;
        if (s.phiC * Fcr * b.A / 1000 >= Pu) { pick = { b, lam, Fe, Fcr }; break; }
        pick = { b, lam, Fe, Fcr, over: true };
      }
      const b = pick.b, Pcr = PI2 * s.E * b.I / Math.pow(lk * 1000, 2) / 1000;
      st.push({ k: '단면 가정', f: '각형 강관, 두께 = 한 변의 1/20', v: b.name, ref: '가정' });
      st.push({ k: '세장비', f: 'λ = k·l / r, r = √(I/A), k = 1.0', v: r1(lk) + ' m / ' + n0(b.r) + ' mm = ' + r1(pick.lam) + ' ≤ ' + LIM.steelKLr, ref: BK(9) });
      st.push({ k: '좌굴응력', f: 'Fe = π²E / λ² (오일러)', v: n0(pick.Fe) + ' MPa → 설계 좌굴응력 Fcr = ' + n0(pick.Fcr) + ' MPa', ref: BK(9) + ' · 강구조 설계식' });
      st.push({ k: '압축강도', f: 'φ·Fcr·A ≥ Pu (φ 0.9)', v: n0(s.phiC * pick.Fcr * b.A / 1000) + ' kN ≥ ' + n0(Pu) + ' kN', ref: '강도설계(SM355)' });
      Object.assign(out, { side: b.a / 1000, sec: b, lam: pick.lam, lim: LIM.steelKLr, Pcr, slender: pick.lam > LIM.steelKLr, unit: '각형 강관 한 변', mat: 'steel', over: !!pick.over });
      if (o.colSize) out.lamModel = lk * 1000 / (0.39 * o.colSize * 1000);
    } else {
      const g = MT.glulam; let a = 0.2, sec, lam, fcr, f;
      for (let i = 0; i < 100; i++) { sec = rect(a * 1000, a * 1000); lam = lk * 1000 / sec.r; fcr = PI2 * g.Ea / (lam * lam); f = Ps * 1000 / sec.A; if (f <= g.Fc && fcr >= 2 * f) break; a += 0.02; }
      const Pcr = PI2 * g.Ea * sec.I / Math.pow(lk * 1000, 2) / 1000;
      st.push({ k: '압축응력', f: 'σ = P / A ≤ 허용 ' + g.Fc + ' MPa (사용하중)', v: n0(a * 1000) + ' × ' + n0(a * 1000) + ' → ' + r1(f) + ' MPa', ref: BK(4) + ' · KDS 41 50 10' });
      st.push({ k: '세장비', f: 'λ = k·l / r, r = h/√12', v: r1(lam), ref: BK(9) });
      st.push({ k: '좌굴응력', f: 'f_cr = π²E / λ² ≥ 2σ (안전율 2 가정)', v: r1(fcr) + ' MPa = 작용 응력의 ' + r1(fcr / f) + '배', ref: BK(9) });
      Object.assign(out, { side: a, sec, lam, lim: 50, Pcr, slender: false, unit: '집성재 기둥 한 변', mat: 'timber' });
      if (o.colSize) out.lamModel = lk * 1000 / (o.colSize * 1000 / Math.sqrt(12));
    }
    return out;
  }

  // ───────── 지진 (KDS 41 17 00) + 전도 (교재 1·9장) ─────────
  function interp(tab, S) { return S <= 0.1 ? tab[0] : S <= 0.2 ? tab[0] + (tab[1] - tab[0]) * (S - 0.1) / 0.1 : S <= 0.3 ? tab[1] + (tab[2] - tab[1]) * (S - 0.2) / 0.1 : tab[2]; }
  function catOf(v, lims, g) { return v >= lims[0] ? 'D' : v >= lims[1] ? (g === '특' ? 'D' : 'C') : v >= lims[2] ? (g === '특' ? 'C' : 'B') : 'A'; }
  function seismic(f, use, sys, soil, Wd, hasCore) {
    const sc = soil.sc || 'S4', S = EQ.S, Fa = interp(EQ.Fa[sc], S), Fv = interp(EQ.Fv[sc], S);
    const SDS = S * 2.5 * Fa * 2 / 3, SD1 = S * Fv * 2 / 3;
    const g = LW.importance(use.id, f); g.imp = g.g; g.g = { 특: '특', 1: 'Ⅰ', 2: 'Ⅱ' }[g.g];
    const c1 = catOf(SDS, [0.5, 0.33, 0.17], g.g), c2 = catOf(SD1, [0.2, 0.14, 0.07], g.g), cat = c1 > c2 ? c1 : c2;
    let ls = EQ.sys[sys.id] || EQ.sys.rcframe;
    if (ls.bare && !hasCore) ls = ls.bare;
    const H = Math.max(f.H, 3), Ta = ls.Ct * Math.pow(H, ls.x);
    const Cs = Math.max(0.01, Math.min(SDS / (ls.R / g.IE), SD1 / ((ls.R / g.IE) * Ta)));
    const V = Cs * Wd, Mot = V * H * 2 / 3, e = Mot / Math.max(Wd, 1), core = Math.max(f.W, 1) / 6;
    const st = [
      { k: '지진 조건', f: '지진구역 Ⅰ(Z = 0.11) 가정, S = 2Z, 지반 ' + sc + '(' + (EQ.scName[sc] || '') + ')', v: 'S = ' + S + ', Fa = ' + r2(Fa) + ', Fv = ' + r2(Fv), ref: 'KDS 41 17 00 · 지반 종류는 고른 기초 지반에 따라 자동' },
      { k: '설계 가속도', f: 'S_DS = S × 2.5 × Fa × 2/3, S_D1 = S × Fv × 2/3', v: 'S_DS = ' + r3(SDS) + ', S_D1 = ' + r3(SD1), ref: 'KDS 41 17 00' },
      { k: '내진설계범주', f: '내진등급 ' + g.g + ' (중요도계수 ' + g.IE + ')', v: '범주 ' + cat, ref: 'KDS 41 17 00 · 구조기준 규칙 별표 11(중요도 ' + g.imp + ')' },
      { k: '고유주기', f: 'Ta = Ct·hn^x (' + ls.Ct + ', ' + ls.x + ')', v: r2(Ta) + ' 초', ref: 'KDS 41 17 00' },
      { k: '지진응답계수', f: 'Cs = S_D1 / ((R/I_E)·T) ≤ S_DS / (R/I_E), R = ' + ls.R, v: 'Cs = ' + r3(Cs), ref: 'KDS 41 17 00' },
      { k: '밑면전단력', f: 'V = Cs × W (W: 지상층 고정하중 ' + n0(Wd / 1000) + ' MN)', v: n0(V) + ' kN', ref: 'KDS 41 17 00' },
      { k: '전도 모멘트', f: 'M = V × 2H/3 (역삼각형 분포 가정)', v: n0(Mot / 1000) + ' MN·m', ref: BK(1) },
      { k: '편심', f: 'e = M / W ≤ 폭/6 이면 기초에 들뜸이 없음(단면의 핵)', v: 'e = ' + r2(e) + ' m ' + (e <= core ? '≤' : '>') + ' ' + r2(core) + ' m', ref: BK(9) }
    ];
    return { sc, S, Fa, Fv, SDS, SD1, g, cat, ls, Ta, Cs, V, Mot, e, core, uplift: e > core, steps: st, hLimit: cat === 'D' && ls.hD ? ls.hD : 0 };
  }

  // ───────── 전체 계산 ─────────
  function calc(f, s, use, sys, soil, sp) {
    const fck = fckOf(f.nAbove), kind = kindOf(sys), m = { fck, kind, kindWhy: kindWhy(sys), mat: sys.mat };
    const hasBeam = !!sys.beam && sys.id !== 'truss';
    // 보의 부담 폭: 직교 방향 기둥 간격. 12 m를 넘는 대공간은 보·트러스 간격을 7.5 m로 가정
    const Bof = (L) => (sp.typ > 12 ? 7.5 : sp.typ);
    m.B = Bof(); m.Bassumed = sp.typ > 12;
    let slabT = Math.max(sys.slabMin, sys.slab ? sp.typ / sys.slab : sys.slabMin);
    let ld = loads(use, sys, slabT);
    if (sys.id === 'rcwall' || sys.id === 'flat') {
      m.slab = slab(sys, use, ld, sp.typ, fck); slabT = m.slab.h; ld = loads(use, sys, slabT);
      m.slabMax = sp.max > sp.typ * 1.05 ? slab(sys, use, ld, sp.max, fck) : null;
    }
    m.slabT = slabT; m.ld = ld;
    if (hasBeam) {
      m.beam = beam(sys, ld, fck, slabT, { L: sp.typ, B: m.B, kind });
      m.beamMax = sp.max > sp.typ * 1.05 ? beam(sys, ld, fck, slabT, { L: sp.max, B: m.B, kind }) : null;
    } else if (sys.id === 'truss') {
      m.truss = truss(sys, ld, sp.typ, m.B);
      m.trussMax = sp.max > sp.typ * 1.05 ? truss(sys, ld, sp.max, m.B) : null;
    }
    // 구조 춤: 한 몸인 RC·PC 보는 보 춤, 철골·목구조는 보 위에 바닥판, 보가 없으면 슬래브
    const rep = m.beam || m.truss;
    m.beamH = rep ? rep.h : 0;
    m.zone = !rep ? slabT + (sys.id === 'flat' ? 0.1 : 0) : (sys.mat === 'rc' ? Math.max(rep.h, slabT) : rep.h + slabT);
    m.beamSelfKpa = m.beam ? m.beam.self / m.B : m.truss ? 0.25 * sp.typ / 10 : 0;
    ld.Dall = ld.D0 + m.beamSelfKpa + ld.vert;
    // 기둥
    const hasCore = f.wallCount >= 4 && Math.min(f.wallRatioU || 0, f.wallRatioV || 0) > 0.002;
    m.hasCore = hasCore;
    const fhCol = Math.max(f.fhMax || 0, f.fhTyp || 3);
    m.col = sys.bearing ? null : column(sys, ld, { trib: sp.typ * m.B, n: f.nAbove, beamSelfKpa: m.beamSelfKpa, fck, lu: Math.max(2, fhCol - (rep ? rep.h : slabT)), braced: hasCore || f.mode === 'mass', colSize: f.colSize });
    // 캔틸레버
    if (f.cant > 0.6 && sys.id !== 'modular') {
      if (hasBeam || sys.id === 'truss') m.cant = beam(sys.id === 'truss' ? Object.assign({}, sys, { mat: 'steel' }) : sys, ld, fck, slabT, { L: f.cant, B: Math.min(m.B, 9), kind: 'cant' });
      else { const h = Math.max(slabT, up(f.cant / LIM.rcSlab.cant, 0.01)); m.cant = { slab: true, h, L: f.cant, Mu: (1.2 * (MT.conc.gamma * h + D.DEAD.fin) + 1.6 * ld.L) * f.cant * f.cant / 2, steps: [{ k: '휨모멘트', f: 'M = wL²/2 (폭 1 m)', v: r1((1.2 * (MT.conc.gamma * h + D.DEAD.fin) + 1.6 * ld.L) * f.cant * f.cant / 2) + ' kN·m', ref: BK(5) }, { k: '최소 두께', f: '캔틸레버 슬래브 L/' + LIM.rcSlab.cant, v: n0(f.cant / LIM.rcSlab.cant * 1000) + ' mm', ref: 'KDS 14 20 30' }] }; }
    }
    // 전이보: 끊긴 기둥의 축력을 두 칸짜리 보 중앙에 싣는다
    if (f.transfers > 0 && m.col && f.nAbove >= 2) {
      const nUp = f.nAbove - 1, r = liveRed(ld, 4 * sp.typ * m.B * nUp, nUp >= 2), A = sp.typ * m.B * nUp;
      const P = { u: A * (1.2 * ld.Dall + 1.6 * ld.L * r.C), s: A * (ld.Dall + ld.L * r.C), l: A * ld.L * r.C };
      m.transfer = beam(sys.mat === 'timber' ? Object.assign({}, sys, { mat: 'steel' }) : sys, ld, fck, slabT, { L: sp.typ * 2, B: m.B, kind, P, Ptxt: '위 ' + nUp + '개 층 기둥의 축력(부담 면적 ' + n0(sp.typ * m.B) + ' ㎡ × ' + nUp + ')' });
      m.transfer.nUp = nUp; m.transfer.steelInstead = sys.mat === 'timber';
    }
    // 건물 무게와 지진
    const rf = liveRed(ld, 1e6, f.nAbove >= 2);
    m.Wd = ld.Dall * f.gfaA; m.Wl = ld.L * rf.C * f.gfaA; m.rf = rf;
    m.eq = seismic(f, use, sys, soil, m.Wd, hasCore || sys.id !== 'rcframe');
    // 온도 신축: ΔL = α·ΔT·L (교재 4장)
    const al = sys.wet ? MT.conc.alpha : sys.mat === 'timber' ? 0.5e-5 : MT.steel.alpha;
    m.thermal = { alpha: al, dT: 30, dL: al * 30 * (f.L || 0) * 1000, stress: (sys.wet ? EcOf(fck) : MT.steel.E) * al * 30 };
    return m;
  }

  // ───────── 부재별 단면 계산표 ─────────
  // 대표 부재 하나가 아니라 스팬 묶음마다 보(슬래브·트러스), 층 구간마다 기둥·내력벽, 전단벽, 지하 외벽, 기초를 모두 계산한다.
  // row: { g 부재 종류, name, n 수량, need 필요한 단면, model 모델의 단면, st 판정, tag 계산|가정, steps, title, dup 다른 카드에서 이미 판정한 행 }
  const mmT = (v) => n0(v * 1000) + ' mm';
  function rcColSide(Pu, fck) {
    const c = MT.conc, sig = 0.80 * c.phiC * (0.85 * fck * (1 - c.rhoCol) + c.fy * c.rhoCol);
    return { side: Math.max(0.4, up(Math.sqrt(Pu / (sig * 1000)), 0.05)), sig };
  }
  // 뚫림(2방향) 전단 — KDS 14 20 22 4.11: Vc = vc·b0·d, vc = λ·ks·kbo·fte·cotψ·(cu/d)
  // ks = (300/d)^0.25 (0.75~1.1), kbo = 4/√(αs·b0/d) ≤ 1.25(내부 기둥 αs 1.0), fte = 0.2√fck, fcc = (2/3)fck,
  // cotψ = √(fte(fte + fcc))/fte, cu = d[25√(ρ/fck) − 300ρ/fck], ρ는 0.005(하한)로 둔다. Vc ≤ 0.58·fck·b0·cu
  // 위험단면은 슬래브가 기둥면에서 d/2, 기초판이 0.75d
  function punchCap(c, d, fck, footing) {
    const dm = d * 1000, per = c + (footing ? 1.5 : 1.0) * d, b0 = 4 * per * 1000, rho = 0.005;
    const ks = clamp(Math.pow(300 / dm, 0.25), 0.75, 1.1), kbo = Math.min(1.25, 4 / Math.sqrt(b0 / dm));
    const fte = 0.2 * Math.sqrt(fck), fcc = 2 / 3 * fck, cot = Math.sqrt(fte * (fte + fcc)) / fte, cu = dm * (25 * Math.sqrt(rho / fck) - 300 * rho / fck);
    const vc = ks * kbo * fte * cot * cu / dm;
    return { Vc: Math.min(vc * b0 * dm, 0.58 * fck * b0 * cu) / 1000, vc, per, ks, kbo };
  }
  function punchD(Pu, qu, c, fck, d0, footing) {
    let d = d0, r = null, Vu = 0;
    for (let i = 0; i < 600; i++) {
      r = punchCap(c, d, fck, footing); Vu = Math.max(0, Pu - qu * r.per * r.per);
      if (0.75 * r.Vc >= Vu) break;
      d += 0.01;
    }
    return { d, Vu, cap: 0.75 * r.Vc, vc: r.vc, ks: r.ks, kbo: r.kbo };
  }
  function schedule(f, use, sys, soil, sp, m, d) {
    const rows = [], ld = m.ld, fck = m.fck, kind = m.kind, B = m.B;
    const add = (r) => { rows.push(Object.assign({ n: '', model: '', st: 'info', tag: '계산', steps: [] }, r)); };
    const cmp = (model, need) => (model >= 0.85 * need ? 'ok' : model >= 0.6 * need ? 'warn' : 'bad');
    const fromModel = f.spanSrc === 'model' && f.spanGroups && f.spanGroups.length > 0;
    const hasBeam = !!sys.beam && sys.id !== 'truss';
    const modular = sys.id === 'modular';
    const trib = sp.typ * B;
    const ab = (f.floors || []).filter((x) => !x.below), useFl = ab.length === f.nAbove && f.nAbove > 0;
    const tiersA = (f.colTiers || []).filter((x) => !x.below), tiersB = (f.colTiers || []).filter((x) => x.below);
    const useM = tiersA.length === f.nAbove && f.spanSrc !== 'assume';
    const rep = m.beam || m.truss, repH = rep ? rep.h : m.slabT;
    const fhOf = (i) => (useFl ? ab[i].h : f.fhTyp || 3);
    const tierName = (a, b) => (a === b ? (a + 1) + '층' : (a + 1) + '~' + (b + 1) + '층');

    // 1) 스팬 묶음마다 보·트러스·슬래브
    let groups;
    if (fromModel) {
      // 3 m 미만은 기둥과 코어 벽 사이처럼 보를 따로 걸지 않는 짧은 간격이라 뺀다
      const big = f.spanGroups.filter((g) => g.L >= 3), src = big.length ? big : f.spanGroups;
      const top = src.slice().sort((a, b) => b.n - a.n).slice(0, 7), longest = src[0];
      if (top.indexOf(longest) < 0) top.push(longest);
      groups = top.sort((a, b) => b.L - a.L);
    } else groups = sp.max > sp.typ * 1.05 ? [{ L: sp.max, n: 0 }, { L: sp.typ, n: 0 }] : [{ L: sp.typ, n: 0 }];
    const nearBeam = (L) => { let best = null; for (const g of (f.beamGroups || [])) if (Math.abs(g.L - L) <= 0.8 && (!best || Math.abs(g.L - L) < Math.abs(best.L - L))) best = g; return best; };
    if (!modular) for (const g of groups) {
      const nTxt = g.n ? g.n + '곳' : '', dup = Math.abs(g.L - sp.typ) < 0.26;
      if (hasBeam) {
        const b = beam(sys, ld, fck, m.slabT, { L: g.L, B, kind });
        const bg = nearBeam(g.L); let model = '', st = 'info';
        if (bg) { const tot = b.mat === 'rc' ? bg.h + (f.slabT || 0) : bg.h; model = '춤 ' + mmT(tot) + (b.mat === 'rc' && f.slabT ? ' (슬래브 포함)' : ''); st = tot >= 0.75 * b.h ? 'ok' : 'warn'; }
        if (b.over && st !== 'warn') st = 'warn';
        add({ g: '보', name: '스팬 ' + r1(g.L) + ' m', n: nTxt, need: (b.mat === 'rc' ? '보 ' + b.sec.name + ' mm' : b.sec.name) + (b.over ? ' (기성 형강 범위 초과)' : ''), model, st, steps: b.steps, title: '스팬 ' + r1(g.L) + ' m, 부담 폭 ' + r1(B) + ' m인 보', dup });
      } else if (sys.id === 'truss') {
        const t = truss(sys, ld, g.L, B);
        add({ g: '트러스', name: '스팬 ' + r1(g.L) + ' m', n: nTxt, need: '춤 ' + r2(t.d) + ' m · 현재 ' + n0(t.A / 100) + ' cm²', steps: t.steps, title: '스팬 ' + r1(g.L) + ' m, 간격 ' + r1(B) + ' m인 트러스', dup });
      } else {
        const s = slab(sys, use, ld, g.L, fck); let model = '', st = 'info';
        if (f.slabT) { model = mmT(f.slabT); st = f.slabT >= 0.85 * s.h ? 'ok' : 'warn'; }
        add({ g: '슬래브', name: '스팬 ' + r1(g.L) + ' m', n: nTxt, need: '두께 ' + mmT(s.h), model, st, steps: s.steps, title: '스팬 ' + r1(g.L) + ' m인 슬래브(폭 1 m)', dup });
      }
    }
    if (hasBeam || sys.id === 'truss') {
      let model = '', st = 'info';
      if (f.slabT) { model = mmT(f.slabT); st = f.slabT >= 0.8 * m.slabT ? 'ok' : 'warn'; }
      add({ g: '슬래브', name: sys.mat === 'timber' ? '바닥판(CLT)' : '바닥 슬래브', need: '두께 ' + mmT(m.slabT), model, st, tag: '가정',
        steps: [{ k: '두께', f: sys.slab ? '스팬 ÷ ' + sys.slab + ', 최소 ' + mmT(sys.slabMin) : '이 형식의 통상 두께', v: mmT(m.slabT), ref: '문헌·가정' }], title: '보 위에 얹는 바닥판의 두께' });
    }

    // 2) 기둥: 층마다 계산해 같은 단면이 이어지는 층끼리 묶는다
    let c1 = null, lowSide = 0, PuLow = 0, PsLow = 0;
    if (!sys.bearing && !modular && m.col) {
      const list = [];
      for (let i = 0; i < f.nAbove; i++) {
        const c = column(sys, ld, { trib, n: f.nAbove - i, beamSelfKpa: m.beamSelfKpa, fck, lu: Math.max(2, fhOf(i) - repH), braced: m.hasCore || f.mode === 'mass' });
        list.push({ c, key: c.mat === 'steel' ? c.sec.name : n0(c.side * 1000), size: useM ? tiersA[i].size : null, cnt: useM ? tiersA[i].n : 0 });
      }
      c1 = list.length ? list[0].c : m.col;
      const secTxt = (c) => (c.mat === 'steel' ? c.sec.name : n0(c.side * 1000) + ' × ' + n0(c.side * 1000) + ' mm');
      const judge = (c, size) => (c.mat === 'steel' ? (size < 0.6 * c.side ? 'warn' : 'ok') : cmp(size, c.side));
      let a = 0;
      while (a < list.length) {
        let b = a; while (b + 1 < list.length && list[b + 1].key === list[a].key) b++;
        const c = list[a].c, part = list.slice(a, b + 1), sizes = part.map((x) => x.size).filter((x) => x), cnt = Math.max.apply(null, part.map((x) => x.cnt));
        let model = '', st = 'info';
        if (sizes.length) { const ms = Math.min.apply(null, sizes); model = '폭 ' + mmT(ms); st = judge(c, ms); }
        add({ g: '기둥', name: tierName(a, b) + ' 내부 기둥', n: cnt ? '층당 ' + cnt + '개' : '', need: secTxt(c), model, st, steps: c.steps, title: (a + 1) + '층 내부 기둥(위로 ' + (f.nAbove - a) + '개 층을 받침)', dup: a === 0 });
        a = b + 1;
      }
      for (const pos of [['외곽', 0.5], ['모서리', 0.25]]) {
        const c = column(sys, ld, { trib: trib * pos[1], n: f.nAbove, beamSelfKpa: m.beamSelfKpa, fck, lu: Math.max(2, fhOf(0) - repH), braced: m.hasCore || f.mode === 'mass' });
        add({ g: '기둥', name: '1층 ' + pos[0] + ' 기둥', need: secTxt(c), tag: '가정', steps: c.steps, title: '부담 면적을 내부 기둥의 ' + (pos[1] * 100) + '%로 본 ' + pos[0] + ' 기둥(외벽 무게는 넣지 않음)' });
      }
      lowSide = c1.side; PuLow = c1.Pu; PsLow = c1.Ps;
      if (f.nBelow > 0) {
        PuLow = c1.Pu + f.nBelow * trib * (1.2 * 12 + 1.6 * 4); PsLow = c1.Ps + f.nBelow * trib * 16;
        const r = rcColSide(PuLow, fck); lowSide = r.side;
        const low = tiersB.length === f.nBelow && useM ? tiersB.map((x) => x.size).filter((x) => x) : [];
        let model = '', st = 'info';
        if (low.length) { const ms = Math.min.apply(null, low); model = '폭 ' + mmT(ms); st = cmp(ms, r.side); }
        add({ g: '기둥', name: '지하 ' + f.nBelow + '층 기둥', need: n0(r.side * 1000) + ' × ' + n0(r.side * 1000) + ' mm', model, st, tag: '가정', title: '가장 아래 지하층의 철근콘크리트 기둥', steps: [
          { k: '축력', f: '1층 기둥 축력 ' + n0(c1.Pu) + ' kN + 지하 ' + f.nBelow + '개 층 × ' + n0(trib) + ' ㎡ × (1.2 × 12 + 1.6 × 4)', v: 'Pu = ' + n0(PuLow) + ' kN', ref: '가정(지하층 고정 12 · 활 4 kN/㎡)' },
          { k: '필요한 단면', f: 'Pu ≤ 0.80φ[0.85fck(Ag − Ast) + fy·Ast]', v: '콘크리트 ' + fck + ' MPa, 철근 2% → ' + n0(r.side * 1000) + ' × ' + n0(r.side * 1000) + ' mm', ref: '강도설계(φ 0.65) · 철근비는 가정' }] });
      }
    }

    // 3) 내력벽(벽식): 층 구간마다 두께 — KDS 14 20 72 실용설계법
    let wallLow = null;
    if (sys.bearing && !modular) {
      const s = sp.typ, list = [];
      for (let i = 0; i < f.nAbove; i++) {
        const n = f.nAbove - i, wu = n * s * (1.2 * (ld.D0 + ld.vert) + 1.6 * ld.L), ws = n * s * (ld.D0 + ld.vert + ld.L), lc = Math.max(2, fhOf(i) - m.slabT);
        let h = 0.15;
        for (let k = 0; k < 200; k++) { const cap = 0.55 * MT.conc.phiC * fck * h * 1000 * (1 - Math.pow(lc / (32 * h), 2)); if (cap >= wu) break; h += 0.01; }
        const hMin = Math.max(0.2, up(lc / 25, 0.01)); h = Math.max(up(h, 0.01), hMin);
        list.push({ n, wu, ws, lc, h, key: n0(h * 1000) });
      }
      let a = 0;
      while (a < list.length) {
        let b = a; while (b + 1 < list.length && list[b + 1].key === list[a].key) b++;
        const w = list[a]; let model = '', st = 'info';
        if (a === 0 && f.wallThk) { model = '두께 ' + mmT(f.wallThk); st = cmp(f.wallThk, w.h); }
        add({ g: '내력벽', name: tierName(a, b) + ' 내력벽', need: '두께 ' + mmT(w.h), model, st, title: (a + 1) + '층 내력벽(위로 ' + w.n + '개 층을 받침, 벽 간격 ' + r1(s) + ' m)', steps: [
          { k: '벽이 받는 하중', f: 'w = 층수 × 벽 간격 × (1.2D + 1.6L), D = ' + r1(ld.D0 + ld.vert) + ' · L = ' + r1(ld.L) + ' kN/㎡', v: n0(w.wu) + ' kN/m', ref: 'KDS 41 12 00 · 활하중 저감은 넣지 않음' },
          { k: '필요한 두께', f: 'φPn = 0.55φ·fck·Ag·[1 − (k·lc / 32h)²], φ 0.65, k 1.0, lc ' + r2(w.lc) + ' m', v: mmT(w.h), ref: 'KDS 14 20 72 실용설계법(k는 회전이 구속되지 않은 경우의 1.0)' },
          { k: '최소 두께', f: 'lc/25 이상, 시공성과 차음을 고려해 200 mm 이상', v: mmT(Math.max(0.2, up(w.lc / 25, 0.01))), ref: '기준 · 200 mm는 가정' }] });
        a = b + 1;
      }
      wallLow = list[0] || null;
    }

    // 4) 전단벽·코어: 지진 밑면전단력을 벽 단면이 받는다고 보고 평균 전단응력을 본다
    if (m.eq && f.fpA > 0 && (f.wallRatioU > 0 || f.wallRatioV > 0) && !modular) {
      const V = m.eq.V, vc = 0.75 * Math.sqrt(fck) / 6, lo = Math.min(f.wallRatioU || 0, f.wallRatioV || 0), Aw = lo * f.fpA, needA = V / (vc * 1000);
      if (Aw > 0.05) {
        const v = V / (Aw * 1000); let st = v <= vc ? 'ok' : v <= 3 * vc ? 'warn' : 'bad';
        if (!sys.bearing && st === 'bad') st = 'warn';
        add({ g: '전단벽', name: '코어·전단벽(벽이 적은 방향)', need: '벽 단면적 ' + r1(needA) + ' ㎡ 이상', model: r1(Aw) + ' ㎡', st, tag: '가정', title: '지진 밑면전단력을 한 방향의 벽이 모두 받는다고 본 평균 전단응력', steps: [
          { k: '밑면전단력', f: '지진 하중 계산의 V', v: n0(V) + ' kN', ref: 'KDS 41 17 00' },
          { k: '벽 단면적', f: '1층에서 한 방향으로 놓인 벽의 길이 × 두께(적은 쪽)', v: r1(Aw) + ' ㎡', ref: '모델' },
          { k: '평균 전단응력', f: 'v = V / Aw', v: r2(v) + ' MPa', ref: BK(4) },
          { k: '콘크리트 전단강도', f: 'φ·√fck / 6 (φ 0.75, 전단철근 제외)', v: r2(vc) + ' MPa ' + (v <= vc ? '≥ v' : '< v — 전단철근이나 벽 추가 필요'), ref: 'KDS 14 20 22 4.2의 1방향 전단 간략식(벽체 전용 식보다 작게 봄) · 벽이 전단력을 모두 받는다는 것은 가정' }] });
      } else add({ g: '전단벽', name: '코어·전단벽', need: '벽 단면적 ' + r1(needA) + ' ㎡ 이상(한 방향)', model: '한 방향에 벽 없음', st: sys.bearing ? 'warn' : 'info', tag: '가정', title: '한 방향에 벽이 없어 그 방향의 횡력은 골조가 받습니다', steps: [{ k: '밑면전단력', f: '지진 하중 계산의 V', v: n0(V) + ' kN', ref: 'KDS 41 17 00' }] });
    }

    // 5) 지하 외벽: 층 사이를 세로로 걸친 1 m 폭 슬래브로 보고 토압을 싣는다
    if (f.nBelow > 0 && f.depth > 0) {
      const hB = f.depth / f.nBelow, K0 = 0.5, gam = 18, q = 10, pTop = K0 * (gam * (f.depth - hB) + q), pBot = K0 * (gam * f.depth + q), pAvg = (pTop + pBot) / 2;
      const Mu = 1.6 * pAvg * hB * hB / 8, Rn = RnOf(fck, 0.005), dd = Math.sqrt(Mu * 1e6 / (MT.conc.phiB * Rn * 1000)) / 1000, t = Math.max(0.3, up(dd + 0.06, 0.05));
      add({ g: '지하 외벽', name: '지하 ' + f.nBelow + '층 외벽', need: '두께 ' + mmT(t), tag: '가정', title: '가장 깊은 지하층의 외벽(층고 ' + r1(hB) + ' m, 깊이 ' + r1(f.depth) + ' m)', steps: [
        { k: '토압', f: 'p = K0 × (γ·z + q), K0 0.5 · γ 18 kN/㎥ · 지표 하중 q 10 kN/㎡', v: '위 ' + r1(pTop) + ' ~ 아래 ' + r1(pBot) + ' kN/㎡', ref: '가정(정지토압, 지하수압 제외)' },
        { k: '휨모멘트', f: 'M = 1.6 × 평균 토압 × h² / 8 (위아래 슬래브에 걸친 단순보, 폭 1 m)', v: r1(Mu) + ' kN·m', ref: BK(5) + ' · KDS 41 12 00' },
        { k: '필요한 두께', f: 'd = √(M / (φ·Rn·b)), 철근비 0.5% 가정, 흙에 닿는 면 피복 60 mm', v: n0(dd * 1000) + ' + 60 → ' + mmT(t), ref: '강도설계 · 기준의 지하 외벽 최소 두께는 200 mm, 방수와 시공을 고려해 300 mm 이상으로 봄(가정)' }] });
    }

    // 6) 기초
    if (d) {
      const qa = soil.qa;
      if (d.foundType === 'pile') {
        const per = c1 ? Math.max(1, Math.ceil(PsLow / D.UNIT.pileCap)) : 0;
        add({ g: '기초', name: '말뚝 기초', need: (per ? '기둥마다 ' + per + '본 · ' : '') + '전체 약 ' + n0(d.piles) + '본', tag: '가정', title: '말뚝 수', steps: [
          { k: '건물 무게', f: '고정하중 + 저감한 활하중 + 지하층', v: n0(d.W / 1000) + ' MN', ref: 'KDS 41 12 00' },
          { k: '말뚝 수', f: '무게 ÷ 말뚝 1본의 허용 지지력 ' + n0(D.UNIT.pileCap) + ' kN', v: n0(d.piles) + '본' + (per ? ' (내부 기둥 축력 ' + n0(PsLow) + ' kN → ' + per + '본)' : ''), ref: '가정(말뚝 지지력은 지반 조사로 정함)' }] });
      } else if (c1) {
        const col = lowSide + (c1.mat === 'steel' && f.nBelow <= 0 ? 0.3 : 0);
        if (d.foundType === 'spread') {
          const Bf = up(Math.sqrt(PsLow * 1.1 / qa), 0.1), qu = PuLow / (Bf * Bf), p = punchD(PuLow, qu, col, fck, 0.25, true), t = Math.max(0.4, up(p.d + 0.1, 0.05));
          add({ g: '기초', name: '독립기초(내부 기둥)', need: r1(Bf) + ' × ' + r1(Bf) + ' m · 두께 ' + mmT(t), title: '내부 기둥 아래 독립기초', steps: [
            { k: '기초 크기', f: 'A = 1.1 × P / 허용 지내력 (P는 사용하중, 10%는 기초 자중)', v: n0(PsLow) + ' kN × 1.1 ÷ ' + n0(qa) + ' kN/㎡ → ' + r1(Bf) + ' × ' + r1(Bf) + ' m', ref: BK(4) + (soil.prov ? ' · 지내력은 가정' : ' · 구조기준 규칙 별표 8') },
            { k: '뚫림 전단', f: 'Vc = vc·b0·d, vc = ks·kbo·fte·cotψ·(cu/d), Vu = Pu − qu × 위험단면 안 면적 ≤ φVc (φ 0.75)', v: 'd = ' + mmT(p.d) + ' (Vu ' + n0(p.Vu) + ' ≤ ' + n0(p.cap) + ' kN, vc ' + r2(p.vc) + ' MPa)', ref: 'KDS 14 20 22 4.11 · 위험단면은 기둥면에서 0.75d, 철근비 0.5% 가정' },
            { k: '두께', f: 'd + 피복·철근 100 mm, 최소 400 mm', v: mmT(t), ref: '강도설계' }] });
        } else {
          const qu = PuLow / Math.max(trib, 1), p = punchD(PuLow, qu, col, fck, 0.4, true), t = Math.max(0.6, up(p.d + 0.1, 0.05));
          add({ g: '기초', name: '매트 기초', need: '두께 ' + mmT(t), title: '내부 기둥 둘레의 뚫림 전단으로 본 매트 두께', steps: [
            { k: '기둥 축력', f: '가장 아래층 내부 기둥', v: 'Pu = ' + n0(PuLow) + ' kN', ref: 'KDS 41 12 00' },
            { k: '뚫림 전단', f: 'Vc = vc·b0·d, vc = ks·kbo·fte·cotψ·(cu/d), Vu = Pu − qu × 위험단면 안 면적 ≤ φVc (φ 0.75)' + ', qu = Pu ÷ 부담 면적', v: 'd = ' + mmT(p.d) + ' (Vu ' + n0(p.Vu) + ' ≤ ' + n0(p.cap) + ' kN, vc ' + r2(p.vc) + ' MPa)', ref: 'KDS 14 20 22 4.11 · 위험단면은 기둥면에서 0.75d, 철근비 0.5% 가정' },
            { k: '두께', f: 'd + 피복·철근 100 mm, 최소 600 mm', v: mmT(t) + ' (공사비 계산에 쓴 경험칙 값은 ' + mmT(d.matT) + ')', ref: '강도설계' }] });
        }
      } else if (wallLow && d.foundType === 'spread') {
        const w = up(Math.max(0.6, wallLow.ws * 1.1 / qa), 0.1);
        add({ g: '기초', name: '줄기초(내력벽 아래)', need: '폭 ' + r1(w) + ' m', title: '1층 내력벽 아래 줄기초', steps: [
          { k: '벽이 전하는 하중', f: '층수 × 벽 간격 × (D + L), 사용하중', v: n0(wallLow.ws) + ' kN/m', ref: 'KDS 41 12 00' },
          { k: '기초 폭', f: '1.1 × w ÷ 허용 지내력 ' + n0(qa) + ' kN/㎡, 최소 0.6 m', v: r1(w) + ' m', ref: BK(4) }] });
      } else add({ g: '기초', name: '매트 기초', need: '두께 약 ' + mmT(d.matT), tag: '가정', title: '층수로 어림한 매트 두께', steps: [{ k: '두께', f: '0.6 + 0.035 × 층수(지상 + 지하), 0.6~3.2 m', v: mmT(d.matT), ref: '가정(경험칙)' }] });
    }

    // 7) 캔틸레버·전이보는 각자의 카드에서 판정한다
    if (m.cant) add({ g: '캔틸레버', name: '내민 길이 ' + r1(m.cant.L || f.cant) + ' m', need: m.cant.slab ? '슬래브 두께 ' + mmT(m.cant.h) : (m.cant.mat === 'rc' ? '보 ' + m.cant.sec.name + ' mm' : m.cant.sec.name), steps: m.cant.steps, title: '캔틸레버', dup: true });
    if (m.transfer) add({ g: '전이보', name: '스팬 ' + r1(m.transfer.L) + ' m', n: f.transfers + '곳', need: m.transfer.mat === 'rc' ? '보 ' + m.transfer.sec.name + ' mm' : m.transfer.sec.name, steps: m.transfer.steps, title: '끊긴 기둥을 받는 전이보', dup: true });

    const judged = rows.filter((r) => r.model && !r.dup && r.st !== 'info');
    return { rows, judged: judged.length, bad: judged.filter((r) => r.st === 'bad').length, warn: judged.filter((r) => r.st === 'warn').length, fromModel: !!fromModel };
  }

  const api = { schedule, calc, beam, column, loads, liveRed, seismic, slab, truss, rect, hsec, box, deflW, deflP, BEAM, EcOf, RnOf, fckOf, kindOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BimMech = api;
})(typeof self !== 'undefined' ? self : this);
