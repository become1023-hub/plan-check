/* law.js — 법규 검토. 모델에서 읽은 규모(f)와 사용자가 넣은 대지 조건(s.law)을 조문 기준과 맞춰 본다.
   판정은 계획 단계의 사전 검토다. 조례, 지구단위계획, 심의 결과는 지자체에서 따로 확인해야 한다. */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const LD = node ? require('./lawdata.js') : root.BimLawData;
  const LX = node ? require('./lawx.js') : root.BimLawX;
  const OD = node ? require('./orddata.js') : root.BimOrdData;
  const n0 = (x) => Math.round(x).toLocaleString('ko-KR');
  const r1 = (x) => (Math.round(x * 10) / 10).toFixed(1);
  const num = (v) => { const x = parseFloat(v); return isFinite(x) && x > 0 ? x : 0; };
  const zoneOf = (id) => LD.ZONES.find((z) => z.id === id) || null;
  const BA = '건축법', BE = '건축법 시행령', FR = '피난·방화 규칙', LU = '국토계획법', LE = '국토계획법 시행령';
  const DEFAULTS = { zone: '', ord: 'law', siteArea: '', bcr: '', far: '', roadW: '', frontage: '', northDist: '', northRes: true, dup: false, dupBcr: '', dupFar: '', dupH: '', park: '', land: '', stairs: '', travel: '', bUse: 'park', bRoom: '', pentOff: false, gAvg: '', gNorth: '', gRoad: '', zone2: '', zone2Area: '', pilotis: false, sprinkler: true, units: '', pub: false };

  // 중요도 — 건축물의 구조기준 등에 관한 규칙 별표 11·12
  function importance(useId, f) {
    const gfa = f.gfaA + f.gfaB, n = f.nAbove;
    if (useId === 'hospital') return { g: '특', IE: 1.5, drift: 0.010, why: '종합병원' };
    if ((useId === 'power' || useId === 'chem') && gfa >= 1000) return { g: '특', IE: 1.5, drift: 0.010, why: useId === 'power' ? '연면적 1,000㎡ 이상인 발전소' : '연면적 1,000㎡ 이상인 위험물 저장 및 처리 시설로 봄(가정)' };
    if (useId === 'datacenter') return { g: '1', IE: 1.2, drift: 0.015, why: '데이터센터(국가·지자체 것은 중요도 특)' };
    if (['hall', 'museum', 'gym', 'retail'].indexOf(useId) >= 0 && gfa >= 5000) return { g: '1', IE: 1.2, drift: 0.015, why: '연면적 5,000㎡ 이상인 공연장·전시장·운동시설·판매시설' };
    if ((useId === 'apt' || useId === 'hotel') && n >= 5) return { g: '1', IE: 1.2, drift: 0.015, why: '5층 이상인 아파트·숙박시설' };
    if (useId === 'school') return { g: '1', IE: 1.2, drift: 0.015, why: '학교' };
    return { g: '2', IE: 1.0, drift: 0.020, why: '중요도 특·1·3에 해당하지 않는 건축물' };
  }

  // 조례·지구단위계획을 반영한 건폐율·용적률 한도
  function limits(Z, L) {
    if (!Z) return null;
    const o = { bcr: Z.bcr, far: Z.far[1], src: '법령 상한(' + LE + ' 제84·85조)', soft: true };
    if (L.ord === 'seoul' && Z.seoul) { o.bcr = Z.seoul[0]; o.far = Z.seoul[1]; o.src = '서울특별시 도시계획 조례 제44·48조'; o.soft = false; }
    else if (L.ord === 'seoul') o.src += ' — 서울에는 없는 용도지역';
    else if (OD && OD.get(L.ord)) {
      // 지역 조례: 도시·군계획 조례 본문에서 읽은 값. 법령 상한을 넘는 값은 쓰지 않는다
      const R = OD.get(L.ord), b = R.b[Z.id], f = R.f[Z.id];
      if (b != null && f != null) { o.bcr = Math.min(b, Z.bcr); o.far = Math.min(f, Z.far[1]); o.src = R.o + ' ' + (R.ba === R.fa ? R.ba : R.ba + '·' + R.fa) + '(시행 ' + R.e + ')'; o.soft = false; o.reg = R; }
      else if (R.nv) o.src += ' — ' + R.o + '는 값을 별표로 정해 읽지 못했습니다. 조례 값을 직접 넣으세요';
      else o.src += ' — ' + R.o + '에는 이 용도지역의 값이 없습니다';
    }
    else if (L.ord === 'custom') { if (num(L.bcr)) o.bcr = Math.min(num(L.bcr), Z.bcr); if (num(L.far)) o.far = Math.min(num(L.far), Z.far[1]); o.src = '직접 넣은 조례 값'; o.soft = !(num(L.bcr) && num(L.far)); }
    // 두 용도지역에 걸친 대지(국토계획법 제84조①): 건폐율·용적률은 면적으로 가중평균. 가장 작은 부분이 330㎡를 넘으면 부분마다 따로 지켜야 한다
    const Z2 = zoneOf(L.zone2), a2 = num(L.zone2Area), aT = num(L.siteArea);
    if (Z2 && Z2.id !== Z.id && a2 > 0 && aT > a2) {
      const o2 = limits(Z2, Object.assign({}, L, { zone2: '', dup: false })), w2 = a2 / aT, b1 = o.bcr, f1 = o.far;
      o.bcr = Math.round((b1 * (1 - w2) + o2.bcr * w2) * 10) / 10; o.far = Math.round((f1 * (1 - w2) + o2.far * w2) * 10) / 10;
      o.mix = { z2: Z2, a2, a1: aT - a2, b1, f1, b2: o2.bcr, f2: o2.far, small: Math.min(a2, aT - a2) <= 330, major: a2 > aT - a2 };
      o.src += ' · 두 용도지역 가중평균(국토계획법 제84조)';
    }
    if (L.dup) { if (num(L.dupBcr)) { o.bcr = num(L.dupBcr); o.dup = true; } if (num(L.dupFar)) { o.far = num(L.dupFar); o.dup = true; } if (o.dup) { o.src = '지구단위계획 지침 값'; o.soft = false; } }
    return o;
  }

  // 법규에서 쓰는 높이·층수·면적으로 바꾼다(건축법 시행령 제119조)
  //  · 옥탑: 수평투영면적이 건축면적의 1/8 이하면 층수에서 빼고, 높이는 12 m를 넘는 부분만 넣는다(①5호 다목·9호). 바닥면적에서도 뺀다(①3호 라목)
  //  · 필로티: 주차·통행에 쓰는 부분은 바닥면적에서 뺀다(①3호 다목). 법 제60조·제61조②를 볼 때는 필로티 층고를 뺀다(①5호)
  //  · 지표면: 고저차가 있으면 가중평균한 수평면(②). 넣은 평균 지표면 높이만큼 높이를 줄인다
  function legal(f, s) {
    const L = Object.assign({}, DEFAULTS, s.law || {}), g = Object.assign({}, f), o = { Hraw: f.H, nRaw: f.nAbove, gfaRaw: f.gfaA, pent: null, gAvg: 0, pilH: 0, pilArea: 0, pil: false, pilAuto: false };
    const ab = (f.floors || []).filter((x) => !x.below);
    if (f.pent && !L.pentOff && f.nAbove - f.pent.floors >= 1) {
      o.pent = f.pent; g.nAbove = f.nAbove - f.pent.floors; g.H = f.H - Math.min(12, f.pent.h); g.gfaA = Math.max(0, f.gfaA - f.pent.area);
      if (f.plan && f.plan.floors && f.pent.h <= 12 && f.plan.floors.length > f.pent.floors) g.plan = Object.assign({}, f.plan, { floors: f.plan.floors.slice(0, f.plan.floors.length - f.pent.floors) });
    }
    const gIn = parseFloat(L.gAvg), gAvg = L.gAvg !== '' && isFinite(gIn) ? gIn : (f.siteZ ? f.siteZ.avg : 0);
    if (Math.abs(gAvg) > 0.05) {
      o.gAvg = gAvg; o.gAuto = !(L.gAvg !== '' && isFinite(gIn)); g.H = Math.max(0, g.H - gAvg);
      const pl = g.plan || f.plan;
      if (pl && pl.floors) g.plan = Object.assign({}, pl, { floors: pl.floors.map((x) => Object.assign({}, x, { top: Math.max(0, x.top - gAvg), bot: Math.max(0, x.bot - gAvg) })) });
    }
    o.pil = !!L.pilotis || !!(f.pilotisAuto && f.pilotisAuto.open); o.pilAuto = !L.pilotis && o.pil;
    if (o.pil && ab.length >= 2) { o.pilH = ab[0].h; o.pilArea = Math.min(g.gfaA, 0.85 * (ab[0].area || 0) * (f.fpA && f.floors ? 1 : 1)); g.gfaA = Math.max(0, g.gfaA - o.pilArea); }
    g.legal = o;
    return g;
  }

  function check(f, s, d, use, sys) {
    const L = Object.assign({}, DEFAULTS, s.law || {}), Z = zoneOf(L.zone), U = LD.USE[use.id] || LD.USE.office, out = [];
    const site = num(L.siteArea), gfa = f.gfaA, tot = f.gfaA + f.gfaB, fp = f.fpA, H = f.H, n = f.nAbove, nb = f.nBelow;
    const roadW = num(L.roadW), front = num(L.frontage), lim = limits(Z, L);
    const add = (o) => { out.push(o); return o; };
    // 계단 수와 필로티는 넣은 값이 없으면 모델에서 찾은 값을 쓴다
    // 지하층의 용도: park 주차장·기계실(거실 없음) / room 판매·근린생활·업무 등 거실 / hall 공연장·집회장·관람장·전시장. 거실 비율을 넣지 않으면 70%로 본다(가정)
    const bUse = nb > 0 ? (L.bUse || 'park') : 'park', bRatio = bUse === 'park' ? 0 : Math.min(1, Math.max(0.05, (num(L.bRoom) || 70) / 100));
    const bFloor = nb > 0 ? (f.fpB || f.gfaB / nb) : 0, bRoomFloor = bFloor * bRatio, bRoomAll = bRoomFloor * nb;
    const LG = f.legal || { pent: null, gAvg: 0, pilH: 0, pilArea: 0 };
    const pil = !!L.pilotis || !!(f.pilotisAuto && f.pilotisAuto.open), pilAuto = !L.pilotis && pil;
    const floors = (f.floors || []).filter((x) => !x.below);
    // floors는 아래층부터 차례로 들어 있다. k번째 지상층 = k + 1층
    const areaFrom = (st) => (floors.length ? floors.reduce((a, x, k) => a + (k + 1 >= st ? (x.area || fp) : 0), 0) : Math.max(0, n - st + 1) * fp);
    const flMax = floors.reduce((a, x) => Math.max(a, x.area || 0), fp);
    const flat = sys.id === 'flat';
    const special = []; if (f.cant >= 3) special.push('보·차양이 ' + r1(f.cant) + ' m 돌출(3 m 이상)'); if (f.maxSpan >= 20) special.push('기둥 사이 거리 ' + r1(f.maxSpan) + ' m(20 m 이상)'); if (flat) special.push('무량판 구조(기둥 단면 비율 1/4 이상이면 해당)');
    const isSpecial = f.cant >= 3 || f.maxSpan >= 20;
    const multi = (U.multi && tot >= 5000) || n >= 16, semi = !multi && U.semi && tot >= 1000;
    const tall = n >= 30 || H >= 120, supertall = n >= 50 || H >= 200;
    const imp = importance(use.id, f);

    // ───── 용도지역·규모 ─────
    if (!Z) {
      add({ id: 'permit', grp: 'zone', title: '용도지역에서 지을 수 있는 용도인가', status: 'info', value: '용도지역을 고르세요', why: '대지의 용도지역에 따라 지을 수 있는 건축물의 용도와 건폐율·용적률이 정해집니다. 용도지역은 토지이음(eum.go.kr)의 토지이용계획에서 지번으로 확인할 수 있습니다.', law: [LU + ' 제76조', LE + ' 제71조'] });
    } else if (U.unver) {
      add({ id: 'permit', grp: 'zone', title: '용도지역에서 지을 수 있는 용도인가', status: 'warn', value: '확인 필요', why: '이 용도는 건축법 시행령 별표 1의 ' + U.unver + '에 해당하는 것으로 보았습니다(가정). 이 용도가 ' + Z.name + '에서 허용되는지는 아직 표에 넣지 못해 판정하지 않았습니다.', fix: '토지이음(eum.go.kr)의 행위제한 정보나 해당 지자체 도시계획 조례에서 이 용도의 허용 여부를 확인하세요.', law: [LE + ' 제71조'] });
    } else {
      // 여러 용도가 섞인 건물은 용도마다 따져 가장 불리한 것을 판정으로 삼는다
      let cKey = U.c, st = Z.permit[LD.CATS.indexOf(U.c)];
      for (const k of (U.also || [])) { const s2 = Z.permit[LD.CATS.indexOf(k)]; if ('opcx'.indexOf(s2) > 'opcx'.indexOf(st)) { st = s2; cKey = k; } }
      const note = LD.NOTE[Z.id + '.' + cKey] || {};
      let status = { o: 'ok', p: 'ok', c: 'warn', x: 'bad' }[st];
      if (note.lim && st !== 'x') status = 'warn';
      if (note.warn) status = 'warn';
      let why = Z.name + '에서 ' + U.n + '은 ' + (note.lim && st !== 'x' ? { o: '일부 유형만 지을 수 있습니다.', p: '일부 유형만 지을 수 있습니다.', c: '일부 유형만, 그것도 도시계획 조례가 허용할 때 지을 수 있습니다.' }[st] : { o: '법령상 지을 수 있습니다.', p: '법령상 지을 수 있습니다. 다만 지자체가 도시계획 조례로 금지할 수 있는 용도이므로 해당 조례를 확인해야 합니다.', c: '도시계획 조례가 허용할 때만 지을 수 있습니다.', x: '지을 수 없습니다.' }[st]);
      if (note.t) why += ' ' + note.t;
      if (use.id === 'water') why += ' 하수·폐수 처리시설로 본 판정입니다. 정수장이라면 제1종 근린생활시설에 해당해 허용되는 지역이 더 넓습니다.';
      if (U.asm) why += ' 이 용도는 건축법 시행령 별표 1의 "' + U.n + '"에 해당하는 것으로 보았습니다.';
      let fix = note.warn ? '저층부에 판매·업무 같은 주거 외 용도를 두는 주상복합으로 계획하고, 해당 조례의 주거 비율 한도를 확인하세요.' : note.lim && st !== 'x' ? '계획한 시설이 이 유형에 드는지 확인하세요. 아니라면 용도나 대지를 바꿔야 합니다.' : st === 'x' ? '용도를 바꾸거나, 이 용도가 허용되는 용도지역의 대지를 찾아야 합니다.' : st === 'c' ? '해당 시·군의 도시계획 조례에서 이 용도를 허용하는지 확인하세요.' : '';
      if (st !== 'x' && note.max && (note.incl ? gfa > note.max : gfa >= note.max)) { status = 'bad'; why += ' 이 계획안의 지상 연면적은 ' + n0(gfa) + '㎡로 한도 ' + n0(note.max) + '㎡를 넘습니다.'; fix = '해당 용도의 바닥면적을 ' + n0(note.max) + '㎡ ' + (note.incl ? '이하로' : '미만으로') + ' 줄여야 합니다.'; }
      if (st !== 'x' && note.road && roadW && roadW < note.road) { status = 'bad'; why += ' 전면도로 너비가 ' + r1(roadW) + ' m로 ' + note.road + ' m에 못 미칩니다.'; }
      add({ id: 'permit', grp: 'zone', title: '용도지역에서 지을 수 있는 용도인가', status, value: note.v || (note.lim && st !== 'x' ? '일부 유형만 가능' : { o: '가능', p: '가능 · 조례 확인', c: '조례가 허용하면 가능', x: '불가' }[st]), why, fix, law: [LU + ' 제76조', LE + ' 제71조·별표 ' + Z.tbl] });
      if (Z.cap) {
        const over = n > Z.cap;
        add({ id: 'floorcap', grp: 'zone', title: '용도지역의 층수 제한', status: over ? 'bad' : 'ok', value: '지상 ' + n + '층 / ' + Z.cap + '층 이하', why: Z.name + '에서는 ' + Z.cap + '층 이하의 건축물만 지을 수 있습니다' + (Z.id === 'r1' ? '(단지형 연립·다세대주택은 5층 이하)' : '') + '. 조례로 더 낮게 정할 수 있습니다.' + (over ? ' 이 계획안은 ' + n + '층입니다.' : ''), fix: over ? '층수를 ' + Z.cap + '층 이하로 줄이세요.' : '', law: [LE + ' 별표 ' + Z.tbl] });
      } else if (Z.id === 'r2') add({ id: 'floorcap', grp: 'zone', title: '용도지역의 층수 제한', status: 'info', value: '조례 확인', why: '제2종일반주거지역은 법령에 층수 제한이 없지만, 경관 관리를 위해 조례로 층수를 제한할 수 있습니다.', law: [LE + ' 별표 5'] });
    }
    // 건폐율
    {
      const law = [BA + ' 제55조', LU + ' 제77조', LE + ' 제84조'];
      if (!Z) add({ id: 'bcr', grp: 'zone', title: '건폐율', status: 'info', value: '건축면적 ' + n0(fp) + '㎡', why: '건폐율은 대지면적에 대한 건축면적의 비율입니다. 용도지역과 대지면적을 넣으면 한도와 비교합니다.', law });
      else if (!site) add({ id: 'bcr', grp: 'zone', title: '건폐율', status: 'info', value: '한도 ' + lim.bcr + '%', why: '건축면적이 약 ' + n0(fp) + '㎡이므로, 건폐율 ' + lim.bcr + '%를 지키려면 대지가 ' + n0(fp / lim.bcr * 100) + '㎡ 이상이어야 합니다. 대지면적을 넣으면 바로 비교합니다. 기준: ' + lim.src + '.', law });
      else {
        const v = fp / site * 100, ok = v <= lim.bcr + 0.05;
        add({ id: 'bcr', grp: 'zone', title: '건폐율', status: ok ? 'ok' : 'bad', value: r1(v) + '% / 한도 ' + lim.bcr + '%', why: '건축면적 ' + n0(fp) + '㎡ ÷ 대지면적 ' + n0(site) + '㎡ = ' + r1(v) + '%입니다. 한도는 ' + lim.bcr + '%입니다(' + lim.src + ').' + (lim.soft ? ' 법령 상한으로 비교했으므로, 실제 조례 값이 더 낮으면 그 값에 맞춰야 합니다.' : '') + ' 건축면적은 모델에서 가장 넓은 층의 수평투영으로 어림했습니다.', fix: ok ? '' : '건축면적을 ' + n0(site * lim.bcr / 100) + '㎡ 이하로 줄이거나 대지를 넓혀야 합니다.', law, calc: [{ k: '건폐율', f: '건축면적 ÷ 대지면적 × 100', v: n0(fp) + ' ÷ ' + n0(site) + ' = ' + r1(v) + '%', ref: BA + ' 제55조' }, { k: '한도', f: Z.name, v: lim.bcr + '%', ref: lim.src }] });
      }
    }
    // 용적률
    {
      const law = [BA + ' 제56조', LU + ' 제78조', LE + ' 제85조', BE + ' 제119조①4호'];
      const tail = ' 용적률을 셀 때는 지하층과 지상층의 부속 주차장 면적을 뺍니다. 모델에서는 지상 주차장을 구분하지 못해 지상 연면적 전체로 계산했습니다.';
      if (!Z) add({ id: 'far', grp: 'zone', title: '용적률', status: 'info', value: '지상 연면적 ' + n0(gfa) + '㎡', why: '용적률은 대지면적에 대한 지상 연면적의 비율입니다.' + tail, law });
      else if (!site) add({ id: 'far', grp: 'zone', title: '용적률', status: 'info', value: '한도 ' + lim.far + '%', why: '지상 연면적이 ' + n0(gfa) + '㎡이므로, 용적률 ' + lim.far + '%를 지키려면 대지가 ' + n0(gfa / lim.far * 100) + '㎡ 이상이어야 합니다. 기준: ' + lim.src + '.' + tail, law });
      else {
        const v = gfa / site * 100, ok = v <= lim.far + 0.05;
        add({ id: 'far', grp: 'zone', title: '용적률', status: ok ? 'ok' : 'bad', value: r1(v) + '% / 한도 ' + n0(lim.far) + '%', why: '지상 연면적 ' + n0(gfa) + '㎡ ÷ 대지면적 ' + n0(site) + '㎡ = ' + r1(v) + '%입니다. 한도는 ' + n0(lim.far) + '%입니다(' + lim.src + ').' + (lim.soft ? ' 법령은 ' + Z.far[0] + '~' + n0(Z.far[1]) + '% 범위에서 조례가 정하게 하므로, 실제 조례 값이 더 낮을 수 있습니다.' : '') + tail, fix: ok ? '' : '지상 연면적을 ' + n0(site * lim.far / 100) + '㎡ 이하로 줄여야 합니다. 약 ' + n0(gfa - site * lim.far / 100) + '㎡ 초과입니다.', law, calc: [{ k: '용적률', f: '지상 연면적 ÷ 대지면적 × 100', v: n0(gfa) + ' ÷ ' + n0(site) + ' = ' + r1(v) + '%', ref: BA + ' 제56조' }, { k: '한도', f: Z.name, v: n0(lim.far) + '%', ref: lim.src }] });
      }
    }
    // 지구단위계획
    {
      const law = [LU + ' 제52조·제54조', LE + ' 제46조'];
      if (L.dup) {
        const hLim = num(L.dupH), over = hLim && H > hLim;
        add({ id: 'dup', grp: 'zone', title: '지구단위계획', status: over ? 'bad' : (lim && lim.dup) || hLim ? 'ok' : 'warn', value: over ? '높이 ' + r1(H) + ' m / 최고 ' + r1(hLim) + ' m' : '구역 안 · 지침 우선', why: '지구단위계획구역에서는 그 계획에 맞게 지어야 합니다. 계획에는 용도 제한, 건폐율·용적률, 높이의 최고·최저한도, 건축선과 배치·형태가 담깁니다.' + (hLim ? ' 넣은 최고높이 ' + r1(hLim) + ' m와 비교하면 이 계획안은 ' + r1(H) + ' m입니다.' : '') + ' 공공시설 부지를 내놓으면 건폐율은 용도지역 한도의 150%, 용적률은 200%까지 완화받을 수 있습니다.', fix: over ? '높이를 ' + r1(hLim) + ' m 이하로 낮추세요.' : (lim && lim.dup) || hLim ? '' : '해당 구역의 지구단위계획 결정도와 지침에서 건폐율·용적률·최고높이·건축한계선을 찾아 넣으세요.', law });
      } else add({ id: 'dup', grp: 'zone', title: '지구단위계획', status: 'info', value: '구역 여부 확인', why: '대지가 지구단위계획구역 안이면 그 계획의 용도·건폐율·용적률·높이·건축선이 용도지역 기준보다 먼저 적용됩니다. 가로구역별 최고높이가 지정된 곳인지도 함께 확인하세요. 둘 다 토지이음의 토지이용계획에 표시됩니다.', law: law.concat([BA + ' 제60조']) });
    }

    // ───── 대지·주차 ─────
    {
      const big = tot >= (U.c === 'factory' ? 3000 : 2000), needW = big ? 6 : 4, needF = big ? 4 : 2;
      let status = 'info', why = (big ? '연면적 합계가 ' + (U.c === 'factory' ? '3,000' : '2,000') + '㎡ 이상이므로 너비 6 m 이상의 도로에 4 m 이상 접해야 합니다.' : '대지는 너비 4 m 이상의 도로에 2 m 이상 접해야 합니다.'), fix = '';
      if (roadW || front) {
        status = 'ok';
        if (roadW && roadW < needW) { status = roadW < 4 && !big ? 'warn' : 'bad'; why += ' 전면도로 너비가 ' + r1(roadW) + ' m로 모자랍니다.'; fix = big ? '너비 6 m 이상 도로에 접한 대지여야 이 규모를 지을 수 있습니다.' : ''; }
        if (front && front < needF) { status = 'bad'; why += ' 도로에 접한 길이가 ' + r1(front) + ' m로 모자랍니다.'; }
        if (roadW && roadW < 4) why += ' 너비 4 m에 못 미치는 도로는 도로 중심선에서 2 m 물러난 선이 건축선이 되어, 대지 쪽으로 약 ' + r1((4 - roadW) / 2) + ' m를 비워야 합니다.';
        if (status === 'ok') why += ' 넣은 값(도로 너비 ' + (roadW ? r1(roadW) + ' m' : '미입력') + ', 접한 길이 ' + (front ? r1(front) + ' m' : '미입력') + ')은 기준을 만족합니다.';
      }
      add({ id: 'road', grp: 'site', title: '대지와 도로', status, value: '도로 ' + needW + ' m 이상 · 접도 ' + needF + ' m 이상', why, fix, law: [BA + ' 제44조·제46조', BE + ' 제28조'] });
    }
    // 조경
    {
      const law = [BA + ' 제42조', BE + ' 제27조'];
      const exempt = Z && Z.noLand ? Z.grp + '의 건축물' : U.c === 'factory' && site && site < 5000 ? '대지 5,000㎡ 미만의 공장' : U.c === 'factory' && tot < 1500 ? '연면적 1,500㎡ 미만의 공장' : site && site < 200 ? '면적 200㎡ 미만의 대지' : '';
      if (exempt) add({ id: 'land', grp: 'site', title: '대지의 조경', status: 'ok', value: '의무 없음', why: exempt + '은 조경 의무에서 빠집니다.', law });
      else {
        let pct = 0, src = '';
        if (L.ord === 'seoul') { pct = site && site < 300 ? 5 : tot >= 2000 ? 15 : tot >= 1000 ? 10 : 5; src = '서울특별시 건축 조례 제24조'; }
        else if (U.c === 'factory' || U.c === 'warehouse') { pct = tot >= 2000 ? 10 : tot >= 1500 ? 5 : 0; src = BE + ' 제27조②'; }
        else if (OD && OD.get(L.ord) && OD.get(L.ord).la) { const R = OD.get(L.ord); pct = OD.land(R, tot); src = R.lo + '(시행 ' + R.le + ')'; }
        const need = pct && site ? site * pct / 100 : 0, plan = num(L.land);
        let status = 'info', why = '면적 200㎡ 이상인 대지에는 조례가 정한 기준대로 조경을 해야 합니다.';
        if (pct) why += ' ' + src + '에 따라 대지면적의 ' + pct + '% 이상' + (need ? '(약 ' + n0(need) + '㎡)' : '') + '이 필요합니다.'; else why += ' 비율은 지자체 건축 조례로 정합니다(예: 서울은 연면적 2,000㎡ 이상이면 대지면적의 15%).';
        if (need && plan) { status = plan >= need ? 'ok' : 'bad'; why += ' 계획한 조경면적은 ' + n0(plan) + '㎡입니다.'; }
        add({ id: 'land', grp: 'site', auto: { need, pct }, title: '대지의 조경', status, value: pct ? '대지면적의 ' + pct + '% 이상' + (need ? ' · ' + n0(need) + '㎡' : '') : '조례로 정함', why, fix: status === 'bad' ? '조경면적을 ' + n0(need) + '㎡ 이상 확보하세요. 옥상 조경도 일부 인정됩니다.' : '', law: law.concat(src && src.indexOf('서울') >= 0 ? [src] : []) });
      }
    }
    // 공개공지
    if (Z && Z.open && (U.open || (L.ord === 'seoul' && (U.c === 'hospital' || U.c === 'sport'))) && tot >= 5000) {
      const pct = L.ord === 'seoul' ? '10% 이상(서울특별시 건축 조례)' : '10% 이하 범위에서 조례가 정하는 비율';
      add({ id: 'open', grp: 'site', title: '공개공지', status: 'info', value: '설치 대상' + (site ? (L.ord === 'seoul' ? ' · ' + n0(site * 0.1) + '㎡ 이상' : ' · 많아야 ' + n0(site * 0.1) + '㎡') : ''), why: Z.name + '에서 ' + U.n.replace(/\(.*\)/, '') + '로 쓰는 바닥면적 합계가 5,000㎡ 이상이면 누구나 쓸 수 있는 공개공지를 두어야 합니다. 면적은 대지면적의 ' + pct + '입니다. 공개공지를 두면 용적률과 높이 제한을 1.2배까지 완화받을 수 있습니다.' + (L.ord === 'seoul' ? ' 서울은 (1 + 공개공지 면적 ÷ 대지면적) × 조례 용적률까지 완화합니다.' : ''), law: [BA + ' 제43조', BE + ' 제27조의2'].concat(L.ord === 'seoul' ? ['서울특별시 건축 조례 제26조'] : []) });
    }
    // 대지 안의 공지
    {
      const c = U.c; let a = '1 m 이상 6 m 이하', b = '0.5 m 이상 6 m 이하', who = '조례로 정하는 그 밖의 건축물';
      if (c === 'apt') { a = '2~6 m'; b = '2~6 m'; who = '아파트'; } else if (c === 'multi') { a = '1~4 m(연립 2~5 m)'; b = '0.5~4 m(연립 1.5~5 m)'; who = '다세대·연립주택'; }
      else if (['retail', 'hotel', 'perform', 'religion'].indexOf(c) >= 0 && tot >= 1000) { a = '3~6 m'; b = Z && Z.com ? '적용 안 함(상업지역)' : '1.5~6 m'; who = '바닥면적 합계 1,000㎡ 이상인 판매·숙박·문화 및 집회·종교시설'; }
      else if ((c === 'factory' || c === 'warehouse') && tot >= 500 && !(Z && Z.ind)) { a = Z && Z.semiInd ? '1.5~6 m' : '3~6 m'; b = c === 'factory' ? (Z && Z.semiInd ? '1~6 m' : '1.5~6 m') : b; who = '바닥면적 합계 500㎡ 이상인 공장·창고'; }
      const RGs = OD && OD.get(L.ord), so = RGs && OD.setback ? OD.setback(RGs, { c, tot, zid: Z && Z.id, grp: Z && Z.grp, com: Z && Z.com, ind: Z && Z.ind, semiInd: Z && Z.semiInd, crowd: multi }) : null;
      const mm = (x) => (Math.round(x * 10) / 10).toFixed(1).replace(/\.0$/, '') + ' m';
      const got = so && (so.road != null || so.lot != null);
      add({ id: 'setback', grp: 'site', title: '대지 안의 공지', status: 'info', value: got ? '조례 ' + [so.road != null ? '건축선 ' + mm(so.road) : '', so.lot != null ? '인접 경계 ' + mm(so.lot) : ''].filter(Boolean).join(' · ') : '건축선에서 ' + a.replace(/\(.*\)/, ''),
        why: who + '은 건축선에서 ' + a + ', 인접 대지경계선에서 ' + b + ' 범위 안에서 건축 조례가 정한 거리만큼 띄어야 합니다. ' + (so ? OD.setbackText(so) + ' 건물이 실제로 그만큼 떨어져 있는지는 02 대지 분석에서 변마다 비교합니다.' : RGs ? '이 지역 건축 조례의 대지 안의 공지 별표는 읽지 못했습니다. 정확한 거리는 조례 별표를 확인해 02 대지 분석의 입력란에 넣으세요.' : '정확한 거리는 지자체 건축 조례의 별표를 확인하세요.'),
        law: [BA + ' 제58조', BE + ' 제80조의2·별표 2'].concat(so ? [so.o + '(시행 ' + so.e + ')'] : []) });
    }
    // 부설주차장
    {
      const law = ['주차장법 제19조', '주차장법 시행령 제6조·별표 1'];
      if (!U.park) add({ id: 'park', grp: 'site', title: '부설주차장', status: 'info', value: '주택건설기준 적용', why: '공동주택의 주차 대수는 「주택건설기준 등에 관한 규정」 제27조에 따라 세대의 전용면적으로 계산합니다. 세대 구성이 정해지면 따로 계산해야 합니다.', law: law.concat(['주택건설기준 등에 관한 규정 제27조']) });
      else {
        // 지역 조례의 부설주차장 설치기준(주차장 조례 별표)을 읽은 지역이면 그 값을 쓴다
        const PKEY = { office: 'office', retail: 'retail', hotel: 'hotel', museum: 'culture', hall: 'culture', hospital: 'hospital', gym: 'gym', religion: 'religion', lab: 'etc', school: 'etc', library: 'etc', fab: 'factory', factory: 'factory', battery: 'factory', bio: 'factory', chem: 'factory', power: 'power', logistics: 'store', datacenter: 'dc', mixed: 'office' };
        const RG = OD && OD.get(L.ord), rk = PKEY[use.id], rv = RG && RG.pk && rk ? RG.pk[rk] : 0, per = rv || U.park;
        const pArea = gfa + bRoomAll, need = Math.max(0, Math.floor(pArea / per + 0.5)), plan = num(L.park);
        if (rv) law.push(RG.po + '(시행 ' + RG.pe + ')');
        let status = 'info', why = U.n.replace(/\(.*\)/, '') + (rv ? '은 ' + RG.po + '에 따라' : U.park === 300 ? '은 그 밖의 건축물로 보아' : '은') + ' 시설면적 ' + per + '㎡당 1대를 둡니다' + (rv && rv !== U.park ? '(법령 기준은 ' + U.park + '㎡당 1대)' : '') + '. ' + (bRoomAll > 0 ? '지상 연면적 ' + n0(gfa) + '㎡에 지하층 거실 ' + n0(bRoomAll) + '㎡를 더한 ' + n0(pArea) + '㎡ 기준으로 ' + n0(need) + '대입니다(지하층의 나머지는 주차장·기계실로 보고 뺐습니다).' : '지상 연면적 ' + n0(gfa) + '㎡ 기준으로 ' + n0(need) + '대입니다(지하층은 주차장·기계실로 보고 뺐습니다).') + (RG && RG.pn && (RG.pn[rk] || RG.pn['*']) ? ' ' + [RG.pn[rk], RG.pn['*']].filter(Boolean).join(' ') : '') + (rv ? (RG.pm[rk] ? ' 조례 표의 이 칸에는 지역 구분이나 예외에 따른 값이 함께 적혀 있어 첫 값을 썼습니다. 조례 원문을 확인하세요.' : '') + ' 주차장 설치제한 지역, 기계식 주차, 장애인 전용 구획 같은 세부 규정은 조례 본문을 따릅니다.' : RG && RG.pk ? ' ' + RG.po + '에서 이 용도의 값을 찾지 못해 법령 기준으로 계산했습니다.' : RG ? ' 이 지역 주차장 조례의 설치기준 표는 읽지 못해 법령 기준으로 계산했습니다. 조례가 더 많이 요구할 수 있습니다.' : ' 지자체 조례가 이 기준을 강화하거나 완화할 수 있고, 서울처럼 더 많이 요구하는 곳이 많습니다. 지역 조례를 고르면 그 지역 기준으로 계산합니다.');
        if (plan) { status = plan >= need ? 'ok' : 'bad'; why += ' 계획한 주차 대수는 ' + n0(plan) + '대입니다.'; }
        add({ id: 'park', grp: 'site', auto: { need, per }, title: '부설주차장', status, value: (rv ? '조례 기준 ' : '법령 기준 ') + n0(need) + '대', why, fix: status === 'bad' ? '주차 대수를 ' + n0(need) + '대 이상으로 늘리세요. 1대에 약 30~35㎡(통로 포함)가 듭니다.' : '', law, calc: [{ k: '주차 대수', f: '시설면적 ÷ ' + per + '㎡ (0.5 이상 올림)', v: n0(pArea) + ' ÷ ' + per + ' = ' + n0(need) + '대', ref: rv ? RG.po : '주차장법 시행령 별표 1' }] });
      }
    }

    // ───── 높이 ─────
    {
      const law = [BA + ' 제61조①', BE + ' 제86조'];
      if (Z && Z.sun) {
        const need = H <= 10 ? 1.5 : H <= 17 ? 5 : H / 2, dist = num(L.northDist);
        const rule = '전용·일반주거지역에서는 정북 방향의 인접 대지경계선에서 높이 10 m 이하 부분은 1.5 m, 10 m 초과 17 m 이하 부분은 5 m, 17 m를 넘는 부분은 그 높이의 절반 이상을 띄어야 합니다(2026년 11월 12일 이후 허가 신청분부터 적용).';
        if (L.northRes === false) add({ id: 'sun', grp: 'height', title: '일조 높이 제한(정북 방향)', status: 'ok', value: '적용 제외', why: '정북 방향의 인접 대지가 전용·일반주거지역이 아니면 이 제한을 적용하지 않습니다.', law });
        else {
          let status = 'info', why = rule + ' 높이 ' + r1(H) + ' m인 이 계획안은 꼭대기 부분이 정북 경계에서 ' + r1(need) + ' m 이상 떨어져야 합니다. 위로 갈수록 계단처럼 물러나면 층마다 따로 맞출 수 있습니다.', fix = '';
          if (dist) { status = dist >= need ? 'ok' : 'bad'; why += ' 넣은 이격거리는 ' + r1(dist) + ' m입니다.'; if (status === 'bad') fix = '정북 쪽으로 ' + r1(need) + ' m 이상 띄우거나, 윗부분을 계단식으로 물리세요.' + (dist >= 1.5 ? ' 지금 이격거리로는 높이 ' + (dist >= 5 ? r1(Math.max(17, dist * 2)) : '10.0') + ' m까지 지을 수 있습니다.' : ' 가장 낮은 부분도 1.5 m는 띄워야 합니다.'); }
          if (n <= 2 && H <= 8) why += ' 2층 이하이고 높이 8 m 이하면 조례로 적용하지 않을 수 있습니다.';
          add({ id: 'sun', grp: 'height', title: '일조 높이 제한(정북 방향)', status, value: '정북 경계에서 ' + r1(need) + ' m 이상', why, fix, law: law.concat(L.ord === 'seoul' ? ['서울특별시 건축 조례 제35조'] : []) });
        }
      } else if (Z) add({ id: 'sun', grp: 'height', title: '일조 높이 제한(정북 방향)', status: 'ok', value: '적용 안 함', why: Z.name + '은 전용·일반주거지역이 아니어서 정북 방향 일조 높이 제한을 받지 않습니다.', law });
      if (U.c === 'apt' && Z && Z.id !== 'cc' && Z.id !== 'cg') {
        const k = Z.id === 'cn' || Z.id === 'rs' ? 4 : 2;
        add({ id: 'daylight', grp: 'height', title: '공동주택의 채광 거리', status: 'info', value: '창 있는 벽에서 ' + r1(H / k) + ' m 이상', why: '공동주택은 각 부분의 높이가 채광창이 있는 벽면에서 인접 대지경계선까지 거리의 ' + k + '배를 넘을 수 없습니다. 높이 ' + r1(H) + ' m이면 창이 있는 쪽으로 ' + r1(H / k) + ' m 이상 띄어야 합니다. 한 대지에 두 동이 마주 보면 높이의 0.5배 이상(조례)을 띄웁니다.', law: [BA + ' 제61조②', BE + ' 제86조③'] });
      }
    }

    // ───── 피난·방화·승강기 ─────
    {
      const A = flMax, k = U.st, thr = { a: 200, b: 200, c: 300, d: 400 }[k];
      const need2a = (k === 'a' && A >= thr) || (k === 'c' && A >= thr) || ((k === 'b' || k === 'd') && n >= 3 && A >= thr), need2 = need2a;
      const resist = n >= 3 || nb > 0, limT = resist ? (U.c === 'apt' && n >= 16 ? 40 : 50) : 30;
      const stIn = Math.round(num(L.stairs)), st = stIn || (f.stairAuto ? f.stairAuto.direct : 0), tr = num(L.travel), est = (c) => Math.sqrt(Math.pow((f.L || 0) / (2 * c), 2) + Math.pow((f.W || 0) / 2, 2));
      const rule = { a: '공연·집회·종교 용도로 쓰는 층의 바닥면적이 200㎡ 이상', b: '판매·의료·숙박 등으로 쓰는 3층 이상 층의 거실 면적이 200㎡ 이상', c: '공동주택으로 쓰는 층의 거실 면적이 300㎡ 이상(층당 4세대 이하 제외)', d: '3층 이상인 층의 거실 면적이 400㎡ 이상' }[k];
      let status = 'info', fix = '', why = '직통계단은 거실의 가장 먼 곳에서 걸어서 ' + limT + ' m 안에 닿아야 합니다' + (resist ? '(주요구조부가 내화구조일 때의 값. 아니면 30 m)' : '') + '. ' + rule + '이면 직통계단이 2개소 이상 필요합니다. 가장 넓은 층이 약 ' + n0(A) + '㎡이므로 이 계획안은 ' + (need2 ? '2개소 이상이 필요합니다.' : '1개소로도 됩니다.') + (nb > 0 ? ' 지하층도 거실로 쓰는 면적이 200㎡ 이상이면 직통계단이 2개소 필요합니다(주차장·기계실은 거실이 아닙니다).' : '');
      const c0 = st || (need2 ? 2 : 1), e = est(c0);
      why += ' 평면이 ' + r1(f.L) + ' × ' + r1(f.W) + ' m이므로 계단 ' + c0 + '개를 고르게 두면 가장 먼 곳까지 직선으로 약 ' + r1(e) + ' m입니다(실제 보행거리는 더 깁니다).';
      if (!stIn && f.stairAuto) why += ' 모델에서 계단실 ' + f.stairAuto.cores + '곳을 찾았고, 그 가운데 지상 1층에서 맨 위층까지 이어지는 것은 ' + f.stairAuto.direct + '곳입니다. 이 값으로 판정했습니다.';
      else if (!stIn) why += ' 모델에서 계단으로 분류된 요소를 찾지 못했습니다. 계획한 직통계단 수를 넣으면 판정합니다.';
      if (st) { status = need2 && st < 2 ? 'bad' : e > limT ? 'warn' : 'ok'; if (status === 'bad') fix = '직통계단을 2개소 이상으로 늘리세요.'; else if (status === 'warn') fix = '계단을 ' + Math.ceil((f.L || 0) / (2 * Math.sqrt(Math.max(1, limT * limT - Math.pow((f.W || 0) / 2, 2))))) + '개 이상으로 늘리거나 평면 가운데로 옮겨 보행거리를 줄이세요.'; }
      if (tr) { if (tr > limT) { status = 'bad'; fix = '보행거리를 ' + limT + ' m 이하로 줄여야 합니다.'; } why += ' 넣은 최대 보행거리는 ' + r1(tr) + ' m입니다.'; }
      add({ id: 'stairs', grp: 'egress', auto: { need: need2 ? 2 : 1, limT, e }, title: '직통계단 수와 보행거리', status, value: (need2 ? '2개소 이상' : '1개소 이상') + ' · 보행거리 ' + limT + ' m 이하', why, fix, law: [BE + ' 제34조①②'] });
      // 지하층을 거실로 쓸 때
      if (nb > 0 && bUse !== 'park') {
        const req = [], laws = [];
        let bst = 'info', bfix = '';
        const two = bRoomFloor >= 200;
        if (two) { req.push('그 층 거실이 200㎡ 이상이므로 지하층에서 피난층이나 지상으로 통하는 직통계단을 2개소 이상 둡니다'); laws.push(BE + ' 제34조②5호'); if (st && st < 2) { bst = 'bad'; bfix = '지하층까지 내려가는 직통계단을 2개소 이상으로 늘리세요.'; } }
        if (bRoomFloor >= 50 && !two) { req.push('그 층 거실이 50㎡ 이상이므로 직통계단 말고도 지상으로 통하는 비상탈출구(너비 0.75 m·높이 1.5 m 이상)와 환기통을 둡니다. 직통계단을 2개소 이상 두면 생략할 수 있습니다'); laws.push(FR + ' 제25조①1호·②'); }
        if (bFloor >= 1000) { req.push('한 층의 바닥면적이 1,000㎡ 이상이므로 방화구획으로 나뉜 부분마다 직통계단을 1개소 이상 두고, 피난계단이나 특별피난계단의 구조로 합니다'); laws.push(FR + ' 제25조①2호'); }
        if (bRoomFloor >= 1000) { req.push('그 층 거실 합계가 1,000㎡ 이상이므로 환기설비를 둡니다'); laws.push(FR + ' 제25조①3호'); }
        if (bFloor >= 300) { req.push('한 층의 바닥면적이 300㎡ 이상이므로 식수용 급수전을 1개소 이상 둡니다'); laws.push(FR + ' 제25조①4호'); }
        if (bUse === 'hall' && bRoomAll >= 3000) { req.push('공연장·집회장·관람장·전시장을 합계 3,000㎡ 이상 지하층에 두므로, 지하 각 층에서 건물 밖으로 나가 옥외 계단이나 경사로로 피난층에 이를 수 있게 천장이 열린 외부 공간(선큰)을 둡니다'); laws.push(BE + ' 제37조'); if (bst === 'info') bst = 'warn'; }
        if (bUse === 'hall' && bRoomAll >= 300) { req.push('지하층에 둔 바닥면적 합계 300㎡ 이상의 공연장·집회장·관람장·전시장은 내화구조라도 직통계단까지의 보행거리를 50 m로 늘려 받지 못하고 30 m 이하로 해야 합니다'); laws.push(BE + ' 제34조①'); }
        if (bUse === 'hall' && bRoomFloor >= 200 && !two) req.push('공연장·집회장으로 쓰는 층은 그 용도 면적이 200㎡ 이상이면 직통계단이 2개소 이상 필요합니다');
        const useTxt = bUse === 'hall' ? '공연장·집회장·관람장·전시장' : '판매·근린생활·업무 등의 거실';
        add({ id: 'basement', grp: 'egress', title: '지하층을 거실로 쓸 때', status: bst, value: '지하 ' + nb + '개 층 · 층당 거실 약 ' + n0(bRoomFloor) + '㎡', why: '지하층을 ' + useTxt + '로 쓰는 것으로 넣었습니다. 한 층의 바닥면적은 약 ' + n0(bFloor) + '㎡이고, 그중 ' + Math.round(bRatio * 100) + '%인 ' + n0(bRoomFloor) + '㎡를 거실로 보았습니다' + (num(L.bRoom) ? '' : '(비율을 넣지 않아 70%로 가정)') + '. ' + (req.length ? req.join('. ') + '.' : '면적이 작아 지하층에 따로 걸리는 기준이 없습니다.') + ' 지하층의 거실은 부설주차장 대수를 셀 때 시설면적에 들어가고, 용적률을 계산하는 연면적에서는 빠집니다.', fix: bfix, law: laws.length ? laws : [FR + ' 제25조'] });
      }
      // 계단 종류
      const sp = n >= (U.c === 'apt' ? 16 : 11) || nb >= 3, es = n >= 5 || nb >= 2;
      if (es) add({ id: 'stairtype', grp: 'egress', title: '피난계단·특별피난계단', status: 'info', value: sp ? '특별피난계단 필요' : '피난계단 필요', why: '5층 이상이거나 지하 2층 이하인 층에 닿는 직통계단은 피난계단이나 특별피난계단으로 만들어야 합니다.' + (sp ? ' ' + (U.c === 'apt' ? '공동주택은 16층' : '11층') + ' 이상인 층이나 지하 3층 이하인 층(바닥면적 400㎡ 미만 층 제외)에 닿는 계단은 부속실을 둔 특별피난계단이어야 합니다.' : '') + (U.c === 'retail' ? ' 판매시설로 쓰는 층에서는 1개소 이상을 특별피난계단으로 합니다.' : '') + ' 계단실 면적을 평면에 반영했는지 확인하세요.', law: [BE + ' 제35조'] });
      // 방화구획
      if (tot > 1000) {
        const sk = L.sprinkler !== false, a10 = sk ? 3000 : 1000, a11 = sk ? 600 : 200;
        add({ id: 'compart', grp: 'egress', title: '방화구획', status: 'info', value: '층마다 · ' + n0(a10) + '㎡ 이내마다', why: '주요구조부가 내화구조이고 연면적이 1,000㎡를 넘으면 층마다, 그리고 10층 이하 층은 바닥면적 ' + n0(a10) + '㎡ 이내마다 내화구조의 벽과 방화문으로 나눠야 합니다(' + (sk ? '스프링클러를 설치한 경우의 값' : '스프링클러가 없는 경우의 값') + ').' + (n >= 11 ? ' 11층 이상 층은 ' + n0(a11) + '㎡ 이내마다 나눕니다(마감이 불연재료면 ' + n0(sk ? 1500 : 500) + '㎡).' : '') + ' 가장 넓은 층이 약 ' + n0(A) + '㎡이므로 한 층을 ' + Math.max(1, Math.ceil(A / a10)) + '구획 이상으로 나누게 됩니다. 아트리움·계단·승강로처럼 층을 관통하는 공간은 따로 구획해야 합니다.', law: [BE + ' 제46조', FR + ' 제14조'] });
      }
      // 내화구조
      {
        const idx = n > 12 || H > 50 ? 0 : n > 4 || H > 20 ? 1 : 2, F = LD.FIRE[U.fire];
        const req = resist || tot >= 2000 || U.hall || (U.c !== 'office' && tot >= 500);
        let why = req ? (resist ? '3층 이상이거나 지하층이 있는 건축물은' : '이 용도와 규모의 건축물은') + ' 주요구조부와 지붕을 내화구조로 해야 합니다. ' + F.name + '로서 ' + (idx === 0 ? '12층 또는 50 m를 넘으므로' : idx === 1 ? '4층 또는 20 m를 넘고 12층·50 m 이하이므로' : '4층·20 m 이하이므로') + ' 보와 기둥은 ' + F.bc[idx] + '시간, 바닥은 ' + F.fl[idx] + '시간, 내력벽은 ' + F.wall[idx] + '시간을 견뎌야 합니다.' : '이 규모에서는 내화구조 의무 대상이 아닐 수 있습니다. 용도별 면적 기준을 확인하세요.';
        if (req && sys.mat === 'steel') why += ' 철골은 그대로는 내화구조가 아니어서 내화 피복이나 내화 도료가 필요하고, 그 두께만큼 기둥·보가 굵어집니다.';
        if (req && sys.mat === 'timber') why += ' 목구조는 인정받은 내화구조(단면을 키워 탄화층을 확보하거나 석고보드로 덮는 방식)를 써야 하고, 연면적 1,000㎡ 이상 목조 건축물은 방화구조나 불연재료 기준도 함께 적용됩니다.';
        add({ id: 'fire', grp: 'egress', title: '내화구조', status: req && (sys.mat === 'steel' || sys.mat === 'timber') ? 'warn' : 'info', value: req ? '보·기둥 ' + F.bc[idx] + '시간 · 바닥 ' + F.fl[idx] + '시간' : '대상 여부 확인', why, fix: req && sys.mat === 'steel' ? '내화 피복 두께를 단면과 천장 속 치수에 반영하세요.' : req && sys.mat === 'timber' ? '내화 성능을 인정받은 목구조 부재와 접합부를 전제로 계획하세요.' : '', law: [BA + ' 제50조', BE + ' 제56조·제57조', FR + ' 제3조·별표 1'], hours: req ? { bc: F.bc[idx], fl: F.fl[idx] } : null });
      }
      // 승강기
      {
        const needEv = n >= 6 && tot >= 2000, a6 = areaFrom(6), g = LD.EV[U.ev];
        const cnt = needEv ? g.base + (a6 > 3000 ? Math.ceil((a6 - 3000) / g.per) : 0) : 0;
        const over31 = floors.filter((x) => (x.y1 - (f.gl || 0)) > 31).reduce((a, x) => Math.max(a, x.area || 0), 0);
        const em = H > 31 ? 1 + (over31 > 1500 ? Math.ceil((over31 - 1500) / 3000) : 0) : 0;
        let why = needEv ? '6층 이상이고 연면적이 2,000㎡ 이상이면 승강기를 두어야 합니다. 6층 이상 층의 바닥면적 합계가 약 ' + n0(a6) + '㎡이므로 ' + g.n + ' 기준으로 승용승강기 ' + cnt + '대 이상이 필요합니다(8~15인승 기준, 거실 면적이 아닌 바닥면적으로 어림).' : '6층 이상이고 연면적 2,000㎡ 이상일 때 승강기 설치 의무가 생깁니다. 이 계획안은 대상이 아닙니다. 다만 장애인 편의 관련 법령에 따라 승강기가 필요할 수 있습니다.';
        if (needEv && n === 6) why += ' 6층 건축물은 각 층 거실 300㎡ 이내마다 직통계단을 1개소 이상 두면 승용승강기 의무에서 빠집니다.';
        if (em) why += ' 높이가 31 m를 넘으므로 비상용승강기 ' + em + '대 이상을 따로 두어야 합니다(승용승강기를 비상용 구조로 만들면 겸할 수 있습니다).';
        if (tall) why += ' 고층건축물이므로 승용승강기 가운데 1대 이상을 피난용승강기로 설치합니다.';
        add({ id: 'elev', grp: 'egress', title: '승강기', status: 'info', value: needEv ? '승용 ' + cnt + '대 이상' + (em ? ' · 비상용 ' + em + '대' : '') : '의무 없음', why, law: [BA + ' 제64조', BE + ' 제89~91조', '설비기준 규칙 별표 1의2'] });
      }
      // 고층·옥상
      const a11 = areaFrom(11), roof = [];
      if (supertall) roof.push('초고층 건축물이므로 지상층에서 최대 30개 층마다 피난안전구역을 1개소 이상 둡니다.'); else if (tall) roof.push('준초고층 건축물이므로 전체 층수의 절반에 해당하는 층의 위아래 5개 층 안에 피난안전구역을 둡니다.');
      if (n >= 11 && a11 >= 10000) roof.push('11층 이상 층의 바닥면적 합계가 ' + n0(a11) + '㎡로 10,000㎡ 이상이어서, 평지붕이면 헬리포트나 인명구조 공간을, 경사지붕이면 대피공간을 옥상에 확보해야 합니다.');
      if (n >= 5 && (U.hall || U.c === 'retail')) roof.push('5층 이상 층을 공연·집회·종교·판매 용도로 쓰면 피난용 옥상광장을 둡니다.');
      if (roof.length) add({ id: 'roof', grp: 'egress', title: '피난안전구역과 옥상', status: 'info', value: roof.length + '가지 해당', why: roof.join(' '), law: [BA + ' 제50조의2', BE + ' 제34조③④·제40조'] });
      // 반자 높이
      if (d && isFinite(d.clear)) {
        const need = U.hall ? 4 : 2.1, ok = d.clear >= need;
        add({ id: 'ceil', grp: 'egress', title: '거실의 반자 높이', status: ok ? 'ok' : U.hall ? 'warn' : 'bad', value: r1(d.clear) + ' m / ' + need + ' m 이상', why: '거실의 반자 높이는 2.1 m 이상이어야 합니다.' + (U.hall ? ' 바닥면적 200㎡ 이상인 관람실·집회실은 4 m 이상이어야 하며, 기계환기장치를 두면 예외입니다.' : '') + ' 구조 탭에서 계산한 기준층 천장고는 ' + r1(d.clear) + ' m입니다.', fix: ok ? '' : U.hall ? '관람실·집회실이 있는 층의 층고를 키우거나 기계환기를 전제로 하세요.' : '층고를 키우거나 보 춤·설비 공간을 줄이세요.', law: [BE + ' 제50조', FR + ' 제16조'] });
      }
    }

    // ───── 구조 관련 법규 ─────
    {
      const t = [];
      if (n >= (sys.mat === 'timber' ? 3 : 2)) t.push('층수 ' + n + '층(' + (sys.mat === 'timber' ? '목구조 3층' : '2층') + ' 이상)');
      if (tot >= (sys.mat === 'timber' ? 500 : 200) && U.c !== 'warehouse') t.push('연면적 ' + n0(tot) + '㎡(' + (sys.mat === 'timber' ? '목구조 500㎡' : '200㎡') + ' 이상)');
      if (H >= 13) t.push('높이 ' + r1(H) + ' m(13 m 이상)');
      if (f.maxSpan >= 10) t.push('기둥 사이 거리 ' + r1(f.maxSpan) + ' m(10 m 이상)');
      if (imp.g !== '2') t.push('중요도 ' + imp.g);
      if (f.cant >= 3 || flat) t.push('특수구조 건축물');
      if (U.home) t.push('공동주택');
      add({ id: 'safe', grp: 'struct', title: '구조 안전 확인 서류', status: 'info', value: t.length ? '제출 대상 · ' + t.length + '가지 사유' : '제출 대상 아님', why: '건축 허가를 받는 건축물은 설계자가 구조기준에 따라 구조 안전을 확인해야 합니다.' + (t.length ? ' 이 계획안은 ' + t.join(', ') + '에 해당하므로, 착공신고 때 구조안전 및 내진설계 확인서를 허가권자에게 내야 합니다.' + (n >= 6 ? ' 6층 이상 건축물용 서식(별지 제1호)을 씁니다.' : '') : ''), law: [BA + ' 제48조', BE + ' 제32조', '구조기준 규칙 제58조'] });
    }
    {
      const t = [];
      if (n >= 6) t.push('6층 이상');
      if (isSpecial || flat) t.push('특수구조 건축물' + (flat && !isSpecial ? '(무량판 비율에 따라)' : ''));
      if (multi) t.push('다중이용 건축물'); else if (semi) t.push('준다중이용 건축물');
      if (pil && n >= 3) t.push('3층 이상 필로티형식' + (pilAuto ? '(모델에서 1층이 필로티로 읽힘)' : ''));
      if (imp.g === '특') t.push('지진구역 Ⅰ의 중요도 특');
      const dig = (f.depth || 0) + (d && d.matT ? d.matT : 0);
      add({ id: 'eng', grp: 'struct', title: '건축구조기술사의 협력', status: t.length ? 'warn' : 'info', value: t.length ? '협력 필수 · ' + t.join(', ') : '의무 대상 아님', why: (t.length ? '이 계획안은 ' + t.join(', ') + '에 해당해, 설계자가 구조 안전을 확인할 때 건축구조기술사의 협력을 받아야 합니다. 학생 작품이라도 실제로 지으려면 구조 설계를 전문가가 맡는 규모라는 뜻입니다.' : '6층 이상, 특수구조, 다중이용·준다중이용, 3층 이상 필로티형식 건축물은 건축구조기술사의 협력을 받아야 합니다. 이 계획안은 해당하지 않습니다.') + (dig >= 10 ? ' 굴착 깊이가 약 ' + r1(dig) + ' m로 10 m 이상이어서 토질 및 기초 기술사 같은 토목 분야 기술사의 협력도 필요합니다.' : '') + (tot >= 10000 && U.c !== 'warehouse' ? ' 연면적 10,000㎡ 이상이므로 설비도 전기·기계 분야 기술사의 협력 대상입니다.' : ''), fix: t.length ? '구조 계획(기둥 배치, 코어, 전이, 캔틸레버)을 초기에 구조 전문가와 맞춰 보는 것을 전제로 일정을 잡으세요.' : '', law: [BE + ' 제91조의3', '구조기준 규칙 제61조'] });
    }
    if (special.length) add({ id: 'special', grp: 'struct', title: '특수구조 건축물과 구조 심의', status: isSpecial ? 'warn' : 'info', value: isSpecial ? '해당 · 구조 심의 대상' : '무량판 비율 확인', why: '이 계획안은 ' + special.join(', ') + '에 걸립니다. 특수구조 건축물은 착공신고 전에 지방건축위원회의 구조 분야 심의를 받아야 하고, 공사 중에도 주요 공정마다 구조기술사의 확인을 받습니다.', fix: isSpecial ? (f.cant >= 3 ? '내민 길이를 3 m 미만으로 줄이거나 끝에 기둥을 두면 대상에서 빠집니다. ' : '') + (f.maxSpan >= 20 ? '기둥 간격을 20 m 미만으로 줄이면 대상에서 빠집니다.' : '') : '', law: [BE + ' 제2조제18호·제5조의5·제91조의3⑤'] });
    {
      const t = [];
      if (multi) t.push('다중이용 건축물(' + (n >= 16 ? '16층 이상' : '해당 용도 5,000㎡ 이상') + ') — 구조 안전을 지방건축위원회가 심의');
      else if (semi) t.push('준다중이용 건축물(해당 용도 1,000㎡ 이상)');
      if (supertall) t.push('초고층 건축물(50층 또는 200 m 이상) — 초고층 재난관리 특별법의 사전재난영향평가 대상'); else if (tall) t.push('고층·준초고층 건축물(30층 또는 120 m 이상)');
      if (supertall || (tot >= 100000 && n >= 16)) t.push('건축물 안전영향평가 대상 — 허가 전에 구조·지반·풍환경을 평가');
      if (n >= 10) t.push('10층 이상 건축물 — 건설기술 진흥법의 안전관리계획을 착공 전에 세워 내야 하는 공사' + (n >= 16 ? '(16층 이상은 시설물안전법의 1·2종 시설물로 분류되어 대상)' : ''));
      if ((n >= 21 || tot >= 100000) && !U.ind) t.push('21층 이상 또는 연면적 10만㎡ 이상 — 특별시장·광역시장 허가(도에서는 도지사 사전승인)');
      if (t.length) add({ id: 'class', grp: 'struct', title: '규모에 따른 건축물 분류', status: 'info', value: t.length + '가지 해당', why: '규모와 용도 때문에 다음 분류에 들어갑니다. ' + t.join('. ') + '.', law: [BA + ' 제2조·제11조·제13조의2', BE + ' 제2조·제8조·제10조의3'].concat(n >= 10 ? ['건설기술 진흥법 시행령 제98조'] : []).concat(supertall ? ['초고층 재난관리 특별법 제6조'] : []) });
    }
    add({ id: 'seis', grp: 'struct', title: '중요도와 내진등급', status: 'info', value: '중요도 ' + imp.g + ' · 중요도계수 ' + imp.IE, why: '구조기준 규칙은 용도와 규모로 중요도를 정하고, 중요도에 따라 내진등급과 지진 하중에 곱하는 중요도계수를 달리합니다. 이 계획안은 ' + imp.why + '로 보아 중요도 ' + imp.g + '(내진등급 ' + { 특: '특', 1: 'Ⅰ', 2: 'Ⅱ' }[imp.g] + ', 계수 ' + imp.IE + ')입니다. 구조 탭의 지진 계산에 이 값을 썼습니다.' + (n >= 2 || tot >= 200 ? ' 사용승인을 받으면 건축물의 내진능력을 공개해야 합니다.' : ''), law: [BA + ' 제48조의2·제48조의3', '구조기준 규칙 별표 11·12'] });
    if (nb > 0 || (f.depth || 0) > 3) {
      const dig = (f.depth || 0) + (d && d.matT ? d.matT : 0), t = [];
      if (dig >= 20) t.push('굴착 깊이 20 m 이상 — 지하안전평가 대상'); else if (dig >= 10) t.push('굴착 깊이 10 m 이상 20 m 미만 — 소규모 지하안전평가 대상');
      if (dig >= 10) t.push('지하 10 m 이상 굴착 — 건설기술 진흥법의 안전관리계획 수립 대상');
      add({ id: 'excav', grp: 'struct', title: '굴착과 지하 안전', status: dig >= 20 ? 'warn' : 'info', value: '굴착 약 ' + r1(dig) + ' m' + (t.length ? ' · ' + t.length + '가지 해당' : ''), why: '지하 ' + nb + '개 층과 기초를 합쳐 약 ' + r1(dig) + ' m를 팝니다(기초 두께는 어림값).' + (t.length ? ' ' + t.join('. ') + '.' : ' 10 m 미만이어서 지하안전평가 대상은 아닙니다.'), fix: dig >= 20 ? '지하층을 줄여 굴착을 20 m 미만으로 낮추면 평가 절차가 가벼워집니다.' : '', law: ['지하안전관리에 관한 특별법 시행령 제13조·제23조', '건설기술 진흥법 시행령 제98조', BE + ' 제91조의3③'] });
    }
    if (U.home && d && d.slabT) {
      const need = sys.bearing || sys.id === 'flat' ? 0.21 : 0.15, ok = d.slabT >= need - 0.001;
      if (sys.mat === 'rc' || sys.mat === 'src') add({ id: 'slab', grp: 'struct', title: '공동주택의 층간 바닥 두께', status: ok ? 'ok' : 'bad', value: n0(d.slabT * 1000) + ' mm / ' + n0(need * 1000) + ' mm 이상', why: '공동주택 세대 안의 층간 바닥은 콘크리트 슬래브 두께가 210 mm 이상이어야 합니다. 보와 기둥으로 힘을 전하는 라멘구조는 150 mm 이상입니다. 바닥충격음도 경량·중량 각각 49 dB 이하여야 합니다(라멘구조는 제외). 구조 탭에서 계산한 슬래브 두께는 ' + n0(d.slabT * 1000) + ' mm입니다.', fix: ok ? '' : '슬래브를 ' + n0(need * 1000) + ' mm 이상으로 두껍게 하세요.', law: ['주택건설기준 등에 관한 규정 제14조의2'] });
    }

    // 건축법 밖의 법령(소방시설·편의시설·에너지·심의와 평가·공동주택 기준)
    if (LX) LX.extra(f, L, d, use, sys, { multi, semi, isSpecial, tall, supertall }, U).forEach(add);

    // 종합
    const bad = out.filter((x) => x.status === 'bad').length, warn = out.filter((x) => x.status === 'warn').length;
    const ready = !!(Z && site);
    const verdict = { level: bad ? 'bad' : warn ? 'warn' : ready ? 'ok' : '', label: bad ? '위반 가능 ' + bad + '건' : warn ? '확인 필요 ' + warn + '건' : ready ? '걸리는 항목 없음' : '대지 조건 입력', sub: !ready ? '용도지역·대지면적을 넣으세요' : bad && warn ? '확인 필요 ' + warn + '건' : '절차·기준 ' + out.filter((x) => x.status === 'info').length + '건 안내' };
    return { items: out, verdict, zone: Z, lim, imp, multi, semi, isSpecial, tall, supertall };
  }

  const GROUPS = [['zone', '용도지역과 규모'], ['site', '대지·조경·주차'], ['height', '높이'], ['egress', '피난·방화·승강기'], ['struct', '구조 관련 법규']].concat(LX ? LX.GROUPS : []);
  const api = { legal, check, importance, limits, zoneOf, DEFAULTS, GROUPS };
  if (node) module.exports = api;
  else root.BimLaw = api;
})(typeof self !== 'undefined' ? self : this);
