/* analysis.js — 계획안 요약값(facts)과 조건(settings)으로 구조·시공·공정·공사비·절감·위험을 계산한다.
   모든 식은 기획·계획설계 단계의 경험식이다. 구조 계산서나 견적을 대신하지 않는다. */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const D = node ? require('./data.js') : root.BimData;
  const K = node ? require('./mech.js') : root.BimMech;
  const LW = node ? require('./law.js') : root.BimLaw;
  const ST = node ? require('./site.js') : root.BimSite;
  const OD = node ? require('./orddata.js') : root.BimOrdData;
  const WX = node ? require('./wxdata.js') : root.BimWx;
  const MT = node ? require('./methods.js') : root.BimMethods;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const byId = (list, id) => list.find((x) => x.id === id) || list[0];
  const r1 = (x) => (Math.round(x * 10) / 10).toFixed(1);
  const r2 = (x) => (Math.round(x * 100) / 100).toFixed(2);
  const int = (x) => Math.round(x).toLocaleString('ko-KR');
  const mm = (x) => int(x * 1000) + ' mm';
  // 받침에 맞춰 조사를 고른다: J('철골','로') → '철골로', J('라멘','로') → '라멘으로'
  function J(word, kind) {
    const ch = String(word).trim().slice(-1).charCodeAt(0);
    let jong = -1;
    if (ch >= 0xac00 && ch <= 0xd7a3) jong = (ch - 0xac00) % 28;
    const has = jong > 0;
    const pairs = { '로': has && jong !== 8 ? '으로' : '로', '을': has ? '을' : '를', '은': has ? '은' : '는', '이': has ? '이' : '가', '과': has ? '과' : '와' };
    return word + pairs[kind];
  }
  const worst = (list) => (list.some((c) => c.status === 'bad') ? 'bad' : list.some((c) => c.status === 'warn') ? 'warn' : 'ok');

  const DEFAULTS = {
    use: 'office', system: 'rcframe', envelope: 'metal', grade: 'std', site: 'city', soil: 'normal',
    adjacent: false, water: false, start: '2027-03',
    rFix: 6, rMon: 0.28, rOH: 11, rCont: 7, rEsc: 4, adj: 0, vat: false, fee: false, region: 'none',
    catMap: {}, ov: {}, methods: {}, law: Object.assign({}, LW.DEFAULTS, ST.DEFAULTS)
  };

  function ctx(f, s) {
    return {
      use: byId(D.USES, s.use), sys: byId(D.SYSTEMS, s.system), soil: byId(D.SOILS, s.soil),
      env: byId(D.ENVELOPES, s.envelope), grade: byId(D.GRADES, s.grade)
    };
  }
  function spanOf(f, sys) {
    const word = sys.id === 'modular' ? '모듈 폭' : sys.bearing ? '벽 간격' : '스팬';
    if (sys.bearing && f.wallSpan && f.spanSrc === 'model') return { typ: f.wallSpan, max: Math.max(f.wallSpan, Math.min(f.maxSpan, f.wallSpan * 1.6)), word };
    return { typ: f.typSpan, max: f.maxSpan, word };
  }
  // 용도와 구조 형식이 맞는지: ok 흔히 씀, info 드문 조합, warn 불리
  function fitOf(sys, use) {
    if (sys.only && sys.only.indexOf(use.id) < 0) return { level: 'warn', why: sys.onlyWhy };
    if (sys.avoid && sys.avoid[use.id]) return { level: 'warn', why: sys.avoid[use.id] };
    if (sys.only || (sys.fit && sys.fit.indexOf(use.id) >= 0)) return { level: 'ok' };
    return { level: 'info' };
  }

  // ───────────────────────── 파생값 ─────────────────────────
  function derive(f, s) {
    const { use, sys, soil } = ctx(f, s);
    const sp = spanOf(f, sys);
    const d = { sp };
    // 역학 계산(하중 → 단면력 → 응력·처짐 → 좌굴). 결과와 계산 과정은 d.m에 담는다.
    const m = K.calc(f, s, use, sys, soil, sp);
    d.m = m;
    // 층고 구성: 보 춤은 하중으로 계산한 값, beamRule은 경험칙(스팬 ÷ 비율)
    d.slabT = m.slabT;
    d.beamRule = sys.beam ? sp.typ / sys.beam : 0;
    d.beamD = m.beamH;
    d.structZone = m.zone;
    d.mep = sys.mepIn ? 0 : use.mep; d.ff = use.ff; d.ceilFin = 0.08;
    d.clear = f.fhTyp - d.structZone - d.mep - d.ff - d.ceilFin;
    d.clearMargin = d.clear - use.ceil;
    // 기둥
    d.trib = sp.typ * m.B;
    d.colSide = m.col ? m.col.side : 0;
    // 기초: 지상층 고정하중 + 저감한 활하중 + 지하층(층당 16 kN/㎡ 가정)
    d.W = m.Wd + m.Wl + 16 * f.gfaB;
    d.baseArea = f.nBelow > 0 ? Math.max(f.fpB, f.fpA) : f.fpA;
    d.matT = clamp(0.6 + 0.035 * (f.nAbove + f.nBelow), 0.6, 3.2);
    d.qGross = d.W / Math.max(d.baseArea, 1);
    // 지하를 판 만큼 덜어낸 흙 무게(약 18 kN/㎥의 80%)를 빼 순 접지압을 구한다
    d.relief = f.nBelow > 0 ? 18 * 0.8 * (f.depth + d.matT) : 0;
    d.q = Math.max(0.3 * d.qGross, d.qGross - d.relief);
    const qa = soil.qa;
    d.foundType = soil.soft || d.q > qa ? 'pile' : d.q > 0.6 * qa || f.nBelow > 0 ? 'mat' : 'spread';
    d.piles = d.foundType === 'pile' ? Math.ceil(d.W / D.UNIT.pileCap) : 0;
    d.sched = K.schedule(f, use, sys, soil, sp, m, d);
    // 굴착
    d.depth = f.nBelow > 0 ? f.depth + d.matT : 1.5;
    // 양중
    d.cranes = f.nAbove >= 4 || f.H >= 15 ? Math.max(1, Math.ceil(f.fpA / 2800)) : 0;
    // 공정 단계별 공법: 권장과 사용자가 고른 것
    d.plan = MT.plan({ f, s, d, sys, soil, use, siteArea: +((s.law || {}).siteArea) || 0 });
    const wl = d.plan.wall ? d.plan.wall.id : 'none';
    d.retaining = wl === 'slope' ? 'none' : wl;
    d.retainArea = d.retaining === 'none' ? 0 : f.perimB * d.depth * 1.3;
    d.topdown = !!(d.plan.support && d.plan.support.id === 'topdown' && wl === 'slurry');
    return d;
  }

  // ───────────────────────── 구조 ─────────────────────────
  function structure(f, s, d) {
    const { use, sys, soil } = ctx(f, s);
    const sp = d.sp;
    const out = [];
    const usable = (x) => fitOf(x, use).level !== 'warn';
    const altFor = (span, floors) => D.SYSTEMS.filter((x) => x.id !== sys.id && usable(x) && span <= x.ecoHi && span >= x.ecoLo * 0.8 && floors <= x.ecoFloors).map((x) => x.short);
    const B = sys.basis || {};
    const m = d.m, eq = m.eq;
    const long = m.beamMax || m.trussMax || m.slabMax;

    // 1 스팬
    {
      let status = 'ok', why, fix = '';
      const src = f.spanSrc === 'assume' ? ' (모델에 기둥·벽이 없어 용도의 통상값을 가정)' : f.spanSrc === 'beam' ? ' (보 길이에서 추정)' : '';
      if (sp.max > sys.maxSpan) {
        status = 'bad';
        const alt = altFor(sp.max, f.nAbove);
        if (sys.id === 'modular') {
          why = '모듈러는 공장에서 만든 상자를 도로로 실어 오므로 모듈 폭이 3~4 m 안팎으로 묶입니다. 지금 평면의 지지 간격 ' + r1(sp.max) + ' m는 모듈 하나로 만들 수 없습니다.';
          fix = '실 폭을 모듈 폭에 맞춰 다시 나누거나, 넓은 실이 있는 층만 ' + (alt.length ? alt.join('·') : 'RC 라멘') + ' 같은 일반 골조로 계획하세요.';
        } else {
          why = J(sys.short, '로') + ' 만들 수 있는 ' + sp.word + '은 대략 ' + sys.maxSpan + ' m까지입니다. 최대 ' + r1(sp.max) + ' m는 보 춤과 처짐이 감당하기 어려운 수준이라 구조 형식이나 기둥 배치를 바꿔야 합니다.';
          fix = '긴 구간에 기둥을 추가해 ' + sys.ecoHi + ' m 이내로 줄이거나, 그 구간만 ' + (alt.length ? alt.join('·') : '철골 트러스·포스트텐션 보') + '로 바꾸세요.';
        }
      } else if (sp.max > sys.ecoHi) {
        status = 'warn';
        why = sys.short + '의 경제적인 ' + sp.word + '은 ' + sys.ecoLo + '~' + sys.ecoHi + ' m입니다. ' + r1(sp.max) + ' m는 만들 수는 있지만 ' + (long ? '하중으로 계산한 ' + (sys.beam ? '보 춤' : '슬래브 두께') + '이 약 ' + mm(long.h) : '보 춤이 약 ' + mm(sp.max / (sys.beam || sys.slab))) + '로 커지고 골조비가 오릅니다.';
        fix = '층고 여유를 확인하고, 긴 구간만 포스트텐션 보나 철골 보를 쓰는 방법을 검토하세요.';
      } else if (sp.typ < sys.ecoLo * 0.7 && !sys.bearing) {
        status = 'info';
        why = '대표 ' + sp.word + ' ' + r1(sp.typ) + ' m는 ' + sys.short + '의 경제 범위(' + sys.ecoLo + '~' + sys.ecoHi + ' m)보다 촘촘합니다. 구조는 안전하지만 기둥이 많아 공간 활용과 골조비 모두 불리합니다.';
        fix = '기둥 간격을 ' + sys.ecoLo + ' m 이상으로 넓힐 수 있는지 평면을 다시 보세요.';
      } else {
        why = '대표 ' + r1(sp.typ) + ' m, 최대 ' + r1(sp.max) + ' m로 ' + sys.short + '의 경제 범위(' + sys.ecoLo + '~' + sys.ecoHi + ' m) 안에 있습니다.';
      }
      if (sp.max >= 20) why += ' 기둥 사이 거리가 20 m 이상이면 건축법 시행령의 특수구조 건축물에 해당해, 착공 전 구조 심의를 받고 건축구조기술사의 협력을 받아야 합니다.';
      out.push({ id: 'span', title: sp.word + '과 구조 형식', status, value: '대표 ' + r1(sp.typ) + ' m · 최대 ' + r1(sp.max) + ' m' + src, why, fix, basis: (B.span || '가정') + (sp.max >= 20 ? '·기준' : ''), calc: long ? long.steps : null, calcTitle: '최대 스팬 ' + r1(sp.max) + ' m 구간의 계산' });
    }
    // 2 층수
    {
      let status = 'ok', why, fix = '';
      if (f.nAbove > sys.maxFloors) {
        status = 'bad';
        why = J(sys.short, '로') + '는 통상 ' + sys.maxFloors + '층 정도가 한계입니다. 지상 ' + f.nAbove + '층은 기둥·벽 단면과 횡력 저항이 감당하기 어렵습니다.';
        fix = D.SYSTEMS.filter((x) => usable(x) && f.nAbove <= x.ecoFloors).map((x) => x.short).join('·') + ' 가운데 하나로 바꾸는 것을 검토하세요.';
      } else if (f.nAbove > sys.ecoFloors) {
        status = 'warn';
        why = J(sys.short, '이') + ' 경제적인 높이는 ' + sys.ecoFloors + '층 정도까지입니다. ' + f.nAbove + '층은 가능하지만 하부층 기둥이 커지고 코어·전단벽 보강이 필요합니다.';
        fix = '코어 벽을 충분히 확보하고, 하부층은 고강도 콘크리트나 합성 기둥을 고려하세요.';
      } else why = '지상 ' + f.nAbove + '층, 높이 ' + r1(f.H) + ' m는 ' + J(sys.short, '로') + ' 무리 없는 규모입니다(경제 범위 ' + sys.ecoFloors + '층 이하).';
      // 법·기준과 국내 실적에 따른 높이 조건
      const up = (lv) => { if (status === 'ok' || status === 'info') status = lv; };
      if (eq.ls.hD && f.H > eq.ls.hD) {
        const cond = '지진구역 Ⅰ, 지반 ' + eq.sc + ', 내진등급 ' + eq.g.g;
        if (eq.cat === 'D') {
          up('warn');
          why += ' 건축물 내진설계기준(KDS 41 17 00)은 내진설계범주 D에서 ' + eq.ls.n.replace(/^.*— /, '').replace(/\(.*\)/, '') + '의 높이를 ' + eq.ls.hD + ' m로 제한합니다. 높이 ' + r1(f.H) + ' m인 이 계획안은 ' + (sys.kds && sys.kds.fix && !m.hasCore ? sys.kds.fix : '코어를 특수전단벽으로 설계') + '해야 합니다. ' + cond + '로 계산하면 범주 D입니다.';
        } else why += ' ' + cond + '로 계산하면 내진설계범주 ' + eq.cat + '여서, 범주 D에 적용되는 높이 제한(' + eq.ls.hD + ' m)은 받지 않습니다.';
      }
      if (sys.id === 'modular' && f.nAbove >= 13) { up('warn'); why += ' 13층 이상은 주요 구조부에 3시간 내화 성능이 필요하고, 국내에서 지어진 모듈러 건물은 13층이 가장 높습니다.'; fix = '12층 이하로 계획하거나, 내화 인증을 받은 모듈 시스템을 전제로 하세요.'; }
      if (sys.id === 'timber' && f.nAbove > 7) { up('warn'); why += ' 국내에서 지어진 가장 높은 목조 건물은 7층(약 28 m)입니다. 2020년에 목조 높이 제한은 완화됐지만 내화와 접합부 인증 부담이 큽니다.'; fix = '상부만 목구조로 하고 저층부와 코어는 철근콘크리트로 하는 혼합 구조를 검토하세요.'; }
      out.push({ id: 'floors', title: '층수·높이와 구조 형식', status, value: '지상 ' + f.nAbove + '층 · ' + r1(f.H) + ' m', why, fix, basis: (B.floors || '가정') + '·기준(내진설계범주 계산)' });
    }
    // 3 층고 구성
    {
      const need = d.structZone + d.mep + d.ff + d.ceilFin;
      let status = 'ok', why, fix = '';
      const parts = '구조 ' + mm(d.structZone) + (sys.mepIn ? '(설비는 트러스 춤 안을 지남)' : ' + 설비 ' + mm(d.mep)) + ' + 바닥·천장 마감 ' + mm(d.ff + d.ceilFin);
      if (d.clearMargin < -0.15) {
        status = 'bad';
        why = '층고 ' + r2(f.fhTyp) + ' m에서 ' + parts + '을 빼면 천장고가 ' + r2(d.clear) + ' m밖에 남지 않습니다. ' + use.name + '에 필요한 ' + r2(use.ceil) + ' m에 ' + mm(-d.clearMargin) + ' 모자랍니다.';
        fix = '층고를 ' + r2(use.ceil + need) + ' m 이상으로 올리거나, 스팬을 줄여 보 춤을 낮추세요. 보에 설비 관통 슬리브를 두거나 무량판·역보를 쓰면 설비 공간을 줄일 수 있습니다.';
      } else if (d.clearMargin < 0.1) {
        status = 'warn';
        why = '천장고가 ' + r2(d.clear) + ' m로 필요한 ' + r2(use.ceil) + ' m에 거의 딱 맞습니다. 덕트가 겹치는 곳에서는 천장이 내려올 수 있습니다.';
        fix = '층고를 100~200 mm 더 확보하거나 설비 주 경로를 복도 쪽으로 모으세요.';
      } else why = '층고 ' + r2(f.fhTyp) + ' m에서 ' + parts + '을 빼고 천장고 ' + r2(d.clear) + ' m가 남습니다. 필요한 ' + r2(use.ceil) + ' m보다 ' + mm(d.clearMargin) + ' 여유가 있습니다.';
      let model = '';
      if (f.beamDepth && sys.beam) {
        const total = f.beamDepth + (f.slabT || 0);
        const needTot = sys.mat === 'rc' ? d.beamD : d.beamD + d.slabT;
        model = ' 모델의 보는 슬래브 포함 약 ' + mm(total) + '인데, 이 스팬과 하중에 필요한 춤(슬래브 포함)은 약 ' + mm(needTot) + '입니다.';
        if (total < 0.75 * needTot && status === 'ok') { status = 'warn'; fix = '모델의 보가 얕게 그려져 있습니다. 보와 슬래브를 합쳐 ' + mm(needTot) + ' 정도가 되도록 키워 단면도를 다시 확인하세요.'; }
      }
      const rep0 = m.beam || m.truss || m.slab;
      let how = '';
      if (m.beam) how = ' 보 춤은 하중에서 계산한 값입니다(' + (m.beam.mat === 'rc' ? '보 ' + m.beam.sec.name + ' mm' : m.beam.sec.name) + ', 스팬의 1/' + r1(m.beam.ratio) + '). 스팬만으로 어림한 경험칙 L/' + sys.beam + '은 ' + mm(d.beamRule) + '입니다.' + (m.beam.h > 1.25 * d.beamRule ? ' 한 칸 전체의 하중을 받는 큰보로 계산해서 경험칙보다 깊게 나왔습니다.' : '');
      else if (m.slab && sys.id !== 'modular') how = ' 슬래브 두께는 최소 두께 기준과 하중으로 계산한 값입니다.';
      out.push({
        calc: rep0 ? rep0.steps : null, calcTitle: m.beam ? '대표 보(스팬 ' + r1(sp.typ) + ' m)의 계산 — ' + m.kindWhy : m.truss ? '대표 트러스의 계산' : '슬래브의 계산',
        id: 'height', title: '층고 구성과 천장고', status, value: '천장고 ' + r2(d.clear) + ' m (필요 ' + r2(use.ceil) + ' m)', why: why + how + model, fix,
        section: [
          { k: '바닥 마감', v: d.ff }, { k: '천장고', v: Math.max(0, d.clear), main: true }, { k: '천장 마감', v: d.ceilFin },
          { k: '설비 공간', v: d.mep }, { k: sys.id === 'truss' ? '트러스·바닥판' : sys.id === 'modular' ? '모듈 바닥·천장 구조' : sys.beam ? '보·슬래브' : '슬래브', v: d.structZone }
        ].filter((x) => x.v > 0 || x.main),
        basis: (rep0 ? '교재·기준(하중 계산)' : (B.depth || '가정')) + '·가정(용도별 천장고·설비 공간)'
      });
    }
    // 4 기둥
    {
      let status = 'info', why, fix = '', value;
      const c = m.col;
      if (sys.id === 'modular') {
        value = '모듈 골조가 하중을 받음';
        why = '모듈러는 상자마다 네 모서리 기둥과 벽 골조가 하중을 받아 아래 모듈로 전달합니다. 모듈이 위아래로 같은 자리에 쌓여야 하고, 횡력은 따로 둔 코어나 가새 골조가 받습니다.';
        status = 'ok';
      } else if (sys.bearing) {
        const t = clamp(0.18 + 0.003 * f.nAbove, 0.2, 0.4);
        value = '내력벽 두께 약 ' + mm(t) + ' 필요';
        why = '벽식 구조는 기둥 대신 벽이 하중을 받습니다. ' + f.nAbove + '층 규모에서는 내력벽 두께가 약 ' + mm(t) + ' 필요하고, 벽이 위아래 층에서 같은 자리에 이어져야 합니다.';
        status = 'ok';
      } else {
        const matTxt = c.mat === 'rc' ? '콘크리트 ' + c.fck + ' MPa에 철근 2%' + (sys.mat === 'src' ? '와 내장 철골' : '') + '를 넣은 ' : c.mat === 'steel' ? '강재 SM355 ' : '구조용 집성재 ';
        value = c.unit + ' 약 ' + mm(c.side) + ' 필요';
        why = '기둥 하나가 받치는 바닥은 ' + r1(sp.typ) + ' × ' + r1(m.B) + ' m = ' + int(d.trib) + ' ㎡이고, ' + f.nAbove + '개 층의 고정하중과 활하중을 더하면 1층 기둥의 축력은 약 ' + int(c.Pu) + ' kN입니다. ' + matTxt + c.unit + ' ' + mm(c.side) + '가 필요합니다.';
        why += ' 층고가 가장 높은 층에서 기둥의 세장비는 ' + r1(c.lam) + '이고, 오일러 좌굴하중은 축력의 ' + r1(c.Pcr / c.Pu) + '배입니다.';
        if (f.colSize) {
          if (c.mat === 'steel') { status = 'ok'; why += ' 모델의 기둥 폭은 약 ' + mm(f.colSize) + '입니다.'; if (f.colSize < 0.6 * c.side) { status = 'warn'; fix = '기둥이 가늘게 그려져 있습니다. 평면에서 기둥 자리를 ' + mm(c.side) + ' 이상(내화 피복 포함)으로 잡으세요.'; } }
          else if (f.colSize >= 0.85 * c.side) { status = 'ok'; why += ' 모델의 기둥(' + mm(f.colSize) + ')은 이 기준을 만족합니다.'; }
          else if (f.colSize >= 0.6 * c.side) { status = 'warn'; why += ' 모델의 기둥(' + mm(f.colSize) + ')은 다소 작습니다.'; fix = '하부층 기둥을 ' + mm(c.side) + ' 정도로 키우거나 고강도 콘크리트·합성 기둥을 쓰세요.'; }
          else { status = 'bad'; why += ' 모델의 기둥(' + mm(f.colSize) + ')은 크게 모자랍니다.'; fix = '기둥 단면을 ' + mm(c.side) + ' 수준으로 키우거나 기둥 간격을 줄이세요. 주차·실 배치에 미치는 영향을 함께 확인하세요.'; }
        } else fix = '모델에 기둥이 없거나 분류되지 않았습니다. 평면에 이 크기의 기둥을 배치해 보세요.';
        // 세장비(교재 9장): 가늘고 긴 기둥은 재료가 버티기 전에 휜다
        const lamUse = f.colSize && c.lamModel ? Math.max(c.lam, c.lamModel) : c.lam;
        if (c.mat !== 'timber' && lamUse > c.lim) {
          if (status === 'ok' || status === 'info') status = 'warn';
          why += ' ' + (c.lamModel > c.lam && f.colSize ? '모델의 기둥으로는 세장비가 ' + r1(c.lamModel) + '로, ' : '세장비가 ') + (c.mat === 'rc' ? (m.hasCore ? '횡구속 골조' : '코어 벽이 없는 골조') + '의 단주 한계 ' + c.lim : '권장 한계 ' + c.lim) + '을 넘습니다. 가늘고 긴 기둥은 압축으로 부서지기 전에 옆으로 휘므로, 좌굴을 고려한 장주로 설계해야 합니다.';
          if (!fix) fix = '층고가 높은 층의 기둥을 ' + mm(c.lu / (0.3 * c.lim)) + ' 이상으로 키우거나, 중간 높이에 보를 걸어 기둥의 좌굴 길이를 줄이세요.';
        }
      }
      out.push({ id: 'column', title: '기둥·벽 단면', status, value, why, fix, basis: c ? '교재·기준(하중 계산)·가정(철근비·기둥 끝 조건)' : '가정', calc: c ? c.steps : null, calcTitle: '1층 기둥의 계산' });
    }
    // 4-2 부재별 단면: 대표 부재 밖의 보·기둥·벽·기초
    {
      const sc = d.sched, n = sc.rows.length;
      let status = sc.bad ? 'bad' : sc.warn ? 'warn' : sc.judged ? 'ok' : 'info', why, fix = '';
      why = '대표 부재만이 아니라 ' + (sc.fromModel ? '모델에서 찾은 스팬 묶음마다' : '대표 스팬과 최대 스팬에 대해') + ' 보·슬래브를, 층 구간마다 기둥(또는 내력벽)을, 그리고 전단벽·지하 외벽·기초를 모두 계산했습니다. 아래 "부재별 단면 계산표"에 ' + n + '종이 있습니다.';
      if (sc.judged) why += ' 이 가운데 모델에 그려진 부재와 견줄 수 있는 것은 ' + sc.judged + '종이고, ' + (sc.bad + sc.warn ? (sc.bad ? '크게 모자란 것이 ' + sc.bad + '종' : '') + (sc.bad && sc.warn ? ', ' : '') + (sc.warn ? '다소 모자란 것이 ' + sc.warn + '종' : '') + ' 있습니다.' : '모두 필요한 단면을 만족합니다.');
      else why += ' 모델에서 견줄 부재 치수를 찾지 못해 필요한 단면만 보여 줍니다.';
      if (sc.bad + sc.warn) fix = '계산표에서 "보완"이나 "재검토"가 붙은 부재를 필요한 단면만큼 키우세요. 위층으로 갈수록 기둥을 줄일 수 있는 구간도 표에서 볼 수 있습니다.';
      out.push({ id: 'members', title: '부재별 단면(대표 부재 밖)', status, value: '부재 ' + n + '종 계산' + (sc.judged ? ' · 모델과 견준 ' + sc.judged + '종 중 부족 ' + (sc.bad + sc.warn) + '종' : ''), why, fix, basis: '교재·기준(하중 계산)·가정(표에 "가정"을 붙인 행)' });
    }
    // 5 캔틸레버
    {
      let status = 'ok', why, fix = '';
      const c = f.cant;
      if (c <= 0.6) why = '눈에 띄는 내민 부분이 없습니다.';
      else if (c <= sys.cantOk) why = (f.cantFloor ? f.cantFloor + '에서 ' : '') + '최대 ' + r1(c) + ' m 내밀었습니다. ' + sys.short + '에서 보와 슬래브를 연장해 처리할 수 있는 범위(' + sys.cantOk + ' m 이하)입니다.';
      else if (c <= sys.cantMax) {
        status = 'warn';
        why = (f.cantFloor ? f.cantFloor + '에서 ' : '') + r1(c) + ' m를 내밀었습니다. 뿌리의 휨모멘트가 ' + (m.cant ? '약 ' + int(m.cant.Mu) + ' kN·m' + (m.cant.slab ? '(폭 1 m당)' : '') + '여서 ' + (m.cant.slab ? '슬래브 두께' : '보 춤') + '가 약 ' + mm(m.cant.h) : '커서 보 춤이 약 ' + mm(c / 5)) + ' 필요하고, 안쪽으로 내민 길이의 1.5~2배(' + r1(c * 1.5) + '~' + r1(c * 2) + ' m) 되는 뒷받침 스팬이 있어야 합니다. 처짐과 진동도 따로 검토해야 합니다.';
        fix = '내민 길이를 ' + sys.cantOk + ' m 이하로 줄이거나, 끝에 기둥·경사 기둥·인장재를 두세요. 유지한다면 그 구간은 철골이나 포스트텐션으로 계획하세요.';
      } else {
        status = 'bad';
        why = r1(c) + ' m 캔틸레버는 ' + sys.short + ' 보로는 감당하기 어렵습니다(한계 약 ' + sys.cantMax + ' m). 한 층 높이를 통째로 쓰는 트러스나 매다는 구조 같은 특수 구조가 필요합니다.';
        fix = '끝단 지지를 추가하거나, 상부 한두 개 층을 트러스 층으로 써서 매다는 방식을 검토하세요. 비용과 공기가 크게 늘어납니다.';
      }
      if (c >= 3) why += ' 외벽 중심선에서 3 m 이상 돌출한 보·차양이 있으면 건축법 시행령의 특수구조 건축물에 해당해 구조 심의 대상입니다.';
      if (m.cant && !m.cant.slab && m.cant.dl != null && c > 0.6) why += ' 끝의 활하중 처짐은 약 ' + r1(m.cant.dl) + ' mm입니다.';
      out.push({ id: 'cant', basis: m.cant ? '교재·기준(하중 계산)·문헌(한계 길이)' : '문헌·기준', calc: m.cant ? m.cant.steps : null, calcTitle: '내민 보(길이 ' + r1(c) + ' m)의 계산', title: '캔틸레버(내민 구조)', status, value: c > 0.6 ? '최대 ' + r1(c) + ' m' + (f.cantFloor ? ' · ' + f.cantFloor : '') : '없음', why, fix });
    }
    // 6 전이
    {
      let status = 'ok', why, fix = '';
      const n = f.transfers;
      if (!n) why = f.colCount ? '위층 기둥이 모두 아래층 기둥이나 벽 위에 놓여 있습니다. 하중이 곧게 내려갑니다.' : '모델에 기둥이 없어 확인하지 못했습니다.';
      else {
        status = f.transferRatio > 0.5 && f.nAbove >= 10 ? 'bad' : 'warn';
        why = '기둥 ' + n + '개가 아래층에 받침 없이 떠 있습니다. 이 하중을 옆 기둥으로 옮기는 전이보가 필요합니다. ' + (m.transfer ? '위 ' + m.transfer.nUp + '개 층 기둥의 축력 약 ' + int(m.transfer.P.u) + ' kN이 기둥 두 칸(약 ' + r1(sp.typ * 2) + ' m)을 건너는 보의 가운데에 실리면 휨모멘트가 약 ' + int(m.transfer.Mu) + ' kN·m이고, 보 춤이 약 ' + r1(m.transfer.h) + ' m(길이의 1/' + r1(m.transfer.ratio) + ') 필요합니다.' + (m.transfer.steelInstead ? ' 이 크기는 집성재로 만들기 어려워 철골 보로 계산했습니다.' : '') : '전이보는 기둥 두 칸(약 ' + r1(sp.typ * 2) + ' m)을 건너야 해서 춤이 매우 커집니다.') + ' 전이층은 층고·배근·타설 모두 부담이 큽니다.';
        fix = '아래층에 기둥을 내리는 것이 가장 쌉니다. 로비처럼 비워야 한다면 전이보 춤만큼 그 층 층고를 키우고, 뜬 기둥 수를 최소로 줄이세요.';
      }
      if (!f.colCount) status = 'info';
      out.push({ id: 'transfer', basis: m.transfer ? '교재·기준(하중 계산)·가정(전이 위치)' : '가정', calc: m.transfer ? m.transfer.steps : null, calcTitle: '전이보의 계산', title: '기둥의 수직 연속성(전이)', status, value: n ? '받침 없는 기둥 ' + n + '개' : '연속', why, fix });
    }
    // 7 횡력
    {
      const sl = f.H / Math.max(f.W, 1);
      let status = 'ok', why, fix = '';
      const wallTxt = f.wallCount >= 4 ? ' 1층의 두꺼운 벽 면적은 바닥면적의 ' + r2(f.wallRatioU * 100) + '%(긴 방향) · ' + r2(f.wallRatioV * 100) + '%(짧은 방향)입니다.' : '';
      if (sl > 8) { status = 'bad'; why = '높이 ' + r1(f.H) + ' m에 짧은 변 ' + r1(f.W) + ' m로 세장비가 ' + r1(sl) + '입니다. 바람과 지진에 대한 흔들림을 제어하기 매우 어렵습니다.'; fix = '평면 폭을 키우거나 높이를 낮추세요. 유지한다면 아웃리거·메가 기둥·제진 장치가 필요한 초고층 수준의 설계가 됩니다.'; }
      else if (sl > 6) { status = 'warn'; why = '세장비 ' + r1(sl) + '로 매우 날씬합니다. 코어만으로는 횡변위를 잡기 어려워 아웃리거나 외곽 가새가 필요합니다.'; fix = '코어를 키우고 중간층에 아웃리거 층을 계획하세요.'; }
      else if (sl > 4) { status = 'warn'; why = '세장비 ' + r1(sl) + '입니다. 4를 넘으면 바람·지진에 의한 횡변위가 설계를 지배하기 시작합니다.'; fix = '양 방향 모두에 코어 벽이나 가새 골조를 대칭으로 배치하세요.'; }
      else why = '높이 ' + r1(f.H) + ' m, 짧은 변 ' + r1(f.W) + ' m로 세장비 ' + r1(sl) + '입니다. 일반적인 코어·전단벽이나 골조로 횡력을 받을 수 있습니다.';
      if (f.nAbove >= 15) why += ' 10~15층을 넘는 건물은 중력보다 바람에 의한 횡변위가 구조를 좌우하기 시작합니다.';
      if ((sys.id === 'rcframe' || sys.id === 'steel') && f.nAbove > 20) why += ' 기둥·보의 강접 골조만으로 횡력을 받는 방식은 20~30층 정도까지가 효율적인 범위입니다.';
      if (status === 'ok' && f.nAbove >= 6 && f.wallCount >= 4 && sys.wet) {
        const need = Math.max(0.3, 0.1 * f.nAbove) / 100;
        if (Math.min(f.wallRatioU, f.wallRatioV) < need * 0.5) { status = 'warn'; fix = '한 방향의 벽이 부족합니다. 코어·계단실 벽을 양 방향으로 고르게 두세요(경험상 방향별 바닥면적의 ' + r1(need * 100) + '% 안팎).'; }
      } else if (status === 'ok' && f.nAbove >= 6 && f.wallCount < 4 && f.mode === 'frame') {
        status = 'info'; fix = '모델에서 코어나 전단벽을 찾지 못했습니다. 계단·승강기 코어를 구조벽으로 계획에 표시하세요.';
      }
      let eqTxt = ' 지진을 등가정적 방법으로 어림하면 고유주기는 약 ' + r2(eq.Ta) + '초, 밑면전단력은 건물 무게의 ' + r1(eq.Cs * 100) + '%인 약 ' + int(eq.V) + ' kN입니다. 이 힘이 일으키는 전도 모멘트를 건물 무게로 나눈 편심은 ' + r2(eq.e) + ' m로, ';
      if (eq.uplift) { if (status === 'ok') status = 'warn'; eqTxt += '짧은 변의 1/6(' + r2(eq.core) + ' m)을 넘어 기초 한쪽이 들뜨려 합니다.'; if (!fix) fix = '평면의 짧은 변을 넓히거나 지하층·기초를 넓혀 전도에 저항하게 하세요. 말뚝이나 앵커로 들뜸을 잡는 방법도 있습니다.'; }
      else eqTxt += '짧은 변의 1/6(' + r2(eq.core) + ' m) 안에 있어 기초가 들뜨지 않습니다.';
      eqTxt += ' 층간변위는 층고의 ' + r1(eq.g.drift * 100) + '%(내진등급 ' + eq.g.g + ') 안에 들어야 합니다.';
      out.push({ id: 'lateral', basis: '기준(KDS 41 17 00)·교재·가정(지진구역·지반 종류·세장비 구간)', calc: eq.steps, calcTitle: '지진 하중의 개략 계산 — ' + eq.ls.n, title: '횡력 저항(바람·지진)', status, value: '세장비 ' + r1(sl) + ' · 밑면전단력 ' + r1(eq.Cs * 100) + '%', why: why + wallTxt + eqTxt, fix });
    }
    // 8 기초
    {
      let status = 'ok', why, fix = '';
      const names = { spread: '독립·줄기초', mat: '전면(매트) 기초', pile: '말뚝 기초' };
      const fcalc = [
        { k: '건물 무게', f: 'W = 고정하중 ' + r1(m.ld.Dall) + ' + 활하중 ' + r1(m.ld.L) + ' × 저감 ' + r2(m.rf.C) + ' (kN/㎡) × 지상 연면적' + (f.gfaB > 0 ? ' + 지하층 16 kN/㎡' : ''), v: int(d.W / 1000) + ' MN', ref: 'KDS 41 12 00 · 지하층은 가정' },
        { k: '접지압', f: 'σ = P / A', v: int(d.W) + ' kN / ' + int(d.baseArea) + ' ㎡ = ' + int(d.qGross) + ' kN/㎡', ref: '교재 4장' },
        { k: '순 접지압', f: '파낸 흙 무게(18 kN/㎥ × 80% × 깊이)를 뺀 값', v: int(d.q) + ' kN/㎡', ref: '가정' },
        { k: '허용 지내력', f: soil.name, v: int(soil.qa) + ' kN/㎡' + (d.q <= soil.qa ? ' ≥ 순 접지압' : ' < 순 접지압'), ref: soil.prov ? '가정(표에 없는 지반)' : '구조기준 규칙 별표 8' }
      ];
      why = '건물 무게는 약 ' + int(d.W / 1000) + ' MN이고 기초 바닥 ' + int(d.baseArea) + ' ㎡로 나누면 ' + int(d.qGross) + ' kPa입니다.' + (d.relief > 0 ? ' 지하를 파내며 덜어낸 흙 무게를 빼면 지반이 추가로 받는 압력은 약 ' + int(d.q) + ' kPa입니다.' : '') + ' ' + soil.name + '의 허용 지내력은 ' + soil.qa + ' kPa 정도로 가정했습니다.';
      if (d.foundType === 'pile') {
        status = 'warn';
        why += ' 지반이 그대로는 받치기 어려워 말뚝이 필요합니다(약 ' + int(d.piles) + '본 가정).';
        fix = '지반 조사를 먼저 확인하세요. 지하층을 깊게 해 단단한 층에 앉히거나, 건물 무게를 줄이면(철골·목구조) 말뚝을 줄일 수 있습니다.';
      } else if (d.foundType === 'mat') why += ' 두께 약 ' + mm(d.matT) + '의 전면 기초로 받칠 수 있습니다.';
      else why += ' 기둥마다 독립 기초를 두는 얕은 기초로 충분합니다.';
      why += ' ' + soil.name + '의 장기 허용 지내력은 ' + int(soil.qa) + ' kN/㎡입니다' + (soil.prov ? '(표에 없는 지반이라 가정한 값).' : '.');
      out.push({ id: 'found', basis: (soil.prov ? '가정(허용 지내력)' : '기준(구조기준 규칙 별표 8)') + '·교재(σ = P/A)·가정(지하층 무게)', calc: fcalc, calcTitle: '접지압의 계산', title: '기초와 지반', status, value: names[d.foundType] + ' · 접지압 ' + int(d.q) + ' kPa', why, fix });
    }
    // 9 정형성
    {
      const items = [];
      let status = 'ok';
      if (f.softStory) { status = 'warn'; items.push(f.softStory + '의 층고(' + r1(f.fhMax) + ' m)가 기준층의 1.5배를 넘습니다. 그 층만 유난히 부드러워져 지진 때 변형이 집중되는 연약층이 될 수 있습니다.'); }
      if (f.overhang) { status = 'warn'; items.push(f.overhang + '부터 평면이 아래층보다 넓어집니다. 위가 무거운 형태라 지진 하중과 캔틸레버 검토가 필요합니다.'); }
      if (f.setback) items.push(f.setback + '에서 평면이 크게 줄어듭니다. 줄어드는 층의 기둥 위치와 옥상 방수를 확인하세요.');
      const jl = sys.wet ? 60 : 90;
      if (f.L > jl) items.push('긴 변이 ' + r1(f.L) + ' m입니다. 온도가 ' + m.thermal.dT + '℃ 변하면 길이가 약 ' + int(m.thermal.dL) + ' mm 달라지고(ΔL = α·ΔT·L), 이 변형을 막으면 약 ' + int(m.thermal.stress) + ' MPa의 응력이 생깁니다. ' + jl + ' m를 넘으면 신축줄눈으로 건물을 나눠 변형을 풀어 주어야 합니다.');
      if (f.L / Math.max(f.W, 1) > 5) items.push('평면이 매우 길쭉합니다(가로세로비 ' + r1(f.L / f.W) + '). 짧은 방향 횡력 저항 요소를 여러 곳에 나눠 두세요.');
      const why = items.length ? items.join(' ') : '층별 평면과 층고가 고르고, 신축줄눈이 필요한 길이도 아닙니다.';
      const fix = f.softStory ? '높은 층에 벽이나 가새를 더해 강성을 맞추거나, 그 층 기둥을 키우세요.' : '';
      out.push({ id: 'regular', basis: f.L > jl ? '교재(온도 응력)·가정(줄눈 간격·온도 변화)' : '가정', title: '평면·입면의 정형성', status, value: items.length ? '확인할 점 ' + items.length + '가지' : '정형', why, fix });
    }
    // 10 용도와 구조 형식
    {
      const ft = fitOf(sys, use);
      const rep0 = byId(D.SYSTEMS, use.sys);
      let status = ft.level, why, fix = '';
      if (ft.level === 'ok') why = J(use.name, '과') + ' 같은 용도에서 흔히 쓰는 형식입니다. ' + sys.memo + '.';
      else if (ft.level === 'info') why = use.name + '에서 흔한 조합은 아니지만 쓸 수 있습니다. 이 용도의 대표 형식은 ' + rep0.short + '입니다.';
      else { why = ft.why + ' 이 용도의 대표 형식은 ' + rep0.short + '입니다.'; fix = '검토 조건의 구조 형식을 ' + J(rep0.short, '로') + ' 바꿔 결과를 비교해 보세요.'; }
      if (sys.lowRise && f.nAbove < sys.lowRise) { if (status === 'ok') status = 'info'; why += ' 다만 지상 ' + f.nAbove + '층 규모에서는 코어를 먼저 올리고 철골을 따로 세우는 이점이 작습니다. ' + sys.lowRise + '층 안팎부터 효과가 납니다.'; }
      if (sys.id === 'flat') why += ' 무량판은 지진력을 받는 고연성 골조로 쓸 수 없어 횡력은 코어 벽이 받아야 하고, 무량판 기둥의 단면 비율이 1/4 이상이면 특수구조 건축물로 구조 심의 대상입니다.';
      if (sys.prov) why += ' 이 형식의 골조 단가와 층당 공기는 아직 임시값입니다.';
      out.push({ id: 'fit', basis: '레퍼런스·가정' + (sys.id === 'flat' ? '·기준' : ''), title: '용도와 구조 형식의 궁합', status, value: use.name + ' × ' + sys.short, why, fix });
    }
    return out;
  }

  // ───────────────────────── 공정 ─────────────────────────
  // 틀: 국토교통부 「공공 건설공사의 공사기간 산정기준」(고시 제2024-1021호, 2025. 1. 6. 시행)
  //     공사기간 = 준비기간 + 작업일수 + 비작업일수 + 정리기간 (제6조)
  //     비작업일수 = 기상(A) + 일요일과 공휴일(B) − 겹치는 날(A × B ÷ 달력일수), 한 달 8일(주 40시간 근무)보다 적으면 8일 (제8조, 가이드라인)
  //     기상(A): 2026년 가이드라인 본문의 적용 기준 예시와 부록 3의 지역별 일수(wxdata.js)
  //     작업일수 = 수량 ÷ 하루 작업량, 또는 층당 일수 같은 실적값 (제11조)
  const DAY = 30.44;
  // 층당 골조 작업일수 [빠른 경우, 표준, 늦은 경우]. 벽식·무량판·라멘은 문헌, 나머지는 가정
  const CYC = { rcwall: [6, 8, 10], rcframe: [9, 11, 14], flat: [5, 7, 9], hybrid: [4.5, 6, 8], src: [9, 11, 14], steel: [5, 6.5, 8.5], pc: [3.5, 4.5, 6], modular: [2, 3, 4], truss: [8, 10.5, 14], timber: [4.5, 6, 8] };
  const CYC_SRC = { rcwall: '가이드라인·문헌', flat: '문헌', rcframe: '가이드라인+가정' };
  // 위 층당 일수가 전제하는 거푸집의 배율(벽식·무량판은 알루미늄폼, 라멘·SRC·코어는 재래식)
  const FORM_BASE = { rcwall: 1.0, flat: 1.0, rcframe: 1.25, src: 1.25, hybrid: 1.25 };
  function parseYM(ym) {
    const m = /^(\d{4})-(\d{1,2})/.exec(ym || '');
    return m ? { y: +m[1], m: +m[2] } : { y: 2027, m: 3 };
  }
  function monthOf(start, day) {
    const idx = start.y * 12 + (start.m - 1) + Math.floor(day / DAY);
    return { y: Math.floor(idx / 12), m: (idx % 12) + 1, idx };
  }
  // 대지 위치에 맞는 기상 관측 지점: 지도에서 고른 좌표 → 고른 지역 이름 → 시·도 대표 지점 → 서울
  function wxOf(s) {
    const L = s.law || {}, mp = L.map, R = L.ord ? OD.get(L.ord) : null, o = {};
    if (mp && isFinite(mp.lat) && isFinite(mp.lng)) { o.lat = +mp.lat; o.lng = +mp.lng; }
    if (R) { o.sido = R.sido; o.name = R.n && R.n !== R.sido && R.n.charAt(0) !== '_' ? R.n : ''; }
    return WX.pick(o);
  }
  const shortName = (n) => String(n).split('(')[0].trim();
  // 국토교통부 가이드라인의 실적 기반 산식(일반 건축, 아파트·체육시설 제외): 제14조의 실적 공기 비교용
  function benchDays(f, s, co) {
    const C = co.build / 10000, A = (f.gfaA + f.gfaB) / 100;
    if (!(C > 1) || !(A > 1)) return null;
    // 부록 5 시설물별 공사기간 산정공식. x = 총공사비(억원). 적용범위를 벗어나면 '기타 건축물' 식을 쓴다. 공연·전시시설 식은 공사비가 클수록 짧아지게 적혀 있어 쓰지 않았다
    const TY = { school: ['학교', 0, 200, (x) => 129.06 * Math.pow(x, 0.2557)], hospital: ['의료시설', 0, 200, (x) => -0.0385 * x * x + 8.9084 * x + 140.87], lab: ['대학·연구시설', 5, 300, (x) => 201.62 * Math.log(x) - 175.51],
      gym: ['체육시설', 0, 300, (x) => 112.19 * Math.pow(x, 0.3719)], factory: ['공장·창고', 0, 200, (x) => -0.0271 * x * x + 6.9664 * x + 146.97], apt: ['공동주택', 10, Infinity, (x) => -21.674 + 7.953 * f.nAbove + 116.835 * Math.log(x)] };
    const uid = s.use === 'logistics' || s.use === 'battery' || s.use === 'bio' || s.use === 'fab' ? 'factory' : s.use;
    const ty = TY[uid] && C >= Math.max(1, TY[uid][1]) && C <= TY[uid][2] ? TY[uid] : null;
    const y = ty ? ty[3](C) : -68.550 + 18.192 * f.nBelow + 12.079 * f.nAbove - 5.25 * Math.log(A) + 167.632 * Math.log(C);
    const kind = ty ? ty[0] : '기타 건축물';
    const q = D.COSTREF.days, yr = Math.min(2025, Math.max(2015, parseYM(s.start).y));
    const pub = Math.exp(q.a + q.g * Math.log(f.gfaA + f.gfaB) + q.na * f.nAbove + q.nb * f.nBelow + q.y * (yr - 2020));
    const inRange = f.nAbove <= 15 && f.nBelow <= 3 && f.gfaA + f.gfaB <= 50000;
    return y > 0 ? { days: y, months: y / DAY, real: y * 0.692 / DAY, pub: inRange ? pub / DAY : 0, kind } : null;
  }

  function schedule(f, s, d, o) {
    o = o || {};
    const band = o.band == null ? 1 : o.band; // 0 빠른 경우, 1 표준, 2 늦은 경우
    const { use, sys, soil, grade } = ctx(f, s);
    const start = parseYM(s.start);
    const P = d.plan, wx = o.wx || wxOf(s);
    const mon = (mi, cls) => { const idx = start.y * 12 + (start.m - 1) + mi; return WX.month(wx, Math.floor(idx / 12), (idx % 12) + 1, cls); };
    const tot = { hol: 0, wthr: 0, winter: 0 };
    // 달력 구간 [t0, t1]에 든 공휴일·기상 비작업일을 주공정 합계에 더한다
    function acct(t0, t1, cls) {
      for (let t = t0, g = 0; t < t1 - 1e-6 && g++ < 2000;) {
        const mi = Math.floor(t / DAY + 1e-9), e = Math.min(t1, (mi + 1) * DAY), M = mon(mi, cls);
        tot.hol += (e - t) * (M.B + (M.F || 0)) / M.D; tot.wthr += (e - t) * (M.A - M.C) / M.D; t = e;
      }
    }
    // 작업일수 work를 달력 날짜로 옮긴다. rate(M)는 그 달의 능률(1 보통, 0 중지)
    function adv(t0, work, cls, crit, rate) {
      let t = t0, left = Math.max(0, work), g = 0;
      while (left > 1e-6 && g++ < 2000) {
        const mi = Math.floor(t / DAY + 1e-9), mEnd = (mi + 1) * DAY, M = mon(mi, cls);
        const k = rate ? rate(M) : 1, w = M.w * k;
        const use1 = w > 0 ? Math.min(mEnd - t, left / w) : mEnd - t;
        if (crit) { tot.hol += use1 * (M.B + (M.F || 0)) / M.D; tot.wthr += use1 * (M.A - M.C) / M.D; tot.winter += use1 * M.w * (1 - k); }
        left -= use1 * w; t += use1;
      }
      return t;
    }
    const tasks = [];
    const add = (id, name, st, en) => { const k = { id, name, start: st, end: Math.max(en, st + 1) }; tasks.push(k); return k; };
    const areaF = (a) => clamp(Math.pow(Math.max(a, 50) / 1200, 0.35), 0.75, 2.4);
    const gfa = f.gfaA + f.gfaB, big = gfa > 50000, small = gfa < 3000 && f.nAbove <= 4 && f.nBelow === 0;
    const nB = f.nBelow, nA = f.nAbove;
    const fl = f.floors || [], belowF = fl.filter((x) => x.below), aboveF = fl.filter((x) => !x.below);

    // 1 준비기간: 달력일. 비작업일을 따로 더하지 않는다
    const sv = P.survey ? P.survey.id : 'ts';
    // 가이드라인: 공동주택 예시 45일, 택지 아닌 곳(지장물·현장 여건이 불확실) 60일, 1·2종 시설물이 아닌 작은 공사 30일(참조), 많아야 90일
    const prepBase = small ? 30 : s.site === 'urban' ? 60 : 45;
    const prepDays = Math.min(90, prepBase + (sv === 'scan' ? 3 : sv === 'drone' && !small ? -2 : 0));
    const prep = add('prep', '준비(가설·측량)', 0, prepDays);
    let t = prep.end;

    // 2 토공·기초·지하 골조
    const wallO = P.wall ? P.wall.opt : null, fo = P.found.opt;
    // 탑다운을 골랐지만 지하연속벽이 아니면 버팀보로 계산한다
    const supO = !P.support ? null : P.support.id === 'topdown' && !d.topdown ? P.support.stage.opts.find((x) => x.id === 'strut') : P.support.opt;
    const rigs = clamp(Math.round(f.perimB / 120), 1, 3), crews = clamp(Math.ceil(Math.max(f.fpB, 100) / 3000), 1, 3);
    const pileRigs = clamp(Math.ceil(d.baseArea / 1500), 1, 4);
    const pileWork = d.foundType !== 'pile' ? 0 : fo.id === 'improve' ? d.baseArea / (fo.perDay * pileRigs) + 5 : (d.piles / (fo.capF || 1)) / (fo.perDay * pileRigs) + (fo.id === 'phc' ? 17 : 4);   // PHC: 장비 조립 3 + 재하시험 2 + 두부 검측 1 + 지지력 시험 11일
    // 직접기초 15일(40×20 m 한 번 타설), 지하 골조 벽+바닥 한 번 타설 18일(약 700㎡), 층고 4.5 m 이상이면 벽 1단 12일을 더한다(가이드라인 표준공정)
    const padF = clamp(Math.pow(Math.max(d.baseArea, 50) / 800, 0.35), 1, 2.4);
    const padWork = (d.foundType === 'spread' ? 12 : 15 * (d.matT > 1.5 ? 1.25 : 1)) * padF;
    const subPours = clamp(Math.ceil((nB ? f.gfaB / nB : f.fpA) / 700), 1, 3);
    const subWork = (i) => { const g = belowF[i]; return 18 * subPours + (g && g.h >= 4.5 ? 12 : 0); };
    // 흙막이 벽: H형강 말뚝은 천공 27본/일(가이드라인), 나머지 공법은 ㎡/일 가정값. 장비 조립 3일
    const wallWork = !wallO ? 0 : wallO.pile ? (f.perimB / wallO.pile.gap) / (wallO.pile.per * rigs) + 3 : wallO.rate > 0 ? d.retainArea / (wallO.rate * rigs) + 3 : 0;
    const excF = soil.f * (s.water ? 1.1 : 1);
    const floorTimes = [];
    let wall = null, earth, found, subStart, supStart, tdEnd = 0;
    if (nB > 0 && !d.topdown) {
      if (wallWork > 0) { wall = add('wall', '흙막이 벽(' + shortName(wallO.n) + ')', t, adv(t, wallWork, 'earth', true)); t = wall.end; }
      const vol = f.fpB * d.depth * (wallO && wallO.id === 'slope' ? 1.35 : 1);
      const tiers = supO && supO.tier ? Math.ceil(Math.max(0, d.depth - 2) / 3) : 0;
      // 굴삭기 1.0㎥ 1대: 보통 514㎥/일, 흙막이 같은 지장물이 있으면 380㎥/일(가이드라인). 버팀 방식 배율은 자립식 대비 가정값. 검측 1일
      const tight = !!wallO && wallO.id !== 'slope';
      const ew = vol / ((tight ? 380 : 514) * crews) * excF * (supO ? supO.excF / 0.9 : 1) + tiers * (supO ? supO.tier : 0) + 1;
      earth = add('earth', tiers ? '터파기·버팀(' + shortName(supO.n) + ')' : '터파기', t, adv(t, ew, 'earth', true)); t = earth.end;
      found = add('found', '기초(' + shortName(fo.n) + ')', t, adv(t, pileWork + padWork, 'earth', true)); t = found.end;
      subStart = t;
      for (let i = 0; i < nB; i++) {
        const e = adv(t, subWork(i) * (supO && supO.id === 'strut' ? 1.1 : 1), 'earth', true);
        floorTimes.push({ i: belowF[i] ? belowF[i].i : -1, k: i - nB, start: t, end: e }); t = e;
      }
      add('sub', '지하 골조', subStart, t);
      supStart = t;
    } else if (nB > 0) {
      // 탑다운: 벽과 기둥을 먼저 만들고 1층 바닥부터 아래로. 지상 골조는 1층 바닥이 끝나면 함께 올라간다
      wall = add('wall', '흙막이 벽(지하연속벽)', t, adv(t, d.retainArea / (wallO.rate * rigs) + 3, 'earth', true)); t = wall.end;
      const slab1 = adv(adv(t, 10 + d.baseArea / 400, 'earth', true), 14 * areaF(f.fpB), 'earth', true);
      add('tdcol', '선기초 기둥·1층 바닥', t, slab1);
      subStart = t; supStart = slab1;
      let td = slab1;
      const volF = f.fpB * d.depth / nB;
      for (let i = nB - 1; i >= 0; i--) {
        const ex = adv(td, volF / (380 * crews) * excF * supO.excF / 0.9, 'in');
        const e = adv(ex, 13 * areaF(f.gfaB / nB), 'in');
        floorTimes.push({ i: belowF[i] ? belowF[i].i : -1, k: i - nB, start: ex, end: e }); td = e;
      }
      earth = add('earth', '지하 굴착(탑다운)', slab1, td);
      found = add('found', '기초(' + shortName(fo.n) + ')', td, adv(td, padWork, 'in'));
      add('sub', '지하층 바닥(탑다운)', slab1, td);
      tdEnd = found.end;
    } else {
      earth = add('earth', '터파기·지정', t, adv(t, 8 + 4 * Math.sqrt(f.fpA / 1500), 'earth', true)); t = earth.end;
      found = add('found', '기초(' + shortName(fo.n) + ')', t, adv(t, pileWork + padWork, 'earth', true)); t = found.end;
      subStart = supStart = t;
    }

    // 3 지상 골조: 층당 작업일수 × 면적·층고·비정형 × 거푸집·양중 배율
    const formO = P.form ? P.form.opt : null, crO = P.crane.opt, winO = P.winter ? P.winter.opt : null;
    let formF = 1;
    if (formO) { const rel = formO.cyc / (FORM_BASE[sys.id] || 1); formF = sys.wet && sys.id !== 'src' ? rel : 1 - 0.4 * (1 - rel); }
    const craneF = crO.id === 'mobile' && d.cranes ? 1.15 : crO.cyc;
    const base = (CYC[sys.id] || CYC.rcframe)[band];
    // 가이드라인(공동주택 표준공정): 일반층 8일, 시스템 거푸집을 처음 짜는 맨 아래층(셋팅층) 19일, 필로티 14일 가산, 입면이 바뀌는 층 2일 가산. 층이 넓어도 작업조를 늘려 8일을 지키는 것으로 보아 작은 층을 더 빠르게 잡지 않는다
    const areaFr = (a) => clamp(Math.pow(Math.max(a, 50) / 1200, 0.35), 1, 2.4);
    const sysForm = !!formO && sys.wet && ['alform', 'table', 'acs', 'slip'].indexOf(formO.id) >= 0;
    const pilo = !!(s.law && s.law.pilotis) || !!(f.pilotisAuto && f.pilotisAuto.open);
    const stepped = (i) => { const p = aboveF[i - 1], g = aboveF[i]; return !!(p && g && p.area > 0 && Math.abs(g.area - p.area) / p.area > 0.1); };
    const steelLike = !sys.wet;
    const aAvg = nA ? f.gfaA / nA : f.fpA;
    const isCold = (M) => M.avg5 >= 15; // 하루 평균 5℃ 미만인 날이 보름 이상인 달
    const rate = sys.wet && winO ? (M) => (!isCold(M) ? 1 : winO.id === 'stop' && M.avg5 >= 24 ? 0 : 1 / 1.2) : null;
    t = supStart;
    for (let i = 0; i < nA; i++) {
      const g = aboveF[i], h = g ? g.h : f.fhTyp;
      const hf = h <= 4.5 ? 1 : h <= 7 ? (steelLike ? 1.15 : 1.35) : (steelLike ? 1.4 : 1.8);
      const a = g && f.auto && f.auto.gfaA > 0 ? g.area * (f.gfaA / f.auto.gfaA) : aAvg;
      let w = base * areaFr(a) * hf * (1 + 0.5 * f.irr) * (i === 0 && !sysForm ? 1.4 : 1) * formF * craneF;
      if (i === 0 && sysForm) w += 11;
      if (i === 0 && pilo && sys.wet) w += 14;
      if (i > 0 && sys.wet && stepped(i)) w += 2;
      if (sys.id === 'truss') w += 0.45 * f.maxSpan / Math.max(1, nA);
      const e = adv(t, w, 'frame', true, rate);
      floorTimes.push({ i: g ? g.i : -1, k: i, start: t, end: e }); t = e;
    }
    if (sys.id === 'truss') t = adv(t, 15, 'frame', true);
    if (f.transfers > 0) t = adv(t, 9, 'frame', true, rate);
    const frame = add('frame', '지상 골조', supStart, t);
    const frameDur = frame.end - frame.start;
    let winterDays = 0;
    if (sys.wet) for (let day = supStart; day < frame.end; day += 5) if (isCold(mon(Math.floor(day / DAY), 'frame'))) winterDays += 5;
    if (crO.id !== 'mobile') {
      const upEnd = nB > 0 && !d.topdown ? found.end : supStart;
      const upStart = Math.max(prep.end, upEnd - crO.setup / 0.65);
      add('tcup', '타워크레인 설치', upStart, upStart + crO.setup / 0.65);
    }

    // 4 외장
    const envO = P.env.opt;
    const crewsE = Math.max(1, Math.ceil(f.envArea / 5000));
    // 외장 작업일수, 그리고 골조가 다 올라간 뒤 맨 위층까지 닫는 데 드는 작업일수
    const envCalc = (x) => {
      const w = Math.max(32, 21 + f.envArea / (70 * crewsE)) * (1 + 0.4 * f.irr) * x.f + (x.scaf ? 6 + 0.8 * nA : 0);
      const st = supStart + frameDur * x.lead;
      return { st, en: Math.max(adv(st, w, 'env'), adv(frame.end, (21 + (nA > 20 ? 14 : 0)) * x.f + (x.scaf ? 5 : 0), 'env')) };
    };
    const ev1 = envCalc(envO), envStart = ev1.st, envEnd = ev1.en;
    // 권장 방식과 견준 외장 완료일의 차이: 절반이 실내 마감 완료일로 이어진다고 본다
    const envShift = 0.5 * (envEnd - envCalc(P.env.opts.find((x) => x.id === P.env.rec.id)).en);
    add('env', '외장·지붕·방수', envStart, envEnd);
    if (crO.id !== 'mobile') { const ds = Math.max(frame.end + 5, envStart + (envEnd - envStart) * 0.7); add('tcdown', '타워크레인 해체', ds, adv(ds, crO.down, 'frame')); }

    // 5 마감·설비·조경
    const finO = P.fin.opt, finRel = finO.f / P.fin.opts.find((x) => x.id === P.fin.rec.id).f;
    const aptFin = use.id === 'apt' || use.id === 'house' ? (nA >= 6 ? 168 : 94) : 0;
    const tail = aptFin ? aptFin * grade.t * finRel : clamp(63 + 24 * Math.log2(1 + (f.gfaA + 0.4 * f.gfaB) / 3000) + 2.1 * nA, 63, 380) * use.finF * grade.t * finRel;
    // 승강기 설치 적정공기(달력일, 가이드라인이 인용한 한국승강기공사협회 표). 30층 이상은 분속 240 m 이상 고속기로 보았다(가정)
    const nFl = nA + nB, cars = Math.max(1, Math.ceil((f.gfaA + f.gfaB) / use.elevPer)) + (nA >= 30 ? 2 : 0), carK = cars <= 9 ? 0 : cars <= 19 ? 1 : 2;
    const elevDays = nFl < 4 ? 0 : (nA >= 30 ? (nFl >= 40 ? [220, 240, 265] : [195, 220, 240]) : (nFl >= 20 ? [105, 125, 150] : [90, 120, 140]))[carK];
    const finStart = supStart + frameDur * 0.55;
    const finEnd = Math.max(adv(Math.max(frame.end, tdEnd), tail, 'in', true) + envShift, adv(envEnd, 14, 'in'), elevDays ? frame.end + 7 + elevDays + 10 : 0);
    const mepStart = (nB ? subStart : supStart) + frameDur * 0.3;
    const mepMid = finStart + (finEnd - finStart) * 0.35;
    const mepR = add('mep', '설비·전기 배관·배선', mepStart, Math.min(finEnd - 20, Math.max(mepMid + 20, frame.end + 20)));
    const mepE = add('mepE', '설비·전기 장비·기구', mepMid, finEnd - 5);
    add('fin', '내부 마감', finStart, finEnd);
    if (elevDays) { const es = frame.end + 7; add('elev', '승강기 설치', es, es + elevDays); }
    const landWork = clamp(tail * 0.3, 22, 70);
    add('land', '조경·부대토목', finEnd - landWork / 0.6, finEnd);

    // 6 시운전과 정리기간(달력일. 비작업일을 따로 더하지 않는다)
    const commS = finEnd - 10;
    const comm = add('comm', '시운전·검사', commS, adv(commS, use.comm * 0.7, 'in'));
    acct(finEnd, comm.end, 'in');
    const closeDays = small ? 20 : 30;
    const close = add('close', '준공검사·정리', comm.end, comm.end + closeDays);
    const total = close.end;
    tasks.sort((a, b) => a.start - b.start);

    const parts = { prep: prepDays, close: closeDays, hol: tot.hol, wthr: tot.wthr, winter: tot.winter };
    parts.work = Math.max(0, total - prepDays - closeDays - tot.hol - tot.wthr - tot.winter);
    // 달마다의 비작업일(그 달 주공정의 공종 기준)
    const cal = [];
    const critCls = (day) => (day < prep.end ? 'prep' : day < supStart ? 'earth' : day < frame.end ? 'frame' : day < comm.end ? 'in' : 'close');
    for (let mi = 0; mi * DAY < total; mi++) {
      const c = critCls((mi + 0.5) * DAY), M = mon(mi, c === 'prep' || c === 'close' ? 'in' : c);
      cal.push({ y: M.y, m: M.m, cls: c, D: M.D, wk: M.wk, hol: M.hol, names: M.names, A: M.A, C: M.C, F: M.F || 0, N: M.N, el: M.el, avg5: M.avg5, exact: M.exact });
    }
    const coldM = [10, 11, 12, 1, 2, 3, 4].filter((m) => WX.decode(wx.st).avg5[m] >= 15);
    const coldLabel = coldM.length ? (coldM.length > 1 ? coldM[0] + '~' + coldM[coldM.length - 1] + '월' : coldM[0] + '월') : '겨울';
    let rainEarth = 0;
    for (let day = (wall || earth).start; day < found.end; day += 5) { const m = monthOf(start, day).m; if (m === 7 || m === 8) rainEarth += 5; }
    const sc = {
      tasks, floorTimes, total, months: total / DAY, start, end: monthOf(start, total - 1), winterDays, winterAdd: tot.winter, rainEarth,
      supStart, frameEnd: frame.end, envStart, envEnd, finStart, finEnd, parts, cal, coldLabel, band, prepDays, closeDays, prepBase, subPours, sysForm, pilo: pilo && sys.wet, aptFin, elevDays, cars, excRate: nB > 0 ? 380 : 0,
      perFloor: nA ? frameDur / nA : 0, cycBase: (CYC[sys.id] || CYC.rcframe).slice(), cycSrc: CYC_SRC[sys.id] || '가정',
      cyc: (CYC[sys.id] || CYC.rcframe).map((x) => x * formF * craneF),
      wx: { id: wx.id, name: wx.name, sido: wx.sido, how: wx.how, km: wx.km, ref: wx.ref || '' },
      costSpan: { earth: { start: (wall || earth).start, end: earth.end }, mep: { start: mepR.start, end: mepE.end } }
    };
    if (o.band == null) {
      const a = schedule(f, s, d, { band: 0, wx }), b = schedule(f, s, d, { band: 2, wx });
      sc.range = { fast: { total: a.total, months: a.months, end: a.end }, slow: { total: b.total, months: b.months, end: b.end } };
    }
    return sc;
  }

  // 공법을 하나씩 바꿨을 때 전체 기간(일)과 총공사비(만원)가 얼마나 달라지는지
  function methodEffects(f, s, base) {
    const fx = {};
    for (const it of base.d.plan.list) {
      fx[it.stage.id] = {};
      for (const op of it.opts) {
        if (op.id === it.id) { fx[it.stage.id][op.id] = { d: 0, c: 0 }; continue; }
        const s2 = Object.assign({}, s, { methods: Object.assign({}, s.methods, { [it.stage.id]: op.id }) });
        const d2 = derive(f, s2), sc2 = schedule(f, s2, d2, { band: 1 });
        fx[it.stage.id][op.id] = { d: sc2.total - base.sc.total, c: cost(f, s2, d2, sc2).total - base.co.total };
      }
    }
    return fx;
  }

  // ───────────────────────── 시공성 ─────────────────────────
  function build(f, s, d, sc) {
    const { use, sys, soil, env } = ctx(f, s);
    const out = [];
    const urban = s.site === 'urban';
    {
      let status = 'ok', why, fix = '';
      const cr = d.plan.crane, tw = cr.id !== 'mobile';
      if (!tw && !d.cranes) why = '저층이라 이동식 크레인으로 양중할 수 있습니다. 대지 안에 크레인이 설 자리(약 8 × 12 m)와 진입로만 확인하세요.';
      else if (!tw) { status = 'warn'; why = '높이 ' + r1(f.H) + ' m 건물에 이동식 크레인을 골랐습니다. ' + cr.bad; fix = '시공·공정 탭의 양중 장비를 타워크레인으로 바꿔 보세요.'; }
      else {
        why = cr.opt.n + ' ' + Math.max(1, d.cranes) + '대로 계획했습니다(대당 작업 반경 약 45~50 m 가정). ' + cr.rec.why;
        if (cr.bad) { status = 'warn'; why += ' 다만 ' + cr.bad; }
        if (urban) { status = 'warn'; why += ' 도심 밀집지는 자재를 쌓아 둘 곳과 레미콘·트레일러 대기 공간이 부족해 반입 시간 계획이 공정을 좌우합니다.'; fix = '1층 일부를 뒤늦게 시공하는 구간으로 남겨 작업장으로 쓰고, 크레인 위치를 코어 옆이나 건물 안쪽으로 잡으세요.'; }
      }
      out.push({ id: 'crane', title: '양중과 대지 여건', status, value: d.plan.crane.id === 'mobile' ? '이동식 크레인' : d.plan.crane.opt.n + ' ' + Math.max(1, d.cranes) + '대', why, fix });
    }
    {
      let status = 'ok', why, fix = '';
      const rp = Math.round(f.rep * 100);
      if (sys.wet) {
        if (f.nAbove >= 10 && f.rep >= 0.7) why = '지상층의 ' + rp + '%가 같은 평면입니다. 갱폼·알루미늄폼 같은 시스템 거푸집을 층마다 돌려 써서 ' + Math.round(sc.cyc[1]) + '일 안팎의 층당 사이클을 낼 수 있습니다.';
        else if (f.nAbove >= 5 && f.rep < 0.5) { status = 'warn'; why = '같은 평면이 반복되는 층이 ' + rp + '%뿐입니다. 층마다 거푸집을 새로 짜야 해서 골조 공기와 비용이 늘어납니다.'; fix = '외곽선과 코어 위치만이라도 층마다 같게 맞추면 거푸집을 돌려 쓸 수 있습니다.'; }
        else why = '평면 반복률 ' + rp + '%입니다. ' + (f.nAbove < 5 ? '저층이라 재래식 거푸집으로도 무리가 없습니다.' : '일부 층만 별도 거푸집을 쓰면 됩니다.');
      } else why = '공장에서 만든 부재를 현장에서 조립하는 방식입니다. 평면 반복률 ' + rp + '%이며, 부재 규격 종류를 줄일수록 제작·조립이 빨라집니다.';
      out.push({ id: 'form', title: '골조 공법과 반복성', status, value: '평면 반복률 ' + rp + '%', why, fix });
    }
    {
      let status = 'ok', why, fix = '';
      const h = f.fhMax;
      const light = !sys.wet;
      if (h <= 4.2) why = '가장 높은 층고가 ' + r1(h) + ' m로 일반 동바리 범위입니다.';
      else if (light) why = f.fhMaxFloor + ' 층고가 ' + r1(h) + ' m로 높지만, 데크플레이트나 건식 바닥을 쓰면 동바리 없이 시공할 수 있습니다. 고소 작업대와 추락 방지 계획만 세우세요.';
      else if (h <= 6) { status = 'warn'; why = f.fhMaxFloor + ' 층고가 ' + r1(h) + ' m입니다. 파이프 서포트로는 받칠 수 없어 시스템 동바리를 써야 하고, 조립도와 구조 검토가 필요합니다.'; fix = '타설을 기둥·벽과 슬래브로 나누고, 동바리 수평 연결재를 계획하세요.'; }
      else { status = h > 10 ? 'bad' : 'warn'; why = f.fhMaxFloor + ' 층고 ' + r1(h) + ' m는 콘크리트를 받치는 동바리가 매우 높아집니다. 높은 동바리 붕괴는 타설 중 대형 사고의 대표적인 원인입니다.'; fix = '이 구간 바닥은 철골 보 + 데크플레이트나 프리캐스트로 바꿔 동바리를 없애는 방법을 먼저 검토하세요.'; }
      out.push({ id: 'shore', title: '높은 층고의 거푸집·동바리', status, value: '최대 층고 ' + r1(h) + ' m' + (f.fhMaxFloor ? ' · ' + f.fhMaxFloor : ''), why, fix });
    }
    {
      let status = 'ok', why = '', fix = '';
      const sp = d.sp.max, c = f.cant;
      const items = [];
      if (sys.wet && sp >= 14) { status = 'warn'; items.push(r1(sp) + ' m 스팬의 콘크리트 보는 자중 처짐이 커서 포스트텐션이나 프리캐스트가 필요하고, 타설 전까지 가설 지지대를 촘촘히 받쳐야 합니다.'); }
      if (!sys.wet && sp >= 30) { status = 'warn'; items.push(r1(sp) + ' m 트러스는 지상에서 조립해 들어 올리거나(리프트업) 가설 지지대(벤트) 위에서 이어 붙여야 합니다. 조립 순서가 곧 구조 검토 대상입니다.'); }
      else if (!sys.wet && sp >= 16) items.push('길이 ' + r1(sp) + ' m 부재는 도로 운반 한계(약 15~16 m)를 넘어 현장 이음이 필요합니다.');
      if (c >= 3) { status = 'warn'; items.push(r1(c) + ' m 캔틸레버는 콘크리트가 굳거나 뒷부분이 완성될 때까지 가설 지주로 받쳐야 하고, 처짐을 미리 올려 짓는 캠버가 필요합니다.'); }
      why = items.length ? items.join(' ') : '특수한 가설 구조나 양중 공법이 필요한 긴 스팬·캔틸레버는 없습니다.';
      if (items.length) fix = '가설 지지대를 세울 아래층 바닥이 그 하중을 견디는지 함께 확인하세요.';
      out.push({ id: 'erect', title: '긴 스팬·캔틸레버의 시공 방법', status, value: items.length ? '특수 공법 필요' : '일반 공법', why, fix });
    }
    {
      let status = 'ok', why, fix = '';
      const wl = d.plan.wall, sp = d.plan.support;
      const nm = wl ? wl.opt.n + (sp && sp.id !== 'self' ? ' + ' + sp.opt.n : '') : '';
      if (f.nBelow <= 0) why = '지하층이 없어 기초 깊이(약 1.5 m)만 파면 됩니다.';
      else {
        why = '지하 ' + f.nBelow + '개 층, 굴착 깊이 약 ' + r1(d.depth) + ' m입니다. ' + soil.name + (s.adjacent ? ', 인접 건물 근접' : '') + (s.water ? ', 지하수위 높음' : '') + ' 조건에서 ' + nm + ' 방식으로 계획했습니다. ' + (wl.auto ? wl.rec.why : '');
        if (wl.bad) { status = 'bad'; why += ' 고른 흙막이 벽에는 문제가 있습니다: ' + wl.bad; fix = '시공·공정 탭에서 흙막이 벽을 권장 공법(' + wl.opts.find((o) => o.id === wl.rec.id).n + ')으로 바꾸세요.'; }
        if (sp && sp.bad) { if (status === 'ok') status = 'warn'; why += ' 버팀 방식: ' + sp.bad; if (!fix) fix = '시공·공정 탭에서 버팀 방식을 권장 공법(' + sp.opts.find((o) => o.id === sp.rec.id).n + ')으로 바꾸세요.'; }
        if (!wl.bad && d.retaining === 'slurry') { status = status === 'bad' ? 'bad' : 'warn'; why += ' 흙막이 벽을 건물 지하 외벽으로 쓰는 고가 공법이라 공사비 부담이 큽니다.'; if (!fix) fix = '지하층을 한 층 줄이면 공법 등급이 내려갈 수 있습니다. 절감 탭에서 금액을 확인하세요.'; }
        else if (!wl.bad && (d.retaining === 'cip' || d.retaining === 'pip') && (s.adjacent || urban)) { if (status === 'ok') status = 'warn'; why += ' 주변 지반이 가라앉지 않도록 계측하면서 파야 합니다.'; if (!fix) fix = '지하 외벽선을 대지 경계에서 1.5 m 이상 띄워 흙막이 작업 공간을 확보하세요.'; }
        if (soil.rock) { if (status === 'ok') status = 'warn'; why += ' 암반은 깨는 데 시간이 걸리고 소음·진동 민원이 큽니다.'; }
      }
      out.push({ id: 'excav', title: '지하 굴착과 흙막이', status, value: f.nBelow > 0 ? '깊이 ' + r1(d.depth) + ' m · ' + nm : '지하 없음', why, fix });
    }
    {
      let status = 'ok', why, fix = '';
      const p = Math.round(f.irr * 100);
      if (f.irr < 0.1) why = '주 방향에서 벗어난 사선·곡면 부재가 ' + p + '%로 적습니다. 표준 규격 자재와 거푸집을 그대로 쓸 수 있습니다.';
      else if (f.irr < 0.3) { status = 'warn'; why = '사선이나 곡면 부재가 약 ' + p + '%입니다. 그 부분은 거푸집·외장 패널을 따로 제작해야 하고 접합부 디테일이 늘어납니다.'; fix = '곡면은 평면 패널을 꺾어 근사하고, 사선 각도를 한두 가지로 통일하세요.'; }
      else { status = 'warn'; why = '사선·곡면 부재가 약 ' + p + '%로 비정형 건물에 가깝습니다. 부재마다 치수가 달라 3D 모델 기반 제작과 목업이 필요하고, 재시공 위험이 큽니다.'; fix = '비정형이 꼭 필요한 곳(주 입면, 로비)에만 집중하고 나머지는 직교 체계로 정리하세요.'; }
      out.push({ id: 'irregular', title: '비정형·곡면', status, value: '비정형 부재 ' + p + '%', why, fix });
    }
    {
      let status = 'ok', why, fix = '';
      why = env.name + ' 약 ' + int(f.envArea) + ' ㎡입니다. ';
      if (/^cw/.test(env.id)) why += f.nAbove >= 15 ? '고층이라 공장에서 조립한 유닛을 층별로 끼우는 방식이 맞고, 골조가 40%쯤 올라간 시점부터 따라 올라갑니다.' : '저층에서는 현장 조립(스틱) 방식이 더 쌉니다.';
      else if ((env.id === 'brick' || env.id === 'stone') && f.H > 31) { status = 'warn'; why += '높이 31 m를 넘는 비계는 별도 구조 검토가 필요하고, 조적·석재는 고층에서 탈락·낙하 위험이 커 앵커와 줄눈 설계가 중요합니다.'; fix = '상부는 금속 패널이나 유닛 패널로 바꾸고 저층부에만 조적·석재를 쓰는 방법이 있습니다.'; }
      else if (env.id === 'exposed') why += '노출 콘크리트는 거푸집 이음·콘 자리·색 차이가 그대로 마감이 되므로 목업과 타설 계획이 품질을 좌우합니다.';
      else why += '일반적인 비계나 곤돌라 작업으로 시공할 수 있습니다.';
      out.push({ id: 'envelope', title: '외장 시공', status, value: env.name + ' · ' + int(f.envArea) + ' ㎡', why, fix });
    }
    {
      let status = 'ok', why, fix = '';
      const items = [];
      if (sys.wet && sc.winterDays >= 30) { status = 'warn'; items.push('지상 골조 기간 중 약 ' + Math.round(sc.winterDays / 30) + '개월이 ' + sc.coldLabel + '에 걸립니다. 한중 콘크리트는 보온 양생이 필요하고 강도가 늦게 올라 공기가 약 ' + Math.round(sc.winterAdd) + '일 늘어나는 것으로 반영했습니다.'); }
      if (sc.rainEarth >= 20) items.push('터파기·기초 기간이 7~8월 장마철과 겹칩니다. 배수와 흙막이 계측을 강화해야 합니다.');
      why = items.length ? items.join(' ') : '주요 습식 공정이 혹한기·장마철을 크게 비켜 갑니다.';
      if (status === 'warn') fix = '착공 시기를 옮겨 골조가 3~11월에 올라가게 하거나, 겨울 구간에 철골·프리캐스트 같은 건식 공법을 쓰세요.';
      out.push({ id: 'season', title: '계절 영향', status, value: sc.start.y + '.' + String(sc.start.m).padStart(2, '0') + ' 착공 기준', why, fix });
    }
    return out;
  }

  // ───────────────────────── 공사비 ─────────────────────────
  const GROUPS = [
    { id: 'ground', name: '토공·기초' }, { id: 'frame', name: '골조' }, { id: 'env', name: '외장·지붕' },
    { id: 'mep', name: '기계·전기 설비' }, { id: 'fin', name: '내부 마감' }, { id: 'etc', name: '특수 설비·조경' }
  ];
  const SIDO = [['서울', '서울'], ['부산', '부산'], ['대구', '대구'], ['인천', '인천'], ['광주', '광주'], ['대전', '대전'], ['울산', '울산'], ['세종', '세종'], ['경기', '경기'], ['강원', '강원'],
    ['충청북', '충북'], ['충북', '충북'], ['충청남', '충남'], ['충남', '충남'], ['전북', '전북'], ['전라북', '전북'], ['전남', '전남'], ['전라남', '전남'], ['경상북', '경북'], ['경북', '경북'], ['경상남', '경남'], ['경남', '경남'], ['제주', '제주']];
  // 고른 지역의 시·도와 공사비 차이(%). 지역을 모르면 null
  function regionOf(s) {
    const L = s.law || {}, R = L.ord ? OD.get(L.ord) : null;
    const txt = (R && R.sido) || (L.map && (L.map.addr || L.map.name)) || '';
    const hit = SIDO.find((x) => String(txt).indexOf(x[0]) >= 0);
    if (!hit) return null;
    const raw = D.COSTREF.region[hit[1]], mx = D.COSTREF.regionMax;
    return { sido: hit[1], raw, pct: clamp(raw, -mx, mx) };
  }
  function cost(f, s, d, sc) {
    const { use, sys, soil, env, grade } = ctx(f, s);
    const U = D.UNIT, P = d.plan;
    const A = f.gfaA, B = f.gfaB, sp = d.sp;
    // 규모 보정: 조달청 자료에서 연면적이 2배면 ㎡당 공사비가 약 6% 낮음(계수 −0.093). 모델이 이미 일부 반영하므로 −0.05만 적용
    const scaleF = clamp(Math.pow(Math.max(A + B, 300) / 8000, -0.05), 0.92, 1.12);
    const reg = regionOf(s), regionF = s.region === 'on' && reg ? 1 + reg.pct / 100 : 1;
    const adj = (1 + (s.adj || 0) / 100) * scaleF * regionF;
    const lines = [];
    const add = (id, name, grp, task, amt, note) => lines.push({ id, name, grp, task, amt: amt * adj, note });
    // 토공·흙막이: 벽 + 버팀 단수
    let earth;
    const wl = P.wall ? P.wall.id : 'none', sup0 = P.support ? P.support.id : 'self', sup = sup0 === 'topdown' && !d.topdown ? 'strut' : sup0;
    const tiers = sup === 'self' || sup === 'topdown' ? 0 : Math.ceil(Math.max(0, d.depth - 2) / 3);
    const retUnit = (U.retWall[wl] || 0) + (U.retSup[sup] || 0) * tiers;
    if (f.nBelow > 0) {
      earth = f.fpB * d.depth * soil.excav * (wl === 'slope' ? 1.35 : 1) * (d.topdown ? 1.25 : 1) + d.retainArea * retUnit + (d.topdown ? d.baseArea * U.tdCol : 0);
      if (s.water) earth *= 1.08;
    } else earth = f.fpA * U.shallowExc * (soil.rock ? 1.6 : 1);
    add('earth', '토공·흙막이', 'ground', 'earth', earth, f.nBelow > 0 ? '굴착 ' + int(f.fpB * d.depth) + ' ㎥' + (retUnit ? ' · 흙막이 ' + int(d.retainArea) + ' ㎡ × ' + retUnit + '만원' : '') : '얕은 터파기');
    const fm = P.found.id;
    let fnd = d.foundType === 'spread' && fm !== 'mat' ? d.baseArea * U.spread : d.baseArea * d.matT * U.matConc;
    let fNote = d.foundType === 'mat' || fm === 'mat' ? '매트 두께 ' + r1(d.matT) + ' m' : '독립·줄기초';
    if (d.foundType === 'pile') {
      if (fm === 'improve') { fnd += d.baseArea * U.improve; fNote = '지반 개량 ' + int(d.baseArea) + ' ㎡ + 기초판'; }
      else {
        const o = P.found.opt, n = Math.ceil(d.piles / (o.capF || 1)), each = U.pileEach * (o.capF || 1) * (fm === 'castpile' ? 1.25 : fm === 'steelpile' ? 1.35 : 1);
        fnd += n * each; fNote = o.n.split('(')[0] + ' ' + int(n) + '본 + 기초판';
      }
    }
    add('found', '기초', 'ground', 'found', fnd, fNote);
    // 골조
    const spanEff = 0.7 * sp.typ + 0.3 * sp.max;
    const fac = {
      span: 1 + (sys.id === 'truss' ? 0.012 : 0.04) * Math.max(0, spanEff - sys.ecoHi) + (sp.typ < sys.ecoLo * 0.7 && !sys.bearing ? 0.03 : 0),
      height: 1 + 0.006 * Math.max(0, f.nAbove - 15) + 0.006 * Math.max(0, f.nAbove - 30),
      fh: 1 + 0.15 * clamp(f.fhTyp / 3.8 - 1, 0, 2),
      irr: 1 + 0.35 * f.irr,
      transfer: 1 + Math.min(0.12, 0.25 * f.transferRatio + (f.transfers > 0 ? 0.02 : 0)),
      cant: 1 + clamp((f.cant - sys.cantOk) * 0.012, 0, 0.15),
      rep: f.nAbove >= 5 ? 1 + (sys.wet ? 0.06 : 0.02) * (1 - f.rep) : 1
    };
    const fAll = fac.span * fac.height * fac.fh * fac.irr * fac.transfer * fac.cant * fac.rep;
    // 거푸집: 구조체 공사비의 약 35%가 거푸집이고(문헌 30~40%), 알루미늄폼이 유로폼보다 층당 비용이 약 22% 적다는 실측에서 ±8%. 나머지는 가정
    const FORMC = { euro: 1.08, alform: 1.0, table: 0.98, deck: 1.11, acs: 1.12, slip: 1.1 };
    const FORMB = { rcwall: 'alform', flat: 'alform', rcframe: 'euro', src: 'euro', hybrid: 'euro' };
    let formF = 1;
    if (P.form && FORMB[sys.id]) { const rel = FORMC[P.form.id] / FORMC[FORMB[sys.id]]; formF = sys.wet && sys.id !== 'src' ? rel : 1 - 0.4 * (1 - rel); }
    // 겨울철 보양: 추운 달에 걸린 골조 비율만큼 골조비의 3%(가정). 타설을 멈추면 보양비는 없고 기간이 늘어 현장관리비가 늘어남
    const frameT = sc.tasks.find((x) => x.id === 'frame');
    const winF = P.winter && P.winter.id === 'heat' && frameT ? 1 + 0.03 * Math.min(1, sc.winterDays / Math.max(1, frameT.end - frameT.start)) : 1;
    add('frameA', '지상 골조', 'frame', 'frame', A * sys.cost * fAll * formF * winF, sys.short + ' ' + sys.cost + '만원/㎡ × 할증 ' + r2(fAll) + (formF !== 1 ? ' × 거푸집 ' + r2(formF) : '') + (winF > 1.001 ? ' × 겨울 보양 ' + r2(winF) : '') + (sys.prov ? ' · 임시 단가' : ''));
    if (B > 0) add('frameB', '지하 골조', 'frame', 'sub', B * U.frameBelow, 'RC ' + U.frameBelow + '만원/㎡');
    // 외장·지붕
    // 외장 시공 방식: 비계 설치·해체 1.8, 곤돌라 0.6만원/㎡(가정). 유닛 방식은 외장이 유닛 커튼월이 아니면 8% 가산(가정)
    const em = P.env.id, envAdd = em === 'scaffold' ? 1.8 : em === 'gondola' ? 0.6 : 0, envMul = em === 'unit' && env.id !== 'cw_unit' ? 1.08 : 1;
    add('env', '외장', 'env', 'env', f.envArea * (env.cost * (1 + 0.5 * f.irr) * (f.H > 100 ? 1.1 : 1) * envMul + envAdd), env.name + ' ' + env.cost + '만원/㎡ × ' + int(f.envArea) + ' ㎡' + (envAdd ? ' + ' + P.env.opt.n.split('(')[0].trim() + ' ' + envAdd : '') + (envMul > 1 ? ' × 유닛 제작 1.08' : ''));
    add('roof', '지붕·방수', 'env', 'env', f.roofArea * U.roof, int(f.roofArea) + ' ㎡');
    // 마감·설비
    // 마감 방식: 그 용도의 권장 방식 대비 습식 1.0·건식 1.03·공장 제작 1.06(가정)
    const FINC = { wet: 1.0, dry: 1.03, prefab: 1.06 }, finF = FINC[P.fin.id] / FINC[P.fin.rec.id];
    add('fin', '내부 마감', 'fin', 'fin', A * use.fin * grade.f * finF + B * U.finBelow, grade.name + ' · 지상 ' + Math.round(use.fin * grade.f * finF) + '만원/㎡' + (finF !== 1 ? ' (' + P.fin.opt.n.split('(')[0].trim() + ')' : ''));
    add('mech', '기계설비', 'mep', 'mep', A * use.mech + B * U.mechBelow, '지상 ' + use.mech + '만원/㎡');
    add('elec', '전기·통신', 'mep', 'mep', A * use.elec + B * U.elecBelow, '지상 ' + use.elec + '만원/㎡');
    const nEl = f.nAbove >= 2 || f.nBelow >= 1 ? Math.max(1, Math.ceil(A / use.elevPer)) + (f.nAbove >= 30 ? 2 : 0) : 0;
    add('elev', '승강기', 'mep', 'fin', nEl * (6500 + 420 * (f.nAbove + f.nBelow) * (f.nAbove > 25 ? 1.8 : 1)), nEl + '대');
    add('special', '용도 특수 설비', 'etc', 'fin', A * use.special, use.special + '만원/㎡');
    add('land', '조경·부대토목', 'etc', 'land', f.fpA * U.landscape, '건축면적만큼의 외부공간 가정');

    const direct = lines.reduce((a, l) => a + l.amt, 0);
    const months = sc.months;
    const urban = s.site === 'urban';
    const commonFix = direct * (s.rFix / 100 + (urban ? 0.012 : 0));
    const commonTime = direct * (s.rMon / 100) * months;
    const common = commonFix + commonTime;
    const oh = (direct + common) * s.rOH / 100;
    const cont = (direct + common + oh) * s.rCont / 100;
    const base = direct + common + oh + cont;

    // 월별 기성
    const M = Math.max(1, Math.ceil(sc.total / DAY));
    const monthly = [];
    for (let m = 0; m < M; m++) monthly.push({ ground: 0, frame: 0, env: 0, mep: 0, fin: 0, etc: 0, ind: 0, esc: 0 });
    const taskById = {};
    for (const t of sc.tasks) taskById[t.id] = t;
    for (const l of lines) {
      const t = (sc.costSpan && sc.costSpan[l.task]) || taskById[l.task] || taskById.fin;
      const a = t.start, b = Math.max(t.end, a + 1);
      for (let m = 0; m < M; m++) {
        const ov = Math.max(0, Math.min(b, (m + 1) * DAY) - Math.max(a, m * DAY));
        if (ov > 0) monthly[m][l.grp] += l.amt * ov / (b - a);
      }
    }
    const indProp = commonFix + oh + cont;
    const pb = parseYM(D.PRICE_BASE);
    const offset = (sc.start.y * 12 + sc.start.m) - (pb.y * 12 + pb.m);
    let esc = 0, peak = 0, peakM = 0;
    const cum = [];
    let run = 0;
    for (let m = 0; m < M; m++) {
      const mo = monthly[m];
      const dm = mo.ground + mo.frame + mo.env + mo.mep + mo.fin + mo.etc;
      mo.ind = indProp * (direct > 0 ? dm / direct : 0) + commonTime / M;
      const yrs = Math.max(0, (offset + m + 0.5) / 12);
      mo.esc = (dm + mo.ind) * (Math.pow(1 + s.rEsc / 100, yrs) - 1);
      esc += mo.esc;
      mo.total = dm + mo.ind + mo.esc;
      if (mo.total > peak) { peak = mo.total; peakM = m; }
      run += mo.total; cum.push(run);
      const dt = monthOf(sc.start, m * DAY + 1);
      mo.label = dt.y + '.' + String(dt.m).padStart(2, '0'); mo.y = dt.y; mo.mo = dt.m;
    }
    const build = base + esc;                        // 공사비(부가세 별도)
    const feeR = D.COSTREF.fee, fee = s.fee ? build * (feeR.design + feeR.sup) / 100 : 0;
    const vat = s.vat ? (build + fee) * 0.1 : 0;
    const total = build + fee + vat;
    const gfa = A + B;
    // 실적 자료와 견줄 값: 예비비·물가상승·설계감리비를 뺀 공사비(조달청 자료는 실시설계가 끝난 뒤의 금액이라 예비비가 없음)
    const cmp = gfa > 0 ? (base - cont) * (s.vat ? 1.1 : 1) / gfa : 0;
    const K = D.COSTREF.k2526, vdiv = s.vat ? 1 : 1.1;
    const pr = D.COSTREF.pub[use.id];
    const ref = { cmp, vat: !!s.vat, reg, regionOn: regionF !== 1, scaleF, pub: pr ? { q: pr[0].map((x) => x * K / vdiv * regionF), n: pr[1], name: pr[2] } : null,
      apt: use.id === 'apt' || use.id === 'mixed' || use.id === 'house' ? { base: D.COSTREF.apt.base / vdiv, baseB: D.COSTREF.apt.baseB / vdiv, redev: D.COSTREF.apt.redev * K * (s.vat ? 1.1 : 1) } : null,
      old: use.bench };
    ref.src = ref.pub ? 'pub' : ref.apt ? 'apt' : 'old';
    // 실적 자료가 없는 용도는 예전 참고 범위(예비비·물가 포함 기준)와 견준다
    const cmpV = ref.src === 'old' ? build * (s.vat ? 1.1 : 1) / Math.max(1, gfa) : cmp;
    const range = ref.pub ? [ref.pub.q[0], ref.pub.q[2]] : ref.apt ? [(ref.apt.base * A + ref.apt.baseB * B) / Math.max(1, gfa), ref.apt.redev * 1.35] : [use.bench[0] * (s.vat ? 1.1 : 1), use.bench[1] * (s.vat ? 1.1 : 1)];
    const groups = GROUPS.map((g) => ({ id: g.id, name: g.name, amt: lines.filter((l) => l.grp === g.id).reduce((a, l) => a + l.amt, 0) }));
    return {
      lines, groups, direct, common, commonTime, oh, cont, esc, total, base, gfa, build, fee, vat, ref, range, cmp, cmpV,
      perM2: gfa > 0 ? total / gfa : 0, perPy: gfa > 0 ? total / gfa * 3.3058 : 0,
      monthly, cum, peak, peakLabel: monthly[peakM].label, fac, fAll, nEl,
      bench: range, half: cum.findIndex((c) => c >= build / 2)
    };
  }

  function evaluate(f, s) {
    const d = derive(f, s);
    const st = structure(f, s, d);
    const sc = schedule(f, s, d);
    const bd = build(f, s, d, sc);
    const co = cost(f, s, d, sc);
    sc.bench = benchDays(f, s, co);
    // 가이드라인 제3장: 산식 값(Y)에 준비·정리기간을 더한 기간(B)과 견줘 ±20%를 벗어나면 다시 검토
    if (sc.bench) { sc.bench.full = (sc.bench.days + sc.prepDays + sc.closeDays) / DAY; sc.bench.dev = sc.total / DAY / sc.bench.full - 1; }
    return { d, st, sc, bd, co };
  }

  // ───────────────────────── 절감 대안 ─────────────────────────
  function savings(f, s, base) {
    const { use, sys, env, grade } = ctx(f, s);
    const items = [];
    const feasible = (ev) => !ev.st.some((c) => (c.id === 'span' || c.id === 'floors' || c.id === 'cant') && c.status === 'bad');
    const tryIt = (id, title, how, tradeoff, f2, s2) => {
      const ev = evaluate(f2, s2);
      const save = base.co.total - ev.co.total;
      const dm = ev.sc.months - base.sc.months;
      if (save > base.co.total * 0.002) items.push({ id, title, how, tradeoff, save, pct: save / base.co.total, dMonths: dm, f2, s2 });
      return ev;
    };
    const cp = (o, x) => Object.assign({}, o, x);

    // 구조 형식
    let best = null;
    for (const alt of D.SYSTEMS) {
      // 용도에 맞지 않는 형식과, 단가가 아직 임시값인 형식은 절감 대안으로 권하지 않는다
      if (alt.id === sys.id || alt.prov || fitOf(alt, use).level === 'warn') continue;
      const s2 = cp(s, { system: alt.id });
      const ev = evaluate(f, s2);
      if (!feasible(ev)) continue;
      if (!best || ev.co.total < best.ev.co.total) best = { alt, ev, s2 };
    }
    if (best && base.co.total - best.ev.co.total > base.co.total * 0.003) {
      const dm = best.ev.sc.months - base.sc.months;
      const t = best.alt.trade;
      items.push({
        id: 'system', title: '구조 형식을 ' + J(best.alt.short, '로') + ' 변경',
        how: '현재 스팬 ' + r1(base.d.sp.typ) + ' m와 지상 ' + f.nAbove + '층 조건이면 ' + J(best.alt.name, '로') + '도 지을 수 있습니다. 골조 단가가 ㎡당 ' + sys.cost + '만원에서 ' + best.alt.cost + '만원으로 바뀝니다.',
        tradeoff: t, save: base.co.total - best.ev.co.total, pct: (base.co.total - best.ev.co.total) / base.co.total, dMonths: dm, f2: f, s2: best.s2
      });
    }
    // 스팬
    const sp = base.d.sp;
    if (0.7 * sp.typ + 0.3 * sp.max > sys.ecoHi + 0.3 || sp.max > sys.ecoHi + 1) {
      tryIt('span', '긴 스팬 구간에 기둥 추가', '최대 ' + r1(sp.max) + ' m 구간을 ' + sys.ecoHi + ' m 이내로 나누면 보 춤과 철근·강재량이 줄어듭니다.', '기둥이 생기는 만큼 공간의 개방감과 가변성이 줄어듭니다. 꼭 필요한 대공간인지 먼저 판단하세요.',
        cp(f, { typSpan: Math.min(f.typSpan, sys.ecoHi), maxSpan: Math.min(f.maxSpan, sys.ecoHi), wallSpan: f.wallSpan ? Math.min(f.wallSpan, sys.ecoHi) : f.wallSpan }), s);
    }
    // 지하층
    if (f.nBelow >= 1) {
      const n = f.nBelow, k = (n - 1) / n;
      tryIt('basement', '지하층을 ' + n + '개 층에서 ' + (n - 1) + '개 층으로 축소', '지하는 흙막이·굴착·두꺼운 골조가 겹쳐 같은 면적의 지상층보다 훨씬 비쌉니다. 한 층을 줄이면 굴착 깊이가 약 ' + r1(f.depth / n) + ' m 줄어듭니다.', '주차 대수와 기계·전기실 면적을 지상이나 다른 방식(기계식 주차, 옥상 설비)으로 해결해야 합니다. 법정 주차 대수를 먼저 확인하세요.',
        cp(f, { nBelow: n - 1, gfaB: f.gfaB * k, depth: f.depth * k, fpB: n - 1 > 0 ? f.fpB : 0 }), s);
    }
    // 외장
    const lightUse = use.id === 'factory' || use.id === 'logistics';
    const cheaper = D.ENVELOPES.filter((e) => e.cost <= env.cost * 0.8 && (e.id !== 'sandwich' || lightUse)).sort((a, b) => b.cost - a.cost)[0];
    if (cheaper) {
      tryIt('envelope', '외장을 ' + J(cheaper.name, '로') + ' 변경', '외피 ' + int(f.envArea) + ' ㎡에 ㎡당 ' + env.cost + '만원인 ' + env.name + ' 대신 ' + cheaper.cost + '만원인 ' + J(cheaper.name, '을') + ' 씁니다. 주 입면만 원래 재료로 남기는 절충도 가능합니다.', '입면의 인상과 단열·채광 성능이 달라집니다. 창 면적 비율을 함께 조정하세요.', f, cp(s, { envelope: cheaper.id }));
    }
    // 층고
    if (base.d.clearMargin >= 0.2 && f.nAbove >= 2) {
      const dh = Math.min(0.4, Math.floor((base.d.clearMargin - 0.05) * 20) / 20);
      if (dh >= 0.1) {
        const H2 = f.H - dh * f.nAbove;
        tryIt('floorh', '층고를 ' + Math.round(dh * 1000) + ' mm씩 축소', '천장고에 ' + Math.round(base.d.clearMargin * 1000) + ' mm 여유가 있습니다. 층고를 줄이면 외피 면적과 기둥·벽·수직 배관 길이가 함께 줄어듭니다.', '설비 공간 여유가 사라지므로 덕트 경로를 미리 조율해야 합니다.',
          cp(f, { fhTyp: f.fhTyp - dh, fhMax: Math.max(f.fhMax - dh, f.fhTyp - dh), H: H2, envArea: f.envArea * H2 / f.H }), s);
      }
    }
    if (f.cant > sys.cantOk) tryIt('cant', '캔틸레버를 ' + sys.cantOk + ' m 이하로 축소', r1(f.cant) + ' m 내민 구조는 뿌리 쪽 보와 뒷받침 구조, 가설 지지에 비용이 듭니다.', '매스의 조형이 달라집니다. 끝에 가는 기둥을 세워 형태를 유지하는 방법도 있습니다.', cp(f, { cant: sys.cantOk }), s);
    if (f.transfers > 0) tryIt('transfer', '받침 없는 기둥 ' + f.transfers + '개를 아래층까지 연장', '전이보를 없애면 그 층의 깊은 보와 고밀도 배근, 층고 추가분이 사라집니다.', '아래층(로비·주차장)에 기둥이 생깁니다.', cp(f, { transfers: 0, transferRatio: 0 }), s);
    if (f.irr >= 0.08) tryIt('irr', '사선·곡면 부재를 직교 체계로 정리', '비정형 부재 ' + Math.round(f.irr * 100) + '%를 줄이면 거푸집·외장 패널을 표준 규격으로 쓸 수 있습니다.', '형태의 특징이 약해집니다. 눈에 띄는 한두 곳에만 비정형을 남기세요.', cp(f, { irr: 0.02 }), s);
    if (f.rep < 0.75 && f.nAbove >= 5) tryIt('rep', '층별 평면을 통일해 반복률 높이기', '지금은 같은 평면이 ' + Math.round(f.rep * 100) + '%뿐입니다. 외곽선과 코어를 맞추면 거푸집·외장 유닛을 돌려 쓸 수 있습니다.', '층마다 다른 평면이 주는 공간 다양성이 줄어듭니다.', cp(f, { rep: 0.9 }), s);
    if (grade.id !== 'eco') {
      const g2 = grade.id === 'high' ? D.GRADES[1] : D.GRADES[0];
      tryIt('grade', '내부 마감 수준을 ' + J(g2.name, '로') + ' 조정', '마감 단가를 ㎡당 ' + Math.round(use.fin * grade.f) + '만원에서 ' + Math.round(use.fin * g2.f) + '만원으로 낮춥니다. 로비·주요 실은 유지하고 후면 공간부터 낮추세요.', '사용자가 직접 보고 만지는 품질이 낮아집니다.', f, cp(s, { grade: g2.id }));
    }
    items.sort((a, b) => b.save - a.save);
    // 모두 적용했을 때(중복 효과 제거)
    let f3 = Object.assign({}, f), s3 = Object.assign({}, s);
    for (const it of items) {
      for (const k of Object.keys(it.f2)) if (it.f2[k] !== f[k] && k !== 'auto' && k !== 'floors' && k !== 'markers' && k !== 'counts') f3[k] = it.f2[k];
      for (const k of Object.keys(it.s2)) if (it.s2[k] !== s[k]) s3[k] = it.s2[k];
    }
    let all = 0;
    if (items.length) { const ev = evaluate(f3, s3); all = Math.max(0, base.co.total - ev.co.total); }
    const monthSave = base.co.direct * (s.rMon / 100) * (1 + s.rOH / 100) * (1 + s.rCont / 100);
    return { items: items.map(({ f2, s2, ...rest }) => rest), all, allPct: all / base.co.total, monthSave };
  }

  // ───────────────────────── 위험 ─────────────────────────
  // 범위: 공사비 초과, 공기 지연, 안전사고, 품질. 인허가·민원·자금 같은 사업 위험은 넣지 않는다.
  // 수치는 실적 자료(D.RISKREF)에서 가져오고, 자료가 없는 항목은 등급으로만 둔다(모의 계산에 넣지 않음).
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function risks(f, s, ev) {
    const { use, sys, soil, env } = ctx(f, s);
    const d = ev.d, sc = ev.sc, co = ev.co, P = d.plan, RR = D.RISKREF;
    const urban = s.site === 'urban';
    const rcLike = !!sys.wet;
    const gfa = f.gfaA + f.gfaB;
    const B0 = co.build - co.cont; // 예비비를 뺀 공사비: 초과율의 기준
    const R = [], links = [];
    const pick = (k) => (P[k] ? P[k].id : '');
    const link = (k, text, dir) => { if (P[k]) links.push({ stage: P[k].stage.name, pick: P[k].opt.n, auto: P[k].auto, text, dir }); };
    const X = (m) => '×' + r2(m);

    // ── 1 실적 자료로 수치를 정한 요인 ──
    // 견적의 흩어짐: 같은 유형·연도·지역·규모의 공공 건축물 사이에서 ㎡당 공사비가 흩어진 정도(로그 표준편차)
    const sigma = gfa < 5000 ? RR.costSD.small : gfa >= 10000 ? RR.costSD.large : RR.costSD.all;
    // 공사 중 설계 변경: 실적 평균 횟수 × 계획안 조건 배율(배율은 가정)
    const geo = pick('geo') || 'boring', clash = d.clearMargin < 0.15;
    const gF = geo === 'pit' ? 1.6 : geo === 'boringGeo' ? 0.6 : 1;
    const mC = clamp(1 + 0.8 * f.irr + (clash ? 0.2 : 0) + (f.transfers > 0 ? 0.15 : 0) + (f.nBelow >= 3 ? 0.15 : 0) + (geo === 'pit' ? 0.15 : geo === 'boringGeo' ? -0.1 : 0) - (f.irr < 0.08 && f.rep >= 0.8 ? 0.15 : 0), 0.6, 1.8);
    const lamC = RR.change.perProject * mC;
    if (geo !== 'boring') link('geo', '지반·지하 조건 차이 가능성 ' + X(gF) + ', 설계 변경 횟수 ' + (geo === 'pit' ? '+0.15' : '−0.10'), geo === 'pit' ? 1 : -1);
    // 물가: 기준 시점부터 돈이 나가는 시점(공사 중간쯤)까지의 햇수. 지난 10년의 해마다 상승률에서 뽑는다
    const pb = parseYM(D.PRICE_BASE);
    const Tc = Math.max(0.25, ((sc.start.y - pb.y) * 12 + (sc.start.m - pb.m) + sc.months * 0.55) / 12);
    const PR = RR.price.rates;
    // 안전: 노무비 ÷ 연간 임금 = 연인원, 여기에 건설업 평균 재해율·사고사망만인율
    const SF = RR.safety;
    const manYears = (co.base - co.cont) * SF.laborShare / (SF.wage / 10000 * SF.days);
    const pFatal = 1 - Math.exp(-manYears * SF.fatal / 10000), injuries = manYears * SF.injury / 100;
    // 공기 지연 사유: 공공 건축 110건의 발생률·평균 일수 × 계획안 조건 배율(배율은 가정)
    const DE = RR.delay, evs = [];
    const dAdd = (key, name, mult, days, why, act) => {
      const src = DE[key], p = clamp(src[0] / DE.n * mult, 0, 0.9);
      if (p > 0.005 && days > 5) evs.push({ id: key, name, p, days, base: src[0], mult, why, act });
    };
    const mean = (key) => DE[key][1] / DE[key][0];
    dAdd('change', '공사 중 설계 변경', clamp(mC, 0.7, 1.4), mean('change'), '계획안 단계라 구조·설비 상세가 아직 없고' + (f.irr > 0.15 ? ' 비정형 부위가 ' + Math.round(f.irr * 100) + '%이며' : '') + (clash ? ' 천장 속 여유가 부족해' : '') + ' 시공 중에 도면이 바뀔 가능성이 있습니다. 발주자 요구로 바뀌는 경우도 이 실적에 섞여 있습니다', '실시설계 전에 구조·설비와 층고·코어·주 경로를 확정하고, 3D 모델로 간섭을 미리 잡습니다.');
    // 겨울: 바깥에서 하는 토공·기초·골조가 추운 달(하루 평균 5℃ 미만이 보름 이상)에 걸리는지 본다.
    // 공정표에 이미 넣은 겨울 손실(보양으로 느려진 날 + 혹한 비작업일)은 뺀다
    let coldIn = sc.winterAdd || 0, coldOut = 0;
    for (const m of sc.cal || []) if ((m.cls === 'frame' || m.cls === 'earth') && m.avg5 >= 15) { coldOut++; if (m.el && m.el.cold) coldIn += m.el.cold; }
    const wOn = coldOut >= 1, wDays = Math.max(0, mean('winter') - coldIn), wStop = pick('winter') === 'stop' && sc.winterDays >= 30;
    dAdd('winter', '겨울철 공사 중지', wOn ? (rcLike ? 1 : 0.6) : 0.3, wDays, wOn ? '토공·기초·골조 기간 중 ' + coldOut + '개월이 추운 달에 걸립니다. 실적 평균 ' + Math.round(mean('winter')) + '일에서 공정표에 이미 넣은 겨울 손실 ' + Math.round(coldIn) + '일을 뺐습니다' + (rcLike ? '' : '. 콘크리트 골조가 아니라 실적 평균의 0.6배로 봤습니다') : '토공·기초·골조가 추운 달에 걸리지 않아 실적 평균의 0.3배로 봤습니다', '착공 시기를 조정해 기초와 저층 골조가 한겨울을 피하게 하거나, 겨울에 걸리는 층을 공장 제작 부재로 바꿉니다.');
    if (P.winter && sc.winterDays >= 30) link('winter', wStop ? '중지 기간을 공정표에 이미 넣어 추가 지연 위험이 ' + (wDays > 5 ? '평균 ' + Math.round(wDays) + '일로 줄어듦' : '없음') : '공정표에는 능률 저하만 넣어, 한파가 길면 멈출 위험이 남음(평균 ' + Math.round(wDays) + '일)', wStop ? -1 : 1);
    const gm = (f.nBelow === 0 ? 0.4 : 1 + 0.25 * (f.nBelow - 1)) * (soil.soft ? 1.4 : 1) * (soil.rock ? 1.3 : 1) * gF;
    dAdd('ground', '지반·지하 조건이 조사와 다름', gm, mean('ground'), (f.nBelow > 0 ? '지하 ' + f.nBelow + '개 층(약 ' + r1(d.depth) + ' m)을 파는 동안 ' : '기초를 파는 동안 ') + '예상과 다른 지층, 묻힌 장애물, 지하수를 만날 수 있습니다' + (P.geo ? '. 지반 조사는 ' + P.geo.opt.n + '로 계획했습니다' : ''), '시추 지점을 늘리고 물리탐사를 함께 해 구멍 사이의 지층 변화를 확인합니다. 시공·공정 탭의 지반 조사 방법을 바꾸면 이 가능성이 달라집니다.');
    const fab = sys.mat === 'steel' || sys.mat === 'src' || sys.id === 'pc' || sys.id === 'modular', unitEnv = pick('env') === 'unit', preFin = pick('fin') === 'prefab';
    const sm = 1 + (fab ? 0.3 : 0) + (unitEnv ? 0.2 : 0) + (preFin ? 0.1 : 0);
    dAdd('supply', '자재·공장 제작품 납품 지연', sm, mean('supply'), sm > 1 ? '공장에서 만들어 오는 부재(' + [fab ? '골조' : '', unitEnv ? '유닛 외장' : '', preFin ? '욕실·설비 모듈' : ''].filter(Boolean).join('·') + ')의 비중이 커 제작·운반 일정에 묶입니다' : '주요 자재가 제때 들어오지 않으면 뒤 공정이 밀립니다. 실적은 발주자가 대 주는 자재(관급 자재)의 지연입니다', '제작 기간이 긴 자재는 골조 착수 전에 발주하고 승인 도면 일정을 공정표에 넣습니다.');
    if (unitEnv) link('env', '납품 지연 가능성 +0.2배(공장 제작 일정에 묶임)', 1);
    if (preFin) link('fin', '납품 지연 가능성 +0.1배(공장 제작 일정에 묶임)', 1);
    dAdd('weather', '예상보다 나쁜 날씨', 1, mean('weather'), '평년 기상으로 잡은 비작업일보다 비·폭염이 많은 해가 있습니다', '토공과 골조가 장마·한여름에 몰리지 않게 착공 시기를 잡습니다.');
    dAdd('other', '그 밖의 사유', 1, mean('other'), '실적에서 따로 분류되지 않은 사유입니다', '공정표에 여유 기간을 둡니다.');
    if (pFatal > 0.005) evs.push({ id: 'fatal', name: '사망사고로 인한 작업 중지', p: pFatal, days: SF.stopDays, base: 0, mult: 1, why: '투입 인력 약 ' + int(manYears) + '명·년에 건설업 평균 사고사망만인율 ' + SF.fatal + '‱를 곱한 값입니다. 중지 기간 ' + SF.stopDays + '일은 가정입니다', act: '추락·끼임·무너짐 위험 작업을 공정표에 표시하고 작업 전 점검을 합니다.' });

    // ── 2 모의 계산: 실적 수치가 있는 요인만 ──
    const N = 4000, rand = rng(20261226);
    const nrm = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
    const expo = (m) => -Math.log(1 - rand()) * m;
    const pois = (lam) => { const L = Math.exp(-lam); let k = 0, p = 1; do { k++; p *= rand(); } while (p > L && k < 60); return k - 1; };
    const A4 = () => new Float64Array(N);
    const over = A4(), delay = A4(), fa = { est: A4(), change: A4(), price: A4(), time: A4() };
    const tRate = (s.rMon / 100) * co.direct / B0 * 100; // 한 달 지연의 간접비(%)
    for (let i = 0; i < N; i++) {
      const ef = Math.exp(sigma * nrm());
      let g = 0; for (let k = pois(lamC); k > 0; k--) g += Math.min(25, expo(RR.change.each));
      let pr = 0; for (let t = Tc; t > 0; t -= 1) pr += Math.min(1, t) * (PR[Math.floor(rand() * PR.length)] - s.rEsc);
      let days = 0; for (const x of evs) if (rand() < x.p) days += expo(x.days);
      const mo = days / DAY, tm = mo * tRate;
      over[i] = (ef * (1 + g / 100) - 1) * 100 + pr + tm; delay[i] = mo;
      fa.est[i] = (ef - 1) * 100; fa.change[i] = g; fa.price[i] = pr; fa.time[i] = tm;
    }
    const sorted = (a) => Array.from(a).sort((x, y) => x - y);
    const q = (arr, p) => arr[Math.min(arr.length - 1, Math.floor(arr.length * p))];
    const avg = (a) => { let t = 0; for (const v of a) t += v; return t / a.length; };
    const so = sorted(over), sd = sorted(delay);
    const FN = { est: '견적 자체의 흩어짐', change: '공사 중 설계 변경', price: '물가 변동', time: '지연에 따른 현장 관리비' };
    const factors = Object.keys(fa).map((k) => { const a = sorted(fa[k]); return { id: k, name: FN[k], lo: q(a, 0.1), mid: q(a, 0.5), hi: q(a, 0.9), mean: avg(a) }; });
    factors.push({ id: 'all', name: '모두 합친 결과', lo: q(so, 0.1), mid: q(so, 0.5), hi: q(so, 0.9), mean: avg(so), total: true });
    const lo = -30, hi = 70, nb = 20, bins = new Array(nb).fill(0);
    for (const v of over) bins[clamp(Math.floor((v - lo) / (hi - lo) * nb), 0, nb - 1)]++;
    const contPct = co.cont / B0 * 100;
    let cov = 0; for (const v of over) if (v <= contPct) cov++;
    const scale = co.total / co.build; // 설계·감리비와 부가세를 넣기로 했으면 같은 비율로
    const at = (p) => B0 * (1 + p / 100) * scale;
    const p10 = q(so, 0.1), p50 = q(so, 0.5), p80 = q(so, 0.8), p90 = q(so, 0.9);
    const FM = {}; for (const x of factors) FM[x.id] = x;

    // ── 3 목록: 실적 수치가 있는 항목 ──
    const lvM = (m) => (m >= 1.5 ? 'bad' : m >= 1.2 ? 'warn' : 'ok');
    const tagM = (m) => (m >= 1.2 ? '평균의 ' + r2(m) + '배' : m <= 0.8 ? '평균의 ' + r2(m) + '배' : '평균 수준');
    const pct = (v) => (v >= 0 ? '+' : '−') + r1(Math.abs(v)) + '%';
    R.push({ id: 'est', kind: 'data', cat: '공사비', name: FN.est, level: gfa < 5000 ? 'warn' : 'ok', tag: gfa < 5000 ? '작은 건물이라 큼' : '평균 수준', meta: '10번 중 8번 ' + pct(FM.est.lo) + ' ~ ' + pct(FM.est.hi), basis: '조달청 공공 건축물 1,226건에서 유형·연도·지역·규모가 같을 때 ㎡당 공사비가 흩어진 정도', why: '계획안 단계의 금액은 마감 수준, 설비 사양, 대지 조건처럼 아직 정해지지 않은 것에 따라 달라집니다' + (gfa < 5000 ? '. 5천㎡ 미만의 작은 건물은 흩어짐이 더 큽니다' : gfa >= 10000 ? '. 1만㎡ 이상의 큰 건물은 흩어짐이 조금 작습니다' : ''), act: '마감 등급과 주요 설비 방식을 일찍 정하고, 설계가 진행될 때마다 금액을 다시 계산합니다.' });
    R.push({ id: 'chg', kind: 'data', cat: '공사비', name: '공사 중 설계 변경으로 인한 증액', level: lvM(mC), tag: tagM(mC), meta: '평균 ' + r1(lamC) + '회, 한 번에 공사비의 약 ' + RR.change.each + '% · 10번 중 8번 ' + pct(FM.change.lo) + ' ~ ' + pct(FM.change.hi), basis: '공공·문화체육시설(100억 원 이상) 실적: 건당 ' + RR.change.perProject + '회, 평균 +' + RR.change.total + '%' + (Math.abs(mC - 1) > 0.01 ? ' × 조건 배율 ' + r2(mC) + '(가정)' : ''), why: '도면과 현장 조건이 다르거나 도면끼리 맞지 않아 생기는 변경입니다. 발주자 요구로 바뀐 것도 이 실적에 섞여 있습니다' + (mC > 1.05 ? '. 이 계획안은 ' + [f.irr > 0.1 ? '비정형 부위' : '', clash ? '천장 속 여유 부족' : '', f.transfers > 0 ? '전이 구조' : '', f.nBelow >= 3 ? '깊은 지하' : '', geo === 'pit' ? '간이 지반 조사' : ''].filter(Boolean).join(', ') + ' 때문에 평균보다 크게 봤습니다' : ''), act: '구조·설비·건축 도면을 겹쳐 보는 검토를 실시설계에 넣고, 지반 조사를 충분히 합니다.' });
    const prGap = RR.price.mean - s.rEsc;
    R.push({ id: 'price', kind: 'data', cat: '공사비', name: '자재·노무비 물가 변동', level: prGap >= 2 ? 'warn' : 'ok', tag: prGap >= 2 ? '잡은 상승률이 낮음' : '평균 수준', meta: '10번 중 8번 ' + pct(FM.price.lo) + ' ~ ' + pct(FM.price.hi) + ' · 공사 중간 시점까지 약 ' + r1(Tc) + '년', basis: '조달청 자료의 연도별 공사비 수준(2015~2025): 해마다 −0.7% ~ +15.1%, 평균 ' + RR.price.mean + '%, 가운데 값 ' + r1(RR.price.median) + '%', why: '물가를 연 ' + r1(s.rEsc) + '%로 잡았지만 실제 상승률은 해마다 크게 달랐습니다. 지난 10년의 상승률에서 무작위로 뽑아 잡은 값과의 차이를 계산했습니다', act: '주요 자재는 일찍 발주하고, 계약에 물가 변동 조정 조항을 둡니다.' });
    const evSorted = evs.slice().sort((a, b) => b.p * b.days - a.p * a.days);
    for (const x of evSorted) R.push({ id: 'd_' + x.id, kind: 'data', cat: x.id === 'fatal' ? '안전' : '공기', name: x.name, level: x.id === 'fatal' ? 'ok' : lvM(x.mult), tag: x.id === 'fatal' ? '건설업 평균' : tagM(x.mult), p: x.p, days: x.days, meta: '가능성 ' + Math.round(x.p * 100) + '% · 생기면 평균 ' + Math.round(x.days) + '일', basis: x.id === 'fatal' ? '고용노동부 산업재해 통계(2024)' : '공공 건축 ' + DE.n + '건 중 ' + x.base + '건(' + Math.round(x.base / DE.n * 100) + '%)' + (Math.abs(x.mult - 1) > 0.01 ? ' × 조건 배율 ' + r2(x.mult) + '(가정)' : ''), why: x.why, act: x.act });

    // ── 4 목록: 실적 수치가 없어 등급으로만 두는 항목 ──
    const add = (id, cat, name, p, c, dl, why, act) => { if (p >= 0.03) R.push({ id, kind: 'grade', cat, name, p: clamp(p, 0.03, 0.8), c, dl, why, act }); };
    for (const it of P.list) if (it.bad) add('m_' + it.stage.id, ['crane', 'wall', 'support'].indexOf(it.stage.id) >= 0 ? '안전' : '품질', it.stage.name + ': 조건에 맞지 않는 공법', 0.4, [0.5, 3], [0.5, 2], it.opt.n + '을 골랐는데, ' + it.bad, '시공·공정 탭에서 권장 공법(' + it.opts.find((o) => o.id === it.rec.id).n + ')으로 바꾸거나 보완 대책을 세웁니다.');
    const wall = pick('wall'), sup = pick('support'), wet = s.water || soil.soft;
    const tight = { sheet: 1, scw: 1, slurry: 1 }[wall], open = { hpile: 1, slope: 1 }[wall], stiff = { slurry: 1, cip: 1 }[wall];
    if (f.nBelow >= 1) {
      const wm = (wet && open ? 1.3 : 1) * (stiff ? 0.7 : 1) * (sup === 'topdown' ? 0.6 : 1) * (s.adjacent && wall === 'hpile' ? 1.2 : 1);
      add('retain', '안전', '흙막이 변형과 인접 지반 침하', (0.05 + 0.04 * f.nBelow + (soil.soft ? 0.12 : 0) + (s.adjacent ? 0.1 : 0) + (s.water ? 0.05 : 0)) * wm, [0.5, 3], [0.5, 3], '굴착 깊이 ' + r1(d.depth) + ' m' + (s.adjacent ? ', 인접 건물 근접' : '') + (soil.soft ? ', 연약 지반' : '') + (P.wall ? ', 흙막이 벽은 ' + P.wall.opt.n : '') + (wet && open ? '(물을 막지 못해 지하수와 함께 흙이 빠질 수 있음)' : ''), '굴착 단계마다 벽의 기울기와 주변 침하를 계측하고, 기준을 넘으면 멈추는 절차를 정합니다.');
      if (Math.abs(wm - 1) > 0.01) { if (P.wall && (stiff || (wet && open) || (s.adjacent && wall === 'hpile'))) link('wall', '흙막이 변형·침하 가능성 등급 ' + X((wet && open ? 1.3 : 1) * (stiff ? 0.7 : 1) * (s.adjacent && wall === 'hpile' ? 1.2 : 1)), stiff && !(wet && open) ? -1 : 1); if (sup === 'topdown') link('support', '흙막이 변형·침하 가능성 등급 ×0.60(바닥판이 버팀 역할)', -1); }
    }
    if (f.nBelow >= 2 && wet) {
      const wm = tight ? 0.6 : open ? 1.6 : 1.1;
      add('water', '품질', '지하수 유입과 물막이 실패', (0.12 + 0.05 * f.nBelow) * wm, [0.3, 1.5], [0.5, 2], '지하 ' + f.nBelow + '개 층, ' + (s.water ? '지하수위 높음' : '연약 지반') + (P.wall ? ', 흙막이 벽은 ' + P.wall.opt.n + (tight ? '(물을 막는 벽)' : open ? '(물을 막지 못하는 벽)' : '(말뚝 사이 틈에 차수 보강 필요)') : ''), '물을 막는 흙막이 벽과 영구 배수 또는 부력 방지 앵커를 설계에 반영합니다.');
      link('wall', '지하수 유입 가능성 등급 ' + X(wm), tight ? -1 : 1);
    }
    if (f.nBelow >= 1 && soil.rock) add('rock', '공기', '암반 굴착 지연', 0.4, [0.3, 1.2], [0.5, 2], '암반 지반에 지하 ' + f.nBelow + '개 층', '무진동 파쇄 공법의 비용과 기간을 미리 잡습니다.');
    if (soil.soft) add('settle', '품질', '부등 침하와 말뚝 시공 오차', 0.15 * (pick('found') === 'improve' ? 1.3 : 1), [0.5, 2], [0.5, 2], '연약 지반' + (P.found ? ', 기초는 ' + P.found.opt.n : ''), '지반 조사 지점을 늘리고 말뚝 재하 시험을 계획합니다.');
    if (pick('found') === 'castpile') add('pileq', '품질', '현장타설 말뚝의 품질(구멍 벽 무너짐·바닥 찌꺼기)', 0.15, [0.3, 1.5], [0.3, 1.5], '땅속에서 콘크리트를 치기 때문에 눈으로 확인할 수 없습니다', '말뚝마다 건전도 시험을 하고 바닥 찌꺼기 처리를 검측합니다.');
    const envM = pick('env');
    if (f.H >= 10) {
      const add2 = envM === 'scaffold' ? 0.05 : envM === 'gondola' ? 0.03 : envM === 'unit' ? -0.03 : 0;
      add('fall', '안전', '높은 곳 작업의 추락·낙하물', Math.min(0.5, 0.05 + f.H / 400 + add2), [0.2, 1], [0.3, 2], '높이 ' + r1(f.H) + ' m, 외부 작업 면적 ' + int(f.envArea) + ' ㎡' + (P.env ? ', 외장은 ' + P.env.opt.n : '') + '. 떨어짐은 전체 산업 사고 사망의 ' + SF.fallShare[0] + '~' + SF.fallShare[1] + '%를 차지하는 가장 흔한 유형입니다', '외부 수직 보호망과 먼저 설치하는 안전 난간을 공정표에 넣습니다.');
      if (add2) link('env', '추락·낙하물 가능성 등급 ' + (add2 > 0 ? '+' : '−') + Math.abs(add2 * 100) + '%p(' + (envM === 'unit' ? '외부에서 하는 작업이 줄어듦' : envM === 'scaffold' ? '비계 위 작업이 김' : '매달려 하는 작업') + ')', add2 > 0 ? 1 : -1);
    }
    const formM = pick('form'), lift = { acs: 1, slip: 1, table: 1 }[formM];
    if (d.cranes >= 1 && f.nAbove >= 10) {
      add('crane', '안전', '타워크레인·대형 거푸집 양중 사고', 0.05 + (urban ? 0.05 : 0) + 0.02 * d.cranes + (lift ? 0.03 : 0), [0.2, 1], [0.3, 1.5], P.crane.opt.n + ' ' + d.cranes + '대' + (urban ? ', 도심 대지' : '') + (lift ? ', ' + P.form.opt.n + '을 통째로 올림' : ''), '설치·상승·해체 작업일과 풍속 기준을 관리합니다.');
      if (lift) link('form', '양중 사고 가능성 등급 +3%p(큰 거푸집을 통째로 올림)', 1);
    }
    if (rcLike && f.fhMax >= 5) {
      const dm = formM === 'deck' ? 0.4 : 1;
      add('shore', '안전', '높은 동바리 붕괴(타설 중)', clamp(0.04 + 0.025 * (f.fhMax - 5), 0.04, 0.25) * dm, [0.5, 2.5], [1, 4], f.fhMaxFloor + ' 층고 ' + r1(f.fhMax) + ' m' + (formM === 'deck' ? ', 데크플레이트라 받침 기둥이 적음' : ''), '시스템 동바리 구조 검토와 분할 타설, 또는 데크·공장 제작 부재로 대체합니다.');
      if (formM === 'deck') link('form', '동바리 붕괴 가능성 등급 ×0.40(받침 기둥이 적음)', -1);
    }
    if (sys.id === 'flat') add('punch', '품질', '무량판 전단 보강 누락', 0.08, [0.5, 3], [1, 4], '무량판 구조', '기둥 주변 전단 보강근을 배근 검측 필수 항목으로 지정합니다.');
    if (d.sp.max > sys.ecoHi * 1.3 || f.cant > sys.cantOk + 1.5) add('deflect', '품질', '긴 스팬·캔틸레버의 처짐과 진동', clamp(0.1 + 0.02 * Math.max(d.sp.max - sys.ecoHi, f.cant - sys.cantOk), 0.1, 0.35), [0.3, 2], [0.5, 2], '최대 스팬 ' + r1(d.sp.max) + ' m' + (f.cant > 0.6 ? ', 캔틸레버 ' + r1(f.cant) + ' m' : ''), '솟음(캠버)과 진동 검토를 설계에 넣고, 양생 기간을 지킵니다.');
    if (f.transfers > 0) add('transfer', '품질', '전이층 시공 복잡(촘촘한 배근·두꺼운 콘크리트)', clamp(0.15 + 0.3 * f.transferRatio, 0.15, 0.35), [0.2, 1], [0.3, 1.5], '받침 없는 기둥 ' + f.transfers + '개', '전이보 배근 상세를 3D로 검토하고 수화열 관리 계획을 세웁니다.');
    if (rcLike && wOn && !wStop) add('frost', '품질', '겨울 콘크리트의 초기 동해', 0.2, [0.2, 1], [0.2, 1], '기초·골조 콘크리트를 치는 기간 중 ' + coldOut + '개월이 추운 달에 걸리고 보양하며 타설합니다', '타설 뒤 온도 기록을 남기고, 강도를 확인한 뒤 거푸집을 뗍니다.');
    if (pick('fin') === 'wet') add('wetfin', '품질', '습식 마감의 균열·들뜸', 0.2, [0.2, 1], [0.2, 1], '미장·모르타르·타일 붙임이 많아 건조 수축과 들뜸이 생기기 쉽습니다. 공동주택 하자 판정에서 들뜸·탈락과 균열이 ' + r1(RR.defects.types[1][1] + RR.defects.types[2][1]) + '%입니다', '바탕 건조 기간을 지키고 신축 줄눈을 계획합니다. 건식 마감으로 바꾸면 이 항목이 없어집니다.');
    if (f.irr > 0.15) add('irr', '품질', '비정형 부위 재시공', clamp(0.2 + 0.5 * f.irr, 0.2, 0.6), [0.5, 3], [0.5, 2], '비정형 부재 ' + Math.round(f.irr * 100) + '%', '실물 모형을 만들고 3D 모델로 제작도를 검토합니다.');
    if (clash) add('clash', '품질', '층고 여유 부족으로 구조·설비 간섭', d.clearMargin < 0 ? 0.5 : d.clearMargin < 0.1 ? 0.3 : 0.22, [0.5, 2.5], [0.5, 2], '천장 속 여유 ' + Math.round(d.clearMargin * 1000) + ' mm', '설비 주 경로와 보 관통 위치를 설계 단계에서 확정합니다.');
    if (sys.mat === 'timber' || env.id === 'sandwich' || use.id === 'logistics') add('fire', '안전', '공사 중 화재(용접 불티·가연 단열재)', sys.mat === 'timber' ? 0.1 : 0.07, [1, 6], [1, 6], sys.mat === 'timber' ? '목구조' : '가연성 단열재가 든 패널', '화기 작업 허가제와 임시 소화 설비를 운영합니다.');
    if (['fab', 'datacenter', 'hospital', 'lab', 'hall'].indexOf(use.id) >= 0) add('comm', '공기', '특수 설비 시운전·인증 지연', 0.3, [0.3, 1.5], [1, 3], use.name + '의 특수 설비', '시운전 기간을 공정표에 따로 잡고 장비 반입구를 미리 계획합니다.');

    const G = R.filter((r) => r.kind === 'grade');
    for (const r of G) {
      r.pl = r.p < 0.1 ? 1 : r.p < 0.2 ? 2 : r.p < 0.35 ? 3 : r.p < 0.5 ? 4 : 5;
      const imp = (r.c[0] + r.c[1]) / 2 + 0.5 * (r.dl[0] + r.dl[1]) / 2;
      r.il = imp < 0.6 ? 1 : imp < 1.2 ? 2 : imp < 2 ? 3 : imp < 3 ? 4 : 5;
      r.score = r.pl * r.il;
      r.level = r.score >= 15 ? 'bad' : r.score >= 8 ? 'warn' : 'ok';
    }
    G.sort((a, b) => b.score - a.score || b.p - a.p);
    const list = R.filter((r) => r.kind === 'data').concat(G);
    return {
      list, high: list.filter((r) => r.level === 'bad').length, mid: list.filter((r) => r.level === 'warn').length,
      p10, p50, p80, p90, d50: q(sd, 0.5), d80: q(sd, 0.8), d90: q(sd, 0.9), dMean: avg(delay),
      hist: { lo, hi, bins, n: N }, contPct, cover: cov / N, sigma, mC, lamC, Tc, factors,
      amt: { now: co.total, base: B0 * scale, p10: at(p10), p50: at(p50), p80: at(p80), p90: at(p90) },
      delays: evSorted, links,
      safety: { manYears, injuries, pFatal, big: { injuries: manYears * SF.bigInjury / 100, pFatal: 1 - Math.exp(-manYears * SF.bigFatal / 10000) } },
      expected: avg(over) / 100 * B0 * scale
    };
  }

  // ───────────────────────── 종합 ─────────────────────────
  function analyze(f, s) {
    const ev = evaluate(f, s);
    const sv = savings(f, s, ev);
    const rk = risks(f, s, ev);
    const c0 = ctx(f, s);
    const sa = ST.analyze(f, s, ev.d, c0.use, c0.sys), law = sa.law, site = sa.site;
    const cnt = (list, st) => list.filter((c) => c.status === st).length;
    const lab = { ok: '가능', warn: '보완 필요', bad: '재검토 필요' };
    const stW = worst(ev.st), bdW = worst(ev.bd);
    const co = ev.co;
    const costLevel = co.cmpV > co.range[1] ? 'warn' : co.cmpV < co.range[0] * 0.85 ? 'info' : 'ok';
    const verdict = {
      structure: { level: stW, label: lab[stW], sub: cnt(ev.st, 'bad') ? '재검토 ' + cnt(ev.st, 'bad') + '건 · 보완 ' + cnt(ev.st, 'warn') + '건' : cnt(ev.st, 'warn') ? '보완 ' + cnt(ev.st, 'warn') + '건' : '걸리는 항목 없음' },
      build: { level: bdW, label: lab[bdW], sub: cnt(ev.bd, 'bad') ? '재검토 ' + cnt(ev.bd, 'bad') + '건 · 보완 ' + cnt(ev.bd, 'warn') + '건' : cnt(ev.bd, 'warn') ? '보완 ' + cnt(ev.bd, 'warn') + '건' : '걸리는 항목 없음' },
      cost: { level: costLevel, label: costLevel === 'warn' ? '통상보다 높음' : costLevel === 'info' ? '통상보다 낮음' : '통상 범위' },
      risk: { level: rk.high ? 'bad' : rk.mid ? 'warn' : 'ok', label: rk.high ? '평균보다 큰 위험 ' + rk.high + '건' : rk.mid ? '눈여겨볼 위험 ' + rk.mid + '건' : '평균 수준' }
    };
    verdict.law = law.verdict; verdict.site = site.verdict;
    return Object.assign(ev, { sv, rk, law, site, verdict, groups: GROUPS, fx: methodEffects(f, s, ev) });
  }

  const api = { DEFAULTS, analyze, evaluate, derive, schedule, cost, GROUPS, parseYM, monthOf, DAY, CYC, wxOf, benchDays, methodEffects, regionOf, risks };
  if (node) module.exports = api;
  else root.BimAnalysis = api;
})(typeof self !== 'undefined' ? self : this);
