/* ui.js — 화면 조립과 상호작용. 상태는 S(조건)와 model(올린 모델) 두 가지뿐이다. */
(function () {
  'use strict';
  const GN = window.BimGen;
  const D = BimData, M = BimModel, A = BimAnalysis, L = BimLoaders, V = BimViewer, C = BimCharts, LD = BimLawData, LW = BimLaw, ST = BimSite, SM = BimSiteMap, OD = window.BimOrdData;
  const $ = (id) => document.getElementById(id);
  const esc = C.esc, won = C.won;
  const int = (x) => Math.round(x).toLocaleString('ko-KR');
  const f1 = (x) => (Math.round(x * 10) / 10).toFixed(1);
  const TABS = ['plan', 'site', 'law', 'structure', 'build', 'cost', 'saving', 'risk'];
  const KEY = 'plancheck.settings.v1';
  const PERSIST = ['use', 'system', 'envelope', 'grade', 'site', 'soil', 'adjacent', 'water', 'start', 'rFix', 'rMon', 'rOH', 'rCont', 'rEsc', 'adj', 'law', 'methods', 'vat', 'fee', 'region', 'ratesV'];

  let S = Object.assign({}, A.DEFAULTS, { catMap: {}, objMap: {}, ov: {} });
  let model = null, facts = null, res = null;
  let tab = 'plan', time = null, playing = false, playRaf = 0, hadSaved = false, hadLaw = false;
  let phaseKey = null; // 3D에서 골라 보고 있는 공정 단계
  let dwg = null; // 읽은 도면(PDF): { pages, sum, on(층 나누기에 쓰기), off(도면 ±0의 모델 높이, 비우면 자동), useOn, prevUse, ai }

  const STATUS = { ok: '가능', warn: '보완 필요', bad: '재검토 필요', info: '참고' };
  const LSTATUS = { ok: '적합', warn: '확인 필요', bad: '위반 가능', info: '안내' };
  const FACT_ROWS = [
    ['nAbove', '지상 층수', '층', 0], ['nBelow', '지하 층수', '층', 0], ['gfaA', '지상 연면적', '㎡', 0], ['gfaB', '지하 연면적', '㎡', 0],
    ['fpA', '건축면적(가장 넓은 층)', '㎡', 0], ['H', '건물 높이', 'm', 1], ['fhTyp', '기준층 층고', 'm', 2], ['fhMax', '가장 높은 층고', 'm', 2],
    ['typSpan', '대표 스팬', 'm', 1], ['maxSpan', '최대 스팬', 'm', 1], ['cant', '캔틸레버 길이', 'm', 1], ['transfers', '받침 없는 기둥', '개', 0],
    ['irr', '비정형 부재 비율', '%', 0], ['rep', '평면 반복률', '%', 0]
  ];

  // ───────── 저장 ─────────
  function persistable() { const o = {}; for (const k of PERSIST) o[k] = S[k]; return o; }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(persistable())); } catch (e) { /* 저장소 없음 */ } }
  // 고친 분류는 파일 이름별로 이 브라우저에만 적어 둔다. 도면층 단위로 고친 것은 이름이 같은 파일에,
  // 객체를 하나씩 고친 것은 크기와 객체 수까지 같은 파일(같은 파일을 다시 올린 경우)에만 다시 적용한다
  const CKEY = 'plancheck.cats.v1', CMAX = 20, OMAX = 5000;
  let restored = null;
  function catStore() { try { const o = JSON.parse(localStorage.getItem(CKEY) || '{}'); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; } }
  function saveCats() {
    if (!model || model.sample || !model.name) return;
    try {
      const st = catStore(), nC = Object.keys(S.catMap).length, ids = Object.keys(S.objMap);
      if (!nC && !ids.length) delete st[model.name];
      else {
        const om = {}; for (const k of ids.slice(0, OMAX)) om[k] = S.objMap[k];
        st[model.name] = { bytes: model.bytes || 0, n: model.objects.length, catMap: S.catMap, objMap: om, t: Date.now() };
      }
      const names = Object.keys(st).sort((a, b) => (st[b].t || 0) - (st[a].t || 0));
      for (const k of names.slice(CMAX)) delete st[k];
      localStorage.setItem(CKEY, JSON.stringify(st));
    } catch (e) { /* 저장소 없음·가득 참 */ }
  }
  function loadCats(m) {
    restored = null;
    if (!m || m.sample || !m.name) return;
    const rec = catStore()[m.name];
    if (!rec || typeof rec !== 'object') return;
    const ok = (v) => typeof v === 'string' && D.CATS.some((c) => c.id === v);
    const keys = new Set(m.objects.map((o) => M.layerKey(o)));
    let nC = 0, nO = 0, lost = 0;
    for (const k of Object.keys(rec.catMap || {})) { if (keys.has(k) && ok(rec.catMap[k])) { S.catMap[k] = rec.catMap[k]; nC++; } else lost++; }
    const same = rec.bytes === (m.bytes || 0) && rec.n === m.objects.length;
    if (same) for (const k of Object.keys(rec.objMap || {})) { const i = +k; if (Number.isInteger(i) && i >= 0 && i < m.objects.length && ok(rec.objMap[k])) { S.objMap[i] = rec.objMap[k]; nO++; } }
    const skipped = same ? 0 : Object.keys(rec.objMap || {}).length;
    if (nC || nO || skipped || lost) restored = { layers: nC, objs: nO, skipped, lost };
  }

  // ───────── 양식 ─────────
  function fillSelect(id, list, val) {
    $(id).innerHTML = list.map((x) => '<option value="' + x.id + '"' + (x.id === val ? ' selected' : '') + '>' + esc(x.name) + '</option>').join('');
  }
  function buildForms() {
    // 용도: 묶음별로 보여 주고, 기준이 아직 없는 용도는 고를 수 없게 둔다
    $('f-use').innerHTML = D.USE_GROUPS.map((g) => {
      const on = D.USES.filter((u) => u.grp === g.id).map((u) => '<option value="' + u.id + '"' + (u.id === S.use ? ' selected' : '') + '>' + esc(u.name) + (u.asm ? ' · 가정값' : '') + '</option>');
      const off = D.USES_PENDING.filter((u) => u.grp === g.id).map((u) => '<option disabled>' + esc(u.name) + ' · 기준 확정 후 열림</option>');
      return '<optgroup label="' + esc(g.name) + '">' + on.concat(off).join('') + '</optgroup>';
    }).join('');
    fillSelect('f-system', D.SYSTEMS, S.system);
    fillSelect('f-envelope', D.ENVELOPES, S.envelope);
    fillSelect('f-grade', D.GRADES, S.grade);
    fillSelect('f-site', D.SITES, S.site);
    fillSelect('f-soil', D.SOILS, S.soil);
    $('f-start').value = S.start;
    $('f-adjacent').checked = !!S.adjacent;
    $('f-water').checked = !!S.water;
    for (const k of ['rFix', 'rMon', 'rOH', 'rCont', 'rEsc', 'adj']) $('r-' + k).value = S[k];
    $('r-vat').checked = !!S.vat; $('r-fee').checked = !!S.fee; $('r-region').value = S.region === 'on' ? 'on' : 'none';
    // 법규: 용도지역 목록
    const grp = []; for (const z of LD.ZONES) if (grp.indexOf(z.grp) < 0) grp.push(z.grp);
    $('l-zone2').innerHTML = '<option value="">없음</option>' + grp.map((g) => '<optgroup label="' + g + '">' + LD.ZONES.filter((z) => z.grp === g).map((z) => '<option value="' + z.id + '">' + z.name + '</option>').join('') + '</optgroup>').join('');
    $('l-zone').innerHTML = '<option value="">고르세요</option>' + grp.map((g) => '<optgroup label="' + g + '">' + LD.ZONES.filter((z) => z.grp === g).map((z) => '<option value="' + z.id + '">' + z.name + '</option>').join('') + '</optgroup>').join('');
    // 건폐율·용적률 기준: 법령 상한 · 직접 입력 · 지역 조례(시·도별 묶음). 조례 이름은 바깥 자료에서 온 글자이므로 esc로 감싼다
    if (OD) {
      const sd = []; for (const r of OD.REG) if (sd.indexOf(r.sido) < 0) sd.push(r.sido);
      $('l-ord').innerHTML = '<option value="law">법령 상한(조례 미반영)</option><option value="custom">조례 값 직접 입력</option>' + sd.map((g) => '<optgroup label="' + esc(g) + '">' +
        OD.REG.filter((r) => r.sido === g).map((r) => '<option value="' + (r.key === '서울특별시/_본청' ? 'seoul' : 'o:' + esc(r.key)) + '">' + esc(r.n) + (r.nv ? ' (값을 읽지 못함)' : '') + '</option>').join('') + '</optgroup>').join('');
    }
    syncLaw();
  }
  function syncLaw() {
    S.law = Object.assign({}, LW.DEFAULTS, ST.DEFAULTS, S.law || {});
    if (!S.methods || typeof S.methods !== 'object') S.methods = {};
    // 간접비 요율과 물가상승률의 기본값을 실적 자료에 맞춰 바꿨으므로, 예전에 저장된 값은 한 번 새 기본값으로 되돌린다
    // 요율 기본값이 바뀌면 저장된 옛 기본값을 새 값으로 옮긴다. 공사 기간 계산을 2026년 가이드라인에 맞추면서 현장관리비 기본값을 월 0.3% → 0.26%(3) → 0.28%(4)로 다시 맞춤. 직접 바꾼 값은 그대로 둔다
    if (S.ratesV !== 4) { if (S.ratesV !== 2 && S.ratesV !== 3) { for (const k of ['rFix', 'rMon', 'rOH', 'rEsc']) S[k] = A.DEFAULTS[k]; } else if (S.rMon === 0.3 || S.rMon === 0.26) S.rMon = A.DEFAULTS.rMon; S.ratesV = 4; }
    document.querySelectorAll('[data-law]').forEach((el) => { const v = S.law[el.dataset.law]; if (el.type === 'checkbox') el.checked = !!v; else el.value = v == null ? '' : v; });
    lawVis();
  }
  function lawVis() {
    const vis = (cls, on) => document.querySelectorAll('#siteForm .' + cls).forEach((el) => { el.hidden = !on; });
    { const R = OD && OD.get(S.law.ord), el = $('ordNote'); if (el) { el.hidden = !R; if (R) el.textContent = R.nv ? R.o + '(시행 ' + R.e + ')는 건폐율·용적률을 별표로 정해 값을 읽지 못했습니다. 법령 상한으로 계산하니 "조례 값 직접 입력"을 쓰세요.' :
      (S.law.ordAuto ? '지도에서 고른 주소에 맞춰 골랐습니다. ' : '') + R.o + '(시행 ' + R.e + ') ' + (R.ba === R.fa ? R.ba : R.ba + '·' + R.fa) + '에서 읽은 값입니다.' + (R.la ? ' 조경 비율은 ' + R.lo + '에서 읽었습니다.' : ' 조경 비율은 이 지역 건축 조례에서 읽지 못해 법령 기준으로 안내합니다.') + (R.pk ? ' 부설주차장은 ' + R.po + '의 값을 씁니다.' : ' 이 지역 주차장 조례의 설치기준 표는 읽지 못해 법령 기준을 씁니다.') + (R.gj ? ' 대지 안의 공지는 ' + R.gj.o + '(시행 ' + R.gj.e + ')에서 표를 자동으로 읽은 값을 씁니다' + (R.gj.skip ? '(읽지 못한 줄이 있습니다)' : '') + '. 조례 원문과 대조하세요.' : ' 대지 안의 공지를 정한 건축 조례 별표는 읽지 못해 법령 범위로 비교합니다.'); } }
    vis('l-custom', S.law.ord === 'custom'); vis('l-dup', !!S.law.dup); vis('l-alt', !!S.law.dzAlt); vis('l-air', !!S.law.dzAir);
    vis('l-rect', S.law.siteMode === 'rect' || !(facts && facts.siteRaw));
  }
  // ───────── 자동으로 채운 값 ─────────
  // S.law.man[칸] = 사람이 직접 고친 칸(자동으로 덮어쓰지 않는다) · S.law.src[칸] = 자동으로 채운 값의 출처
  const manOf = () => (S.law.man && typeof S.law.man === 'object' ? S.law.man : (S.law.man = {}));
  const srcOf = () => (S.law.src && typeof S.law.src === 'object' ? S.law.src : (S.law.src = {}));
  function setAuto(key, value, src) { if (manOf()[key]) return false; const ch = S.law[key] !== value; S.law[key] = value; srcOf()[key] = String(src || '').slice(0, 140); return ch; }
  // 토지이용계획의 지정 이름 → 이 도구의 칸. 포함·저촉인 것만 쓴다(접함은 이웃 땅의 지정)
  const LU_FLAG = [[/지구단위계획구역/, 'dup'], [/방화지구/, 'dzFire'], [/고도지구/, 'dzAlt'], [/경관지구/, 'dzView'], [/방재지구/, 'dzPrevent'], [/보호지구/, 'dzProtect'], [/특정용도제한지구/, 'dzRestrict'], [/개발제한구역/, 'dzGb'],
    [/역사문화환경\s*보존지역|문화유산구역|문화유산\s*보호구역|문화재\s*보호구역/, 'dzHeritage'], [/비행안전|장애물\s*제한표면/, 'dzAir'], [/가로구역별\s*최고높이/, 'dzStreet']];
  const LU_INFO = /대공방어협조구역|과밀억제권역|성장관리권역|자연보전권역|토지거래계약|중점경관관리구역|문화지구|리모델링지구|개발진흥지구|도시관리계획 입안중|가축사육제한구역|건축선|도로|공원|광장|녹지|학교|공공청사|하천|철도|주차장|재정비촉진|정비구역|특별건축구역|특별가로구역|건축협정|상수원|수변구역|군사기지|제한보호구역|통제보호구역/;
  let landBusy = false;
  // 필지 번호로 읽은 토지 자료를 대지 조건에 채운다. info = SM.readLand(), parts = SM.zoneParts()
  function landApply(info, parts, p) {
    const m = S.law.map; if (!m || !m.parcel || !info || m.parcel.pnu !== info.pnu) return false;
    const use = info.use || [], inn = use.filter((u) => u.k === 1 || u.k === 2), src = '토지이용계획';
    m.lu = { at: Date.now(), use: use.slice(0, 80), ch: info.ch || null, own: info.own || null, parts: parts ? parts.slice(0, 4).map((z) => ({ name: z.name, share: Math.round(z.share * 1000) / 1000 })) : null, fail: info.fail || 0 };
    if (info.use) {
      // 용도지역: 포함·저촉으로 나온 것 가운데 이 도구의 21개 지역. 둘 이상이면 필지 안에서 차지하는 몫이 큰 순서(도형으로 센 값), 못 세면 토지특성의 1·2 순서
      const zs = []; for (const u of inn) { const nm = u.n.replace(/\s+/g, ''), Z = LD.ZONES.find((z) => nm.indexOf(z.name) === 0); if (Z && zs.indexOf(Z) < 0) zs.push(Z); }
      const shareOf = (Z) => { const q = parts && parts.find((x) => x.name.indexOf(Z.name) === 0); return q ? q.share : null; };
      if (zs.length > 1) { if (parts && parts.length) zs.sort((a, b) => (shareOf(b) || 0) - (shareOf(a) || 0)); else if (info.ch && info.ch.z1) zs.sort((a, b) => (info.ch.z1.replace(/\s+/g, '').indexOf(b.name) === 0 ? 1 : 0) - (info.ch.z1.replace(/\s+/g, '').indexOf(a.name) === 0 ? 1 : 0)); }
      const real = parts && parts.length ? zs.filter((Z) => (shareOf(Z) || 0) >= 0.02) : zs;
      const Z1 = real[0] || zs[0], Z2 = real[1] || null;
      if (Z1) setAuto('zone', Z1.id, src + (Z2 ? ' · 필지의 ' + Math.round((shareOf(Z1) || 0) * 100) + '%' : ''));
      if (Z2) { const sh = shareOf(Z2); setAuto('zone2', Z2.id, src + ' · 대지가 두 지역에 걸침'); setAuto('zone2Area', sh != null ? String(Math.round(sh * (parseFloat(S.law.siteArea) || m.parcel.area || 0))) : '', sh != null ? '용도지역 도형으로 센 몫 ' + Math.round(sh * 100) + '%' : '면적은 읽지 못함 · 확인'); }
      else { setAuto('zone2', '', src + ' · 한 지역'); setAuto('zone2Area', '', ''); }
      for (const [re, k] of LU_FLAG) { const hit = inn.find((u) => re.test(u.n)); setAuto(k, !!hit, src + (hit ? ' · ' + hit.n + (hit.k === 2 ? '(저촉)' : '') : ' · 지정 없음')); }
      const abs = inn.find((u) => /절대보호구역/.test(u.n)), rel = inn.find((u) => /상대보호구역/.test(u.n));
      setAuto('dzEdu', abs ? 'abs' : rel ? 'rel' : '', src + (abs || rel ? ' · ' + (abs || rel).n : ' · 지정 없음'));
    }
    if (info.own && info.own.kinds.length) { const pubLand = info.own.kinds.some((k) => /국유|도유|시유|군유|구유|공유지/.test(k)) && !info.own.kinds.some((k) => /개인|법인|종중|종교|단체|외국/.test(k)); setAuto('pub', pubLand, '토지 소유구분 ' + info.own.kinds.join('·') + (pubLand ? ' → 공공으로 봄' : ' → 민간으로 봄(공공기관이 짓는다면 켜세요)')); }
    S.law.demo = false;
    return true;
  }
  // 모델·도면·판정 결과에서 읽어 건물 조건을 채운다(직접 고친 칸은 건드리지 않는다). 값이 바뀌면 true
  function autoFill() {
    if (!facts || !res) return false;
    let ch = false;
    // 스프링클러: 소방시설법 시행령 별표 4로 모든 층 설치 대상이면 설치하는 것으로 본다
    const fire = res.law && res.law.items.find((x) => x.id === 'fire' && x.auto);
    if (fire && fire.auto) ch = setAuto('sprinkler', !!fire.auto.spAll, fire.auto.spAll ? '소방시설법상 모든 층 설치 대상 → 설치로 봄' : '모든 층 설치 대상이 아님 → 설치하지 않는 것으로 봄') || ch;
    // 1층 필로티: 모델에서 1층의 벽·외장이 위층보다 뚜렷이 적고 기둥이 서 있으면
    const pa = facts.pilotisAuto;
    ch = setAuto('pilotis', !!(pa && pa.open), pa ? '모델 · 1층 벽·외장이 위층의 ' + Math.round(pa.ratio * 100) + '%' + (pa.open ? ' → 필로티로 봄' : ' → 필로티 아님') : '모델에 벽 정보가 없어 필로티가 아닌 것으로 봄') || ch;
    // 지하층의 용도: 도면의 지하층 실 이름에서. 공연·전시가 있으면 공연장·전시장, 판매·식음·사무·교육이 있으면 거실, 주차·기계·창고뿐이면 주차장·기계실
    if (facts.nBelow > 0) {
      const bp = dwg && dwg.pages ? dwg.pages.filter((q) => q.floor && /^B\d/.test(q.floor.key || '')) : [], kinds = {}; let nRoom = 0;
      for (const q of bp) for (const r of q.rooms || []) { kinds[r.kind] = (kinds[r.kind] || 0) + 1; nRoom++; }
      const hall = (kinds.exhibit || 0) + (kinds.theater || 0), live = (kinds.shop || 0) + (kinds.cafe || 0) + (kinds.office || 0) + (kinds.edu || 0), svc = (kinds.parking || 0) + (kinds.mep || 0) + (kinds.storage || 0) + (kinds.security || 0);
      if (nRoom) {
        const v = hall ? 'hall' : live ? 'room' : 'park';
        ch = setAuto('bUse', v, '도면 · 지하층 실 ' + nRoom + '개' + (hall ? ' 가운데 공연·전시 ' + hall + '개' : live ? ' 가운데 판매·사무 등 ' + live + '개' : ' 모두 주차·기계·창고')) || ch;
        if (v !== 'park') { const r = Math.round(Math.max(5, Math.min(100, (hall + live) / Math.max(1, hall + live + svc) * 100)) / 5) * 5; ch = setAuto('bRoom', String(r), '도면 · 지하층 실 개수의 비율(면적이 아니라 개수 기준)') || ch; }
      } else ch = setAuto('bUse', 'park', '도면에 지하층 실 이름이 없어 주차장·기계실로 봄') || ch;
    }
    return ch;
  }
  // 칸마다 값이 어디서 왔는지 적는다. 비어 있는 숫자 칸에는 계산에 실제로 쓰는 값을 흐리게 보여 준다
  function autoTags() {
    const L = S.law, man = manOf(), src = srcOf(), g = res && res.site && res.site.geo, m = L.map, lu = m && m.lu, byMap = !!(g && g.ok && g.src === 'map');
    const note = {}, ph = {};
    const N = (k, t, kind) => { note[k] = { t, kind: kind || 'auto' }; };
    if (byMap) {
      N('siteMode', '지도에서 고른 필지 · ' + (m.parcel.addr || ''));
      N('siteArea', '연속지적도의 필지 도형으로 잰 면적' + (lu && lu.ch && lu.ch.area ? ' · 토지대장 ' + f1(lu.ch.area) + '㎡' : ''));
      N('north', g.thAuto != null ? '지도는 정북이 위 · 건물을 필지에 맞춰 ' + f1(g.thAuto) + '° 돌려 놓음' : '지도는 정북이 위'); if (g.thAuto != null) ph.north = f1(g.thAuto) + ' (자동)';
      if (L.ordAuto) N('ord', '필지 주소로 고른 조례');
      const rd = g.E.filter((e) => e.t === 'road'), lt = g.E.filter((e) => e.t !== 'road');
      const span = (list) => { if (!list.length) return null; const v = list.map((e) => e.sb), a = Math.min.apply(null, v), b = Math.max.apply(null, v); return (Math.abs(a - b) < 0.05 ? f1(a) : f1(a) + '~' + f1(b)); };
      const srcTxt = (list) => (list.some((e) => e.sbSrc === 'ord') ? '건축 조례의 대지 안의 공지 기준' : '조례에 값이 없어 건축법 하한');
      if (rd.length) { ph.sbRoad = span(rd) + ' (자동)'; N('sbRoad', srcTxt(rd)); } else N('sbRoad', '도로에 접한 변을 찾지 못함', 'none');
      if (lt.length) { ph.sbLot = span(lt) + ' (자동)'; N('sbLot', srcTxt(lt)); }
      if (L.dzStreet) { ph.hStreet = '지정됨 · 값 확인'; N('hStreet', '토지이용계획: 가로구역별 최고높이 제한지역. 높이 값은 고시에만 있어 읽지 못함', 'need'); } else if (lu && lu.use) { ph.hStreet = '지정 없음 (자동)'; N('hStreet', '토지이용계획에 지정 없음'); }
      const hg = lu && lu.ch && lu.ch.hg;
      for (const k of ['gNorth', 'gRoad']) { if (hg === '평지') { ph[k] = '0 (자동)'; N(k, '토지특성조사: 평지'); } else if (hg) N(k, '토지특성조사: ' + hg + ' · 고저차 값은 자료에 없어 0으로 계산', 'need'); else N(k, '지형 자료를 읽지 못해 0으로 계산', 'none'); }
    }
    if (facts) {
      const sa = facts.stairAuto; ph.stairs = sa ? sa.direct + ' (모델)' : '모델에 계단 없음'; N('stairs', sa ? '모델 · 계단실 ' + sa.cores + '곳 가운데 직통계단 ' + sa.direct + '곳' : '모델에서 계단을 찾지 못해 필요한 수만 계산', sa ? 'auto' : 'none');
      const U = res && res.site && res.site.use, home = U && U.home, un = home ? Math.max(1, Math.round((facts.gfaA || 0) * 0.75 / 85)) : 0;
      ph.units = home ? un + ' (어림)' : '해당 없음'; N('units', home ? '지상 연면적의 75%를 전용면적으로, 한 세대 85㎡로 어림' : '공동주택이 아니라 쓰지 않는 값');
      if ((L.bUse || 'park') === 'park') N('bRoom', facts.nBelow > 0 ? '지하층을 주차장·기계실로 보아 쓰지 않는 값' : '지하층이 없어 쓰지 않는 값'); else if (!L.bRoom) { ph.bRoom = '70 (가정)'; N('bRoom', '도면에 근거가 없어 70%로 가정', 'none'); }
      if (!(facts.nBelow > 0)) N('bUse', '지하층이 없어 쓰지 않는 값');
      ph.gAvg = '모델에서 읽음'; N('gAvg', '모델의 1층 바닥과 대지 높이');
      N('pentOff', '모델의 맨 위층 크기로 판단');
      if (!L.park) N('park', '모델·도면에 주차 구획이 없어 법정 대수만 계산' + (facts.nBelow > 0 && (L.bUse || 'park') === 'park' && facts.gfaB > 0 ? ' · 지하층 ' + int(facts.gfaB) + '㎡에는 대당 35㎡로 어림해 약 ' + Math.floor(facts.gfaB / 35) + '대가 들어감' : ''), 'none');
      if (!L.land) N('land', '모델·도면에 조경면적이 없어 법정 면적만 계산', 'none');
    }
    document.querySelectorAll('[data-law]').forEach((el) => {
      const k = el.dataset.law, lab = el.closest('label'); if (!lab) return;
      let tag = lab.querySelector(':scope > .auto-tag');
      const info = man[k] ? { t: '직접 넣음', kind: 'man' } : src[k] ? { t: src[k], kind: /확인|못함/.test(src[k]) ? 'need' : 'auto' } : note[k] || null;
      if (el.type === 'number' && k in ph && !man[k]) { if (!el.dataset.ph0) el.dataset.ph0 = el.placeholder || ' '; el.placeholder = ph[k]; } else if (el.dataset.ph0 && man[k]) el.placeholder = el.dataset.ph0.trim();
      if (!info || !info.t) { if (tag) tag.remove(); return; }
      if (!tag) { tag = document.createElement('small'); tag.className = 'auto-tag'; lab.appendChild(tag); }
      const key = info.kind + '|' + info.t; if (tag.dataset.k === key) return; tag.dataset.k = key;
      tag.className = 'auto-tag is-' + info.kind; tag.textContent = '';
      const b = document.createElement('b'); b.textContent = info.kind === 'man' ? '직접' : info.kind === 'need' ? '확인' : info.kind === 'none' ? '자료 없음' : '자동'; tag.append(b, document.createTextNode(' ' + info.t));
      if (info.kind === 'man') { const r = document.createElement('button'); r.type = 'button'; r.setAttribute('data-auto-reset', k); r.textContent = '자동값으로'; tag.append(' ', r); }
    });
    const hd = document.querySelector('#siteForm .form-h small'); if (hd) hd.textContent = lu && lu.use ? '필지 번호로 토지이용계획을 읽어 채웠습니다 · 고치면 "직접"으로 바뀝니다' : '토지이용계획확인서에 나오는 것을 고르세요';
  }

  function syncForms() {
    for (const k of ['use', 'system', 'envelope', 'grade', 'site', 'soil']) $('f-' + k).value = S[k];
  }

  // ───────── 모델 ─────────
  function setModel(m, opts) {
    opts = opts || {};
    model = m;
    S.catMap = {}; S.objMap = {}; S.ov = {};
    loadCats(m);
    if (V.ok()) V.select(null);
    closePick();
    const prevLaw = S.law;
    if (!opts.keepPlace && S.law && S.law.map && S.law.map.place) { delete S.law.map.place; } // 만든 안의 자리는 그 안에만 쓴다
    if (!m.gen) gen = null;
    if (m.defaults && (opts.applyDefaults || !hadSaved)) Object.assign(S, m.defaults, { law: prevLaw });
    // 예시 계획안의 대지 조건은 지어낸 값이므로 표시해 두고, 다른 모델을 열면 비운다.
    if (m.sample && m.defaults && m.defaults.law && (opts.applyDefaults || !hadSaved || !hadLaw)) S.law = Object.assign({}, LW.DEFAULTS, ST.DEFAULTS, m.defaults.law, { demo: true });
    else if (!m.sample && S.law && S.law.demo) S.law = Object.assign({}, LW.DEFAULTS, ST.DEFAULTS);
    if (m.defaults && (opts.applyDefaults || !hadSaved)) { /* 용도·구조 기본값은 위에서 적용 */ }
    else if (m.materialHint && !m.sample) {
      const h = m.materialHint;
      if (h.timber > h.concrete && h.timber > h.steel) S.system = 'timber';
    }
    syncForms(); syncLaw();
    M.prep(model);
    M.assignCats(model, S.catMap, S.objMap);
    time = null;
    stopPlay();
    $('loadError').innerHTML = '';
    if (dwg) dwg.prevUse = null;
    dwgToModel();
    renderModelStatic();
    recompute('view', false);
  }

  let autoBusy = false;
  function recompute(level, keepView) {
    if (!model) return;
    if (level !== 'none') {
      facts = M.summarize(model, S);
      if (!facts) {
        $('vpMsg').hidden = false;
        $('vpMsg').textContent = '검토할 요소가 없습니다. 요소 분류에서 제외를 풀어 주세요.';
        return;
      }
      if (V.ok()) $('vpMsg').hidden = true;
      if (level === 'view') { V.setModel(model, facts, keepView !== false); renderLegend(); }
    }
    res = A.analyze(facts, S);
    lawVis();
    renderAll();
    if (V.ok()) { V.setSite(res.site.geo, facts); V.showSite(tab === 'site'); }
    // 띄울 거리 입력란: 조례 별표에서 읽은 값이 있으면 그 값을 흐린 글씨로 보여 준다(비워 두면 그 값으로 비교)
    { const so = res.site.geo && res.site.geo.so, a = $('l-sbRoad'), b = $('l-sbLot'); if (a) a.placeholder = so && so.road != null ? '조례 ' + so.road : '법령 하한'; if (b) b.placeholder = so && so.lot != null ? '조례 ' + so.lot : '법령 하한'; }
    if (V.ok()) V.setTime(time, res.sc, facts, res);
    renderPhases();
    renderDwg();
    updateTimeline();
    // 모델·도면·판정에서 읽어 채울 수 있는 칸을 채운다. 값이 바뀌면 그 값으로 한 번 더 계산한다
    if (!autoBusy) { autoBusy = true; try { if (autoFill()) { syncLaw(); save(); recompute('none'); } } finally { autoBusy = false; } }
    autoTags();
  }

  // ───────── 표제란·종합 ─────────
  function renderHeader() {
    const use = D.USES.find((u) => u.id === S.use), sys = D.SYSTEMS.find((u) => u.id === S.system);
    $('tbProject').textContent = model.sample ? model.name : (model.project || model.name.replace(/\.[a-z0-9]+$/i, ''));
    $('tbUse').textContent = use.name + (use.asm ? ' (가정값)' : '');
    const an = $('useAsm'); if (an) { an.hidden = !use.asm; an.textContent = use.asm ? '가정 — 이 용도는 공개된 기준 자료가 거의 없어 층고·스팬·단가·하중·공기를 근거 자료 없이 정했습니다. ' + use.asm + ' 결과는 방향을 보는 용도로만 쓰세요.' : ''; }
    $('tbSys').textContent = sys.short;
    { const pk = facts.pent && facts.nAbove - facts.pent.floors >= 1 ? facts.pent.floors : 0; $('tbSize').textContent = (facts.nBelow ? 'B' + facts.nBelow + ' / ' : '') + (facts.nAbove - pk) + 'F' + (pk ? ' + 옥탑' : '') + ' · ' + f1(facts.H - (pk ? Math.min(12, facts.pent.h) : 0)) + ' m'; }
    $('tbGfa').textContent = int(facts.gfaA + facts.gfaB) + ' ㎡';
    $('tbFile').innerHTML = model.sample ? '<span class="tag">예시</span> 가상의 계획안' : model.gen ? '<span class="tag">설계 제안</span> ' + int(model.objects.length) + '개 요소' : esc(model.format) + ' · ' + int(model.objects.length) + '개 요소';
  }
  function renderVerdicts() {
    const v = res.verdict, co = res.co, sc = res.sc;
    const cls = (l) => (l === 'ok' || l === 'warn' || l === 'bad' ? ' is-' + l : '');
    const tile = (t, lab, big, sub, level) => '<button type="button" class="vd' + cls(level) + '" data-go="' + t + '"><small>' + lab + '</small><b>' + esc(big) + '</b><span>' + esc(sub) + '</span></button>';
    $('verdicts').innerHTML =
      tile('site', '대지', v.site.label, v.site.sub, v.site.level) +
      tile('law', '법규', v.law.label, v.law.sub, v.law.level) +
      tile('structure', '구조', v.structure.label, v.structure.sub, v.structure.level) +
      tile('build', '시공', v.build.label, v.build.sub, v.build.level) +
      tile('cost', '공사비', won(co.total), '㎡당 ' + int(co.perM2) + '만원 · ' + v.cost.label, v.cost.level === 'info' ? '' : v.cost.level) +
      tile('build', '공기', f1(sc.months) + '개월', sc.end.y + '.' + String(sc.end.m).padStart(2, '0') + ' 준공', '') +
      tile('risk', '위험', v.risk.label, '공사비 10번 중 8번 ' + won(res.rk.amt.p80) + ' 이내', v.risk.level);
  }

  // ───────── 01 계획안 ─────────
  function renderModelStatic() {
    // 단위·축 선택(단위를 알 수 없는 형식)
    const ub = $('unitBox');
    if (!model.sample && model.ext !== 'ifc') {
      const units = [[0.001, 'mm'], [0.01, 'cm'], [1, 'm'], [0.0254, 'inch'], [0.3048, 'ft']];
      ub.innerHTML = '<div class="note"><b>크기와 방향 확인</b> · <span id="sizeRead"></span><form class="form" style="margin-top:8px" autocomplete="off">' +
        '<label>모델 단위<select id="u-unit">' + units.map((u) => '<option value="' + u[0] + '"' + (Math.abs(u[0] - model.unitScale) < 1e-9 ? ' selected' : '') + '>' + u[1] + '</option>').join('') + '</select></label>' +
        '<label>위쪽 축<select id="u-up"><option value="z"' + (model.up === 'z' ? ' selected' : '') + '>Z축이 위(Rhino·SketchUp·CAD)</option><option value="y"' + (model.up === 'y' ? ' selected' : '') + '>Y축이 위(glTF·게임 엔진)</option></select></label>' +
        '</form>' + (model.ext === '3dm' || model.unitKnown ? '' : '<p class="hint" style="margin-top:6px">이 형식은 단위 정보가 없어 크기로 추정했습니다. 건물 크기가 이상하면 단위를 바꾸세요.</p>') + '</div>';
    } else ub.innerHTML = '';
    const notes = (model.warnings || []).slice();
    if (model.far) notes.push('건물에서 멀리 떨어진 요소 ' + model.far + '개는 옆에 빼 둔 부품으로 보고 제외했습니다. 요소 분류에서 되돌릴 수 있습니다.');
    if (model._siteNote) notes.push(model._siteNote);
    if (model.split) notes.push('그룹이 없는 한 덩어리 모델이라 서로 떨어진 조각 ' + int(model.split) + '개로 나눠 읽었습니다.');
    if (model.shifted) notes.push('좌표가 원점에서 멀어 건물을 원점 근처로 옮겨 읽었습니다.');
    $('modelNote').innerHTML = notes.length ? '<div class="note"><ul>' + notes.map((n) => '<li>' + esc(n) + '</li>').join('') + '</ul></div>' : '';
    // 읽은 값 표
    $('factsTable').innerHTML = '<div class="tblwrap"><table class="tbl"><thead><tr><th>항목</th><th class="num">모델에서 읽은 값</th><th>직접 입력</th></tr></thead><tbody>' +
      FACT_ROWS.map((r) => '<tr><th scope="row">' + r[1] + '</th><td class="num" id="auto-' + r[0] + '">–</td><td><input type="number" id="ov-' + r[0] + '" data-ov="' + r[0] + '" step="any" min="0" placeholder="자동" aria-label="' + r[1] + ' 직접 입력"></td></tr>').join('') +
      '</tbody></table></div>';
    renderLayers();
  }
  const BY = { type: ['파일의 종류', '파일이 부재 종류를 알려 줌(IFC·Revit)'], name: ['이름', '도면층·객체 이름의 낱말로 알아봄'], shape: ['추정', '이름으로 알 수 없어 모양(높이·길이·두께)으로 추정함'], none: ['모름', '이름으로도 모양으로도 알 수 없어 기타로 둠'], user: ['직접', '직접 지정함'] };
  const catName = (id) => (D.CATS.find((c) => c.id === id) || { name: id }).name;
  const byPill = (by) => '<span class="by is-' + by + '" title="' + BY[by][1] + '">' + BY[by][0] + '</span>';
  function renderLayers() {
    const layers = M.layersOf(model), rc = M.recogOf(model);
    const nObj = Object.keys(S.objMap).length;
    const part = (k, label) => (rc[k] ? '<span>' + label + ' <b>' + int(rc[k]) + '</b></span>' : '');
    $('recogBox').innerHTML = '<p class="rc-sum"><span>객체 <b>' + int(rc.total) + '</b>개</span>' + part('type', '파일의 종류로') + part('name', '이름으로') + part('shape', '모양으로 추정') + part('none', '알 수 없음') + part('user', '직접 지정') + '</p>' +
      '<div class="rc-tools"><label><input type="checkbox" id="rcHi"' + (V.ok() && V.highlight() ? ' checked' : '') + (V.ok() ? '' : ' disabled') + '> 추정한 객체를 3D에서 강조</label>' +
      (nObj ? '<button type="button" class="btn btn-ghost" id="rcResetObj">하나씩 고친 ' + int(nObj) + '개 되돌리기</button>' : '') + '</div>' +
      (restored ? '<div class="note" style="margin:0 0 10px"><ul><li>이 파일에서 지난번에 고친 분류를 다시 적용했습니다(' + [restored.layers ? '도면층 ' + int(restored.layers) + '개' : '', restored.objs ? '객체 ' + int(restored.objs) + '개' : ''].filter(Boolean).join(', ') + ').' +
        (restored.skipped ? ' 파일 내용이 바뀌어, 하나씩 고쳤던 객체 ' + int(restored.skipped) + '개는 다시 적용하지 못했습니다.' : '') + (restored.lost ? ' 지금 파일에 없는 도면층 ' + int(restored.lost) + '개는 건너뛰었습니다.' : '') +
        ' <button type="button" class="btn btn-ghost" id="rcResetAll" style="margin-left:6px">모두 되돌리기</button></li></ul></div>' : '') +
      (model.sample ? '' : '<p class="hint" style="margin-top:0">고친 분류는 이 브라우저에 파일 이름별로 기억해 두고, 같은 파일을 다시 올리면 다시 적용합니다. 다른 곳으로 보내지 않습니다.</p>') +
      (rc.shape + rc.none > 0 ? '<p class="hint" style="margin-top:0">추정한 것과 알 수 없는 것이 ' + int(rc.shape + rc.none) + '개 있습니다. 강조를 켜고 3D에서 확인한 뒤, 틀린 것은 눌러서 바꾸세요. 도면층 이름에 기둥·보·슬래브·벽 같은 낱말을 넣어 다시 올리면 이름으로 알아봅니다.</p>' : '');
    const rows = layers.slice(0, 60).map((l, i) => {
      const cur = S.catMap[l.key] || 'auto';
      const opts = '<option value="auto"' + (cur === 'auto' ? ' selected' : '') + '>자동 (' + esc(catName(l.auto)) + ')</option>' +
        D.CATS.map((c) => '<option value="' + c.id + '"' + (cur === c.id ? ' selected' : '') + '>' + c.name + '</option>').join('');
      const mix = l.mixed ? '<div class="sub">' + Object.keys(l.cats).sort((a, b) => l.cats[b] - l.cats[a]).slice(0, 4).map((k) => esc(catName(k)) + ' ' + int(l.cats[k])).join(' · ') + '</div>' : '';
      const how = cur !== 'auto' ? byPill('user') : Object.keys(l.bys).sort((a, b) => l.bys[b] - l.bys[a]).map((k) => byPill(k) + (Object.keys(l.bys).length > 1 ? ' ' + int(l.bys[k]) : '')).join(' ');
      return '<tr><td class="wide">' + esc(l.key) + mix + '</td><td class="num">' + int(l.count) + '</td><td>' + how + '</td><td><select id="lay-' + i + '" data-layer="' + esc(l.key) + '" aria-label="' + esc(l.key) + ' 분류">' + opts + '</select></td></tr>';
    }).join('');
    $('layersTable').innerHTML = '<div class="tblwrap"><table class="tbl"><thead><tr><th>' + (model.ext === 'ifc' || model.ext === 'rvt' ? '요소 유형' : '도면층(레이어)·재질') + '</th><th class="num">개수</th><th>알아본 방법</th><th>분류</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      (layers.length > 60 ? '<p class="hint" style="margin-top:6px">도면층이 많아 요소 수가 많은 60개만 보여 줍니다.</p>' : '');
  }
  // 3D에서 고른 객체의 분류를 바꾸는 상자
  let pickObj = null;
  function closePick() { pickObj = null; const el = $('vpPick'); if (el) { el.hidden = true; el.innerHTML = ''; } }
  const dim = (v) => (v < 1 ? v.toFixed(2) : f1(v));
  function showPick(o) {
    const el = $('vpPick');
    if (!o || !el) { closePick(); return; }
    pickObj = o;
    const key = M.layerKey(o), same = model.objects.filter((x) => M.layerKey(x) === key && x.tris).length;
    const one = S.objMap[o.i], cur = one || S.catMap[key] || 'auto';
    const opts = '<option value="auto"' + (cur === 'auto' ? ' selected' : '') + '>자동 (' + esc(catName(o.auto)) + ')</option>' +
      D.CATS.map((c) => '<option value="' + c.id + '"' + (cur === c.id ? ' selected' : '') + '>' + c.name + '</option>').join('');
    el.innerHTML = '<button type="button" class="x" data-pick="close" aria-label="닫기">×</button>' +
      '<h4>' + esc(o.name || key) + '</h4>' +
      '<dl><dt>도면층</dt><dd>' + esc(key) + '</dd><dt>지금 분류</dt><dd>' + esc(catName(o.c)) + ' ' + byPill(o.src) + '</dd>' +
      '<dt>크기</dt><dd>평면 ' + dim(o.len) + ' × ' + dim(o.thk) + ' m · 높이 ' + dim(o.h) + ' m</dd></dl>' +
      '<select id="pickCat" aria-label="이 객체의 분류">' + opts + '</select>' +
      '<div class="row"><button type="button" class="btn btn-primary" data-pick="one">이 객체만</button>' +
      (same > 1 ? '<button type="button" class="btn" data-pick="layer">같은 도면층 ' + int(same) + '개 모두</button>' : '') + '</div>';
    el.hidden = false;
  }
  function applyPick(scope) {
    if (!pickObj) return;
    const v = $('pickCat').value, key = M.layerKey(pickObj), o = pickObj;
    if (scope === 'layer') {
      if (v === 'auto') delete S.catMap[key]; else S.catMap[key] = v;
      for (const x of model.objects) if (M.layerKey(x) === key) delete S.objMap[x.i];
    } else if (v === 'auto') delete S.objMap[o.i]; else S.objMap[o.i] = v;
    saveCats();
    M.assignCats(model, S.catMap, S.objMap);
    recompute('view');
    renderLayers();
    if (o.c === 'exclude' || o.c === 'site') { V.select(null); closePick(); } else { V.select(o); showPick(o); }
  }
  function renderPlanDynamic() {
    const a = facts.auto;
    for (const r of FACT_ROWS) {
      const el = $('auto-' + r[0]);
      if (!el) continue;
      const v = a[r[0]];
      let txt = v == null ? '–' : (r[3] ? v.toFixed(r[3]) : int(v)) + ' ' + r[2];
      if ((r[0] === 'typSpan' || r[0] === 'maxSpan') && facts.auto && facts.spanSrc === 'assume') txt += ' (가정)';
      el.textContent = txt;
    }
    const sz = $('sizeRead');
    if (sz) sz.textContent = '지금 읽은 크기는 가로 ' + f1(facts.L) + ' m × 세로 ' + f1(facts.W) + ' m × 높이 ' + f1(facts.yMax - facts.yMin) + ' m입니다.';
    $('factsHint').innerHTML = (facts.mode === 'mass'
      ? '<b>슬래브를 찾지 못해 덩어리(매스) 모델로 읽었습니다.</b> 층수는 높이를 용도의 기준 층고로 나눠 추정했고, 스팬·전이는 판정하지 못합니다. '
      : facts.lv.src === 'beam' ? '<b>슬래브를 찾지 못해 보 윗면 높이로 층을 추정했습니다.</b> '
      : '층은 슬래브 윗면 높이로만 나눴습니다. ') + '자동으로 읽은 값이 실제 계획과 다르면 오른쪽 칸에 직접 적으세요. 비워 두면 자동 값을 씁니다.';
    $('levelNote').innerHTML = levelNote();
    const basis = (fl) => (facts.mode === 'mass' ? '높이로 추정' : fl.nSlab ? '슬래브 ' + int(fl.nSlab) + '장' : '보 윗면으로 추정');
    { const sb = $('stackBox'); if (sb) sb.innerHTML = facts.mode === 'frame' ? C.floorStack(facts) : ''; }
    $('floorsTable').innerHTML = '<div class="tblwrap" style="border:0"><table class="tbl"><thead><tr><th>층</th><th class="num">바닥 높이</th><th class="num">층고</th><th class="num">면적</th><th>근거</th></tr></thead><tbody>' +
      facts.floors.slice().reverse().map((fl) => '<tr><th scope="row">' + fl.name + (fl.storey ? ' <span class="sub">파일의 레벨 이름 ' + esc(fl.storey) + '</span>' : '') + '</th><td class="num">' + (fl.y0 - facts.gl >= 0 ? '+' : '−') + Math.abs(fl.y0 - facts.gl).toFixed(2) + ' m</td><td class="num">' + fl.h.toFixed(2) + ' m</td><td class="num">' + int(fl.area) + ' ㎡' + (fl.guess ? ' <span class="sub">추정</span>' : '') + '</td><td>' + basis(fl) + '</td></tr>').join('') + '</tbody></table></div>';
  }
  // 층을 어떻게 알아봤는지 풀어 쓴 설명
  function levelNote() {
    const lv = facts.lv, out = [];
    if (!lv) return '';
    if (lv.src === 'slab') {
      out.push('슬래브로 본 판 ' + int(lv.plates) + '장으로 층을 나눴습니다. 평면에서 겹쳐 쌓인 판끼리만 다른 층으로 세고, 옆으로 나란히 놓여 높이만 다른 판은 같은 층으로 묶습니다.' + (lv.split ? ' 높이가 서로 다른 바닥이 한 층을 이루는 곳이 ' + int(lv.split) + '개 층에 있습니다(스플릿 레벨·동마다 다른 바닥 높이).' : '') + (lv.mezz ? ' 위아래 층 사이에 낀 좁은 판 ' + int(lv.mezz) + '곳은 중층으로 보고 아래층 면적에 더했습니다.' : '') + (lv.open ? ' 위에 덮개가 거의 없는 판 ' + int(lv.open) + '곳은 낮은 부분의 지붕·테라스로 보고 바닥면적에서 뺐습니다.' : '') + (lv.small ? ' 가장 넓은 층의 8%보다 작은 판 ' + int(lv.small) + '곳은 층으로 보지 않았습니다(계단참·캐노피·옥탑 지붕 등).' : ''));
    } else if (lv.src === 'beam') out.push('슬래브가 없어 보 윗면 높이를 묶어 층을 추정했습니다. 바닥판을 모델에 넣거나, 요소 분류에서 바닥판을 슬래브로 지정하면 슬래브 높이로 다시 나눕니다.');
    else out.push('슬래브로 볼 판이 2장 미만이라 층을 나누지 못했습니다. 층수를 직접 적거나, 요소 분류에서 바닥판을 슬래브로 지정하세요.');
    if (lv.src !== 'mass') {
      const ref = lv.glRef == null ? '' : '(1층 바닥보다 ' + (Math.abs(lv.glRef) < 0.005 ? '같은 높이' : Math.abs(lv.glRef).toFixed(2) + ' m ' + (lv.glRef < 0 ? '낮음' : '높음')) + ')';
      out.push(lv.glSrc === 'user' ? '지상 1층은 직접 적은 지하 층수로 정했습니다.'
        : lv.glSrc === 'site' ? '지상 1층은 모델에 그린 대지의 지표면 높이' + ref + '로 정했습니다. 바닥에서 지표면까지의 높이가 그 층 높이의 절반 이상이면 지하층으로 봅니다(건축법 제2조 제1항 제5호).' + (lv.glKind === 'terrain' ? ' 지표면이 기울어 있어 가운데 높이를 썼습니다.' : '')
        : lv.glSrc === 'zero' ? '모델에 대지가 없어 높이 0을 지표면으로 보고 지상 1층을 정했습니다. 다르면 지하 층수를 직접 적으세요.'
        : '모델에 대지가 없고 슬래브가 모두 높이 0보다 위에 있어 맨 아래 슬래브를 지상 1층으로 봤습니다. 지하층이 있으면 지하 층수를 직접 적으세요.');
    }
    if (lv.hasStoreys) out.push('파일에 든 레벨 정보는 층을 나누는 데 쓰지 않고, 층별 표에 이름만 옆에 적었습니다.' + (lv.storeyDiff.length ? ' <b>파일의 레벨 이름과 지상·지하가 다르게 읽힌 층이 있습니다(' + lv.storeyDiff.map((d) => esc(d.name) + ' → ' + facts.floors[d.i].name).join(', ') + ').</b> 지하 층수를 확인하세요.' : ''));
    return '<div class="note"><ul>' + out.map((t) => '<li>' + t + '</li>').join('') + '</ul></div>';
  }
  function renderLegend() {
    const hi = V.highlight();
    $('vpLegend').innerHTML = (hi ? V.hiLegend() : V.present()).map((c) => '<li><i style="background:' + c.color + '"></i>' + c.name + '</li>').join('') +
      (!hi && facts.transfers ? '<li><i style="background:' + V.colors().bad + '"></i>받침 없는 기둥</li>' : '');
  }
  // ───────── 판정 카드 ─────────
  function checkCards(list, labels) {
    const lab = labels || STATUS, order = labels ? { bad: 0, warn: 1, info: 2, ok: 2 } : { bad: 0, warn: 1, info: 2, ok: 3 };
    return '<div class="checks">' + list.slice().sort((a, b) => order[a.status] - order[b.status]).map((c) =>
      '<article class="chk-card is-' + c.status + '"><div class="chk-head"><h4>' + esc(c.title) + '</h4><span class="pill is-' + c.status + '">' + lab[c.status] + '</span></div>' +
      '<div class="chk-val">' + esc(c.value) + '</div><p class="chk-why">' + esc(c.why) + '</p>' +
      (c.fix ? '<p class="chk-fix"><b>고치는 방법</b>' + esc(c.fix) + '</p>' : '') +
      (c.basis ? '<p class="chk-basis">판정 근거 · ' + esc(c.basis) + '</p>' : '') + (c.law ? '<p class="chk-basis">근거 조문 · ' + esc(c.law.join(' / ')) + '</p>' : '') + stepsFold(c) + '</article>').join('') + '</div>';
  }
  // 계산 과정: 항목 · 식 · 값 · 근거(교재의 장 또는 기준)
  function stepsHtml(list) {
    return '<div class="steps">' + list.map((x) => '<div class="step-k">' + esc(x.k) + '<span class="ref' + (/^교재/.test(x.ref) ? ' is-book' : '') + '">' + esc(x.ref || '') + '</span></div><div class="step-f">' + esc(x.f) + '</div><div class="step-v">' + esc(x.v) + '</div>').join('') + '</div>';
  }
  function stepsFold(c) {
    if (!c.calc || !c.calc.length) return '';
    return '<details class="calc"><summary>계산 과정 보기</summary>' + (c.calcTitle ? '<p class="calc-t">' + esc(c.calcTitle) + '</p>' : '') + stepsHtml(c.calc) + '</details>';
  }
  function leadFor(list, w) {
    const bad = list.filter((c) => c.status === 'bad'), warn = list.filter((c) => c.status === 'warn');
    if (bad.length) return '이대로는 ' + w[0] + ' 어려운 항목이 <b>' + bad.length + '건</b> 있습니다: ' + bad.map((c) => esc(c.title)).join(', ') + '.' + (warn.length ? ' 보완할 항목은 ' + warn.length + '건입니다.' : '');
    if (warn.length) return w[1] + ' 수는 있지만 보완할 항목이 <b>' + warn.length + '건</b> 있습니다: ' + warn.map((c) => esc(c.title)).join(', ') + '.';
    return '지금 조건에서는 ' + w[2] + ' 걸리는 항목이 없습니다.';
  }

  // ───────── 02 구조 ─────────
  function renderStructure() {
    const st = res.st, d = res.d;
    const sys = D.SYSTEMS.find((u) => u.id === S.system);
    const h = st.find((c) => c.id === 'height');
    $('tab-structure').innerHTML =
      '<p class="lead">' + leadFor(st, ['구조적으로 성립하기', '구조적으로 성립할', '구조에']) + '</p>' +
      '<div class="card"><h4>구조 형식별 경제 스팬과 이 계획안</h4>' + C.systems(S.system, d.sp.typ, d.sp.max) +
      '<p class="cap">굵은 막대는 경제적인 스팬 범위, 가는 선은 만들 수 있는 한계입니다. 세로선이 지금 고른 ' + esc(sys.short) + ' 막대 안에 있으면 무리가 없습니다.</p></div>' +
      '<div class="card"><h4>기준층 층고 구성</h4>' + C.section(h.section, facts.fhTyp) +
      '<p class="cap">층고에서 구조·설비·마감 두께를 빼고 남는 높이가 천장고입니다. 스팬이 길어지면 보가 깊어져 천장고가 줄어듭니다.</p></div>' +
      loadCard(d) + memberCard(d) + checkCards(st) + lawStruct() + criteriaFold();
  }
  // 부재별 단면 계산표: 스팬 묶음마다 보·슬래브, 층 구간마다 기둥·벽, 전단벽·지하 외벽·기초
  function memberCard(d) {
    const sc = d.sched;
    if (!sc || !sc.rows.length) return '';
    let last = '';
    const rows = sc.rows.map((r) => {
      const head = r.g !== last ? '<div class="mem-g">' + esc(r.g) + '</div>' : ''; last = r.g;
      const pill = r.model && r.st !== 'info' ? '<span class="pill is-' + r.st + '">' + STATUS[r.st] + '</span>' : (r.dup ? '<span class="mem-dup">아래 카드에서 판정</span>' : '');
      return head + '<details class="mem' + (r.st === 'warn' || r.st === 'bad' ? ' is-' + r.st : '') + '"><summary><span class="mem-n">' + esc(r.name) + (r.n ? '<i>' + esc(r.n) + '</i>' : '') + '</span>' +
        '<span class="mem-need">' + esc(r.need) + (r.tag === '가정' ? ' <span class="tag">가정</span>' : '') + '</span><span class="mem-m">' + (r.model ? '모델 ' + esc(r.model) : '') + '</span><span class="mem-s">' + pill + '</span></summary>' +
        (r.title ? '<p class="calc-t">' + esc(r.title) + '</p>' : '') + (r.steps && r.steps.length ? stepsHtml(r.steps) : '') + '</details>';
    }).join('');
    return '<div class="card"><h4>부재별 단면 계산표</h4>' +
      '<p class="cap">' + (sc.fromModel ? '모델에서 찾은 기둥 간격을 0.5 m 단위로 묶어 묶음마다 계산했습니다(3 m 미만의 짧은 간격은 뺐습니다).' : '모델에서 기둥 간격을 읽지 못해 대표 스팬과 최대 스팬으로 계산했습니다.') +
      ' 기둥과 내력벽은 층마다 계산해 같은 단면이 이어지는 층끼리 묶었습니다. 줄을 누르면 계산 과정이 열립니다.</p>' +
      '<div class="mem-list"><div class="mem-h"><span>부재</span><span>필요한 단면</span><span>모델에 그린 단면</span><span>판정</span></div>' + rows + '</div>' +
      '<p class="cap"><span class="tag">가정</span> 이 붙은 줄은 근거 자료 없이 정한 값(토압계수, 지하층 하중, 말뚝 지지력, 외곽 기둥의 부담 면적 등)이 결과를 좌우하는 계산입니다. 계획 단계의 어림값이며 구조 설계를 대신하지 않습니다.</p></div>';
  }
  // 구조 탭에 함께 보여 주는 구조 관련 법규
  function lawStruct() {
    const items = res.law.items.filter((x) => x.grp === 'struct' || x.id === 'fire');
    if (!items.length) return '';
    return '<h3 class="sec">법으로 정한 구조 절차와 기준</h3><p class="hint">건축법과 그 하위 규칙이 이 규모·용도의 건축물에 요구하는 구조 관련 절차입니다. 전체 법규 검토는 법규 탭에 있습니다.</p>' + checkCards(items, LSTATUS);
  }

  // ───────── 03 법규(건물 자체 규정) ─────────
  function renderLaw() {
    const its = res.law.items, bad = its.filter((x) => x.status === 'bad'), warn = its.filter((x) => x.status === 'warn');
    let lead = '';
    if (bad.length) lead = '법규에 어긋날 수 있는 항목이 <b>' + bad.length + '건</b> 있습니다: ' + bad.map((c) => esc(c.title)).join(', ') + '.' + (warn.length ? ' 확인이 필요한 항목은 ' + warn.length + '건입니다.' : '');
    else if (warn.length) lead = '어긋나는 항목은 없고, 확인이 필요한 항목이 <b>' + warn.length + '건</b> 있습니다: ' + warn.map((c) => esc(c.title)).join(', ') + '.';
    else lead = '피난·방화, 구조 절차, 심의 대상에서 걸리는 항목이 없습니다. 안내 항목의 기준을 계획에 반영했는지 확인하세요.';
    const sa = facts.stairAuto, pa = facts.pilotisAuto;
    $('lawAuto').textContent = '모델에서 읽은 값: ' + (sa ? '계단실 ' + sa.cores + '곳(직통계단 ' + sa.direct + '곳)' : '계단을 찾지 못함') + ', ' + (pa ? (pa.open ? '1층이 필로티 형식(기둥 ' + pa.cols + '개, 벽·외장이 위층의 ' + Math.round(pa.ratio * 100) + '%)' : '1층은 필로티가 아님') : '필로티 여부를 가릴 벽 정보가 없음') + '. 위 칸에 값을 넣거나 체크하면 그 값이 우선합니다. 보행거리와 방화구획은 한도만 알려 드리고 모델에서 재지 않습니다.';
    $('lawLead').innerHTML = lead + ' 대지에 딸린 규정은 <a href="#site" data-go="site">대지 분석</a>에서 봅니다.';
    let h = '';
    for (const g of LW.GROUPS) {
      const li = its.filter((x) => x.grp === g[0]);
      if (li.length) h += '<h3 class="sec">' + g[1] + '</h3>' + checkCards(li, LSTATUS);
    }
    const laws = LD.LAWS.map((x) => '<li><a href="' + encodeURI(x.u) + '" rel="noopener">' + esc(x.n) + '</a> <span class="sub">' + esc(x.d) + '</span></li>').join('');
    h += '<details class="fold"><summary>읽은 법령과 다루지 않은 범위</summary><div class="fold-body">' +
      '<h5 class="sub-h">읽은 법령(국가법령정보센터, 2026년 12월 21~22일 확인)</h5><ul class="srcs">' + laws + '</ul>' +
      '<p class="cap">이 검토에 넣지 않은 것: 도시계획 조례의 별표로 정한 용도지역별 허용 건축물, 건축 조례의 대지 안의 공지 가운데 별표를 읽지 못한 지역과 줄(읽은 154개 지역은 반영), 주차장 조례의 설치제한 지역과 세부 규정, 개별 지구단위계획의 지침, 소방시설의 화재안전기준(배치·수량·성능), 편의시설의 세부 치수, 에너지 성능 계산, 환경영향평가·재해영향평가, 지자체 조례로 정한 심의 대상. 소방시설·편의시설·심의 대상은 규모와 용도로만 가렸고, 창이 적은 층(무창층)처럼 모델에서 알 수 없는 조건은 보지 않았습니다. 판정은 계획 단계의 사전 검토이며 인허가 판단을 대신하지 않습니다.</p></div></details>';
    $('lawOut').innerHTML = h;
  }

  // ───────── 02 대지 분석 ─────────
  const pct = (x) => Math.round(x * 100) + '%';
  function capCard(st) {
    const c = st.cap, g = st.geo;
    if (!c) return '<div class="card"><p class="cap">용도지역과 대지(경계나 면적)를 넣으면, 이 대지에 법으로 지을 수 있는 최대 건축면적·연면적·층수를 계산해 계획안과 견줍니다.</p></div>';
    const bar = (lab, v, max, unit, use) => {
      const over = use > 1.0005, w = Math.max(2, Math.min(100, use * 100));
      return '<div class="capbar' + (over ? ' is-over' : '') + '"><span>' + lab + '</span><div class="track"><i style="width:' + w.toFixed(1) + '%"></i></div><b>' + v + ' / ' + max + unit + '</b><em>' + pct(use) + '</em></div>';
    };
    const bind = { far: '규모를 정하는 것은 용적률입니다.', sun: '정북 일조 사선 때문에 용적률(' + int(c.gfaFar) + '㎡)을 다 채우지 못합니다.', height: '높이 한도 때문에 용적률(' + int(c.gfaFar) + '㎡)을 다 채우지 못합니다.', floors: '용도지역의 층수 제한 때문에 용적률(' + int(c.gfaFar) + '㎡)을 다 채우지 못합니다.' }[c.bind];
    let h = '<div class="card"><p class="cap-lead">이 대지에는 건축면적 <b>' + int(c.fp) + '㎡</b>, 지상 연면적 <b>' + int(c.gfa) + '㎡</b>(층고 ' + f1(c.fh) + ' m로 약 ' + c.floors + '개 층)까지 지을 수 있습니다. ' + bind + '</p><div class="capbars">' +
      bar('건축면적', int(facts.fpA), int(c.fp), '㎡', c.use.fp) + bar('지상 연면적', int(facts.gfaA), int(c.gfa), '㎡', c.use.gfa) +
      (c.use.h != null ? bar('높이', f1(facts.H), f1(c.Hcap), ' m', c.use.h) : '') + '</div>';
    const steps = [{ k: '대지면적', f: g.ok && g.excl > 0.05 ? int(g.areaBase) + ' − 건축선 후퇴 ' + f1(g.excl) : (g.ok && !g.areaIn ? '대지 경계에서 계산' : '넣은 값'), v: int(c.A) + '㎡', ref: '건축법 시행령 제119조①1호' },
      { k: '최대 건축면적', f: '대지면적 × 건폐율 ' + st.lim.bcr + '%' + (c.byBuildable ? ', 건축 가능 영역 ' + int(g.buildArea) + '㎡와 견줘 작은 값' : ''), v: int(c.fp) + '㎡', ref: st.lim.src },
      { k: '용적률로 본 최대 연면적', f: '대지면적 × 용적률 ' + st.lim.far + '%', v: int(c.gfaFar) + '㎡', ref: st.lim.src }];
    if (c.steps.length) steps.push({ k: '층별로 쌓아 본 연면적', f: c.steps.slice(0, 12).map((x) => x.k + '층 ' + int(x.area)).join(' + ') + (c.steps.length > 12 ? ' …' : ''), v: int(c.steps.reduce((a, x) => a + x.area, 0)) + '㎡' + (c.bind === 'far' ? ' (용적률에서 멈춤)' : ''), ref: '일조·높이·층수 한계 안에서 층고 ' + f1(c.fh) + ' m씩' });
    h += '<p class="cap">남은 여유: 건축면적 ' + int(Math.max(0, c.fp - facts.fpA)) + '㎡, 연면적 ' + int(Math.max(0, c.gfa - facts.gfaA)) + '㎡. ' + (st.lim.soft ? '건폐율·용적률은 법령 상한으로 계산했으므로 실제 조례 값을 넣으면 줄어들 수 있습니다.' : '') + '</p>' + stepsFold({ calc: steps, calcTitle: '계산 과정 보기' }) + '</div>';
    return h;
  }
  let edgeKey = '';
  // 지도에서 고른 필지로 읽은 대지 분석 요약: 필지를 고르면 여기까지 저절로 채워진다
  let aroundBusy = false, aroundNote = null;
  function renderMapAuto() {
    const box = $('mapAuto'); if (!box) return;
    const st = res && res.site, g = st && st.geo, m = S.law && S.law.map, pc = m && m.parcel;
    if (!g || !g.ok || g.src !== 'map' || !pc) { box.hidden = true; box.innerHTML = ''; return; }
    if (!aroundNote && !aroundBusy && m.around) aroundNote = m.around;
    const Z = st.zone, lim = st.lim, c = st.cap, E = g.E, roads = {};
    for (const e of E) if (e.t === 'road') { const r = roads[e.dir] || (roads[e.dir] = { len: 0, w: 0, list: [] }); r.len += e.len; r.list.push(e); }
    let front = 0; for (const d in roads) front += roads[d].len;
    // 방위마다 길이로 가중한 가운데 너비. 모서리를 딴 짧은 변만 있는 방위(접한 길이의 8% 미만이면서 4 m 미만)는 적지 않는다
    for (const d in roads) { const v = roads[d].list.filter((e) => e.w > 0).sort((x, y) => x.w - y.w); let tot = 0, acc = 0; for (const e of v) tot += e.len; for (const e of v) { acc += e.len; if (acc >= tot / 2) { roads[d].w = e.w; break; } } }
    const rk = Object.keys(roads).filter((d) => roads[d].len >= 4 || roads[d].len >= front * 0.08).sort((x, y) => roads[y].len - roads[x].len), open = E.filter((e) => e.t === 'open').length, dmin = Math.min.apply(null, E.map((e) => e.dmin));
    const roadTxt = aroundBusy ? '필지 둘레를 읽는 중입니다…' : aroundNote && aroundNote.failed ? '필지 둘레를 읽지 못했습니다. 아래 대지 조건의 변 표에서 골라 주세요.' : rk.length ? rk.map((d) => esc(d) + '쪽 ' + (roads[d].w ? f1(roads[d].w) + ' m 도로' : '도로(너비 확인)') + '에 ' + f1(roads[d].len) + ' m').join(' · ') + (open ? ' · 공원·하천 등 공지에 접한 변 ' + open + '개' : '') : '접한 도로를 찾지 못했습니다. 아래 대지 조건의 변 표에서 골라 주세요.';
    const rows = [
      ['대지', esc(pc.addr || '') + (pc.jimok ? ' · 지목 ' + esc(pc.jimok) : '') + ' · ' + int(g.areaEff) + '㎡' + (g.excl > 0.05 ? ' (건축선 후퇴 ' + f1(g.excl) + '㎡ 제외)' : '')],
      ['용도지역', Z ? esc(Z.name || '') + (lim ? ' · 건폐율 ' + esc(String(lim.bcr)) + '% · 용적률 ' + esc(String(lim.far)) + '%' : '') : '읽는 중이거나 읽지 못했습니다. 아래 대지 조건에서 골라 주세요.'],
      ['접한 도로', roadTxt],
      ['건물 놓기', (g.spotMid === false ? '필지 안에서 경계까지 가장 여유 있는 자리' : '필지 가운데') + (m.bx || m.by ? '에서 옮김' : '') + (g.thAuto != null ? (Math.abs(g.thAuto) >= 0.05 ? ' · 필지 방향에 맞춰 ' + (g.thAuto > 0 ? '반시계' : '시계') + ' 방향으로 ' + f1(Math.abs(g.thAuto)) + '° 돌려 놓음' : ' · 방향은 모델 그대로(필지와 나란함)') : '') + ' · 경계까지 가장 가까운 곳 ' + f1(Math.max(0, dmin)) + ' m' + (g.outPts ? ' · <b>대지 밖으로 나간 부분이 있습니다</b>' : '')],
      c ? ['규모', '건축면적 ' + int(facts.fpA) + ' / ' + int(c.fp) + '㎡ · 지상 연면적 ' + int(facts.gfaA) + ' / ' + int(c.gfa) + '㎡' + (c.use && c.use.h != null ? ' · 높이 ' + f1(facts.H) + ' / ' + f1(c.Hcap) + ' m' : '')] : null
    ].filter(Boolean);
    const its = st.items.filter((x) => x.status === 'bad' || x.status === 'warn' || x.status === 'ok');
    const lab = { bad: '맞지 않음', warn: '확인', ok: '적합' };
    box.innerHTML = '<h4>이 필지로 읽은 대지 분석</h4><dl>' + rows.map((r) => '<div><dt>' + r[0] + '</dt><dd>' + r[1] + '</dd></div>').join('') + '</dl>' +
      (its.length ? '<ul>' + its.map((x) => '<li class="is-' + x.status + '"><i>' + lab[x.status] + '</i><b>' + esc(x.title) + '</b><span>' + esc(x.value || '') + '</span></li>').join('') + '</ul>' : '') +
      '<p class="cap">필지 경계·면적·지목은 연속지적도, 용도지역·지구는 브이월드 자료에서 읽었습니다. ' + (aroundNote && aroundNote.roads ? '도로는 지목이 도로인 필지로 가렸고, 너비는 그 필지의 폭으로 어림했습니다(건축법의 도로인지, 실제 너비는 확인 필요). ' : '') + (aroundNote && aroundNote.open ? '공지로 본 변은 이웃 필지의 지목(' + esc(aroundNote.jimok || '') + ')만 보고 정했습니다. ' : '') + (aroundNote && aroundNote.unsure ? '둘레에서 읽지 못했거나 너비를 못 잰 변이 ' + (+aroundNote.unsure || 0) + '곳 있습니다. ' : '') + '지구단위계획 지침의 건폐율·용적률·높이와 가로구역별 최고높이는 이 자료에 없어 직접 확인해야 합니다. 값은 아래 쪽들에서 고칠 수 있습니다.</p>' +
      '<p class="cap">건물의 자리와 방향은 모델에 대지 정보가 없어 자동으로 놓은 것입니다(앞뒤가 뒤집혔을 수 있습니다). 지도에서 건물을 끌어 옮기거나 대지 조건에 정북 방향을 넣어 실제 배치에 맞추면, 띄울 거리와 일조 판정이 그에 따라 바뀝니다.</p>';
    box.hidden = false;
  }
  // 필지 번호로 읽은 토지이용계획·토지특성을 그대로 적는다: 무엇을 판정에 썼고 무엇은 읽기만 했는지
  function landCard() {
    const m = S.law && S.law.map, lu = m && m.lu; if (!lu || !lu.use) return '';
    const K = { 1: '포함', 2: '저촉', 3: '접함' }, flagOf = (n) => { const f = LU_FLAG.find((x) => x[0].test(n)); return f ? f[1] : /절대보호구역|상대보호구역/.test(n) ? 'dzEdu' : null; };
    const rows = lu.use.slice().sort((a, b) => a.k - b.k).map((u) => {
      const isZone = LD.ZONES.some((z) => u.n.replace(/\s+/g, '').indexOf(z.name) === 0), fl = flagOf(u.n);
      const how = u.k === 3 ? '<span class="tag">이웃 땅의 지정</span>' : isZone || fl ? '<span class="tag is-on">판정에 반영</span>' : LU_INFO.test(u.n) ? '<span class="tag">읽기만 함 · 직접 확인</span>' : '<span class="tag">읽기만 함</span>';
      return '<tr><th scope="row">' + esc(u.n) + '</th><td>' + (K[u.k] || '') + '</td><td>' + how + '</td></tr>';
    }).join('');
    const ch = lu.ch, own = lu.own;
    return '<div class="card"><h4>이 필지의 토지이용계획에서 읽은 지정 ' + lu.use.length + '건</h4><div class="tblwrap"><table class="tbl tbl-kv"><thead><tr><th>지정</th><th>필지와의 관계</th><th>이 도구에서</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      (ch ? '<p class="cap">토지특성조사(' + esc(ch.y) + '년): 지목 ' + esc(ch.jimok) + ' · 토지대장 면적 ' + f1(ch.area) + '㎡ · 이용상황 ' + esc(ch.sit) + ' · 지형 ' + esc(ch.hg) + '·' + esc(ch.frm) + ' · 도로접면 ' + esc(ch.road) + (own && own.kinds.length ? ' · 소유구분 ' + esc(own.kinds.join('·')) : '') + '.</p>' : '') +
      '<p class="cap">"판정에 반영"은 위의 항목으로 따졌습니다. "읽기만 함"은 높이·용도·절차에 영향을 줄 수 있지만 이 도구가 값을 갖고 있지 않은 지정입니다(예: 대공방어협조구역의 위탁고도, 도시계획시설 저촉, 문화지구의 권장·불허 용도). 자료: 국토교통부 토지이용계획정보·토지특성정보(브이월드 제공).</p></div>';
  }
  function renderEdges(g) {
    const box = $('siteEdges');
    if (!g.ok) { box.innerHTML = ''; edgeKey = ''; return; }
    const E = g.E.slice().sort((a, b) => a.no - b.no), key = g.sig + ':' + E.map((e) => e.j).join(',');
    if (key !== edgeKey) {
      edgeKey = key;
      box.innerHTML = '<div class="tblwrap"><table class="tbl tbl-edge"><thead><tr><th>변</th><th class="num">길이</th><th>맞닿은 것</th><th>너비</th><th class="num">건물까지</th><th class="num">띄울 거리</th></tr></thead><tbody>' +
        E.map((e) => '<tr data-j="' + e.j + '"><th scope="row"><span class="eno">' + e.no + '</span>' + e.dir + '쪽</th><td class="num">' + f1(e.len) + ' m</td><td><select data-k="t" aria-label="' + e.no + '번 변이 맞닿은 것">' + Object.keys(ST.EDGE_T).map((k) => '<option value="' + k + '">' + ST.EDGE_T[k] + '</option>').join('') + '</select></td><td><span class="wbox"><input type="number" data-k="w" min="0" step="0.5" aria-label="' + e.no + '번 변의 도로 너비"><span class="u">m</span></span></td><td class="num" data-c="dmin"></td><td class="num" data-c="req"></td></tr>').join('') +
        '</tbody></table></div><p class="cap">변 번호는 배치도의 번호와 같습니다. 도로와 공지는 너비를 넣어야 건축선과 일조 거리를 계산합니다.</p>';
    }
    for (const e of E) {
      const tr = box.querySelector('tr[data-j="' + e.j + '"]'); if (!tr) continue;
      const sel = tr.querySelector('select'), inp = tr.querySelector('input');
      if (document.activeElement !== sel) sel.value = e.t;
      if (document.activeElement !== inp) inp.value = e.w || '';
      inp.disabled = e.t === 'lot';
      tr.querySelector('[data-c="dmin"]').textContent = f1(e.dmin) + ' m';
      const rq = tr.querySelector('[data-c="req"]'); rq.textContent = f1(e.req) + ' m'; rq.className = 'num' + (e.margin < -0.05 ? ' is-short' : '');
    }
  }
  function renderSite() {
    const st = res.site, g = st.geo, its = st.items, bad = its.filter((x) => x.status === 'bad'), warn = its.filter((x) => x.status === 'warn');
    let lead = '';
    if (!st.zone) lead = '용도지역을 고르면 이 대지에 지을 수 있는 용도와 규모를 판정합니다.';
    else if (bad.length) lead = '대지 조건에 맞지 않을 수 있는 항목이 <b>' + bad.length + '건</b> 있습니다: ' + bad.map((c) => esc(c.title)).join(', ') + '.' + (warn.length ? ' 확인이 필요한 항목은 ' + warn.length + '건입니다.' : '');
    else if (warn.length) lead = '넣은 대지 조건에서 어긋나는 항목은 없고, 확인이 필요한 항목이 <b>' + warn.length + '건</b> 있습니다: ' + warn.map((c) => esc(c.title)).join(', ') + '.';
    else lead = st.ready ? '넣은 대지 조건에서 계획안은 법정 한도 안에 들어옵니다.' : '대지 경계나 대지면적을 넣으면 건폐율·용적률부터 판정합니다.';
    $('siteLead').innerHTML = lead;
    $('lawHint').textContent = '대지가 법으로 허용하는 범위를 먼저 구하고, 계획안이 그 안에 드는지 봅니다. 용도지역과 지역·지구는 토지이음(eum.go.kr)의 토지이용계획확인서에서 지번으로 확인할 수 있습니다.' + (S.law && S.law.demo ? ' 예시 계획안에는 설명을 위해 지어낸 대지(60 × 40 m, 준주거지역, 서울 조례, 남쪽 20 m·서쪽 6 m 도로)를 넣어 두었습니다.' : '');
    const src = { ifc: 'IFC의 대지 요소(IfcSite)', mesh: '모델의 대지 레이어', curve: '모델의 대지 레이어 곡선', rect: '넣은 치수' }[g.src];
    $('siteGeoHint').textContent = g.ok ? '대지 경계는 ' + src + '에서 읽었습니다' + (g.raw && g.src !== 'rect' ? '(' + esc(g.raw.name || '') + ', ' + int(g.areaPoly) + '㎡)' : '(' + int(g.areaPoly) + '㎡)') + '. 각 변이 도로인지 인접 대지인지 아래 표에서 골라 주세요. 오른쪽 3D 화면에도 대지와 건축 가능 범위를 겹쳐 보여 줍니다.'
      : '모델 파일에 대지 경계가 없습니다. 대지를 함께 그려 오거나(IFC의 대지 요소, 또는 이름에 "대지"·"site"가 들어간 레이어의 닫힌 선이나 면), 위에서 대지 경계를 "치수로 입력"으로 바꿔 가로·세로를 넣으세요.';
    $('sitePlan').innerHTML = g.ok ? '<div class="card"><div class="scrollx">' + C.sitePlan(g) + '</div><p class="cap legend-line"><span><i class="lg lg-site"></i>대지 경계</span><span><i class="lg lg-build"></i>건축 가능 영역</span><span><i class="lg lg-f1"></i>1층</span><span><i class="lg lg-up"></i>위층 돌출 포함</span><span><i class="lg lg-road"></i>도로</span></p></div>' : '';
    renderEdges(g);
    SM.update(g);
    renderMapAuto();
    $('l-north').placeholder = facts && facts.northModel ? f1(facts.northModel) + ' (파일의 정북)' : '0';
    let h = '<h3 class="sec">지을 수 있는 최대 규모</h3>' + capCard(st);
    if (g.ok && g.sunOn && g.sun) h += '<h3 class="sec">정북 방향 단면</h3><div class="card"><div class="scrollx">' + C.sunSection(g) + '</div><p class="cap">파란 선 왼쪽 위로는 지을 수 없습니다. 층마다 정북 방향으로 가장 가까운 지점을 기준으로 그렸습니다.</p></div>';
    for (const gr of ST.GROUPS) {
      const li = its.filter((x) => x.grp === gr[0]);
      if (li.length) h += '<h3 class="sec">' + gr[1] + '</h3>' + checkCards(li, LSTATUS) + (gr[0] === 'dist' ? landCard() : '');
    }
    const Z = st.zone;
    const rows = LD.ZONES.map((z) => '<tr' + (Z && Z.id === z.id ? ' class="is-cur"' : '') + '><th scope="row">' + z.name + '</th><td class="num">' + z.bcr + '%</td><td class="num">' + z.far[0] + '~' + z.far[1].toLocaleString('ko-KR') + '%</td><td class="num">' + (z.seoul ? z.seoul[0] + '% · ' + z.seoul[1].toLocaleString('ko-KR') + '%' : '–') + '</td><td class="num">' + (z.cap ? z.cap + '층' : '–') + '</td></tr>').join('');
    h += '<details class="fold"><summary>용도지역별 한도와 계산에 쓴 가정</summary><div class="fold-body">' +
      '<div class="tblwrap"><table class="tbl tbl-crit tbl-kv"><thead><tr><th>용도지역</th><th class="num">건폐율 상한</th><th class="num">용적률 범위</th><th class="num">서울 조례</th><th class="num">층수</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      '<p class="cap">건폐율과 용적률은 법령이 범위를 정하고 시·군의 도시계획 조례가 그 안에서 값을 정합니다. 서울 조례 값은 건폐율 · 용적률 순서입니다.</p>' +
      '<p class="cap">계산에 쓴 가정: 건물 윤곽은 층마다 세 높이에서 잘라 얻은 실제 평면 테두리입니다(ㄱ자·ㄷ자처럼 오목한 평면을 그대로 씁니다). 사방이 막힌 중정은 채워진 것으로 보고, 0.6 m 안팎보다 좁은 틈은 막힌 것으로 봅니다. 격자 크기(0.1~0.5 m)만큼의 오차가 있습니다.' + (g && g.approxPlan ? ' 일부 층은 벽이 크게 열려 있어 테두리를 만들지 못해 볼록한 외곽으로 대신했습니다.' : '') + ' 정북은 도면 위쪽(IFC는 파일의 정북 값)으로 보았고 위에서 고칠 수 있습니다. 최대 연면적은 층고를 계획안의 기준층 층고로 두고 한 층씩 쌓아 계산했습니다. 대지의 고저차, 옥탑 제외, 필로티 특례는 위에 넣은 값에 따라 반영합니다.</p></div></details>';
    $('siteOut').innerHTML = h;
  }

  // 하중 산정과 대표 보의 단면력
  function loadCard(d) {
    const m = d.m, ld = m.ld, k1 = (v) => (Math.round(v * 10) / 10).toFixed(1);
    const row = (a, b, v, tag) => '<tr><th scope="row">' + esc(a) + (b ? '<div class="sub">' + esc(b) + '</div>' : '') + '</th><td class="num">' + v + '</td><td><span class="tag">' + tag + '</span></td></tr>';
    const wu = 1.2 * ld.Dall + 1.6 * ld.L;
    const rows = row('바닥판 자중', ld.slabTxt + (m.slab ? '' : ' · 두께는 가정'), k1(ld.slab), m.slab && !/가정/.test(ld.slabTxt) ? '계산' : '가정') +
      row('마감·천장·설비', '', k1(ld.fin), '가정') +
      (m.beamSelfKpa > 0 ? row('보 자중', '계산한 보 단면을 바닥면적으로 나눈 값', k1(m.beamSelfKpa), '계산') : '') +
      (ld.vert > 0 ? row('기둥·벽 자중', '바닥면적으로 나눈 값', k1(ld.vert), '가정') : '') +
      '<tr class="is-sum"><th scope="row">고정하중 D</th><td class="num">' + k1(ld.Dall) + '</td><td></td></tr>' +
      row('활하중 L', ld.lv.row + (ld.lv.note ? ' · ' + ld.lv.note : '') + (ld.part ? ' · 가동 칸막이 1.0 포함' : ''), k1(ld.L), ld.lv.prov ? '가정' : '기준') +
      '<tr class="is-sum"><th scope="row">계수하중 1.2D + 1.6L</th><td class="num">' + k1(wu) + '</td><td><span class="tag">기준</span></td></tr>';
    const b = m.beam || m.truss || (m.slab && m.slab.wu ? { kind: 'fixed', L: d.sp.typ, wu: m.slab.wu } : null);
    let diag = '', cap = '';
    if (b) {
      const what = m.beam ? '보' : m.truss ? '트러스' : '슬래브(폭 1 m)';
      diag = '<h5 class="sub-h">대표 ' + what + '의 하중·전단력·휨모멘트</h5><div class="scrollx">' + C.beam({ kind: b.kind, L: b.L, wu: b.wu, P: b.P, name: '대표 ' + what }) + '</div>';
      cap = (m.beam || m.truss ? '스팬 ' + k1(b.L) + ' m, 부담 폭 ' + k1(b.B) + ' m' + (m.Bassumed ? '(대공간이라 간격을 가정)' : '') + '인 ' + what + '입니다. ' : '') + esc(m.kindWhy.replace(/본다$/, '봅니다')) + '. 전단력이 0이 되는 곳에서 휨모멘트가 가장 큽니다.';
    }
    const asm = '<p class="cap asm"><span class="tag">가정</span> 근거 자료 없이 정한 값입니다: 마감·천장·설비 1.5 kN/㎡, 기둥·벽 자중, 철근비(보 1.1% · 기둥 2%), 기둥 끝 조건 k = 1.0, 지하층 하중 16 kN/㎡, 지진구역 Ⅰ. 지반 종류는 고른 기초 지반에 따라 자동으로 정해지고, 바람은 하중을 계산하지 않고 세장비로만 봅니다.</p>';
    return '<div class="card"><h4>하중과 단면력</h4><div class="tblwrap"><table class="tbl tbl-load"><thead><tr><th>층당 하중</th><th class="num">kN/㎡</th><th>근거</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      (ld.lv.prov ? '<p class="cap"><span class="tag">가정</span> ' + esc(ld.lv.prov) + '했습니다.</p>' : '') + asm + diag + (cap ? '<p class="cap">' + cap + '</p>' : '') + '</div>';
  }

  // 구조 형식별 기준값과 출처
  function criteriaFold() {
    const depth = (y) => (y.id === 'modular' ? '바닥·천장 약 ' + Math.round(y.slabMin * 1000) + ' mm' : y.beam ? '보 L/' + y.beam + (y.incl ? '' : ' + 바닥판') : '슬래브 L/' + y.slab + ' (최소 ' + Math.round(y.slabMin * 1000) + ')');
    const rows = D.SYSTEMS.map((y) => '<tr' + (y.id === S.system ? ' class="is-cur"' : '') + '><th scope="row">' + esc(y.short) + '<div class="sub">' + esc(y.memo) + '</div></th>' +
      '<td class="num">' + y.ecoLo + '~' + y.ecoHi + ' m<div class="sub">' + esc(y.basis.span) + '</div></td><td class="num">' + y.maxSpan + ' m</td>' +
      '<td class="num">' + depth(y) + '<div class="sub">' + esc(y.basis.depth) + '</div></td>' +
      '<td class="num">' + y.ecoFloors + ' / ' + y.maxFloors + '층<div class="sub">' + esc(y.basis.floors) + (y.kds ? ' · KDS ' + y.kds.h + ' m' : '') + '</div></td></tr>').join('');
    const src = D.SOURCES.map((x) => '<li><span class="tag">' + x.tag + '</span> ' + (x.u ? '<a href="' + x.u + '" rel="noopener">' + esc(x.t) + '</a>' : esc(x.t)) + '</li>').join('');
    const MT = D.MATERIALS, bookUse = { 1: '지진 전도 모멘트와 평형', 2: '(쓰지 않음)', 3: 'H형강·사각 단면의 I, Z, r 계산', 4: '기둥 압축응력, 접지압, 온도 신축', 5: '보의 반력과 전단력, 캔틸레버', 6: '휨응력 f = M/Z로 보 단면 결정', 7: '철골·목조 보와 캔틸레버의 처짐', 8: '트러스 현재 축력 N = M/d', 9: '세장비, 오일러 좌굴하중, 단면의 핵', 10: '한 몸으로 친 RC 보(양단 고정), 전이보' };
    const book = Object.keys(D.BOOK.ch).map((n) => '<tr><th scope="row">' + n + '장 ' + esc(D.BOOK.ch[n]) + '</th><td>' + esc(bookUse[n]) + '</td></tr>').join('');
    const mat = [
      ['콘크리트', '설계기준강도 27~60 MPa(층수에 따라), 철근 400 MPa, 단위중량 24 kN/㎥, 탄성계수 8,500∛(fck + 4)', '기준·가정'],
      ['강재', 'SM355 항복강도 ' + MT.steel.Fy + ' MPa, 탄성계수 ' + MT.steel.E.toLocaleString('ko-KR') + ' MPa, 선팽창계수 1.2 × 10⁻⁵', '기준'],
      ['구조용 집성재', '10S-30B 허용 휨응력 ' + MT.glulam.Fb + ' MPa, 허용 압축응력 ' + MT.glulam.Fc + ' MPa, 탄성계수 ' + MT.glulam.E.toLocaleString('ko-KR') + ' MPa', '기준'],
      ['처짐 한계', '활하중 처짐 L/360, 전체 L/240, RC 보 최소 춤 L/16·L/18.5·L/21·L/8', '기준'],
      ['기둥 세장비', 'RC 단주 한계 34(횡구속)·22(비횡구속), 강재 200', '기준'],
      ['지진', '지진구역 Ⅰ(Z 0.11), 지반은 암반 S1·그 밖 S4·연약 S5, 층간변위 한계 1.0~2.0%', '기준·가정'],
      ['가정으로 둔 값', '마감·천장·설비 1.5 kN/㎡, 기둥·벽 자중, RC 보 철근비 1.1%·기둥 2%, 강관 기둥 두께 1/20, 기둥 끝 조건 k = 1.0, 지하층 16 kN/㎡, 온도 변화 30℃', '가정']
    ].map((x) => '<tr><th scope="row">' + x[0] + '</th><td>' + esc(x[1]) + '</td><td><span class="tag">' + x[2] + '</span></td></tr>').join('');
    return '<details class="fold"><summary>기준값, 교재와의 대응, 출처</summary><div class="fold-body">' +
      '<div class="tblwrap"><table class="tbl tbl-crit"><thead><tr><th>형식</th><th class="num">경제 스팬</th><th class="num">한계</th><th class="num">구조 춤</th><th class="num">경제 / 한계 층수</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      '<p class="cap">값 아래 작은 글씨가 근거의 종류입니다. <b>기준</b>은 법령·KDS, <b>문헌</b>은 예비 설계용 경험식, <b>사례</b>는 국내 실적, <b>레퍼런스</b>는 참고한 시뮬레이터의 규칙, <b>교재</b>는 올려 주신 구조역학 교재의 공식, <b>가정</b>은 근거 자료 없이 정한 값입니다. KDS 높이는 내진설계범주 D에서 보통 상세를 쓸 때의 제한입니다. RC 코어+철골, PC, 모듈러의 골조 단가와 층당 공기는 임시값입니다.</p>' +
      '<h5 class="sub-h">교재의 장과 이 앱의 계산</h5><div class="tblwrap"><table class="tbl tbl-crit tbl-kv"><tbody>' + book + '</tbody></table></div>' +
      '<h5 class="sub-h">계산에 쓴 재료·하중·한계값</h5><div class="tblwrap"><table class="tbl tbl-crit tbl-kv"><tbody>' + mat + '</tbody></table></div>' +
      '<h5 class="sub-h">출처</h5><ul class="srcs">' + src + '</ul></div></details>';
  }

  // ───────── 05 시공·공정 ─────────
  const PART = [['prep', '준비기간', '가설 사무실·울타리, 측량, 자재·장비 조달. 비작업일을 따로 더하지 않음'], ['work', '작업일수', '실제로 일하는 날. 수량 ÷ 하루 작업량, 층당 골조 일수'],
    ['hol', '일요일·공휴일', '일요일과 그 해의 공휴일(대체공휴일 포함). 기상까지 더해도 한 달에 8일(주 40시간 근무)이 안 되면 8일까지 채움'], ['wthr', '기상 비작업일', '비·더위·추위·눈·강풍으로 못 하는 날. 공휴일과 겹치는 날은 뺌'],
    ['winter', '겨울철 능률 저하', '한중 콘크리트 보양으로 늦어지거나 멈춘 날'], ['close', '정리기간', '준공검사 준비, 인수, 청소. 비작업일을 따로 더하지 않음']];
  const days = (x) => (x > 0 ? '+' : x < 0 ? '−' : '±') + Math.abs(Math.round(x)) + '일';
  const dwon = (x) => (Math.abs(x) < 50 ? '±0' : (x > 0 ? '+' : '−') + won(Math.abs(x)));
  // ───────── 공법 고르기: 공정 하나에 한 쪽씩. 고르고 '확정 · 다음'으로 넘어간다 ─────────
  let mStage = '', mDir = 1, mEnter = false; // 지금 보는 쪽(공법 단계 id 또는 결과 쪽 'r0'~'r3'), 넘긴 방향, 넘김 효과를 줄지
  const mDone = new Set(); // 확인한 쪽
  const WZ_RES = [['r0', '기간 구성'], ['r1', '월별 비작업일'], ['r2', '공정표'], ['r3', '시공성 검토']];
  function wzList() { return res && res.d.plan ? res.d.plan.list : []; }
  function wzSteps() { return wzList().map((it) => ({ id: it.stage.id, name: it.stage.name, it })).concat(WZ_RES.map((r) => ({ id: r[0], name: r[1], it: null }))); }
  function wzIndex() { const k = wzSteps().findIndex((s) => s.id === mStage); return k < 0 ? 0 : k; }
  // parts(r): 결과 쪽 r의 내용을 만드는 함수
  function wizard(parts) {
    const SS = wzSteps(), N = SS.length, k = wzIndex(), fx = res.fx || {}, sc = res.sc;
    const no = (n) => String(n + 1).padStart(2, '0');
    const nb = res.bd ? res.bd.filter((c) => c.status === 'bad' || c.status === 'warn').length : 0;
    const resB = { r0: f1(sc.months) + '개월', r1: int(sc.parts.hol + sc.parts.wthr + sc.parts.winter) + '일', r2: sc.end.y + '.' + String(sc.end.m).padStart(2, '0') + ' 준공', r3: nb ? '확인 ' + nb : '적합' };
    const rail = '<div class="wz-rail" role="group" aria-label="이 챕터에서 차례로 볼 것">' + SS.map((s, n) => '<button type="button" data-wz-go="' + n + '" class="' + (n === k ? 'is-cur ' : '') + (mDone.has(s.id) ? 'is-done ' : '') + (s.it && !s.it.auto ? 'is-alt ' : '') + (s.it ? '' : 'is-res') + '"' + (n === k ? ' aria-current="step"' : '') + '><small>' + no(n) + ' ' + esc(s.name) + '</small><b>' + esc(s.it ? s.it.opt.n : resB[s.id]) + '</b></button>').join('') + '</div>' +
      '<div class="wz-prog" aria-hidden="true"><i style="width:' + ((k + 1) / N * 100).toFixed(1) + '%"></i></div>';
    const cls = 'wz-page' + (mEnter ? ' is-enter' + (mDir < 0 ? ' is-back' : '') : '');
    const cur = SS[k], nextName = k + 1 < N ? SS[k + 1].name : '06 공사비';
    const nav = (mid) => '<div class="wz-nav"><button type="button" class="btn" data-wz-go="' + (k - 1) + '"' + (k === 0 ? ' disabled' : '') + '>← 이전</button>' + (mid || '<span></span>') +
      '<button type="button" class="btn btn-primary" data-wz-next="1">확인 · 다음 ' + esc(nextName) + ' →</button></div>';
    if (!cur.it) {
      // 결과 쪽
      const r = +cur.id.slice(1), L = wzList(), changed = L.filter((it) => !it.auto).length;
      const sum = r === 0 ? '<div class="wz-sum">' + L.map((it, n) => '<button type="button" class="wz-sumrow" data-wz-go="' + n + '"><span>' + no(n) + '</span><b>' + esc(it.stage.name) + '</b><em>' + esc(it.opt.n) + '</em><i class="pill ' + (it.auto ? 'is-ok">권장' : 'is-warn">변경') + '</i></button>').join('') + '</div>' : '';
      return '<section class="wz">' + rail + '<div class="' + cls + '"><p class="wz-k">' + no(k) + ' / ' + no(N - 1) + ' · 결과</p><h3>' + esc(cur.name) + '</h3>' + sum + parts(r) +
        nav(r === 0 && changed ? '<button type="button" class="btn btn-ghost" id="mReset">모두 권장 공법으로</button>' : '') + '</div></section>';
    }
    const it = cur.it, st = it.stage, e = fx[st.id] || {}, noTime = st.id === 'geo', recO = it.opts.find((o) => o.id === it.rec.id);
    const canPlay = SIM && SIM.stageWindow(res.sc, st.id) && facts.mode !== 'mass';
    const opt = (o) => {
      const on = o.id === it.id, bad = it.badOf(o), x = e[o.id] || {};
      const eff = on ? '지금 선택' : noTime ? '' : '기간 ' + days(x.d || 0) + ' · 공사비 ' + dwon(x.c || 0);
      return '<div class="wz-opt' + (on ? ' is-cur' : '') + (bad ? ' is-bad' : '') + '" role="radio" tabindex="0" aria-checked="' + on + '" data-wz-opt="' + o.id + '">' +
        '<div class="wz-opt-h"><i aria-hidden="true"></i><b>' + esc(o.n) + (o.id === it.rec.id ? ' <span class="tag is-rec">권장</span>' : '') + '</b><span class="wz-eff">' + eff + '</span></div>' +
        '<div class="wz-body"><p class="wz-d">' + esc(o.d) + '</p><div class="wz-pc"><div><h6>장점</h6><ul>' + o.pros.map((y) => '<li>' + esc(y) + '</li>').join('') + '</ul></div><div><h6>단점</h6><ul>' + o.cons.map((y) => '<li>' + esc(y) + '</li>').join('') + '</ul></div></div>' +
        '<p class="wz-fit"><b>맞는 조건</b> ' + esc(o.fit) + '</p>' + (bad ? '<p class="mth-bad"><b>이 계획안에서는</b> ' + esc(bad) + '</p>' : '') + '</div>' +
        (bad && !on ? '<p class="wz-warn">' + esc(bad) + '</p>' : '') + '</div>';
    };
    return '<section class="wz">' + rail + '<div class="' + cls + '"><p class="wz-k">' + no(k) + ' / ' + no(N - 1) + ' · ' + esc(st.phase) + '</p><h3>' + esc(st.name) + '</h3><p class="wz-ask">' + esc(st.ask) + '</p>' +
      '<div class="wz-opts" role="radiogroup" aria-label="' + esc(st.name) + ' 공법">' + it.opts.map(opt).join('') + '</div>' +
      '<details class="why"><summary>권장 이유</summary><p><b>' + esc(recO.n) + '</b> ' + esc(it.rec.why) + '</p>' + (it.note ? '<p>' + esc(it.note) + '</p>' : '') + '<p class="cap">장단점의 근거: ' + esc(st.src) + '</p></details>' +
      nav(canPlay ? '<button type="button" class="btn btn-ghost" data-mplay="' + st.id + '">▶ 다시 보기</button>' : '') + '</div></section>';
  }
  // 쪽 넘기기: 공법 쪽에서는 그 공정을 3D로 재생하고, 결과 쪽에서는 완성 모습으로. 마지막 쪽 다음은 다음 챕터
  function wzGo(n, confirm) {
    const SS = wzSteps(), N = SS.length, k = wzIndex();
    if (confirm) mDone.add(SS[k].id);
    if (n >= N) { renderBuild(); showTab('cost'); return; }
    const to = Math.max(0, n);
    mDir = to >= k ? 1 : -1; mStage = SS[to].id; mEnter = true;
    renderBuild(); mEnter = false;
    const wz = document.querySelector('#tab-build .wz'), pn = $('panel');
    if (wz && pn && tab === 'build') { const r = wz.getBoundingClientRect(), pr = pn.getBoundingClientRect(); if (r.top < pr.top + 40 || r.top > pr.bottom - 200) pn.scrollTop += r.top - pr.top - 56; }
    wzPlay();
  }
  function wzPlay() {
    if (!res || tab !== 'build') return;
    const s = wzSteps()[wzIndex()];
    if (!s || !s.it) { stopPlay(); phaseKey = null; setTime(null); if (V.ok()) V.fit(); return; }
    playStage(s.id);
  }
  function renderBuild() {
    const sc = res.sc, p = sc.parts, T = {};
    for (const t of sc.tasks) T[t.id] = t;
    const ym = (o) => o.y + '.' + String(o.m).padStart(2, '0');
    const non = p.hol + p.wthr + p.winter;
    const how = { map: '지도에서 고른 위치에서 가장 가까운 관측 지점(' + f1(sc.wx.km) + ' km)', name: '고른 지역과 이름이 같은 관측 지점', sido: '고른 시·도의 대표 관측 지점', default: '지역을 고르지 않아 서울 기준' }[sc.wx.how];
    const rows = PART.filter((x) => p[x[0]] > 0.5).map((x) => '<tr><th scope="row"><i class="sw" style="background:' + C.PARTC[x[0]] + '"></i>' + x[1] + '<div class="sub">' + x[2] + '</div></th><td class="num">' + int(p[x[0]]) + '일</td><td class="num">' + f1(p[x[0]] / sc.total * 100) + '%</td></tr>').join('');
    const bench = sc.bench ? '국토교통부 가이드라인 부록 5의 실적 기반 산식(' + esc(sc.bench.kind) + ' 식, ' + (sc.bench.kind === '기타 건축물' ? '총공사비·층수·연면적을' : sc.bench.kind === '공동주택' ? '총공사비와 지상 층수를' : '총공사비를') + ' 넣어 계산)으로는 약 ' + f1(sc.bench.months) + '개월이고, 준비·정리기간을 더하면 약 ' + f1(sc.bench.full) + '개월입니다. 가이드라인은 따로 계산한 기간이 이 값에서 ±20%를 벗어나면 계산을 다시 살펴보라고 합니다. 이 계획안은 ' + (sc.bench.dev >= 0 ? '+' : '−') + Math.abs(Math.round(sc.bench.dev * 100)) + '%' + (Math.abs(sc.bench.dev) > 0.2 ? '로 그 범위 밖입니다(층수·지하 깊이·공법이 식의 평균적인 건물과 다르면 벌어집니다)' : '로 그 범위 안입니다') + '. 조달청이 관리한 공공 건축 110건의 실제 공사 기간은 \'기타 건축물\' 식의 평균 69%였습니다(논문).' + (sc.bench.pub ? ' 조달청이 2015~2025년에 발주한 공공 건축물 1,223건의 계약 공사일수를 연면적·층수로 회귀한 식으로는 약 ' + f1(sc.bench.pub) + '개월입니다(발주할 때 정한 기간이며 실제 걸린 기간은 아닙니다).' : '') : '';
    const calRows = sc.cal.map((c) => '<tr><th scope="row">' + c.y + '.' + String(c.m).padStart(2, '0') + '</th><td style="white-space:nowrap">' + C.PHASE[c.cls] + '</td><td class="num">' + c.wk + '</td><td class="num">' + c.hol + '</td><td class="num">' + f1(c.A) + '</td><td class="num">' + c.C + '</td><td class="num">' + (c.F > 0 && c.cls !== 'prep' && c.cls !== 'close' ? f1(c.F) : '') + '</td><td class="num">' + (c.cls === 'prep' || c.cls === 'close' ? '—' : f1(c.N)) + '</td><td>' + esc(c.names.join(', ')) + '</td></tr>').join('');
    if (!wzSteps().some((s) => s.id === mStage)) mStage = wzSteps()[0].id;
    // 결과 쪽 네 가지: 기간 구성, 월별 비작업일, 공정표, 시공성 검토
    const parts = (r) => (r === 0 ? (
      '<div class="card"><h4>공사 기간은 이렇게 구성됩니다</h4>' + C.parts(sc) +
      '<div class="tblwrap" style="margin-top:12px"><table class="tbl"><thead><tr><th>구성</th><th class="num">일수</th><th class="num">비중</th></tr></thead><tbody>' + rows + '</tbody><tfoot><tr><th scope="row">전체</th><td class="num">' + int(sc.total) + '일</td><td class="num">100%</td></tr></tfoot></table></div>' +
      '<p class="cap">국토교통부 「공공 건설공사의 공사기간 산정기준」의 틀(준비기간 + 작업일수 + 비작업일수 + 정리기간)로 계산했습니다. 빠른 경우와 늦은 경우는 층당 골조 작업일수만 바꿔 본 값입니다. ' + bench + '</p></div>'
    ) : r === 1 ? (
      '<div class="card"><h4>달마다 일하지 못하는 날</h4>' + C.nonwork(sc) +
      '<p class="cap">' + esc(sc.wx.name) + ' 지점의 최근 10년(2015~2024) 월평균 일수입니다(국토교통부 가이드라인 부록 3' + (sc.wx.ref ? ', 부록에 이 도시가 없어 가장 가까운 ' + esc(sc.wx.ref) + ' 지점 값' : '') + '). ' + how + '. 그 달의 주된 공종에 따라 세는 기상이 다릅니다: 토공·기초·외장은 비 5 mm 이상·일최고 0℃ 이하·눈 5 cm 이상·순간풍속 15 m/s 이상인 날, 골조(콘크리트)는 비 3 mm 이상과 체감온도 33℃ 이상인 날까지 셉니다. 실내 마감은 기상의 영향을 받지 않는 것으로 보았습니다. 준비기간과 정리기간에는 비작업일을 따로 더하지 않습니다.</p>' +
      '<details class="fold" style="margin-top:10px"><summary>달별 표로 보기</summary><div class="tblwrap" style="border:0;max-height:300px;overflow:auto"><table class="tbl"><thead><tr><th>월</th><th>주된 공종</th><th class="num">일요일</th><th class="num">공휴일</th><th class="num">기상</th><th class="num">겹침</th><th class="num">8일까지 보충</th><th class="num">비작업일</th><th>그 달의 공휴일</th></tr></thead><tbody>' + calRows + '</tbody></table></div></details></div>'
    ) : r === 2 ? (
      '<div class="card"><h4>공정표</h4>' + C.gantt(sc) + '<p class="cap">왼쪽 3D 화면 아래의 재생 단추를 누르면 이 순서대로 건물이 올라갑니다. 세로선이 현재 시점입니다. 막대 길이는 비작업일을 포함한 달력 기준입니다.</p></div>'
    ) : checkCards(res.bd) + buildBasis());
    buildParts = parts;
    $('tab-build').innerHTML =
      '<p class="lead">' + leadFor(res.bd, ['시공하기', '시공할', '시공에']) + '</p>' +
      '<div class="tiles">' +
      '<div class="tile"><small>전체 공사 기간</small><b>' + f1(sc.months) + '개월</b><span>' + ym(sc.start) + ' → ' + ym(sc.end) + ' · ' + int(sc.total) + '일</span></div>' +
      '<div class="tile"><small>빠른 경우 ~ 늦은 경우</small><b>' + f1(sc.range.fast.months) + ' ~ ' + f1(sc.range.slow.months) + '</b><span>층당 골조 ' + f1(sc.cyc[0]) + ' ~ ' + f1(sc.cyc[2]) + ' 작업일</span></div>' +
      '<div class="tile"><small>지상 골조</small><b>' + f1((T.frame.end - T.frame.start) / A.DAY) + '개월</b><span>층당 작업 ' + f1(sc.cyc[1]) + '일 · 달력 ' + f1(sc.perFloor) + '일</span></div>' +
      '<div class="tile"><small>일하지 못하는 날</small><b>' + int(non) + '일</b><span>전체의 ' + Math.round(non / sc.total * 100) + '% · ' + esc(sc.wx.name) + ' 기준</span></div></div>' +
      wizard(parts);
    updateTimeline();
  }
  function buildBasis() {
    const sc = res.sc, sys = D.SYSTEMS.find((u) => u.id === S.system);
    const li = (a) => '<ul class="srcs">' + a.map((x) => '<li>' + x + '</li>').join('') + '</ul>';
    return '<details class="fold" style="margin-top:14px"><summary>공사 기간 계산의 근거와 가정값</summary><div style="padding:12px 14px">' +
      '<h5 class="sub-h" style="margin-top:0">기준에서 가져온 것</h5>' + li([
        '「공공 건설공사의 공사기간 산정기준」(국토교통부고시 제2024-1021호, 2025. 1. 6. 시행): 공사기간 = 준비기간 + 비작업일수 + 작업일수 + 정리기간(제6조), 비작업일수 = 법정공휴일 + 기상 비작업일 − 중복일수(제8조), 공휴일은 착수 예정일 기준(제9조), 작업일수는 실적·경험치로 산출하고 하루 8시간·주 40시간(제11조)',
        '가이드라인의 중복일수 식: 기상 비작업일 × 공휴일 수 ÷ 그 달의 날수(반올림). 정리기간은 준공 전 1개월 범위. 준비·정리기간에는 비작업일을 더하지 않습니다',
        '「2026년 적정 공사기간 확보를 위한 가이드라인」(국토교통부, 2026. 1.)의 준비기간: 공동주택 예시 45일, 택지가 아니어서 지장물·현장 여건이 불확실한 곳 60일, 1·2종 시설물이 아닌 공사 30일(참조), 많아야 90일. 이 계획안은 ' + sc.prepBase + '일' + (sc.prepDays !== sc.prepBase ? '에 측량 방식 가감을 더해 ' + sc.prepDays + '일' : ''),
        '같은 가이드라인의 공동주택 표준공정(작업일수): 가시설·터파기 47일(굴착 깊이 7 m, 흙막이 연장 120 m), 파일기초 14일에 지지력 시험 11일, 직접기초 15일, 지하 골조는 한 번 타설에 18일(층고 4.5 m 이상이면 벽 1단 12일 추가), 지상 골조는 시스템 거푸집을 처음 짜는 층 19일·일반층 8일(라멘조 +1일, 입면이 바뀌는 층 +2일, 필로티 +14일), 마감 1단계 23일(5개 층)·2단계 52일(10개 층)·3단계 35일(5개 층)',
        '같은 가이드라인 부록 4의 1일 작업량(1개 작업조): 터파기 굴삭기 1.0㎥ 1대 514㎥/일(흙막이 같은 지장물이 있으면 380㎥/일), H형강 말뚝 천공 27본/일, PHC 말뚝 15본/일. 승강기 설치 적정공기는 층수·대수·속도에 따라 90~265일(한국승강기공사협회 표)' + (sc.elevDays ? ' — 이 계획안 ' + sc.elevDays + '일' : ''),
        '쉬는 날을 세는 방식(가이드라인 제2장): 일요일·공휴일 + 기상 비작업일 − 겹치는 날. 이렇게 센 날이 한 달에 8일(주 40시간 근무)보다 적으면 8일로 합니다. 토요일을 따로 쉬는 날로 세지 않으므로, 비로 쉰 주에는 토요일에 일하는 셈입니다',
        '공휴일: 「관공서의 공휴일에 관한 규정」의 공휴일과 대체공휴일. 달마다 센 수가 가이드라인 부록 1의 법정 공휴일수(2026~2035년)와 같습니다. 근로자의 날, 선거일, 임시공휴일은 넣지 않았습니다',
        '한중 콘크리트: 하루 평균 기온 4℃ 이하가 예상될 때 적용(콘크리트 표준시방서). 평년값의 "5℃ 미만 일수"가 보름 이상인 달로 가렸습니다(이 지역은 ' + esc(sc.coldLabel) + ')'
      ]) +
      '<h5 class="sub-h">자료에서 가져온 것</h5>' + li([
        '기상 기준: 가이드라인 본문의 "비작업일수 산정을 위한 기상조건 적용 기준 설정(예시)" — 옥외공사(토공·가시설)는 비 5 mm 이상·동절기 0℃ 이하·신적설 5 cm 이상·최대순간풍속 15 m/s 이상, 구조물공사(콘크리트 타설)는 비 3 mm 이상·체감온도 33℃ 이상·동절기·눈·바람',
        '기상 자료: 같은 가이드라인 부록 3의 기상조건별·지역별 비작업일수(기상청 관측 2015~2024년, 95개 지점). 조건별 일수를 더하는 방식도 가이드라인 예시와 같아, 서울의 골조 공사는 예시 표와 똑같이 연 100.3일이 나옵니다. 한중 콘크리트를 가리는 "5℃ 미만 일수"만 기상청 기후평년값(1991~2020)입니다',
        '층당 골조 작업일수(' + esc(sys.short) + ' ' + sc.cycBase.join(' / ') + '일 · ' + sc.cycSrc + '): 벽식 8일은 가이드라인의 일반층 8일과 같고, 라멘조는 가이드라인의 +1일(시스템 거푸집 9일)에 재래식 거푸집 배율을 곱해 11일로 잡았습니다. 벽식 8일·무량판 7일·라멘 8~10일은 콘크리트학회지(2008)의 25층 공동주택 예측값(9·7·8일)과 중층 아파트 6~8일(2007 논문), 현장 실측(2010)에서 잡았습니다',
        '거푸집: 유로폼이 알루미늄폼보다 층당 약 25% 더 걸린다는 비율은 4개 현장 실측(알루미늄폼 평균 11.2일, 유로폼 14.0일)에서 가져왔습니다',
        '실적 기반 산식과 공공 건축 110건의 실제 공기 비율(69%): 한국건설관리학회 논문집(2021)'
      ]) +
      '<h5 class="sub-h">근거 자료 없이 정한 가정값</h5>' + li([
        '가이드라인의 표준공정은 공동주택 기준입니다. 다른 용도에 그대로 쓴 값(지하 골조 한 번 타설 18일, 직접기초 15일, 셋팅층·필로티·입면 변화 가산)과, 지하 골조를 한 층에 약 700㎡마다 한 번씩 1~3번 나눠 타설한다고 본 것은 가정입니다',
        '공동주택이 아닌 용도의 마감 기간(연면적·층수로 잡은 식), 소규모 공사의 정리기간 20일, 측량 방식에 따른 준비기간 가감(레이저 스캐너 +3일, 드론 −2일), 30층 이상은 고속 승강기로 본 것',
        '하루 작업량: H형강 말뚝을 뺀 흙막이 벽 35~150 ㎡/일(공법별), 버팀 1단에 5~6일, 버팀 방식에 따른 굴착 능률 배율, PHC를 뺀 말뚝의 하루 본수, 굴착 면적 3,000㎡마다 굴삭기 1조',
        '공법별 배율: 데크플레이트·테이블폼·자동 상승 거푸집의 층당 일수 배율, 러핑형 크레인 +5%, 외장·마감 방식의 배율, 겨울철 보양 시 능률 20% 저하, 타워크레인 설치 8~9일·해체 6~7일',
        '벽식·무량판·라멘 밖의 구조 형식(철골, SRC, PC, 모듈러 등)의 층당 일수',
        '기초·말뚝, 양중, 외장·마감 공법의 장단점은 일반 시공 문헌 수준으로 정리했고 개별 출처를 대조하지 못했습니다'
      ]) +
      '<h5 class="sub-h">넣지 않은 것</h5>' + li([
        '가이드라인 예시의 미세먼지 보정(수도권 연평균 약 5일)은 지역별 자료가 없어 넣지 않았습니다. 비 온 다음 날의 토공 중지도 넣지 않았습니다',
        '비·더위·추위·눈·바람이 같은 날 겹쳐도 따로 세어 더합니다(가이드라인 예시의 방식). 겹치는 날만큼은 조금 많게 잡힙니다',
        '가이드라인 표에 없는 외장 공사는 옥외공사 기준으로 보았습니다(가정). 본문 한 곳은 동절기를 "최저기온 0℃ 이하"로, 다른 곳과 부록 3은 "일최고기온 0℃ 이하"로 적었는데 자료가 있는 일최고기온 쪽을 썼습니다',
        '가이드라인 부록 3에 없는 도시(고양·용인·평택·화성·성남·아산·익산·나주·김천·삼척)는 가장 가까운 지점의 값을 씁니다',
        '인허가·민원·설계 변경·자재 수급으로 인한 지연, 공사 중지 기간'
      ]) + '</div></details>';
  }

  // ───────── 04 공사비 ─────────
  function costBasis() {
    const co = res.co, R = co.ref, CR = D.COSTREF, use = D.USES.find((u) => u.id === S.use);
    const vt = R.vat ? '부가세 포함' : '부가세 별도';
    const li = (a) => '<ul class="srcs">' + a.map((x) => '<li>' + x + '</li>').join('') + '</ul>';
    let rows = '<tr><th scope="row">이 계획안<div class="sub">예비비·물가상승·설계감리비를 뺀 공사비. 실적 자료와 같은 범위로 맞춘 값</div></th><td class="num"><b>' + int(co.cmp) + '</b></td><td class="num">' + int(co.cmp * 3.3058) + '</td></tr>';
    if (R.pub) rows += '<tr><th scope="row">공공 ' + esc(R.pub.name) + ' ' + R.pub.n + '건<div class="sub">조달청 2015~2025년 발주, 2026년 말 가격으로 환산. 가운데 절반의 범위와 중앙값</div></th><td class="num">' + int(R.pub.q[0]) + ' ~ ' + int(R.pub.q[2]) + '<div class="sub">중앙 ' + int(R.pub.q[1]) + '</div></td><td class="num">' + int(R.pub.q[0] * 3.3058) + ' ~ ' + int(R.pub.q[2] * 3.3058) + '</td></tr>';
    if (R.apt) rows += '<tr><th scope="row">기본형건축비(분양가상한제)<div class="sub">국토교통부 고시 2026. 9. 15., 16~25층·전용 60~85㎡. 지상층 / 지하층</div></th><td class="num">' + int(R.apt.base) + ' / ' + int(R.apt.baseB) + '</td><td class="num">' + int(R.apt.base * 3.3058) + ' / ' + int(R.apt.baseB * 3.3058) + '</td></tr>' +
      '<tr><th scope="row">정비사업 전국 평균<div class="sub">주거환경연구원 집계 2025년 3.3㎡당 807.7만원을 2026년 말 가격으로 환산. 서울 주요 단지는 1,000만~1,590만원</div></th><td class="num">' + int(R.apt.redev) + '</td><td class="num">' + int(R.apt.redev * 3.3058) + '</td></tr>';
    if (R.src === 'old') rows += '<tr><th scope="row">참고 범위<div class="sub">' + esc(use.name) + '은 공공 실적 자료에 없는 용도라 출처를 확인하지 못한 범위입니다</div></th><td class="num">' + int(co.range[0]) + ' ~ ' + int(co.range[1]) + '</td><td class="num">' + int(co.range[0] * 3.3058) + ' ~ ' + int(co.range[1] * 3.3058) + '</td></tr>';
    const regTxt = R.reg ? '고른 지역은 ' + R.reg.sido + '이고, 공공 실적에서 추정한 전국 평균과의 차이는 ' + (R.reg.raw > 0 ? '+' : '') + f1(R.reg.raw) + '%입니다' + (Math.abs(R.reg.raw) > CR.regionMax ? '(보정할 때는 ±' + CR.regionMax + '%로 제한)' : '') + '. ' + (R.regionOn ? '지금 이 차이를 직접비에 반영하고 있습니다.' : '지금은 반영하지 않고 있습니다.') : '지역을 고르지 않아 전국 같은 단가로 계산했습니다. 대지 분석 탭에서 주소나 지역을 고르면 차이를 볼 수 있습니다.';
    const idx = CR.index;
    return '<div class="card"><h4>이 금액이 어느 수준인지</h4><div class="tblwrap"><table class="tbl"><thead><tr><th>비교 대상 (' + vt + ')</th><th class="num">만원/㎡</th><th class="num">평당 만원</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      '<p class="cap">' + (R.src === 'pub' ? (co.cmp > R.pub.q[2] ? '공공 실적의 가운데 절반 범위보다 높습니다. 절감 탭에서 원인을 확인하세요.' : co.cmp < R.pub.q[0] ? '공공 실적의 가운데 절반 범위보다 낮습니다. 빠진 공종이나 작게 읽힌 면적이 없는지 확인하세요.' : '공공 실적의 가운데 절반 범위 안에 있습니다.') + ' 민간 건물은 마감 수준과 설비에 따라 이보다 높을 수 있습니다.' : R.src === 'apt' ? '기본형건축비는 분양가를 정할 때 쓰는 기준이라 실제 도급 공사비보다 낮게 잡히는 편이고, 정비사업 평균은 조합과 시공사가 계약한 금액입니다.' : '이 용도는 비교할 실적 자료를 찾지 못했습니다. 단가도 초기 가정값 그대로이니 금액은 참고로만 보세요.') + '</p>' +
      '<details class="fold" style="margin-top:10px"><summary>단가의 기준과 출처</summary><div style="padding:12px 14px">' +
      '<h5 class="sub-h" style="margin-top:0">기준 시점과 물가</h5>' + li([
        '단가는 2026년 말 가격입니다. 그 뒤 공사 기간 동안의 상승은 물가상승률(지금 연 ' + f1(S.rEsc) + '%)로 달마다 더합니다. 0으로 두면 기준 시점 가격 그대로입니다',
        '최근 실적: 건설공사비지수(한국건설기술연구원) 2026년 10월 139.16, 1년 전보다 5.4% 상승. 조달청 공공 건축물 자료에서 회귀한 연도 지수는 2015년 ' + idx[2015] + ' → 2020년 ' + idx[2020] + ' → 2023년 ' + idx[2023] + ' → 2025년 100으로, 10년 평균 연 5.2%·최근 2년 평균 연 3.3% 올랐습니다. 기본형건축비는 최근 4년 평균 연 5.2% 올랐습니다',
        '기본값 연 4%는 이 범위(3.3~5.4%)의 가운데쯤으로 잡은 가정값입니다'
      ]) +
      '<h5 class="sub-h">단가를 맞춘 자료</h5>' + li([
        '조달청 「공공건축물공사비정보」(공공데이터포털, 2026년 8월판): 2015~2025년 발주 1,226건의 총공사비·공종별 금액·공사일수. 유형·연도·지역·규모·구조를 함께 넣은 회귀로 연도 지수와 지역 차이를 구했습니다',
        '청사·학교·도서관·체육시설·전시시설·연구소·의료시설·공장 8개 유형은 비슷한 규모의 건물을 모델로 계산했을 때 실적 중앙값의 0.95~1.07배가 되도록 용도별 마감·설비 단가를 맞췄습니다',
        '간접비: 실적에서 총공사비 ÷ (직접공사비 + 관급자재) = 1.36~1.38(부가세 포함), 부가세를 빼면 약 1.25입니다. 여기에 맞춰 가설·공통비 6%, 현장관리비 월 ' + A.DEFAULTS.rMon + '%, 일반관리비·이윤 11%를 기본값으로 잡았습니다(현장관리비는 공사 기간을 2026년 가이드라인 기준으로 다시 계산하면서 0.3%에서 조정해, 실적 공사비와의 비율을 그대로 맞췄습니다). 예비비 7%는 계획 단계의 불확실성 몫으로 따로 더합니다',
        '규모: 실적에서 연면적이 2배면 ㎡당 공사비가 약 6% 낮았습니다. 이 계획안에는 ' + (co.ref.scaleF >= 1 ? '+' : '') + f1((co.ref.scaleF - 1) * 100) + '%를 적용했습니다',
        '흙막이: 실적의 흙막이 직접비(벽면적당 지하 1층 38만원, 2층 64만원, 3층 이상 79만원)에 맞춰 벽 종류별 단가와 버팀 1단당 단가를 잡았습니다',
        '구조 형식: 기본형건축비 고시의 구조 가산(벽식 대비 라멘·무량판 5%, SRC 10%, 철골 16%, 공동주택 기준)과 견줘 골조 단가의 순서를 맞췄습니다',
        '공동주택: 기본형건축비 고시와 주거환경연구원의 정비사업 공사비 집계',
        '이 자료의 금액은 발주 전 조사금액입니다. 실제 계약금액은 조사금액의 약 ' + Math.round(D.RISKREF.bid * 100) + '%였습니다(4,898건의 가운데 값, 10건 중 8건이 82~88%). 이 앱은 조사금액 수준으로 계산합니다'
      ]) +
      '<h5 class="sub-h">지역에 따른 차이</h5>' + li([
        regTxt,
        '같은 실적 자료에서 서울 +4.4%, 부산 +5.9%, 경남 +3.9%, 대전 −9.1%만 통계적으로 뚜렷했고 나머지 시·도는 ±4% 안에서 구분되지 않았습니다. 공공 공사는 전국 공통 단가(표준품셈·표준시장단가)를 쓰기 때문에 민간 공사의 지역 차이는 이보다 클 수 있습니다',
        '분양가상한제에서도 시장·군수·구청장이 지역 특성을 고려해 기본형건축비를 95~105% 범위에서 따로 정할 수 있게 되어 있어, 보정 폭을 ±5%로 제한했습니다(공동주택 분양가격의 산정 등에 관한 규칙 제14조)'
      ]) +
      '<h5 class="sub-h">포함 범위</h5>' + li([
        '기본은 시공사에 주는 공사비(부가세 별도)입니다. 아래 "공사비 가정"에서 설계비·감리비와 부가가치세를 넣을 수 있습니다',
        '설계비 ' + CR.fee.design + '%·감리비 ' + CR.fee.sup + '%는 공사비 대비 요율로 잡은 가정값입니다. 실제 요율은 공사비 규모와 건물 종류, 대가 기준에 따라 달라집니다',
        '땅값, 금융비용, 분양·인허가 비용, 가구·집기, 철거비는 들어 있지 않습니다'
      ]) +
      '<h5 class="sub-h">확인하지 못한 것</h5>' + li([
        '공동주택·오피스(민간)·상업·호텔·물류센터·데이터센터·반도체·플랜트 등 공공 실적에 없는 용도의 마감·설비 단가는 초기 가정값 그대로입니다',
        '공법별 공사비 차이(거푸집, 겨울 보양, 외장·마감 방식, 말뚝 종류)의 배율은 가정값입니다. 거푸집만 실측(알루미늄폼이 유로폼보다 층당 비용 약 22% 적음)과 거푸집 비중(구조체 공사비의 30~40%)에서 계산했습니다',
        '골조·외장·마감을 따로 떼어 본 ㎡당 단가는 실적 자료가 관급자재(레미콘·철근 등, 총공사비의 26%)를 공종별로 나누지 않아 직접 대조하지 못했습니다'
      ]) + '</div></details></div>';
  }
  function renderCost() {
    const co = res.co;
    const rows = co.lines.map((l) => '<tr><th scope="row"><i class="sw" style="background:' + C.COLOR[l.grp] + '"></i>' + esc(l.name) + '<div class="sub">' + esc(l.note) + '</div></th><td class="num">' + won(l.amt) + '</td><td class="num">' + f1(l.amt / co.direct * 100) + '%</td><td class="num">' + int(l.amt / co.gfa) + '</td></tr>').join('');
    const scope = (S.fee ? '설계·감리비 포함' : '설계·감리비 제외') + ' · ' + (S.vat ? '부가세 포함' : '부가세 별도');
    const benchTxt = co.cmpV > co.range[1] ? '비교 범위보다 높습니다. 절감 탭에서 원인을 확인하세요.' : co.cmpV < co.range[0] * 0.85 ? '비교 범위보다 낮습니다. 빠진 공종이나 작게 읽힌 면적이 없는지 확인하세요.' : '같은 용도의 비교 범위 안팎입니다.';
    const fac = co.fac;
    const facTxt = [['긴 스팬', fac.span], ['층수', fac.height], ['층고', fac.fh], ['비정형', fac.irr], ['전이 구조', fac.transfer], ['캔틸레버', fac.cant], ['낮은 반복률', fac.rep]].filter((x) => x[1] > 1.004).map((x) => x[0] + ' +' + f1((x[1] - 1) * 100) + '%').join(', ');
    $('costOut').innerHTML =
      '<p class="lead">총공사비는 <b>' + won(co.total) + '</b>, 연면적 ' + int(co.gfa) + ' ㎡ 기준 ㎡당 ' + int(co.perM2) + '만원(평당 ' + int(co.perPy) + '만원)입니다. ' + benchTxt + '</p>' +
      '<div class="tiles">' +
      '<div class="tile"><small>총공사비 · 예비비·물가상승 포함</small><b>' + won(co.total) + '</b><span>' + scope + '</span></div>' +
      '<div class="tile"><small>㎡당 · 평당</small><b>' + int(co.perM2) + '만</b><span>평당 ' + int(co.perPy) + '만원</span></div>' +
      '<div class="tile"><small>직접비 비중</small><b>' + Math.round(co.direct / co.total * 100) + '%</b><span>직접 ' + won(co.direct) + ' · 간접 ' + won(co.common + co.oh + co.cont) + '</span></div>' +
      '<div class="tile"><small>월 최대 기성</small><b>' + won(co.peak) + '</b><span>' + co.peakLabel + '</span></div></div>' +
      costBasis() +
      '<div class="card"><h4>직접비는 어디에 쓰이나</h4>' + C.comp(co.groups, co.direct) +
      '<div class="tblwrap" style="margin-top:12px"><table class="tbl"><thead><tr><th>공종</th><th class="num">금액</th><th class="num">비중</th><th class="num">만원/㎡</th></tr></thead><tbody>' + rows + '</tbody>' +
      '<tfoot><tr><th scope="row">직접비 합계</th><td class="num">' + won(co.direct) + '</td><td class="num">100%</td><td class="num">' + int(co.direct / co.gfa) + '</td></tr></tfoot></table></div>' +
      (facTxt ? '<p class="cap">지상 골조에는 이 계획안의 특성에 따른 할증이 들어 있습니다: ' + facTxt + '.</p>' : '<p class="cap">지상 골조에 형태에 따른 할증은 없습니다.</p>') + '</div>' +
      '<div class="card"><h4>직접비에서 총공사비까지</h4>' + C.waterfall(co) + '<p class="cap">가설·공통비에는 공사 기간에 비례하는 현장관리비 ' + won(co.commonTime) + '이 들어 있습니다. 공기가 줄면 이 금액이 함께 줄어듭니다.</p></div>' +
      '<div class="card"><h4>월별 기성</h4>' + C.monthly(co) + '<h4 style="margin-top:16px">누계 기성률</h4>' + C.scurve(co) +
      '<p class="cap">공정표의 각 작업 기간에 해당 공종 금액을 고르게 나눠 얹은 값입니다. 돈이 가장 많이 나가는 달에 맞춰 자금을 준비해야 합니다. 월별 금액은 시공사에 주는 공사비 기준이며 설계·감리비와 부가세는 들어 있지 않습니다.</p>' +
      '<details class="fold" style="margin-top:10px"><summary>월별 금액 표로 보기</summary><div class="tblwrap" style="border:0;max-height:260px;overflow:auto"><table class="tbl"><thead><tr><th>월</th><th class="num">기성</th><th class="num">누계</th><th class="num">누계율</th></tr></thead><tbody>' +
      co.monthly.map((m, i) => '<tr><th scope="row">' + m.label + '</th><td class="num">' + won(m.total) + '</td><td class="num">' + won(co.cum[i]) + '</td><td class="num">' + f1(co.cum[i] / co.build * 100) + '%</td></tr>').join('') + '</tbody></table></div></details></div>';
  }

  // ───────── 05 절감 ─────────
  function renderSaving() {
    const sv = res.sv, co = res.co;
    const mx = sv.items.length ? sv.items[0].save : 1;
    const list = sv.items.map((it) =>
      '<article class="sv"><div class="sv-head"><h4>' + esc(it.title) + '</h4><span class="sv-amt">−' + won(it.save) + ' · ' + f1(it.pct * 100) + '%' + (Math.abs(it.dMonths) >= 0.15 ? ' · 공기 ' + (it.dMonths < 0 ? '−' : '+') + f1(Math.abs(it.dMonths)) + '개월' : '') + '</span></div>' +
      '<div class="sv-bar"><i style="width:' + Math.max(2, it.save / mx * 100).toFixed(1) + '%"></i></div>' +
      '<p>' + esc(it.how) + '</p><p class="trade"><b>대신 잃는 것</b>' + esc(it.tradeoff) + '</p></article>').join('');
    $('tab-saving').innerHTML = sv.items.length
      ? '<p class="lead">아래 대안을 모두 적용하면 총공사비 ' + won(co.total) + ' 가운데 최대 <b>' + won(sv.all) + '(' + f1(sv.allPct * 100) + '%)</b>를 줄일 수 있습니다. 효과가 겹치는 부분은 한 번만 셌습니다.</p>' +
        '<div class="tiles"><div class="tile"><small>가장 큰 절감 항목</small><b>' + won(sv.items[0].save) + '</b><span>' + esc(sv.items[0].title) + '</span></div>' +
        '<div class="tile"><small>공기 1개월 단축 효과</small><b>' + won(sv.monthSave) + '</b><span>현장관리비와 그에 붙는 간접비</span></div></div>' +
        '<div class="checks">' + list + '</div><p class="hint" style="margin-top:8px">금액은 같은 계산식에 조건만 바꿔 다시 돌린 차이입니다. 설계 의도와 맞바꾸는 선택이므로 대신 잃는 것을 함께 읽으세요.</p>'
      : '<p class="lead">지금 조건에서는 눈에 띄는 절감 대안을 찾지 못했습니다. 구조 형식, 스팬, 외장, 지하층 수가 이미 경제적인 범위에 있습니다.</p>' +
        '<div class="tiles"><div class="tile"><small>공기 1개월 단축 효과</small><b>' + won(sv.monthSave) + '</b><span>현장관리비와 그에 붙는 간접비</span></div></div>';
  }

  // ───────── 06 위험 ─────────
  function riskBasis() {
    const rk = res.rk, RR = D.RISKREF, DE = RR.delay, SF = RR.safety, co = res.co;
    const li = (a) => '<ul class="srcs">' + a.map((x) => '<li>' + x + '</li>').join('') + '</ul>';
    const dRows = [['change', '설계 변경'], ['winter', '겨울철 공사 중지'], ['ground', '지반 조건 차이·묻힌 장애물·굴착 방법 변경'], ['supply', '발주자가 대 주는 자재의 지연'], ['weather', '폭염·비'], ['other', '그 밖의 사유']]
      .map((r) => '<tr><th scope="row">' + r[1] + '</th><td class="num">' + DE[r[0]][0] + '건 · ' + Math.round(DE[r[0]][0] / DE.n * 100) + '%</td><td class="num">' + Math.round(DE[r[0]][1] / DE[r[0]][0]) + '일</td><td>계산에 넣음</td></tr>').join('') +
      DE.out.map((r) => '<tr><th scope="row">' + r[0] + '</th><td class="num">' + r[1] + '건 · ' + Math.round(r[1] / DE.n * 100) + '%</td><td class="num">' + Math.round(r[2] / r[1]) + '일</td><td>넣지 않음(사업 위험)</td></tr>').join('');
    const defects = RR.defects.types.map((t) => t[0] + ' ' + f1(t[1]) + '%').join(', ');
    return '<details class="fold" style="margin-top:10px"><summary>위험 계산의 기준과 출처</summary><div style="padding:12px 14px">' +
      '<h5 class="sub-h" style="margin-top:0">다루는 범위</h5>' + li([
        '공사비 초과, 공기 지연, 안전사고, 품질 문제 가운데 계획안과 고른 공법에서 나오는 것만 다룹니다',
        '넣지 않은 것: 인허가 지연, 민원, 예산·자금 부족, 공사 부지 미확보, 문화재 발굴, 발주자의 사업 계획 변경. 실적에서는 이런 사유의 지연도 큽니다(아래 표)',
        '수치는 공공 건축 실적에서 가져왔습니다. 민간 공사는 계약 방식과 관리 수준에 따라 다를 수 있습니다'
      ]) +
      '<h5 class="sub-h">공사비</h5>' + li([
        '견적 자체의 흩어짐: 조달청 「공공건축물공사비정보」 1,226건에서 유형·연도·지역·규모가 같을 때 ㎡당 공사비가 흩어진 정도입니다. 비율의 로그 표준편차가 전체 ' + RR.costSD.all + ', 5천㎡ 미만 ' + RR.costSD.small + ', 1만㎡ 이상 ' + RR.costSD.large + '이고, 이 계획안에는 ' + rk.sigma + '를 썼습니다. 실제 건물 10개 중 8개가 예측값의 0.82~1.24배 안에 있었습니다',
        '공사 중 설계 변경: 예정가격 100억 원 이상 공공·문화체육시설을 조사한 연구에서 건당 ' + RR.change.perProject + '회의 설계 변경으로 공사비가 평균 ' + RR.change.total + '% 늘었습니다. 한 번에 ' + RR.change.each + '%씩 늘어난다고 보고 횟수를 무작위로 뽑았습니다',
        '같은 주제의 다른 자료와 견준 결과: 1991~2004년 100억 원 이상 공공 공사 1,433건 가운데 주택 541건은 평균 +' + RR.change.house + '%(5.6회)였고, 토목은 11~33%였습니다. 2018~2022년 지자체 공공 건축 13건은 물가·민원·발주자 요구를 모두 합쳐 평균 +' + RR.change.big13 + '%였습니다. 표본이 작고 큰 사업 위주라 기준으로 쓰지 않고 위쪽 참고값으로만 봤습니다',
        '이 계획안의 조건 배율 ' + rk.mC.toFixed(2) + '배는 가정입니다. 비정형 비율, 천장 속 여유 부족, 전이 구조, 지하 3층 이상, 지반 조사 방법에 따라 0.6~1.8배 사이에서 정했습니다',
        '물가: 조달청 자료에서 구한 연도별 공사비 수준이 2016~2025년에 해마다 ' + RR.price.rates.map((v) => (v > 0 ? '+' : '') + v).join(', ') + '% 달라졌습니다(평균 ' + RR.price.mean + '%, 가운데 값 ' + f1(RR.price.median) + '%). 이 10개에서 무작위로 뽑아 지금 잡은 연 ' + f1(S.rEsc) + '%와의 차이를 계산했습니다. 해마다 서로 무관하다고 본 단순화입니다',
        '지연에 따른 현장 관리비: 늦어진 달수 × 현장관리비(월 ' + f1(S.rMon) + '%)',
        '공공 공사의 계약금액은 발주 전 조사금액의 약 ' + Math.round(RR.bid * 100) + '%였습니다(조달청 4,898건의 가운데 값). 이 앱의 단가는 조사금액 수준에 맞춘 것이라, 경쟁 입찰을 거치면 계약금액은 이보다 낮아질 수 있습니다'
      ]) +
      '<h5 class="sub-h">공기</h5><div class="tblwrap"><table class="tbl"><thead><tr><th>공기 연장 사유(공공 건축 ' + DE.n + '건)</th><th class="num">발생</th><th class="num">생기면 평균</th><th>이 앱에서</th></tr></thead><tbody>' + dRows + '</tbody></table></div>' + li([
        '조달청이 관리한 공공 건축 ' + DE.n + '건(2014~2018년 준공)의 공기 연장 사유를 분석한 논문(한국건설관리학회 논문집 22권 3호, 2021)의 표에서 건수와 일수를 가져왔습니다. ' + DE.extended + '건이 연장됐고 사업당 평균 약 ' + Math.round(DE.days / DE.n) + '일이었습니다',
        '사유마다 발생 비율을 가능성으로, 평균 일수를 지수분포의 평균으로 써서 4,000번 뽑았습니다. 계획안 조건에 따른 배율(지하 층수, 지반, 지반 조사 방법, 공장 제작 비중)은 가정입니다',
        '겨울철 공사 중지는 공정표에 이미 넣은 겨울 손실을 뺀 일수만 더합니다. 이 실적은 기상 비작업일을 공사 기간에 넣도록 한 공사기간 산정기준(2018년 12월 제정 예고)이 나오기 전에 계약한 공사들이라, 지금 기준으로 잡은 공정에서는 이보다 덜할 수 있습니다',
        '대조: 공공·문화체육시설 연구에서는 공기가 평균 25.3% 늘었고, 지자체 13건은 33.9% 늘었습니다. 이 앱의 결과는 예산·부지·문화재 사유를 뺀 값이라 이보다 작게 나옵니다'
      ]) +
      '<h5 class="sub-h">안전</h5>' + li([
        '투입 인력 = 노무비 ÷ 1인 연간 임금. 노무비는 공사비(부가세 별도)의 ' + Math.round(SF.laborShare * 100) + '%(조달청 자료의 원가 구성), 임금은 대한건설협회 2026년 하반기 건설업 임금실태조사의 전체 직종 일 평균 ' + int(SF.wage) + '원, 한 해 ' + SF.days + '일 일한다고 가정했습니다',
        '재해율 ' + SF.injury + '%와 사고사망만인율 ' + SF.fatal + '‱는 고용노동부 2024년 산업재해 통계의 건설업 평균입니다(사고 사망 328명 ÷ 종사자 약 208만 명). 시공능력 상위 10개사의 2024년 값은 재해율 ' + SF.bigInjury + '%, 사고사망만인율 ' + SF.bigFatal + '‱로 더 낮습니다',
        '이 값은 건설업 평균을 이 건물의 투입 인력에 곱한 것일 뿐, 이 계획안의 높이·굴착 깊이·공법에 따른 차이는 숫자에 넣지 못했습니다. 그 차이는 아래 등급 항목으로 봅니다',
        '사망사고가 나면 작업이 멈춘다고 보고 ' + SF.stopDays + '일을 더했습니다. 이 일수는 가정입니다'
      ]) +
      '<h5 class="sub-h">품질</h5>' + li([
        '건물 한 동에서 하자가 생길 확률을 주는 공개 자료를 찾지 못해 품질 항목은 등급으로만 둡니다',
        '참고: 국토교통부 하자심사분쟁조정위원회가 2021년부터 2026년 2월까지 심사한 공동주택 ' + int(RR.defects.n) + '건 중 ' + RR.defects.ok + '%가 하자로 판정됐고, 유형은 ' + defects + ' 순이었습니다'
      ]) +
      '<h5 class="sub-h">등급 항목을 정하는 방법</h5>' + li([
        '흙막이 변형, 추락, 양중 사고, 동바리, 처짐, 간섭 같은 항목은 실적 수치가 없어 계획안의 조건(깊이, 높이, 스팬, 층고)과 고른 공법으로 가능성 등급과 영향 등급을 매깁니다. 등급을 매기는 식은 이 앱의 가정이고, 위의 금액·기간 계산에는 넣지 않았습니다'
      ]) + '</div></details>';
  }

  function renderRisk() {
    const rk = res.rk, co = res.co, sc = res.sc, a = rk.amt, sf = rk.safety;
    const lv = { bad: '높음', warn: '중간', ok: '낮음' };
    const up = (v) => (v >= a.now ? '+' : '−') + f1(Math.abs(v / a.now - 1) * 100) + '%';
    const cover = Math.round(rk.cover * 10);
    const endAt = (mo) => { const e = A.monthOf(sc.start, Math.round(sc.total + mo * A.DAY) - 1); return e.y + '.' + String(e.m).padStart(2, '0'); };
    const card = (r, n) => '<article class="chk-card is-' + r.level + '"><div class="chk-head"><h4>' + (n ? '<span class="rk-n">' + n + '</span>' : '') + esc(r.name) + '</h4><span class="pill is-' + r.level + '">' + esc(r.kind === 'data' ? r.tag : lv[r.level]) + '</span></div>' +
      '<div class="rk-meta">' + esc(r.cat) + ' · ' + (r.kind === 'data' ? esc(r.meta) : '가능성 등급 ' + C.GRADE[r.pl - 1] + ' · 영향 등급 ' + C.GRADE[r.il - 1]) + '</div>' +
      (r.basis ? '<p class="chk-why"><b>자료</b> ' + esc(r.basis) + '</p>' : '') +
      '<p class="chk-why">이 계획안에서: ' + esc(r.why) + '.</p><p class="chk-fix"><b>대응</b>' + esc(r.act) + '</p></article>';
    const data = rk.list.filter((r) => r.kind === 'data'), grade = rk.list.filter((r) => r.kind === 'grade');
    const links = rk.links.length ? '<h3 class="sec">고른 공법이 위험에 준 영향</h3><div class="card"><div class="tblwrap"><table class="tbl tbl-kv"><thead><tr><th>단계</th><th>고른 공법</th><th>위험에 준 영향</th></tr></thead><tbody>' +
      rk.links.map((l) => '<tr><th scope="row">' + esc(l.stage) + '</th><td>' + esc(l.pick) + (l.auto ? ' <span class="sub">권장</span>' : '') + '</td><td>' + (l.dir > 0 ? '▲ ' : '▼ ') + esc(l.text) + '</td></tr>').join('') +
      '</tbody></table></div><p class="cap">▲는 위험이 커지는 쪽, ▼는 줄어드는 쪽입니다. 배율은 이 앱의 가정입니다. 공법은 시공·공정 탭에서 바꿀 수 있습니다.</p></div>' : '';
    $('tab-risk').innerHTML =
      '<p class="lead">실적 자료로 4,000번 모의 계산을 하면, 이 계획안의 공사비는 10번 중 8번 <b>' + won(a.p80) + '</b> 안에 들어오고 공기는 10번 중 8번 <b>' + f1(rk.d80) + '개월</b> 안에서 늦어집니다. ' +
      '잡아 둔 예비비 ' + f1(rk.contPct) + '%로 감당되는 경우는 10번 중 ' + cover + '번쯤입니다.' + (rk.high || rk.mid ? ' 이 계획안의 조건 때문에 평균보다 커진 항목은 ' + (rk.high ? '높음 ' + rk.high + '건, ' : '') + '중간 ' + rk.mid + '건입니다.' : '') + '</p>' +
      '<div class="tiles"><div class="tile"><small>공사비 · 10번 중 8번은</small><b>' + won(a.p80) + ' 이내</b><span>지금 계산 ' + won(a.now) + '보다 ' + up(a.p80) + ' · 절반은 ' + won(a.p50) + ' 이내 · 10번 중 1번은 ' + won(a.p90) + ' 넘음</span></div>' +
      '<div class="tile"><small>공기 지연 · 10번 중 8번은</small><b>+' + f1(rk.d80) + '개월</b><span>이내로 늦어짐 · 준공 ' + endAt(0) + ' → ' + endAt(rk.d80) + ' · 절반은 +' + f1(rk.d50) + '개월 이내</span></div>' +
      '<div class="tile"><small>안전 · 건설업 평균이면</small><b>재해 ' + f1(sf.injuries) + '명</b><span>사망사고 가능성 ' + f1(sf.pFatal * 100) + '% · 투입 인력 ' + int(sf.manYears) + '명·년</span></div></div>' +
      '<h3 class="sec">공사비가 달라지는 폭</h3>' +
      '<div class="card"><h4>무엇이 공사비를 얼마나 흔드는가</h4>' + C.ranges(rk.factors, rk.contPct) + '<p class="cap">막대는 10번 중 8번이 들어오는 범위, 점은 가운데 값입니다. 기준(0%)은 예비비를 뺀 공사비 ' + won(a.base) + '입니다. 견적 자체의 흩어짐이 가장 크고, 설계가 구체화될수록 줄어듭니다.</p></div>' +
      '<div class="card"><h4>모두 합쳤을 때의 분포</h4>' + C.hist(rk) + '<p class="cap">4,000번의 결과를 5% 간격으로 센 것입니다. 실적 수치가 있는 요인만 넣었고, 아래 등급 항목은 넣지 않았습니다.</p></div>' +
      '<h3 class="sec">공기가 늦어지는 사유</h3>' +
      '<div class="card"><h4>사유별 가능성과 생겼을 때의 평균 일수</h4>' + C.delays(rk.delays) + '<p class="cap">공공 건축 110건의 공기 연장 실적에 이 계획안의 조건을 반영한 값입니다. 여러 사유가 겹치면 더해집니다. 평균은 +' + f1(rk.dMean) + '개월, 10번 중 1번은 +' + f1(rk.d90) + '개월을 넘습니다.</p></div>' +
      '<h3 class="sec">안전</h3>' +
      '<div class="card"><div class="tblwrap"><table class="tbl"><thead><tr><th>기준</th><th class="num">재해자</th><th class="num">사망사고 가능성</th></tr></thead><tbody>' +
      '<tr><th scope="row">건설업 평균<div class="sub">재해율 ' + D.RISKREF.safety.injury + '% · 사고사망만인율 ' + D.RISKREF.safety.fatal + '‱</div></th><td class="num"><b>' + f1(sf.injuries) + '명</b></td><td class="num"><b>' + f1(sf.pFatal * 100) + '%</b></td></tr>' +
      '<tr><th scope="row">상위 10개 건설사 수준<div class="sub">재해율 ' + D.RISKREF.safety.bigInjury + '% · 사고사망만인율 ' + D.RISKREF.safety.bigFatal + '‱</div></th><td class="num">' + f1(sf.big.injuries) + '명</td><td class="num">' + f1(sf.big.pFatal * 100) + '%</td></tr>' +
      '</tbody></table></div><p class="cap">사망사고 가능성은 공사 중 한 번 이상 날 가능성입니다. 공사 기간 전체에 들어가는 인력 약 ' + int(sf.manYears) + '명·년(노무비 ÷ 연간 임금)에 통계의 비율을 곱했습니다. 건물이 크고 공사가 길수록 커지는 값이고, 이 계획안의 높이나 공법에 따른 차이는 아래 등급 항목에서 봅니다.</p></div>' +
      links +
      '<h3 class="sec">실적 수치가 있는 항목 ' + data.length + '가지</h3><div class="checks">' + data.map((r) => card(r)).join('') + '</div>' +
      (grade.length ? '<h3 class="sec">자료가 없어 등급으로만 본 항목 ' + grade.length + '가지</h3>' +
        '<div class="card"><h4>가능성 등급과 영향 등급</h4>' + C.matrix(grade) + '<p class="cap">번호는 아래 목록과 같습니다. 오른쪽 위로 갈수록 먼저 대비해야 합니다. 등급은 계획안의 조건과 고른 공법으로 매긴 것이고 금액·기간 계산에는 넣지 않았습니다.</p></div>' +
        '<div class="checks">' + grade.map((r, i) => card(r, i + 1)).join('') + '</div>' : '') +
      riskBasis();
  }
  function renderAll() {
    renderGen();
    renderHeader();
    renderVerdicts();
    renderPlanDynamic();
    renderLaw();
    renderSite();
    renderStructure();
    renderBuild();
    renderCost();
    renderSaving();
    renderRisk();
  }

  // ───────── 탭 ─────────
  let tabShown = '', curBusy = false;
  function showTab(t, fromHash) {
    if (TABS.indexOf(t) < 0) t = 'plan';
    const prev = tab;
    tab = t;
    const swap = () => {
      const id = tab;
      for (const k of TABS) $('tab-' + k).hidden = k !== id;
      if (V.ok()) V.showSite(id === 'site');
      if (id === 'site') SM.show();
      document.querySelectorAll('#tabs a').forEach((a) => { if (a.dataset.tab === id) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
      const fresh = tabShown !== id;
      if (fresh) enterTab(id);
      tabShown = id;
      if (fresh && id === 'build' && res && time == null) wzPlay();
      updateTimeline();
    };
    if (!fromHash) { try { history.replaceState(null, '', '#' + t); } catch (e) { location.hash = t; } }
    const cur = $('curtain'), calm = !cur || !tabShown || t === tabShown || document.hidden || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    if (calm) { if (!curBusy) swap(); return; }
    if (curBusy) return; // 넘기는 중이면 끝날 때 마지막으로 고른 챕터가 열린다
    // 챕터 넘김: 먹색 면이 아래에서 올라와 덮고(번호·이름), 새 챕터를 연 뒤 위로 걷힌다
    const r = $('panel').getBoundingClientRect();
    curtainRun(CH[t][0], CH[t][1], { left: r.left, top: r.top, width: r.width, height: Math.max(0, window.innerHeight - r.top) }, () => {
      $('curNo').textContent = CH[tab][0]; $('curName').textContent = CH[tab][1];
      swap(); $('panel').scrollTop = 0;
    });
  }
  // 먹색 면이 아래에서 올라와 덮고(번호·이름), 가려진 사이에 mid()로 화면을 바꾼 뒤 위로 걷힌다
  function curtainRun(no, name, rect, mid) {
    const cur = $('curtain');
    if (!cur || curBusy || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) { if (!curBusy) mid(); return; }
    curBusy = true;
    cur.style.left = rect.left + 'px'; cur.style.top = rect.top + 'px'; cur.style.width = rect.width + 'px'; cur.style.height = rect.height + 'px';
    $('curNo').textContent = no; $('curName').textContent = name;
    cur.className = 'curtain is-in';
    setTimeout(() => {
      try { mid(); } catch (e) { if (window.console) console.warn(e); }
      cur.className = 'curtain is-out';
      setTimeout(() => { cur.className = 'curtain'; curBusy = false; }, 540);
    }, 640);
  }

  // ───────── 시작: 첫 화면 → 모델·도면 넣기 → 시뮬레이션 시작 ─────────
  const full = () => ({ left: 0, top: 0, width: window.innerWidth, height: window.innerHeight });
  const CAD = window.BimCad;
  let gateFirst = true, gateMoving = false, gateBusyN = 0;
  function gateShow(which) { // 'intro' | 'load' | null(닫기)
    const g = $('gate'); if (!g) return;
    g.hidden = !which; document.body.classList.toggle('is-gate', !!which);
    $('gateIntro').hidden = which !== 'intro'; $('gateLoad').hidden = which !== 'load'; $('gateSite').hidden = which !== 'site';
    mapToGate(which === 'site');
    const pg = which === 'intro' ? $('gateIntro') : which === 'load' ? $('gateLoad') : which === 'site' ? $('gateSite') : null;
    if (pg) { pg.classList.remove('is-enter', 'is-leave'); void pg.offsetWidth; pg.classList.add('is-enter'); }
    if (which) {
      g.dataset.pg = which; g.scrollTop = 0;
      g.querySelectorAll('.gx-steps [data-gate-go]').forEach((b) => { if (b.getAttribute('data-gate-go') === (which === 'site' ? 'load' : which)) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current'); });
      $('gateSheet').textContent = which === 'intro' ? 'A-000' : which === 'site' ? 'A-002' : 'A-001';
    }
    g.classList.toggle('is-first', !!which && gateFirst);
    if (CAD) {
      CAD.attach(g); CAD.show(!!which && which !== 'site'); // 지도 위에서는 캐드 커서를 끈다(지도를 끌고 눌러야 하므로)
      // 처음 들어왔을 때는 십자선이 원점에서 제목 옆으로 와서 선다
      if (which === 'intro' && gateFirst) setTimeout(() => { const t = pg.querySelector('.gx-t'); if (!t || g.hidden || g.dataset.pg !== 'intro') return; const r = t.getBoundingClientRect(); CAD.park(Math.round(r.right + 54), Math.round(r.top - 64)); }, 500);
      else if (which) setTimeout(() => CAD.refresh(), 60);
    }
    if (which) gateFirst = false;
    gateSync(); gateSay('');
    if (which === 'site') gateSiteSync();
  }
  // 두 쪽 사이는 막을 내리지 않고, 선 위의 것들이 가라앉았다가 새로 솟는다
  function gateGo(which) {
    const g = $('gate'); if (!g || gateMoving) return;
    const cur = g.hidden ? null : g.dataset.pg;
    if (cur === which) return;
    const calm = !cur || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    if (calm) { gateShow(which); return; }
    const pg = cur === 'intro' ? $('gateIntro') : cur === 'site' ? $('gateSite') : $('gateLoad');
    gateMoving = true; pg.classList.remove('is-enter'); pg.classList.add('is-leave');
    setTimeout(() => { gateMoving = false; gateShow(which); }, 330);
  }
  // ───────── 모델 없이 시작: 대지와 용도만으로 설계안 만들기 ─────────
  let gen = null, genBusy = false, mapHome = null;
  // 대지 위치 지도 카드를 시작 화면으로 잠깐 옮겨 쓴다(같은 지도 하나를 두 곳에서)
  function mapToGate(on) {
    const card = $('mapCard'), hold = $('gateMapHold'); if (!card || !hold) return;
    if (on) { if (card.parentNode !== hold) { if (!mapHome) { mapHome = document.createComment('map'); card.before(mapHome); } hold.appendChild(card); } SM.show(); }
    else if (mapHome && card.parentNode === hold) { mapHome.after(card); if (tab === 'site') SM.show(); }
  }
  function gateSiteSync() {
    const box = $('gateSiteRead'), btn = $('gateDesign'); if (!box || !btn) return;
    const L = S.law || {}, m = L.map, pc = m && m.parcel, Z = LD.ZONES.find((z) => z.id === L.zone), lu = m && m.lu, ed = L.edges && L.edges.list;
    const rows = [];
    if (pc) {
      rows.push(['대지', (pc.addr || '고른 필지') + ' · ' + int(pc.area) + '㎡' + (pc.jimok ? ' · 지목 ' + pc.jimok : '')]);
      rows.push(['용도지역', Z && (srcOf().zone || lu) ? Z.name + (L.zone2 ? ' 외' : '') : landBusy ? '읽는 중…' : Z ? Z.name + ' (확인 필요)' : '읽지 못함 — 대지 분석에서 고를 수 있습니다']);
      if (ed) { const n = Object.keys(ed).filter((k) => ed[k].t === 'road').length, ws = Object.keys(ed).filter((k) => ed[k].t === 'road' && +ed[k].w > 0).map((k) => +ed[k].w); rows.push(['접한 도로', n ? '도로에 접한 변 ' + n + '개' + (ws.length ? ' · 너비 ' + f1(Math.min.apply(null, ws)) + (Math.max.apply(null, ws) - Math.min.apply(null, ws) > 0.05 ? '~' + f1(Math.max.apply(null, ws)) : '') + ' m' : '') : '찾지 못함']); }
      else rows.push(['접한 도로', aroundBusy ? '읽는 중…' : '–']);
      if (lu && lu.use) { const fl = lu.use.filter((u) => u.k !== 3 && LU_FLAG.some((x) => x[0].test(u.n))).map((u) => u.n); rows.push(['지역·지구', fl.length ? fl.slice(0, 4).join(' · ') : '판정에 쓰는 지구 없음']); }
    } else rows.push(['대지', '아직 고르지 않음']);
    box.textContent = '';
    for (const r of rows) { const dt = document.createElement('dt'), dd = document.createElement('dd'); dt.textContent = r[0]; dd.textContent = r[1]; box.append(dt, dd); }
    const reading = !!pc && (landBusy || aroundBusy), ready = !!pc && !genBusy && !reading;
    btn.setAttribute('aria-disabled', String(!ready)); btn.setAttribute('data-cad', !pc ? '필지를 먼저 고르세요' : reading ? '대지 조건을 읽는 중입니다' : '이 대지와 용도로 설계안 만들기');
    gateSay('');
  }
  async function gateDesign() {
    if (genBusy || !GN) return;
    const pc = S.law && S.law.map && S.law.map.parcel; if (!pc) { gateSay('필지를 먼저 고르세요'); return; }
    if (landBusy || aroundBusy) { gateSay('대지 조건을 읽는 중입니다 — 잠시 뒤에 다시 눌러 주세요'); return; }
    S.use = $('gateUse').value || S.use;
    genBusy = true; $('gateGenErr').textContent = ''; gateSiteSync();
    let r = null;
    try { r = await GN.design(S, (i, n, t) => gateSay('설계안을 만드는 중 · ' + t + ' · ' + i + ' / ' + n)); } catch (e) { r = { ok: false, why: '설계안을 만들다가 멈췄습니다. ' + (e && e.message ? e.message : '') }; if (window.console) console.warn('gen', e); }
    genBusy = false;
    if (!r || !r.ok) { $('gateGenErr').textContent = (r && r.why) || '설계안을 만들지 못했습니다.'; gateSiteSync(); return; }
    gen = r; gen.cur = r.pick;
    useAlt(r.pick, true);
  }
  // 만든 안 가운데 하나를 계획안으로 쓴다
  function useAlt(key, fromGate) {
    const a = gen && gen.alts.find((x) => x.key === key); if (!a) return;
    gen.cur = key;
    S.law.map = Object.assign({}, S.law.map, { place: a.place, bx: 0, by: 0 });
    S.law.north = ''; delete manOf().north; S.law.park = ''; S.law.land = ''; S.law.stairs = '';
    dwg = null;
    setModel(a.model, { applyDefaults: true, keepPlace: true });
    save();
    const land = () => { gateShow(null); tabShown = ''; showTab('plan', true); $('panel').scrollTop = 0; if (V.ok()) V.fit(); };
    if (fromGate) curtainRun('01', '계획안', full(), land); else if (V.ok()) V.fit();
  }
  // 계획안 챕터 맨 앞: 만든 안들의 비교와 근거
  function renderGen() {
    const box = $('genOut'); if (!box) return;
    if (!model || !model.gen || !gen) { if (box.innerHTML) box.innerHTML = ''; return; }
    const B = gen.base, cur = gen.alts.find((x) => x.key === gen.cur) || gen.alts[0], pc = S.law.map && S.law.map.parcel;
    const eok = (v) => won(v);
    const card = (a) => { const k = a.kpi; return '<button type="button" class="gen-alt' + (a.key === gen.cur ? ' is-cur' : '') + '" data-gen-alt="' + esc(a.key) + '" aria-pressed="' + (a.key === gen.cur) + '"><small>' + esc(a.name) + (a.key === gen.pick ? ' <i>권함</i>' : '') + '</small><b>지상 ' + k.floors + '층' + (k.nb ? ' · 지하 ' + k.nb + '층' : '') + '</b><span>연면적 ' + int(k.gfa) + '㎡ · 용적률 ' + f1(k.far) + '%</span><span>공사비 ' + eok(k.cost) + ' · ' + int(k.costM2) + '만원/㎡</span><span>공기 ' + f1(k.months) + '개월 · 큰 위험 ' + k.riskHigh + '건</span></button>'; };
    const best = (f, lo) => { const v = gen.alts.map(f); return lo ? Math.min.apply(null, v) : Math.max.apply(null, v); };
    const cmp = [['지상 연면적', (k) => int(k.gfaA) + '㎡', (k) => k.gfaA, false], ['층수', (k) => '지상 ' + k.floors + (k.nb ? ' · 지하 ' + k.nb : ''), null], ['높이', (k) => f1(k.H) + ' m', null], ['건폐율 / 용적률', (k) => f1(k.bcr) + '% / ' + f1(k.far) + '%', null], ['공사비', (k) => eok(k.cost), null], ['㎡당 공사비', (k) => int(k.costM2) + '만원', (k) => k.costM2, true], ['공사 기간', (k) => f1(k.months) + '개월', (k) => k.months, true], ['큰 위험', (k) => k.riskHigh + '건', (k) => k.riskHigh, true], ['주차', (k) => int(k.cars) + '대(지상 ' + int(k.carsGround) + ' · 지하 ' + int(k.carsUnder) + ')', null], ['구조', (k) => esc((D.SYSTEMS.find((x) => x.id === k.sys) || {}).short || k.sys), null]];
    const tbl = '<div class="tblwrap"><table class="tbl tbl-kv gen-cmp"><thead><tr><th></th>' + gen.alts.map((a) => '<th class="num' + (a.key === gen.cur ? ' is-cur' : '') + '">' + esc(a.name) + '</th>').join('') + '</tr></thead><tbody>' +
      cmp.map((r) => { const bv = r[2] ? best((a) => r[2](a.kpi), r[3]) : null; return '<tr><th scope="row">' + r[0] + '</th>' + gen.alts.map((a) => '<td class="num' + (a.key === gen.cur ? ' is-cur' : '') + '">' + (r[2] && Math.abs(r[2](a.kpi) - bv) < 1e-6 && gen.alts.length > 1 ? '<b>' + r[1](a.kpi) + '</b>' : r[1](a.kpi)) + '</td>').join('') + '</tr>'; }).join('') + '</tbody></table></div>';
    const prog = '<div class="tblwrap"><table class="tbl tbl-kv"><thead><tr><th>층</th><th>용도</th><th class="num">바닥면적</th><th class="num">층고</th></tr></thead><tbody>' + cur.program.slice().reverse().map((q) => '<tr><th scope="row">' + esc(q.name) + '</th><td>' + esc(q.use) + '</td><td class="num">' + int(q.area) + '㎡</td><td class="num">' + f1(q.fh) + ' m</td></tr>').join('') + '</tbody></table></div>';
    const scan = '<div class="tblwrap"><table class="tbl tbl-kv"><thead><tr><th>견준 안</th><th class="num">지상 연면적</th><th class="num">㎡당 공사비</th><th class="num">공사 기간</th></tr></thead><tbody>' + B.scan.map((q) => '<tr><th scope="row">지상 ' + q.floors + '층' + (q.nb ? ' · 지하 ' + q.nb + '층' : '') + '</th><td class="num">' + int(q.gfa) + '㎡</td><td class="num">' + int(q.costM2) + '만원</td><td class="num">' + f1(q.months) + '개월</td></tr>').join('') + '</tbody></table></div>';
    box.innerHTML = '<h3 class="sec">설계 제안</h3><div class="card gen">' +
      '<p class="cap-lead">' + esc(pc && pc.addr ? pc.addr : '고른 대지') + '(' + int(B.area) + '㎡ · ' + esc(B.zone) + ' · 건폐율 ' + B.bcr + '% · 용적률 ' + B.far + '%)에 <b>' + esc(B.use.replace(/\s*\(.*\)/, '')) + '</b>을 시공이 쉬운 꼴로 잡은 안입니다. 안을 누르면 그 안으로 바뀝니다.</p>' +
      (B.permit && B.permit.status === 'bad' ? '<p class="note"><b>이 용도지역에서는 이 용도를 지을 수 없는 것으로 나옵니다</b> · ' + esc(B.permit.value || '') + '. 02 대지 분석의 용도지역 쪽을 확인하세요.</p>' : '') +
      '<div class="gen-alts">' + gen.alts.map(card).join('') + '</div>' + tbl +
      '<h4>' + esc(cur.name) + ' — 이렇게 잡았습니다</h4><ul class="gen-why">' + cur.why.map((t) => '<li>' + esc(t) + '</li>').join('') + '</ul>' +
      '<h4>층별 용도와 면적</h4>' + prog +
      '<details class="fold"><summary>견준 안, 권하는 기준, 가정</summary><div class="fold-body">' + scan +
      '<p class="cap">권하는 안은 지상 연면적(클수록), ㎡당 공사비(낮을수록), 공사 기간(짧을수록), 큰 위험의 수(적을수록)를 가장 좋은 안에 견준 비율로 바꿔 같은 무게로 더한 값이 가장 큰 안입니다. 무엇을 더 중요하게 볼지에 따라 다른 안이 맞을 수 있습니다.</p>' +
      '<p class="cap">가정: 층고 ' + f1(B.fh) + ' m와 기둥 간격 ' + f1(B.span) + ' m는 이 용도의 대표값입니다(간격은 자리에 맞춰 25% 안에서 조정). 평면은 네모, 건물은 필지의 주된 변에 나란히 놓습니다. 높이는 평면 짧은 변의 4배까지, 평면의 긴 변은 짧은 변의 6배까지만 잡았습니다(가늘고 높거나 얇고 긴 건물은 횡력과 코어 부담이 커서 뺐습니다). 주차는 ' + (B.per ? '시설면적 ' + B.per + '㎡당 1대' : B.home ? '세대당 1대' : '300㎡당 1대') + '로 세고, 조경을 뺀 남는 땅의 60%에 대당 25㎡로 먼저 놓은 뒤 모자라는 만큼 지하(대당 35㎡, 최대 4개 층)에 둡니다. 지하층은 지상 평면보다 사방 1 m 넓게 잡았습니다. 실 배치(평면)는 하지 않았습니다.</p>' +
      '<p class="cap">띄울 거리·일조·높이·건폐율·용적률은 02 대지 분석과 같은 계산으로 따졌습니다. 가로구역별 최고높이나 지구단위계획 지침처럼 값이 자료에 없는 제한은 반영되지 않았으니, 대지 분석의 "확인" 항목을 함께 보세요.</p></div></details>' +
      '<p class="gen-act"><button type="button" class="btn" data-gen-redo="1">용도를 바꿔 다시 만들기</button></p></div>';
  }

  function gateRun() {
    if (!model || model.sample || !facts) { gateSay('모델을 먼저 넣어 주세요'); return; }
    curtainRun('01', '계획안', full(), () => { gateShow(null); tabShown = ''; showTab('plan', true); $('panel').scrollTop = 0; if (V.ok()) V.fit(); });
  }
  // 명령줄: 할 말이 없으면 지금 할 수 있는 일을 적는다
  function gatePrompt() {
    const g = $('gate'); if (!g || g.hidden) return '';
    if (g.dataset.pg === 'intro') return '시작 · Enter';
    if (g.dataset.pg === 'site') { const pc = S.law && S.law.map && S.law.map.parcel; return genBusy ? '설계안을 만드는 중' : !pc ? '지도에서 필지 지정 — 주소로 찾아가 가운데 점을 맞추고 "이 필지를 대지로"' : '용도를 고르고 설계안 만들기 · Enter'; }
    const ok = !!(model && !model.sample && facts);
    return !ok ? '모델 파일 지정 — 고르기 또는 끌어다 놓기' : !dwg ? '도면 추가(선택) 또는 시뮬레이션 시작 · Enter' : '시뮬레이션 시작 · Enter';
  }
  function gateSay(text) { const el = $('gateStatus'); if (el) { const t = text || gatePrompt(); if (el.textContent !== t) el.textContent = t; } }
  // 읽는 동안 파일 칸에 해치가 아래에서부터 차오른다
  function gateProg(kind, p) {
    const el = $(kind === 'pdf' ? 'gatePdf' : 'gateModel'); if (!el) return;
    const fill = el.querySelector('.gx-fill'), st = $(kind === 'pdf' ? 'gatePdfSt' : 'gateModelSt');
    if (p == null) { el.classList.remove('is-busy'); el.style.removeProperty('--p'); if (fill) fill.removeAttribute('data-p'); gateBusyN = Math.max(0, gateBusyN - 1); if (CAD) CAD.busy(gateBusyN > 0); return; }
    if (!el.classList.contains('is-busy')) { el.classList.add('is-busy'); el.classList.remove('is-done'); gateBusyN++; if (CAD) CAD.busy(true); }
    const v = Math.max(0, Math.min(1, +p || 0)), pc = Math.round(v * 100) + '%';
    el.style.setProperty('--p', v.toFixed(3)); if (fill) fill.setAttribute('data-p', pc);
    if (st) st.textContent = '읽는 중 · ' + pc;
  }
  // 넣은 파일의 상태를 넣기 화면에 적는다
  function gateSync() {
    if (!$('gateRun')) return;
    const ok = !!(model && !model.sample && facts);
    const mNames = ok ? (modelParts.length ? modelParts.map((q) => q.name) : [model.name]) : [];
    const dNames = dwg ? Array.from(new Set(dwg.pages.map((p) => p.file))) : [];
    if (!$('gateModel').classList.contains('is-busy')) {
      $('gateModel').classList.toggle('is-done', ok);
      $('gateModelT').textContent = ok ? (mNames.length > 1 ? '모델 파일 ' + mNames.length + '개' : model.name) : '3DM · SKP · RVT · DWG · IFC';
      $('gateModelSt').textContent = ok ? '요소 ' + int(model.objects.length) + '개 · ' + $('tbSize').textContent + ' · ' + $('tbGfa').textContent : '파일 고르기 · 끌어다 놓기 · 여러 개';
      $('gateModel').setAttribute('data-cad', ok ? '모델 파일 더 넣기' : '모델 파일 고르기');
    }
    if (!$('gatePdf').classList.contains('is-busy')) {
      $('gatePdf').classList.toggle('is-done', !!dwg);
      $('gatePdfT').textContent = dwg ? '도면 ' + dwg.pages.length + '장' + (dNames.length > 1 ? ' · 파일 ' + dNames.length + '개' : '') : 'PDF · DWG 평면도';
      $('gatePdfSt').textContent = dwg ? '층 ' + dwg.sum.floors.length + '개 · 실 ' + dwg.sum.rooms + '개' : '파일 고르기 · 끌어다 놓기 · 여러 개';
      $('gatePdf').setAttribute('data-cad', dwg ? '도면 더 넣기' : '도면 파일 고르기');
    }
    // 넣은 파일 목록: 하나씩 뺄 수 있다
    const chip = (kind, lab, nm) => '<span class="gx-chip"><i>' + lab + '</i><b>' + esc(nm) + '</b><button type="button" data-rm="' + kind + '" data-name="' + esc(nm) + '" aria-label="' + esc(nm) + ' 빼기" data-cad="이 파일 빼기">×</button></span>';
    const box = $('gateFiles');
    if (box) { const html = mNames.map((n) => chip('model', '모델', n)).join('') + dNames.map((n) => chip('draw', '도면', n)).join(''); if (box.innerHTML !== html) box.innerHTML = html; box.hidden = !html; }
    [$('gateRun'), $('gateStep2')].forEach((b) => { if (!b) return; b.setAttribute('aria-disabled', ok ? 'false' : 'true'); b.setAttribute('data-cad', ok ? '검토 시작 · 01 계획안부터' : '모델을 먼저 넣어 주세요'); });
  }

  // 새 챕터의 내용이 위에서부터 차례로 떠오른다
  function enterTab(id) {
    const el = $('tab-' + id);
    if (!el || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
    Array.from(el.children).forEach((c, i) => c.style.setProperty('--i', Math.min(i, 14)));
    el.classList.remove('is-enter'); void el.offsetWidth; el.classList.add('is-enter');
    clearTimeout(enterTab.h); enterTab.h = setTimeout(() => el.classList.remove('is-enter'), 1900);
  }

  // ───────── 화면 다듬기: 챕터 머리, 판정 집계, 설명 접기 ─────────
  const CH = { plan: ['01', '계획안'], site: ['02', '대지 분석'], law: ['03', '법규'], structure: ['04', '구조'], build: ['05', '시공·공정'], cost: ['06', '공사비'], saving: ['07', '절감'], risk: ['08', '위험'] };
  // 긴 제목 → 열쇠말
  const SHORT = { '모델에서 읽은 값': '모델 값', '공사 기간은 이렇게 구성됩니다': '기간 구성', '달마다 일하지 못하는 날': '월별 비작업일', '단계별 공법 고르기': '공법', '이 금액이 어느 수준인지': '수준 비교', '직접비는 어디에 쓰이나': '직접비 구성', '직접비에서 총공사비까지': '총공사비 구성', '무엇이 공사비를 얼마나 흔드는가': '변동 요인', '모두 합쳤을 때의 분포': '합산 분포', '사유별 가능성과 생겼을 때의 평균 일수': '지연 사유', '공사비가 달라지는 폭': '공사비 변동', '공기가 늦어지는 사유': '공기 지연', '고른 공법이 위험에 준 영향': '공법의 영향', '지을 수 있는 최대 규모': '최대 규모', '건축선과 건축 가능 영역': '건축선 · 건축 가능 영역', '대지에 딸린 의무': '대지 의무', '법으로 정한 구조 절차와 기준': '구조 법규', '구조 형식별 경제 스팬과 이 계획안': '경제 스팬', '기준층 층고 구성': '층고 구성', '용도지역에서 지을 수 있는 용도인가': '허용 용도', '대지 안의 공지(경계에서 띄울 거리)': '대지 안의 공지', '일조 높이 제한(정북 방향)': '일조 높이 제한', '높이·층수·면적을 세는 방법': '산정 방법', '겹쳐 지정된 지역·지구': '지역·지구', '갖춰야 하는 소방시설': '소방시설', '장애인·노인·임산부 등 편의시설': '편의시설', '에너지 절약과 제로에너지건축물': '에너지', '허가 전에 거치는 심의와 평가': '심의·평가', '높은 층고의 거푸집·동바리': '거푸집·동바리', '긴 스팬·캔틸레버의 시공 방법': '긴 스팬·캔틸레버', '지하 굴착과 흙막이': '굴착·흙막이', '용도와 구조 형식의 궁합': '용도와 구조', '부재별 단면(대표 부재 밖)': '그 밖의 부재', '기둥의 수직 연속성(전이)': '기둥 연속성', '캔틸레버(내민 구조)': '캔틸레버', '횡력 저항(바람·지진)': '횡력 저항', '평면·입면의 정형성': '정형성', '층고 구성과 천장고': '층고·천장고', '층수·높이와 구조 형식': '층수·높이', '장애인 등 편의시설': '편의시설', '지역·지구 추가 규제': '지역·지구', '부재별 단면 계산표': '부재 계산', '하중과 단면력': '하중', '구조 관련 법규': '구조 법규', '피난·방화·승강기': '피난·방화', '대지 위치 지도': '위치', '대지 경계와 도로': '경계·도로', '용도지역과 규모': '용도지역', '건축선 · 건축 가능 영역': '건축선', '모델 · 도면 올리기': '올리기', '심의와 평가': '심의·평가' };
  const openRows = new Set(); // 펼쳐 둔 줄(다시 그려도 유지)
  let polishing = false, polishRaf = 0, panelObs = null;
  function foldNote(p, label) {
    if (!p || !p.parentNode || p.closest('details') || p.textContent.trim().length < 48) return;
    const d = document.createElement('details'); d.className = 'why';
    const s = document.createElement('summary'); s.textContent = label; d.appendChild(s);
    p.parentNode.insertBefore(d, p); d.appendChild(p);
  }
  function polish(id) {
    const t = $('tab-' + id);
    if (!t) return;
    t.querySelectorAll('h3, h4').forEach((h) => { const x = h.textContent.trim(); let s = SHORT[x]; if (!s) { const m = x.match(/^실적 수치가 있는 항목 (\d+)가지$/) || x.match(/^자료가 없어 등급으로만 본 항목 (\d+)가지$/); if (m) s = (x[0] === '실' ? '실적 기반 ' : '등급 평가 ') + m[1]; } if (s) h.textContent = s; });
    // 챕터 머리: 번호·이름, 판정 집계(재검토·확인·적합·안내)와 비율 막대, 요약 문장은 접어서
    let head = t.querySelector(':scope > .ch-head');
    if (!head) { head = document.createElement('header'); head.className = 'ch-head'; t.insertBefore(head, t.firstChild); }
    const n = { bad: 0, warn: 0, ok: 0, info: 0 };
    t.querySelectorAll('.chk-card').forEach((c) => { const p = c.querySelector('.chk-head .pill'); n[!p ? 'info' : p.classList.contains('is-bad') ? 'bad' : p.classList.contains('is-warn') ? 'warn' : p.classList.contains('is-ok') ? 'ok' : 'info']++; });
    const tot = n.bad + n.warn + n.ok + n.info, lead = t.querySelector('.lead'), lt = lead ? lead.innerHTML : '';
    const sig = id + '|' + n.bad + ',' + n.warn + ',' + n.ok + ',' + n.info + '|' + lt;
    if (head.dataset.sig !== sig) {
      const wasOpen = !!(head.querySelector('.ch-sum') && head.querySelector('.ch-sum').open);
      head.dataset.sig = sig;
      const cell = (k, label) => '<div class="is-' + k + (n[k] ? '' : ' is-zero') + '"><b>' + n[k] + '</b><span>' + label + '</span></div>';
      head.innerHTML = '<div class="ch-t"><span class="ch-no">' + CH[id][0] + '</span><h2>' + CH[id][1] + '</h2></div>' +
        (tot ? '<div class="ch-tally" role="img" aria-label="재검토 ' + n.bad + '건, 확인 ' + n.warn + '건, 적합 ' + n.ok + '건, 안내 ' + n.info + '건">' + cell('bad', '재검토') + cell('warn', '확인') + cell('ok', '적합') + cell('info', '안내') + '</div><div class="ch-bar" aria-hidden="true">' + ['bad', 'warn', 'ok', 'info'].filter((k) => n[k]).map((k) => '<i class="is-' + k + '" style="flex:' + n[k] + '"></i>').join('') + '</div>' : '') +
        (lt.trim() ? '<details class="ch-sum"' + (wasOpen ? ' open' : '') + '><summary>요약</summary><p>' + lt + '</p></details>' : '');
    }
    // 검토 항목은 한 줄로 접고, 누르면 이유·근거·계산이 펼쳐진다
    t.querySelectorAll('.chk-card').forEach((c) => {
      const hd = c.querySelector(':scope > .chk-head'); if (!hd) return;
      const h4 = hd.querySelector('h4'), key = id + '|' + (h4 ? h4.textContent : '');
      c.dataset.key = key;
      const open = openRows.has(key);
      c.classList.toggle('is-open', open);
      hd.setAttribute('role', 'button'); hd.tabIndex = 0; hd.setAttribute('aria-expanded', String(open));
    });
    t.querySelectorAll('.mth').forEach((c) => { const h5 = c.querySelector('h5'), key = id + '|m|' + (h5 ? h5.textContent : ''); c.dataset.key = key; c.classList.toggle('is-open', openRows.has(key)); });
    t.querySelectorAll('.sv').forEach((c) => { const h4 = c.querySelector('h4'), key = id + '|s|' + (h4 ? h4.textContent : ''); c.dataset.key = key; c.classList.toggle('is-open', openRows.has(key)); const hd = c.querySelector('.sv-head'); if (hd) { hd.setAttribute('role', 'button'); hd.tabIndex = 0; hd.setAttribute('aria-expanded', String(openRows.has(key))); } });
    // 설명 글은 접어 둔다
    t.querySelectorAll('.card > p.cap, .card > p.hint, :scope > p.hint, :scope > p.cap, .fold-body > p.cap, .form-note').forEach((p) => foldNote(p, '설명'));
    // 표 안의 풀이 글: 제목 옆 '설명'으로 켜고 끈다
    t.querySelectorAll('.card').forEach((c) => {
      const h = c.querySelector(':scope > h4');
      if (!h || h.querySelector('.sub-tg') || !c.querySelector('.tbl th .sub, .tbl td.wide .sub')) return;
      const b = document.createElement('button'); b.type = 'button'; b.className = 'sub-tg'; b.textContent = '설명 +'; b.setAttribute('aria-pressed', 'false');
      b.addEventListener('click', () => { const on = c.classList.toggle('show-sub'); b.textContent = on ? '설명 −' : '설명 +'; b.setAttribute('aria-pressed', String(on)); });
      h.appendChild(b);
    });
    // 다음 챕터로
    const i = TABS.indexOf(id), nx = TABS[(i + 1) % TABS.length];
    let next = t.querySelector(':scope > .ch-next');
    if (!next) { next = document.createElement('a'); next.className = 'ch-next'; next.href = '#' + nx; next.setAttribute('data-go', nx); next.innerHTML = '<small>' + (i === TABS.length - 1 ? '처음으로' : '다음') + '</small><b>' + CH[nx][0] + ' ' + CH[nx][1] + ' <i>→</i></b>'; }
    if (t.lastElementChild !== next) t.appendChild(next);
  }
  // ───────── 챕터 안을 한 쪽씩: 구획마다 한 쪽, '확인 · 다음'으로 넘긴다 ─────────
  const pgCur = {}, pgDone = {}, pgPages = {}; // 챕터별 지금 쪽 제목, 확인한 쪽 제목들, 쪽 목록
  const titleOf = (h) => (h ? (h.firstChild && h.firstChild.nodeType === 3 ? h.firstChild.textContent : h.textContent).trim() : '');
  function pageScan(t) {
    const pages = []; let cur = null, inSec = false;
    const holders = new Set();
    // 구획 제목이나 카드를 품은 묶음 상자는 풀어서 그 안의 것을 하나씩 본다
    t.querySelectorAll('h3.sec, .card, .sv, .checks, .drop').forEach((h) => { if (h.parentNode.closest('details, .card, .chk-card, .wz, .checks, .sv')) return; let p = h.parentNode; while (p && p !== t) { holders.add(p); p = p.parentNode; } });
    const start = (title) => { cur = { title: SHORT[title] || title || '검토 항목', els: [] }; pages.push(cur); };
    const walk = (node) => {
      for (const el of Array.from(node.children)) {
        const c = el.classList;
        if (c.contains('ch-head') || c.contains('pg-rail') || c.contains('pg-prog') || c.contains('pg-nav') || c.contains('ch-next') || c.contains('tiles') || c.contains('lead')) continue;
        if (holders.has(el) || (el.matches('.checks') && el.querySelector(':scope > .sv'))) { walk(el); continue; }
        if (el.matches('h3.sec')) { start(titleOf(el)); inSec = true; cur.els.push(el); continue; }
        if (!inSec && el.matches('.card, .sv, .checks, .drop')) { start(el.matches('.checks') ? '검토 항목' : titleOf(el.querySelector('h4, h2'))); cur.els.push(el); continue; }
        if (!cur) start('개요');
        cur.els.push(el);
      }
    };
    walk(t);
    // 내용이 없는 쪽은 다음 쪽에 붙인다
    const has = (el) => el.textContent.trim() !== '' || !!el.querySelector('svg, canvas, img, input, select');
    for (let i = 0; i < pages.length; i++) { if (pages[i].els.some(has)) continue; const to = pages[i + 1] || pages[i - 1]; if (!to) break; to.els = pages[i + 1] ? pages[i].els.concat(to.els) : to.els.concat(pages[i].els); pages.splice(i, 1); i--; }
    // 같은 제목이 겹치면 번호를 붙인다
    const seen = {}; for (const p of pages) { seen[p.title] = (seen[p.title] || 0) + 1; if (seen[p.title] > 1) p.title += ' ' + seen[p.title]; }
    for (const p of pages) { p.n = { bad: 0, warn: 0, ok: 0 }; for (const el of p.els) { const cs = el.matches('.chk-card') ? [el] : Array.from(el.querySelectorAll('.chk-card')); for (const cc of cs) { const pl = cc.querySelector('.chk-head .pill'); if (pl) { if (pl.classList.contains('is-bad')) p.n.bad++; else if (pl.classList.contains('is-warn')) p.n.warn++; else if (pl.classList.contains('is-ok')) p.n.ok++; } } } }
    return pages;
  }
  function pager(id, t) {
    let rail = t.querySelector(':scope > .pg-rail'), prog = t.querySelector(':scope > .pg-prog'), nav = t.querySelector(':scope > .pg-nav');
    const pages = id === 'build' ? [] : pageScan(t);
    pgPages[id] = pages;
    if (pages.length < 2) { if (rail) rail.remove(); if (prog) prog.remove(); if (nav) nav.remove(); t.classList.remove('is-paged'); t.querySelectorAll('.pg-off').forEach((el) => el.classList.remove('pg-off')); return; }
    t.classList.add('is-paged');
    if (!rail) { rail = document.createElement('nav'); rail.className = 'pg-rail wz-rail'; rail.setAttribute('aria-label', '이 챕터에서 차례로 볼 것'); prog = document.createElement('div'); prog.className = 'pg-prog wz-prog'; prog.setAttribute('aria-hidden', 'true'); prog.innerHTML = '<i></i>'; nav = document.createElement('div'); nav.className = 'pg-nav wz-nav'; }
    // 자리: 머리(와 큰 숫자 줄) 바로 아래에 차례, 맨 아래에 이전·다음
    let anchor = t.querySelector(':scope > .ch-head'); const tl = anchor && anchor.nextElementSibling; if (tl && tl.classList.contains('tiles')) anchor = tl; else { const l2 = tl && tl.classList.contains('lead') ? tl.nextElementSibling : null; if (l2 && l2.classList.contains('tiles')) anchor = l2; }
    if (anchor && anchor.nextElementSibling !== rail) anchor.after(rail);
    if (rail.nextElementSibling !== prog) rail.after(prog);
    const next = t.querySelector(':scope > .ch-next');
    if (next ? next.previousElementSibling !== nav : t.lastElementChild !== nav) { if (next) t.insertBefore(nav, next); else t.appendChild(nav); }
    let k = pages.findIndex((p) => p.title === pgCur[id]); if (k < 0) k = 0;
    pgCur[id] = pages[k].title;
    const done = pgDone[id] || (pgDone[id] = new Set());
    // 비어 있을 때 한 쪽의 내용으로 잡혀 숨겨졌던 상자가 나중에 채워지면 그 안의 것이 쪽으로 나뉜다. 그 상자에 남은 숨김 표시를 걷어 내지 않으면 안의 쪽이 모두 비어 보인다
    const inPage = new Set(); for (const p of pages) for (const el of p.els) inPage.add(el);
    t.querySelectorAll('.pg-off').forEach((el) => { if (!inPage.has(el)) el.classList.remove('pg-off'); });
    pages.forEach((p, i) => p.els.forEach((el) => el.classList.toggle('pg-off', i !== k)));
    const no = (n) => String(n + 1).padStart(2, '0'), N = pages.length;
    const stat = (p) => (p.n.bad ? '재검토 ' + p.n.bad : p.n.warn ? '확인 ' + p.n.warn : p.n.ok ? '적합 ' + p.n.ok : '');
    const sig = k + '|' + pages.map((p) => p.title + ':' + p.n.bad + ',' + p.n.warn + ',' + p.n.ok + (done.has(p.title) ? 'd' : '')).join('|');
    if (rail.dataset.sig !== sig) {
      rail.dataset.sig = sig;
      rail.innerHTML = pages.map((p, i) => '<button type="button" data-pg-go="' + i + '" class="' + (i === k ? 'is-cur ' : '') + (done.has(p.title) ? 'is-done ' : '') + (p.n.bad || p.n.warn ? 'is-alt' : '') + '"' + (i === k ? ' aria-current="step"' : '') + '><small>' + no(i) + '</small><b>' + esc(p.title) + '</b>' + (stat(p) ? '<em>' + stat(p) + '</em>' : '') + '</button>').join('');
      prog.firstChild.style.width = ((k + 1) / N * 100).toFixed(1) + '%';
      const ti = TABS.indexOf(id), nx = TABS[(ti + 1) % TABS.length];
      nav.innerHTML = '<button type="button" class="btn" data-pg-go="' + (k - 1) + '"' + (k === 0 ? ' disabled' : '') + '>← 이전</button><span class="pg-count">' + no(k) + ' / ' + no(N - 1) + '</span>' +
        '<button type="button" class="btn btn-primary" data-pg-next="1">확인 · ' + esc(k + 1 < N ? '다음 ' + pages[k + 1].title : ti === TABS.length - 1 ? '보고서 만들기' : '다음 ' + CH[nx][0] + ' ' + CH[nx][1]) + ' →</button>';
      const cur = rail.querySelector('.is-cur'); if (cur && rail.scrollWidth > rail.clientWidth) rail.scrollLeft = Math.max(0, cur.offsetLeft - 60);
    }
  }
  function pgGo(id, n, confirm) {
    const pages = pgPages[id] || [], t = $('tab-' + id);
    if (!pages.length || !t) return;
    const k = Math.max(0, pages.findIndex((p) => p.title === pgCur[id]));
    if (confirm) (pgDone[id] || (pgDone[id] = new Set())).add(pages[k].title);
    if (n >= pages.length) { polishAll(); if (TABS.indexOf(id) === TABS.length - 1) openReport(); else showTab(TABS[TABS.indexOf(id) + 1]); return; }
    const to = Math.max(0, n);
    pgCur[id] = pages[to].title;
    polishAll();
    // 새 쪽의 내용이 옆에서 밀려 들어온다
    if (!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) {
      const els = (pgPages[id][to] || { els: [] }).els;
      els.forEach((el, i) => { el.style.setProperty('--i', Math.min(i, 10)); el.classList.remove('pg-in', 'pg-back'); void el.offsetWidth; el.classList.add(to >= k ? 'pg-in' : 'pg-back'); });
      setTimeout(() => els.forEach((el) => el.classList.remove('pg-in', 'pg-back')), 1500);
    }
    const pn = $('panel'), rail = t.querySelector(':scope > .pg-rail');
    if (pn && rail) { const r = rail.getBoundingClientRect(), pr = pn.getBoundingClientRect(); if (r.top < pr.top + 40 || r.top > pr.bottom - 200) pn.scrollTop += r.top - pr.top - 56; }
    if (id === 'site') SM.show();
  }
  // ───────── 보고서: 모든 챕터의 결과와 공정 장면을 한 묶음으로. 인쇄(PDF)하거나 HTML 파일로 저장 ─────────
  let buildParts = null;
  // 복제한 내용을 보고서용으로 정리: 단추·차례·접힌 설명을 걷어 내고, 입력 칸은 값 글자로, 확인·재검토 항목은 이유와 고치는 방법까지 펼친다
  function rpClean(c, src) {
    if (src) {
      const so = Array.from(src.querySelectorAll('input, select, textarea')), co = Array.from(c.querySelectorAll('input, select, textarea'));
      co.forEach((el, i) => { const o = so[i]; if (!o) { el.remove(); return; } const s = document.createElement('span'); s.className = 'rp-val'; s.textContent = o.type === 'checkbox' || o.type === 'radio' ? (o.checked ? '✓' : '–') : o.tagName === 'SELECT' ? (o.selectedOptions[0] ? o.selectedOptions[0].textContent : '–') : (o.value || o.placeholder || '–'); el.replaceWith(s); });
    }
    c.querySelectorAll('.dwg-th').forEach((b) => { const f = document.createElement('figure'); f.className = 'dwg-th'; f.innerHTML = b.innerHTML; b.replaceWith(f); });
    c.querySelectorAll('.pg-rail, .pg-prog, .pg-nav, .ch-next, .drop, button, .map-search, .map-results, .map-tools, .map-leaf, .map-view, .map-layers, .map-msg, details.why, details.fold, details.calc, .dwg-ai, .card > p.cap, .hint, .lead, .wz-rail, .wz-prog, .wz-nav').forEach((el) => el.remove());
    // 요소 분류(도면층 표)는 보고서에 싣지 않는다
    c.querySelectorAll('h3.sec').forEach((h) => { if (h.textContent.trim() !== '요소 분류') return; let n = h.nextElementSibling; while (n && !n.matches('h3.sec')) { const x = n.nextElementSibling; n.remove(); n = x; } h.remove(); });
    c.querySelectorAll('.pg-off').forEach((el) => el.classList.remove('pg-off'));
    c.querySelectorAll('.pg-in, .pg-back').forEach((el) => el.classList.remove('pg-in', 'pg-back'));
    c.querySelectorAll('.chk-card').forEach((el) => { const p = el.querySelector('.chk-head .pill'); el.classList.toggle('is-open', !!p && (p.classList.contains('is-bad') || p.classList.contains('is-warn'))); });
    c.querySelectorAll('.sv').forEach((el) => el.classList.add('is-open'));
    const sum = c.querySelector('.ch-sum'); if (sum) { const p = sum.querySelector('p'), d = document.createElement('p'); d.className = 'rp-sum'; d.innerHTML = p ? p.innerHTML : ''; sum.replaceWith(d); }
    c.querySelectorAll('h3, h4').forEach((h) => { const s = SHORT[h.textContent.trim()]; if (s) h.textContent = s; });
    c.querySelectorAll('[id]').forEach((el) => { if (!el.closest('svg')) el.removeAttribute('id'); });
    c.querySelectorAll('[tabindex]').forEach((el) => el.removeAttribute('tabindex'));
    c.querySelectorAll('[role="button"], [role="radio"]').forEach((el) => el.removeAttribute('role'));
    c.querySelectorAll('a[data-go]').forEach((el) => { const s = document.createElement('span'); s.textContent = el.textContent; el.replaceWith(s); });
    return c;
  }
  function reportHTML() {
    const sc = res.sc, now = new Date(), d2 = (n) => String(n).padStart(2, '0'), no = (n) => d2(n + 1);
    const dateS = now.getFullYear() + '.' + d2(now.getMonth() + 1) + '.' + d2(now.getDate());
    const tx = (id) => esc(($(id).textContent || '').trim());
    // 확인한 쪽 수
    let total = 0, done = 0;
    for (const id of TABS) { if (id === 'build') { const ss = wzSteps(); total += ss.length; done += ss.filter((s) => mDone.has(s.id)).length; } else { const pg = pgPages[id] || []; total += pg.length; done += pg.filter((p) => pgDone[id] && pgDone[id].has(p.title)).length; } }
    const vds = Array.from(document.querySelectorAll('#verdicts .vd')).map((v) => '<div class="' + esc(v.className) + '"><small>' + esc(v.querySelector('small').textContent) + '</small><b>' + esc(v.querySelector('b').textContent) + '</b><span>' + esc(v.querySelector('span').textContent) + '</span></div>').join('');
    const can3d = V.ok() && facts.mode !== 'mass' && SIM;
    const hero = V.ok() ? V.snap(null, 'bldg', sc, facts, res) : '';
    const cover = '<section class="rp-page rp-cover"><div class="rp-cv-l"><p class="rp-k">PLAN CHECK · 건축계획안 시공 검토</p><h1>' + tx('tbProject') + '</h1>' +
      '<dl class="rp-facts"><div><dt>용도</dt><dd>' + tx('tbUse') + '</dd></div><div><dt>구조</dt><dd>' + tx('tbSys') + '</dd></div><div><dt>규모</dt><dd>' + tx('tbSize') + '</dd></div><div><dt>연면적</dt><dd>' + tx('tbGfa') + '</dd></div><div><dt>공사 기간</dt><dd>' + f1(sc.months) + '개월 · ' + sc.start.y + '.' + d2(sc.start.m) + ' → ' + sc.end.y + '.' + d2(sc.end.m) + '</dd></div><div><dt>모델</dt><dd>' + tx('tbFile') + '</dd></div></dl>' +
      '<p class="rp-date">' + dateS + ' · 확인한 쪽 ' + done + ' / ' + total + (done < total ? ' · 아직 확인하지 않은 쪽 ' + (total - done) : ' · 모두 확인') + '</p><p class="rp-date">공개 자료와 경험식에 기반한 개략 검토입니다. 구조 계산, 견적, 인허가 검토를 대신하지 않습니다.</p></div>' +
      '<div class="rp-cv-r">' + (hero ? '<img src="' + hero + '" alt="완성 모습">' : '') + '</div><div class="rp-vd">' + vds + '</div></section>';
    // 공정 장면
    let scenes = '';
    if (can3d) {
      const plan = res.d.plan || {}, ph = SIM.phases(sc);
      scenes = '<section class="rp-page"><header class="ch-head"><div class="ch-t"><span class="ch-no">05</span><h2>공정 장면</h2></div></header><div class="rp-scenes">' + ph.map((p, i) => {
        const img = V.snap(p.start + (p.end - p.start) * 0.72, p.view, sc, facts, res), ms = (PH_STAGES[p.key] || []).map((k) => (plan[k] && plan[k].opt ? plan[k].opt.n : '')).filter(Boolean);
        return '<figure>' + (img ? '<img src="' + img + '" alt="' + esc(p.name) + ' 장면">' : '') + '<figcaption><small>' + no(i) + '</small><b>' + esc(p.name) + '</b><span>' + C.dateAt(sc, p.start) + ' → ' + C.dateAt(sc, Math.max(p.start, p.end - 1)) + ' · ' + Math.round(p.end - p.start) + '일</span>' + (ms.length ? '<em>' + esc(ms.join(' · ')) + '</em>' : '') + '</figcaption></figure>';
      }).join('') + '</div></section>';
    }
    // 챕터
    const chapter = (id) => {
      const box = document.createElement('div'); box.className = 'rp-ch';
      if (id === 'build') {
        const L = wzList(), tiles = $('tab-build').querySelector('.tiles');
        box.innerHTML = '<header class="ch-head"><div class="ch-t"><span class="ch-no">' + CH[id][0] + '</span><h2>' + CH[id][1] + '</h2></div></header>' + (tiles ? tiles.outerHTML : '') +
          '<div class="rp-body"><h3 class="sec">고른 공법</h3><div class="wz-sum">' + L.map((it, n) => '<div class="wz-sumrow"><span>' + no(n) + '</span><b>' + esc(it.stage.name) + '</b><em>' + esc(it.opt.n) + '</em><i class="pill ' + (it.auto ? 'is-ok">권장' : 'is-warn">변경') + '</i></div>').join('') + '</div>' +
          (buildParts ? '<h3 class="sec">기간 구성</h3>' + buildParts(0) + '<h3 class="sec">월별 비작업일</h3>' + buildParts(1) + '<h3 class="sec">공정표</h3>' + buildParts(2) + '<h3 class="sec">시공성 검토</h3>' + buildParts(3) : '') + '</div>';
        rpClean(box, null);
      } else {
        const src = $('tab-' + id), c = rpClean(src.cloneNode(true), src), body = document.createElement('div'); body.className = 'rp-body';
        Array.from(c.children).forEach((el) => { if (el.classList.contains('ch-head') || el.classList.contains('tiles')) box.appendChild(el); else body.appendChild(el); });
        box.appendChild(body);
      }
      return '<section class="rp-page">' + box.outerHTML + '</section>';
    };
    return cover + scenes + TABS.map(chapter).join('');
  }
  function openReport() {
    if (!res) return;
    stopPlay();
    const box = $('report');
    box.innerHTML = '<div class="rp-tools"><b>검토 보고서</b><span class="cap" id="rpNote"></span><button type="button" class="btn btn-primary" data-rp="print">인쇄 · PDF로 저장</button><button type="button" class="btn" data-rp="html">HTML 파일로 저장</button><button type="button" class="btn btn-ghost" data-rp="close">닫기</button></div><div id="rpBody">' + reportHTML() + '</div>';
    document.body.classList.add('is-report');
    box.scrollTop = 0;
    const f = box.querySelector('[data-rp="print"]'); if (f) f.focus();
  }
  function closeReport() { document.body.classList.remove('is-report'); $('report').innerHTML = ''; }
  async function saveReportHTML() {
    const note = $('rpNote'), body = $('rpBody');
    if (!body) return;
    try {
      const hrefs = Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map((l) => l.getAttribute('href') || '').filter((h) => /^css\//.test(h));
      const css = await Promise.all((hrefs.length ? hrefs : ['css/app.css', 'css/mono.css']).map((u) => fetch(u).then((r) => (r.ok ? r.text() : ''))));
      const tok = document.querySelector('head style') ? document.querySelector('head style').textContent : '';
      const name = ($('tbProject').textContent || '').replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim() || 'plan-check';
      const html = '<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>' + esc(name) + ' 검토 보고서</title>' +
        '<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/pretendard@1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css"><style>' + tok.replace(/<\/style/gi, '') + css.join('\n').replace(/<\/style/gi, '') + 'html,body{height:auto!important;overflow:auto!important}body.is-report #report{position:static;overflow:visible}</style></head><body class="is-report"><div id="report">' + body.innerHTML + '</div></body></html>';
      const file = name + ' 검토 보고서.html';
      const dl = window.claude && window.claude.use ? await window.claude.use('downloads') : null;
      if (dl) await dl.save({ filename: file, data: html });
      else { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([html], { type: 'text/html' })); a.download = file; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000); }
      if (note) note.textContent = '저장했습니다';
    } catch (e) { if (note) note.textContent = e && e.code === 'declined' ? '저장을 취소했습니다' : '저장하지 못했습니다'; }
  }
  function polishAll() {
    if (polishing) return;
    polishing = true;
    try { for (const id of TABS) { polish(id); pager(id, $('tab-' + id)); } } catch (e) { if (window.console) console.warn('polish', e); }
    if (panelObs) panelObs.takeRecords();
    polishing = false;
  }
  function watchPanel() {
    const p = $('panel');
    if (!p || !window.MutationObserver) return;
    panelObs = new MutationObserver(() => { if (polishing) return; cancelAnimationFrame(polishRaf); polishRaf = requestAnimationFrame(polishAll); });
    panelObs.observe(p, { childList: true, subtree: true });
    const toggle = (el) => {
      const c = el.closest('.chk-card, .mth, .sv'); if (!c || !c.dataset.key) return;
      const open = !c.classList.contains('is-open');
      if (open) openRows.add(c.dataset.key); else openRows.delete(c.dataset.key);
      c.classList.toggle('is-open', open);
      const hd = c.querySelector(':scope > .chk-head, :scope > .sv-head'); if (hd) hd.setAttribute('aria-expanded', String(open));
    };
    p.addEventListener('click', (e) => { const g = e.target.closest && e.target.closest('[data-pg-go],[data-pg-next]'); if (g) { const tb = g.closest('.tab'), id = tb ? tb.id.replace('tab-', '') : ''; if (id) { const pages = pgPages[id] || [], k = Math.max(0, pages.findIndex((x) => x.title === pgCur[id])); if (g.hasAttribute('data-pg-next')) pgGo(id, k + 1, true); else pgGo(id, +g.getAttribute('data-pg-go'), false); } return; } });
    p.addEventListener('click', (e) => { const hd = e.target.closest && e.target.closest('.chk-head, .mth-head, .sv-head'); if (hd && !e.target.closest('a, button, input, select, label')) toggle(hd); });
    p.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.classList && (e.target.classList.contains('chk-head') || e.target.classList.contains('sv-head'))) { e.preventDefault(); toggle(e.target); } });
    polishAll();
  }
  // 화면 밝기: 고르지 않으면 기기 설정을 따른다
  function initTheme() {
    let saved = null; try { saved = localStorage.getItem('plancheck.theme.v1'); } catch (e) { saved = null; }
    const apply = (v) => {
      if (v === 'light' || v === 'dark') document.documentElement.setAttribute('data-theme', v); else document.documentElement.removeAttribute('data-theme');
      const eff = v === 'light' || v === 'dark' ? v : (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
      document.querySelectorAll('[data-theme-set]').forEach((b) => b.setAttribute('aria-pressed', String(b.getAttribute('data-theme-set') === eff)));
    };
    apply(saved);
    document.querySelectorAll('[data-theme-set]').forEach((b) => b.addEventListener('click', () => { const v = b.getAttribute('data-theme-set'); try { localStorage.setItem('plancheck.theme.v1', v); } catch (e) { /* 저장 못 해도 화면은 바뀐다 */ } apply(v); if (res) renderAll(); }));
  }

  // ───────── 공정 재생 ─────────
  function updateTimeline() {
    if (!res) return;
    const sc = res.sc;
    const t = time == null ? sc.total : time;
    const r = $('tlRange');
    r.max = Math.round(sc.total); r.value = Math.round(t);
    if (time == null) { $('tlDate').textContent = C.dateAt(sc, sc.total - 1) + ' 준공'; $('tlTask').textContent = '전체 완성 상태'; }
    else {
      const act = sc.tasks.filter((k) => t >= k.start && t < k.end).map((k) => k.name);
      $('tlDate').textContent = C.dateAt(sc, t) + ' · ' + Math.floor(t / A.DAY + 1) + '개월째';
      $('tlTask').textContent = act.length ? act.join(' · ') : '준비';
    }
    const now = $('ganttNow'), svg = $('ganttSvg');
    if (now && svg) {
      if (time == null) now.setAttribute('visibility', 'hidden');
      else { const x0 = +svg.dataset.x0, x1 = +svg.dataset.x1; const x = x0 + (x1 - x0) * t / sc.total; now.setAttribute('x1', x); now.setAttribute('x2', x); now.setAttribute('visibility', 'visible'); }
    }
    $('tlPlay').textContent = playing ? '❚❚ 멈춤' : '▶ 공정 재생';
    markPhases();
  }
  function setTime(t) {
    time = t;
    if (V.ok() && res) V.setTime(time, res.sc, facts, res);
    updateTimeline();
  }
  function stopPlay() { playing = false; cancelAnimationFrame(playRaf); }

  // ───────── 공정 단계를 고르면 그 단계가 3D로 재생된다 ─────────
  const SIM = window.BimSim;
  // 단계마다 화면에 함께 적을 공법
  const PH_STAGES = { prep: ['geo', 'survey'], wall: ['wall'], earth: ['support'], found: ['found'], frame: ['form', 'crane', 'winter'], env: ['env'], fin: ['fin'] };
  function phaseList() { return res && SIM ? SIM.phases(res.sc) : []; }
  function renderPhases() {
    const bar = $('simBar'), box = $('simPhases');
    if (!bar) return;
    const list = phaseList();
    bar.hidden = !list.length || !V.ok() || (facts && facts.mode === 'mass');
    if (bar.hidden) return;
    if (phaseKey && !list.some((p) => p.key === phaseKey)) phaseKey = null;
    box.innerHTML = list.map((p, i) => '<button type="button" data-phase="' + p.key + '"><i>' + String(i + 1).padStart(2, '0') + '</i>' + esc(p.name) + '</button>').join('') +
      '<button type="button" data-phase="" class="is-all">완성</button>';
    markPhases();
  }
  function markPhases() {
    const box = $('simPhases');
    if (!box || !res) return;
    const list = phaseList(), t = time == null ? Infinity : time;
    box.querySelectorAll('button').forEach((b) => {
      const k = b.getAttribute('data-phase'), p = list.find((x) => x.key === k);
      b.setAttribute('aria-pressed', String(k ? phaseKey === k : time == null));
      b.classList.toggle('is-done', !!p && t >= p.end - 0.5);
      b.classList.toggle('is-on', !!p && t >= p.start && t < p.end - 0.5);
    });
    const p = phaseKey && list.find((x) => x.key === phaseKey), note = $('simNote');
    if (!p) { note.textContent = time == null ? '단계를 누르면 그 공정이 재생됩니다' : ''; return; }
    const plan = res.d.plan || {}, ms = (PH_STAGES[p.key] || []).map((id) => plan[id] && plan[id].opt ? plan[id].opt.n : '').filter(Boolean);
    note.textContent = p.name + ' · ' + C.dateAt(res.sc, p.start) + ' → ' + C.dateAt(res.sc, Math.max(p.start, p.end - 1)) + ' · ' + Math.round(p.end - p.start) + '일' + (ms.length ? ' · ' + ms.join(' · ') : '');
  }
  // a일부터 b일까지를 천천히 재생하고 b에서 멈춘다. 장비는 멈춘 뒤에도 계속 움직인다
  function playRange(a, b, key, view) {
    if (!res) return;
    stopPlay();
    phaseKey = key || null;
    if (V.ok() && view) V.focusPhase(view);
    playing = true;
    const dur = Math.max(7000, Math.min(14000, 6000 + (b - a) * 25));
    let t0 = null;
    const step = (ts) => {
      if (!playing) return;
      if (t0 == null) t0 = ts;
      const k = Math.min(1, (ts - t0) / dur);
      if (k >= 1) { playing = false; setTime(Math.max(a, b - 0.6)); return; }
      setTime(a + (b - a) * k);
      playRaf = requestAnimationFrame(step);
    };
    setTime(a);
    playRaf = requestAnimationFrame(step);
  }
  function playPhase(key) {
    const p = phaseList().find((x) => x.key === key);
    if (!p) { stopPlay(); phaseKey = null; setTime(null); if (V.ok()) V.fit(); return; }
    if (phaseKey === key && playing) { stopPlay(); updateTimeline(); return; }
    playRange(p.start, p.end, p.key, p.view);
  }
  function playStage(stageId) {
    const w = res && SIM ? SIM.stageWindow(res.sc, stageId) : null;
    if (w) playRange(w.start, w.end, w.key, w.view);
  }

  function play() {
    if (!res) return;
    if (playing) { stopPlay(); updateTimeline(); return; }
    phaseKey = null;
    playing = true;
    const total = res.sc.total, dur = 16000;
    let t0 = null;
    const from = time == null || time >= total - 1 ? 0 : time;
    const step = (ts) => {
      if (!playing) return;
      if (t0 == null) t0 = ts;
      const t = from + (ts - t0) / dur * total;
      if (t >= total) { playing = false; setTime(null); return; }
      setTime(t);
      playRaf = requestAnimationFrame(step);
    };
    playRaf = requestAnimationFrame(step);
  }

  // ───────── 파일 열기 ─────────
  // 모델 파일 여러 개: 하나씩 읽어 두었다가(modelParts) 같은 원점 기준으로 합쳐 하나의 모델로 쓴다
  let modelParts = [];
  const isCad = (f) => /\.(dwg|dxf)$/i.test(f.name), isPdf = (f) => /\.pdf$/i.test(f.name);
  function showLoadError(e, what) {
    if (e && e.guide) $('loadError').innerHTML = '<div class="alert"><b>.' + esc(e.ext) + ' 파일은 아직 바로 읽지 못합니다.</b> ' + esc(e.guide.app) + ' 파일은 아래처럼 해 주세요.<ol>' + e.guide.steps.map((q) => '<li>' + esc(q) + '</li>').join('') + '</ol></div>';
    else $('loadError').innerHTML = '<div class="alert"><b>' + esc(what || '파일을 읽지 못했습니다.') + '</b> ' + esc((e && e.message) || '알 수 없는 오류') + '</div>';
    $('gateError').innerHTML = $('loadError').innerHTML;
  }
  function applyModelParts() {
    const m = L.mergeModels(modelParts.map((q) => q.m));
    if (!m) { model = null; facts = null; res = null; gateSync(); return; }
    setModel(m);
    dwgToModel();
    showTab('plan');
    if (dwg) recompute('view', true);
  }
  // files를 모델로 읽는다. 돌려주는 값: 입체가 없어 도면으로 넘길 캐드 파일들
  async function openModels(files) {
    const msg = $('vpMsg'), toDraw = [];
    if (!files.length) return toDraw;
    msg.hidden = false; msg.textContent = '모델을 읽는 중…';
    $('loadError').innerHTML = ''; $('gateError').innerHTML = '';
    let got = 0;
    for (let i = 0; i < files.length; i++) {
      const file = files[i], sizeTxt = file.size >= 1e6 ? ' (' + Math.round(file.size / 1e6) + ' MB)' : '', nth = files.length > 1 ? ' [' + (i + 1) + '/' + files.length + ']' : '';
      try {
        gateProg('model', i / files.length); gateSay(file.name + sizeTxt + nth + ' · 모델을 읽는 중…');
        const m = await L.load(file, (p, text) => { msg.textContent = (text || '읽는 중') + ' · ' + Math.round(p * 100) + '%'; gateProg('model', (i + p) / files.length); gateSay(file.name + sizeTxt + nth + ' · ' + msg.textContent); });
        modelParts = modelParts.filter((q) => q.name !== file.name).concat([{ name: file.name, m }]);
        got++;
      } catch (e) {
        if (e && e.flat2d && isCad(file)) { toDraw.push(file); continue; } // 입체가 없는 캐드 파일은 도면으로 읽는다
        showLoadError(e, file.name + ' 파일을 읽지 못했습니다.');
      }
    }
    msg.hidden = true;
    gateProg('model', null);
    if (got) applyModelParts();
    else if (!toDraw.length) { showTab('plan'); $('loadError').scrollIntoView({ block: 'nearest' }); }
    gateSync(); gateSay('');
    return toDraw;
  }

  // 여러 파일을 한꺼번에 받는다. PDF는 도면, 3DM·SKP·RVT·IFC는 모델.
  // 캐드 파일(DWG·DXF)은 어디에 넣었는지로 정한다: 도면 칸이면 도면, 모델 칸이면 모델(입체가 없으면 도면).
  // 칸을 정하지 않고 놓았을 때는 다른 모델 파일이 함께 있거나 이미 모델이 있으면 도면, 아니면 모델로 먼저 읽어 본다.
  async function openFiles(list, hint) {
    const files = Array.from(list || []);
    if (!files.length) return;
    const g = $('gate'); if (g && !g.hidden && g.dataset.pg === 'intro') gateShow('load');
    const cad = files.filter(isCad), rest = files.filter((f) => !isCad(f));
    let models = rest.filter((f) => !isPdf(f)), draws = rest.filter(isPdf);
    if (hint === 'draw') { draws = draws.concat(cad); if (models.length) { $('gateError').innerHTML = '<div class="alert"><b>도면 칸에는 PDF와 캐드 도면(DWG·DXF)을 넣습니다.</b> ' + esc(models.map((f) => f.name).join(', ')) + ' 파일은 모델 칸에 넣어 주세요.</div>'; models = []; } }
    else if (hint === 'model') models = models.concat(cad);
    else if (models.length || (model && !model.sample)) draws = draws.concat(cad);
    else models = models.concat(cad);
    const flat = await openModels(models);
    draws = draws.concat(flat);
    if (draws.length) await openDrawings(draws, flat.length ? flat.map((f) => f.name) : null);
  }
  function removeModelPart(name) { modelParts = modelParts.filter((q) => q.name !== name); applyModelParts(); gateSync(); gateSay(''); }
  function removeDrawing(name) {
    if (!dwg) return;
    const pages = dwg.pages.filter((p) => p.file !== name);
    dwg = pages.length ? Object.assign({}, dwg, { pages, sum: PDF.combine(pages) }) : null;
    dwgToModel(); if (model) recompute('view', true); else renderDwg();
    gateSync(); gateSay('');
  }

  // ───────── 도면(PDF) ─────────
  const PDF = window.BimPdf;
  // 읽은 도면을 모델에 붙인다: 층 레벨은 모델 계산(층 나누기)에, 용도는 검토 조건에
  function dwgToModel() {
    if (!model) return;
    const ok = dwg && dwg.on && dwg.sum.dwg.levels.length >= 2;
    model.dwg = ok ? Object.assign({}, dwg.sum.dwg, { off: dwg.off }) : null;
    if (dwg && dwg.useOn && dwg.sum.use && !model.sample && S.use !== dwg.sum.use && D.USES.some((u) => u.id === dwg.sum.use)) { dwg.prevUse = S.use; S.use = dwg.sum.use; syncForms(); save(); }
  }
  async function openDrawings(files, fromModel) {
    const msg = $('vpMsg');
    if (!PDF || !files.length) return;
    msg.hidden = false; msg.textContent = '도면을 읽는 중…';
    const pdfs = files.filter(isPdf), cads = files.filter(isCad), w1 = pdfs.length / files.length;
    try {
      $('gateError').innerHTML = ''; gateProg('pdf', 0); gateSay('도면을 읽는 중…');
      const say = (p, name) => { msg.textContent = '도면을 읽는 중 · ' + name + ' · ' + Math.round(p * 100) + '%'; gateProg('pdf', p); gateSay(msg.textContent); };
      let got = [], notes = [];
      if (pdfs.length) { const r = await PDF.read(pdfs, (p, name) => say(p * w1, name)); got = got.concat(r.pages); }
      if (cads.length) {
        if (!window.BimDwgPlan) throw new Error('캐드 도면 읽기 모듈이 없습니다.');
        const r = await window.BimDwgPlan.read(cads, (f) => L.cadDb(f), (p, name) => say(w1 + p * (1 - w1), name));
        got = got.concat(r.pages.filter((p) => p.floor || p.n >= 5)); notes = r.notes;
        for (const f of cads) if (!r.pages.some((p) => p.file === f.name) && !notes.some((q) => q.indexOf(f.name) === 0)) notes.push(f.name + ': 평면도로 읽을 내용을 찾지 못했습니다');
      }
      const old = dwg && dwg.pages ? dwg.pages.filter((p) => !files.some((f) => f.name === p.file)) : [];
      const pages = old.concat(got);
      if (pages.length) dwg = { pages, sum: PDF.combine(pages), on: dwg ? dwg.on : true, off: dwg ? dwg.off : null, useOn: dwg ? dwg.useOn : true, prevUse: dwg ? dwg.prevUse : null, ai: null, err: '' };
      msg.hidden = true;
      dwgToModel();
      if (model) { showTab('plan'); recompute('view', true); const el = $('dwgBox'); if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' }); }
      const info = (fromModel && fromModel.length ? [fromModel.join(', ') + ': 입체 형상이 없어 도면으로 읽었습니다'] : []).concat(notes);
      if (info.length) $('gateError').innerHTML = '<div class="alert">' + info.map(esc).join('<br>') + '</div>';
      gateProg('pdf', null); gateSync(); gateSay('');
    } catch (e) {
      msg.hidden = true;
      showLoadError(e, '도면을 읽지 못했습니다.');
      gateProg('pdf', null); gateSync(); gateSay('');
    }
  }
  const zs = (z) => (z == null ? '—' : (z > 0 ? '+' : z < 0 ? '−' : '±') + Math.abs(z).toFixed(2));
  function renderDwg() {
    const box = $('dwgBox');
    if (!box) return;
    if (!dwg) { box.innerHTML = ''; return; }
    const sm = dwg.sum, lv = facts && facts.lv ? facts.lv.dwg : null, applied = !!(facts && facts.lv && facts.lv.src === 'dwg');
    const rowOf = (name) => (lv && lv.rows ? lv.rows.find((r) => r.name === name) : null);
    const chips = [['층', sm.floors.length + '개'], ['실', sm.rooms + '개'], sm.grid ? ['기준선', sm.grid.module + ' m' + (sm.grid.nx ? ' · ' + sm.grid.nx + '×' + sm.grid.ny : '')] : null, sm.scale ? ['축척', '1:' + sm.scale] : null, sm.lift ? ['승강기', sm.lift + '대'] : null, sm.stair ? ['계단 표기', '있음'] : null, sm.shafts.length ? ['설비 샤프트', sm.shafts.join('·')] : null].filter(Boolean);
    const thumbs = dwg.pages.map((p, i) => '<button type="button" class="dwg-th" data-dwg-img="' + i + '" title="' + esc(p.file) + '">' + (p.img ? '<img src="' + p.img + '" alt="' + esc((p.floor ? p.floor.name : '') + ' 평면도') + '">' : '<span class="dwg-noimg">미리보기 없음</span>') + '<b>' + esc(p.floor ? p.floor.name : '층 모름') + '</b></button>').join('');
    const rows = sm.floors.map((p) => {
      const r = rowOf(p.floor.name), fl = facts && applied ? facts.floors.find((x) => x.name === p.floor.name) : null, ai = dwg.ai && dwg.ai.floors ? dwg.ai.floors[p.floor.key] : null;
      const kinds = {}; p.rooms.forEach((q) => { kinds[q.kind] = (kinds[q.kind] || 0) + 1; });
      return '<tr><th scope="row">' + esc(p.floor.name) + '</th><td class="num">' + zs(p.z) + '</td><td class="num">' + (r ? (r.y - facts.gl >= 0 ? '+' : '−') + Math.abs(r.y - facts.gl).toFixed(2) + (r.snapped ? '' : ' <span class="tag">판 없음</span>') : '—') + '</td><td class="num">' + (fl ? fl.h.toFixed(2) : '—') + '</td>' +
        '<td>' + p.rooms.map((q) => '<span class="dwg-room k-' + q.kind + '" title="' + esc(PDF.KIND_NAME[q.kind] || '') + '">' + esc(q.name) + (ai && ai.area && ai.area[q.no] ? ' <i>약 ' + Math.round(ai.area[q.no]) + '㎡</i>' : '') + '</span>').join('') + '</td></tr>';
    }).join('');
    const useName = (id) => { const u = D.USES.find((x) => x.id === id); return u ? u.name : id; };
    let apply = '';
    if (model && model.sample) apply = '<p class="cap">지금은 예시 계획안이 열려 있어 적용하지 않았습니다. 이 도면의 모델 파일을 올리면 층과 용도에 적용합니다.</p>';
    else {
      const st = !dwg.on ? '쓰지 않음' : applied ? '적용됨 · 도면 레벨 ' + lv.total + '개 중 ' + lv.hit + '개가 모델 슬래브와 일치' : lv && lv.failed ? '모델의 슬래브 높이와 맞지 않아 쓰지 않았습니다' : sm.dwg.levels.length < 2 ? '층 레벨을 2개 이상 읽지 못했습니다' : '모델이 층을 나눌 수 없는 형태입니다';
      apply = '<div class="dwg-apply"><label class="chk"><input type="checkbox" data-dwg="on"' + (dwg.on ? ' checked' : '') + '> 층 나누기에 도면 레벨 쓰기</label><span class="cap">' + esc(st) + '</span>' +
        '<label class="dwg-off">도면 ±0의 모델 높이 <input type="number" step="0.01" data-dwg="off" value="' + (dwg.off != null ? dwg.off : '') + '" placeholder="' + (lv && isFinite(lv.off) ? lv.off.toFixed(2) + ' (자동)' : '자동') + '"> m</label></div>' +
        (sm.use ? '<div class="dwg-apply"><label class="chk"><input type="checkbox" data-dwg="use"' + (dwg.useOn ? ' checked' : '') + '> 용도에 적용: ' + esc(useName(sm.use)) + '</label><span class="cap">실 이름 ' + sm.rooms + '개 가운데 ' + sm.useN + '개가 이 용도에 해당' + (dwg.prevUse ? ' · 이전 ' + esc(useName(dwg.prevUse)) : '') + '</span></div>' : '');
    }
    const ai = dwg.ai, canAi = !!(window.claude && window.claude.use);
    box.innerHTML = '<section class="card dwg"><div class="dwg-h"><h4>도면에서 읽은 것</h4><span class="cap">' + dwg.pages.length + '장' + (sm.unread ? ' · 층을 모르는 장 ' + sm.unread : '') + '</span><button type="button" class="btn btn-ghost" data-dwg-act="clear">도면 지우기</button></div>' +
      '<ul class="dwg-chips">' + chips.map((c) => '<li><span>' + esc(c[0]) + '</span><b>' + esc(c[1]) + '</b></li>').join('') + '</ul>' +
      '<div class="dwg-ths">' + thumbs + '</div>' +
      (rows ? '<div style="overflow:auto"><table class="tbl dwg-tbl"><thead><tr><th>층</th><th class="num">도면 레벨</th><th class="num">모델에서</th><th class="num">층 높이</th><th>실</th></tr></thead><tbody>' + rows + '</tbody></table></div>' : '<p class="cap">층 이름이 적힌 평면도를 찾지 못했습니다. 제목(예: 2층 평면도, 2nd Floor Plan)이나 파일 이름에 층이 있어야 합니다.</p>') +
      apply +
      (sm.mep.length ? '<p class="cap"><b>기계·전기 실</b> ' + esc(sm.mep.join(', ')) + '</p>' : '') +
      (canAi ? '<div class="dwg-ai"><button type="button" class="btn" data-dwg-act="ai"' + (dwg.aiBusy ? ' disabled' : '') + '>' + (dwg.aiBusy ? 'Claude가 읽는 중…' : ai ? 'Claude에게 다시 읽히기' : 'Claude에게 도면 읽히기') + '</button><span class="cap">도면 그림을 Claude에게 보내 실 면적과 용도를 어림합니다. 어림값이며 계산에는 쓰지 않습니다.</span></div>' : '') +
      (ai ? '<div class="dwg-airesult"><b>Claude가 본 것</b>' + (ai.use ? '<p>' + esc(ai.use) + '</p>' : '') + (ai.remarks && ai.remarks.length ? '<ul>' + ai.remarks.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul>' : '') + '</div>' : '') +
      (dwg.err ? '<p class="mth-bad">' + esc(dwg.err) + '</p>' : '') +
      '<details class="fold"><summary>어떻게 읽나요</summary><p class="cap">PDF 안의 글자와 그 위치만 읽습니다. 제목에서 층을, +5100 같은 표기에서 레벨을, X0·X1… 기호와 사이 치수에서 기준선 간격과 축척을, "1. 전시실" 같은 줄에서 실 이름을 찾습니다. 선으로 그린 벽·기둥은 해석하지 않고, 스캔한 그림 PDF는 읽지 못합니다. 층의 대표 레벨은 그 장에 가장 자주 적힌 값입니다. 도면 ±0과 모델 높이의 차이는 레벨 표기들이 모델의 슬래브 높이와 가장 많이 겹치는 값으로 맞추며, 위 칸에 직접 넣을 수 있습니다. 옥상 레벨 위로 올라온 부분은 지붕이 덮인 면적이 건축면적의 1/8 이하이면 옥탑으로 봅니다.</p></details></section>';
  }
  // Claude에게 도면 그림을 보내 실 면적·용도를 어림하게 한다(Claude 화면에서만 됨). 답은 글자로만 쓴다
  async function askClaudeDwg() {
    if (!dwg || dwg.aiBusy || !(window.claude && window.claude.use)) return;
    dwg.aiBusy = true; dwg.err = ''; renderDwg();
    try {
      const sample = await window.claude.use('sample');
      if (!sample) throw new Error('이 화면에서는 Claude를 부를 수 없습니다.');
      const lim = sample.limits ? await sample.limits() : null;
      const pgs = dwg.sum.floors.filter((p) => p.blob).slice(0, 6);
      const images = lim && lim.images ? pgs.map((p) => p.blob) : [];
      const desc = pgs.map((p, i) => (images.length ? '그림 ' + (i + 1) + ': ' : '') + p.floor.key + ' (' + p.file + '), 레벨 표기 ' + p.levels.map((q) => q.z).join(', ') + ' m, 실 목록 ' + p.rooms.map((q) => q.no + '. ' + q.name).join(' / ')).join('\n');
      const g = dwg.sum.grid;
      const prompt = '건축 평면도 ' + pgs.length + '장을 읽어 주세요.' + (images.length ? ' 그림은 아래 순서대로 붙였습니다.' : ' 그림은 보낼 수 없어 글자만 드립니다.') + '\n' + desc + '\n' +
        (g ? '기준선 한 칸은 ' + g.module + ' m' + (dwg.sum.scale ? ', 축척은 1:' + dwg.sum.scale : '') + '입니다. 실 면적은 기준선 칸 수로 어림하세요.\n' : '') +
        '아래 JSON만 답하세요. 모르는 값은 null.\n{"use":"건물 용도를 한 문장으로","floors":[{"floor":"B1|1F|2F|…|RF","rooms":[{"no":1,"area_m2":120}]}],"remarks":["시공·구조·법규에서 눈여겨볼 점을 짧게, 최대 5개"]}';
      const v = await sample.json(prompt, images.length ? { images } : {});
      const ai = { use: '', remarks: [], floors: {} };
      if (v && typeof v === 'object') {
        if (typeof v.use === 'string') ai.use = v.use.slice(0, 200);
        if (Array.isArray(v.remarks)) ai.remarks = v.remarks.filter((x) => typeof x === 'string').slice(0, 5).map((x) => x.slice(0, 240));
        if (Array.isArray(v.floors)) for (const fl of v.floors) { if (!fl || typeof fl.floor !== 'string' || !Array.isArray(fl.rooms)) continue; const area = {}; for (const r of fl.rooms) { if (r && isFinite(r.no) && isFinite(r.area_m2) && r.area_m2 > 0 && r.area_m2 < 1e5) area[+r.no] = +r.area_m2; } ai.floors[fl.floor.trim().toUpperCase()] = { area }; }
      }
      dwg.ai = ai;
    } catch (e) {
      dwg.err = 'Claude가 읽지 못했습니다: ' + ((e && e.message) || '알 수 없는 오류');
    }
    dwg.aiBusy = false; renderDwg();
  }

  // ───────── 이벤트 ─────────
  function debounce(fn, ms) { let h; return function () { clearTimeout(h); h = setTimeout(fn, ms); }; }
  function bind() {
    const pick = () => $('fileInput').click();
    $('btnOpen').addEventListener('click', pick);
    $('btnOpen2').addEventListener('click', pick);
    $('fileInput').addEventListener('change', (e) => { const fs = Array.from(e.target.files || []); e.target.value = ''; openFiles(fs); });
    $('dwgBox').addEventListener('change', (e) => {
      const k = e.target.getAttribute && e.target.getAttribute('data-dwg');
      if (!k || !dwg) return;
      if (k === 'on') dwg.on = e.target.checked;
      else if (k === 'off') dwg.off = e.target.value === '' || !isFinite(+e.target.value) ? null : +e.target.value;
      else if (k === 'use') { dwg.useOn = e.target.checked; if (!dwg.useOn && dwg.prevUse && model && !model.sample) { S.use = dwg.prevUse; dwg.prevUse = null; syncForms(); save(); } }
      dwgToModel(); recompute('view', true);
    });
    $('dwgBox').addEventListener('click', (e) => {
      const t = e.target.closest && e.target.closest('[data-dwg-img],[data-dwg-act]');
      if (!t || !dwg) return;
      if (t.hasAttribute('data-dwg-img')) { const p = dwg.pages[+t.getAttribute('data-dwg-img')], dl = $('dwgView'); if (p && p.img && dl && dl.showModal) { $('dwgViewImg').src = p.img; $('dwgViewCap').textContent = (p.floor ? p.floor.name + ' · ' : '') + p.file; dl.showModal(); } return; }
      const act = t.getAttribute('data-dwg-act');
      if (act === 'clear') { if (dwg.prevUse && model && !model.sample) { S.use = dwg.prevUse; syncForms(); save(); } dwg = null; dwgToModel(); recompute('view', true); }
      else if (act === 'ai') askClaudeDwg();
    });
    $('btnFit').addEventListener('click', () => V.fit());
    // 끌어다 놓기
    let depth = 0;
    const drop = $('vpDrop');
    const hasFiles = (e) => !!(e.dataTransfer && Array.from(e.dataTransfer.types || []).indexOf('Files') >= 0);
    const gateDrag = (v) => { const g = $('gate'); if (!g) return; const was = g.classList.contains('is-drag'); g.classList.toggle('is-drag', !!v && !g.hidden); if (!!v !== was && !g.hidden) gateSay(v ? '여기에 놓으면 읽습니다 — 모델 3DM · SKP · RVT · DWG · IFC, 도면 PDF' : ''); };
    window.addEventListener('dragenter', (e) => { if (hasFiles(e)) { depth++; drop.hidden = false; gateDrag(true); e.preventDefault(); } });
    window.addEventListener('dragover', (e) => { if (!drop.hidden || hasFiles(e)) { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; } });
    window.addEventListener('dragleave', (e) => { depth = Math.max(0, depth - 1); if (!depth || !e.relatedTarget) { depth = 0; drop.hidden = true; gateDrag(false); } });
    window.addEventListener('drop', (e) => { depth = 0; drop.hidden = true; gateDrag(false); if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) { e.preventDefault(); const t = e.target && e.target.closest ? e.target.closest('#gateModel, #gatePdf') : null; openFiles(e.dataTransfer.files, t ? (t.id === 'gatePdf' ? 'draw' : 'model') : null); } });

    $('condForm').addEventListener('submit', (e) => e.preventDefault());
    $('rateForm').addEventListener('submit', (e) => e.preventDefault());
    $('condForm').addEventListener('change', (e) => {
      const id = e.target.id.replace('f-', '');
      if (e.target.type === 'checkbox') S[id] = e.target.checked;
      else if (id === 'start') { if (/^\d{4}-\d{2}$/.test(e.target.value)) S.start = e.target.value; }
      else S[id] = e.target.value;
      save();
      recompute(id === 'use' ? 'view' : 'none');
    });
    $('tab-build').addEventListener('change', (e) => {
      const st = e.target.getAttribute && e.target.getAttribute('data-mstage');
      if (!st || !res) return;
      const it = res.d.plan[st];
      S.methods[st] = it && e.target.value === it.rec.id ? 'auto' : e.target.value;
      save(); recompute('none');
      const el = $('m-' + st); if (el) el.focus();
      playStage(st); // 고른 공법으로 그 단계를 바로 재생
    });
    $('tab-build').addEventListener('click', (e) => {
      const c = e.target.closest && e.target.closest('[data-mplay],[data-wz-go],[data-wz-next],[data-wz-opt]');
      if (!c || !res) return;
      if (c.hasAttribute('data-mplay')) { playStage(c.getAttribute('data-mplay')); return; }
      if (c.hasAttribute('data-wz-go')) { wzGo(+c.getAttribute('data-wz-go'), false); return; }
      if (c.hasAttribute('data-wz-next')) { wzGo(wzIndex() + 1, true); return; }
      wzPick(c.getAttribute('data-wz-opt'));
    });
    $('tab-build').addEventListener('keydown', (e) => {
      const c = e.target.closest && e.target.closest('[data-wz-opt]');
      if (!c || !res) return;
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); wzPick(c.getAttribute('data-wz-opt')); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const all = Array.from(c.parentNode.querySelectorAll('[data-wz-opt]')), n = all.indexOf(c) + (e.key === 'ArrowDown' ? 1 : -1); if (all[n]) all[n].focus(); }
    });
    // 공법을 고르면 기간·공사비를 다시 계산하고 그 공법으로 그 공정을 다시 재생한다
    function wzPick(id) {
      const L = wzList(), it = L[wzIndex()];
      if (!it || !id || !it.opts.some((o) => o.id === id)) return;
      const st = it.stage.id;
      if (it.id !== id) { S.methods[st] = id === it.rec.id ? 'auto' : id; save(); recompute('none'); }
      const el = document.querySelector('#tab-build [data-wz-opt="' + id + '"]'); if (el) el.focus({ preventScroll: true });
      playStage(st);
    }
    $('simPhases').addEventListener('click', (e) => {
      const b = e.target.closest && e.target.closest('[data-phase]');
      if (b) playPhase(b.getAttribute('data-phase'));
    });
    $('tab-build').addEventListener('click', (e) => { if (e.target.id === 'mReset') { S.methods = {}; mDone.clear(); save(); recompute('none'); } });
    const onLaw = debounce(() => {
      const ord0 = S.law.ord;
      document.querySelectorAll('[data-law]').forEach((el) => { S.law[el.dataset.law] = el.type === 'checkbox' ? el.checked : el.value; });
      if (S.law.ord !== ord0) S.law.ordAuto = false;
      S.law.demo = false;
      lawVis(); save(); recompute('none');
    }, 250);
    // 지도에서 주소를 고르면 그 지역의 조례를 건폐율·용적률 기준으로 맞춘다. 사용자가 기준을 직접 고른 뒤에는 건드리지 않는다
    let ordSeen = '';
    const autoOrd = (v) => {
      const k = v ? (v.name || '') + '|' + (v.addr || '') : '';
      if (!OD || !k || k === ordSeen) return; ordSeen = k;
      if (!(S.law.ord === 'law' || !S.law.ord || S.law.ordAuto || S.law.demo)) return;
      const R = OD.find((v.addr || '') + ' ' + (v.name || '')); if (!R) return;
      const val = R.key === '서울특별시/_본청' ? 'seoul' : 'o:' + R.key; if (S.law.ord === val) return;
      S.law.ord = val; S.law.ordAuto = true; syncLaw(); recompute('none');
    };
    // 브이월드에서 대지 위치의 용도지역·지구·구역을 읽어 대지 조건에 채운다(홈페이지에서만). 값(높이·건폐율 등)은 자료에 없어 채우지 않는다
    const ZFLAG = [['dzFire', '방화지구'], ['dzAlt', '고도지구'], ['dzView', '경관지구'], ['dzPrevent', '방재지구'], ['dzProtect', '보호지구'], ['dzRestrict', '특정용도제한지구'], ['dzGb', '개발제한구역']];
    let zBusy = false;
    const zoneApply = (r) => {
      const box = $('zoneRead'); box.hidden = false;
      if (!r) { box.textContent = '먼저 주소를 찾아 대지 위치를 정하세요.'; return; }
      const got = [], need = [];
      const zn = r.zones.map((u) => u.replace(/\s+/g, '')), Z = LD.ZONES.find((z) => zn.some((u) => u.indexOf(z.name) === 0));
      if (Z) { S.law.zone = Z.id; got.push('용도지역 ' + r.zones[zn.findIndex((u) => u.indexOf(Z.name) === 0)]); if (r.zones.length > 1) need.push('이 점에 용도지역이 ' + r.zones.join(', ') + '(으)로 겹쳐 나왔으니 대지가 어느 쪽인지 확인하세요'); }
      else if (r.ok.zone) need.push(r.zones.length ? '용도지역 "' + r.zones.join(', ') + '"을 이 도구의 21개 용도지역에 맞추지 못했습니다' : '이 점에는 용도지역 자료가 없습니다');
      for (const [k, nm] of ZFLAG) { if (!r.ok[k]) continue; S.law[k] = !!r.flags[k]; if (r.flags[k]) got.push(nm); }
      if (r.ok.dup) { S.law.dup = !!r.flags.dup; if (r.flags.dup) got.push('지구단위계획구역' + (r.names.dup ? '(' + r.names.dup + ')' : '')); }
      if (r.ok.dzEdu) { S.law.dzEdu = r.flags.dzEdu || ''; if (r.flags.dzEdu) got.push('교육환경 ' + (r.flags.dzEdu === 'abs' ? '절대' : '상대') + '보호구역' + (r.names.dzEdu ? '(' + r.names.dzEdu + ')' : '')); }
      if (OD && (S.law.ord === 'law' || !S.law.ord || S.law.ordAuto || S.law.demo) && r.sido) { const R = OD.find(r.sido + ' ' + r.sigg.replace(/(시|군)(.+구)$/, '$1 $2')); if (R) { S.law.ord = R.key === '서울특별시/_본청' ? 'seoul' : 'o:' + R.key; S.law.ordAuto = true; got.push(R.n + ' 조례'); } }
      if (r.flags.dzAlt) need.push('고도지구 최고높이');
      if (r.flags.dup) need.push('지구단위계획의 건폐율·용적률·높이');
      S.law.demo = false; syncLaw(); recompute('none');
      box.textContent = (got.length ? '브이월드 자료(국토교통부 제공)에서 읽어 대지 조건에 채웠습니다: ' + got.join(' · ') + '.' : '브이월드 자료에서 이 위치에 걸린 용도지역·지구를 찾지 못했습니다.') +
        (need.length ? ' 직접 확인할 것: ' + need.join(', ') + '.' : '') + ' 가로구역별 최고높이, 역사문화환경 보존지역, 비행안전구역은 이 자료에 없어 따로 확인해 넣어야 합니다. 대지 위치 표시의 한 점으로 읽은 결과입니다.' +
        (r.fail ? ' (' + r.fail + '개 항목은 응답을 받지 못해 건드리지 않았습니다.)' : '');
    };
    const zoneRead = async () => {
      if (zBusy || !SM.canRead || !SM.canRead()) { if (!zBusy && SM.canRead) zoneApply(null); return; }
      zBusy = true; const box = $('zoneRead'); box.hidden = false; box.textContent = '브이월드에서 이 위치의 용도지역·지구를 읽는 중입니다…';
      try { zoneApply(await SM.readZones()); } catch (e) { box.textContent = '브이월드에서 읽지 못했습니다. 잠시 뒤 다시 눌러 주세요.'; }
      zBusy = false;
    };
    if (window.BIM_CONFIG && window.BIM_CONFIG.map === 'vworld' && window.BIM_CONFIG.vworldKey) { $('zoneReadBox').hidden = false; $('zoneReadBtn').addEventListener('click', zoneRead); }
    // 필지를 고르면: 필지 번호로 토지이용계획·토지특성·소유구분을, 필지 도형으로 용도지역의 몫을 읽어 대지 조건에 채운다. 못 읽으면 한 점으로 읽는 예전 방법으로
    const landRead = async (p) => {
      if (landBusy) return; landBusy = true;
      const box = $('zoneRead'); box.hidden = false; box.textContent = '필지 번호로 토지이용계획과 토지 특성을 읽는 중입니다…';
      let info = null, parts = null;
      try { [info, parts] = await Promise.all([SM.readLand(p.pnu), SM.zoneParts(p).catch(() => null)]); } catch (e) { info = null; }
      landBusy = false;
      if (!info || !info.use) { box.textContent = ''; box.hidden = true; zoneRead(); return; }
      if (!landApply(info, parts, p)) return;
      const lu = S.law.map.lu, inn = lu.use.filter((u) => u.k !== 3);
      box.textContent = '필지 번호로 토지이용계획(국토교통부, 브이월드 제공)을 읽어 대지 조건에 채웠습니다: 지정 ' + inn.length + '건' + (lu.ch ? ' · 토지특성 ' + [lu.ch.hg, lu.ch.frm, lu.ch.road].filter(Boolean).join('·') : '') + (lu.own && lu.own.kinds.length ? ' · 소유 ' + lu.own.kinds.join('·') : '') + '. 읽은 지정은 "지역·지구" 쪽에 모두 적었습니다.' + (lu.fail ? ' (' + lu.fail + '개 자료는 응답을 받지 못했습니다.)' : '');
      autoOrd(S.law.map); syncLaw(); save(); recompute('none'); gateSiteSync();
    };
    SM.init({ get: () => S.law.map, set: (v) => { S.law.map = v; autoOrd(v); save(); }, picked: zoneRead, land: landRead,
      // 지도에서 필지를 고르면 그 경계와 면적을 대지로 쓴다(풀면 모델에서 읽기로 돌아간다)
      parcel: (p) => { aroundBusy = !!p; aroundNote = null; if (S.law.map) { delete S.law.map.around; delete S.law.map.lu; } for (const k of ['zone', 'zone2', 'zone2Area', 'dup', 'dzFire', 'dzAlt', 'dzView', 'dzPrevent', 'dzProtect', 'dzRestrict', 'dzGb', 'dzHeritage', 'dzAir', 'dzStreet', 'dzEdu', 'northRes', 'pub']) delete srcOf()[k]; if (!p) S.law.dzStreet = false; S.law.siteMode = p ? 'map' : 'auto'; if (p) S.law.siteArea = String(Math.round(p.area)); S.law.demo = false; S.law.edges = null; syncForms(); syncLaw(); save(); recompute('none'); gateSiteSync(); },
      // 필지 둘레에서 읽은 도로·인접 대지·공지를 변마다 적어 넣는다(변 번호는 필지 꼭짓점 순서 그대로)
      around: (p, list) => {
        aroundBusy = false;
        const pc = S.law.map && S.law.map.parcel, ring = pc && pc.ring; if (!ring || pc.pnu !== p.pnu) return;
        if (!list) { aroundNote = { failed: true }; renderMapAuto(); gateSiteSync(); return; }
        let a2 = 0; for (let i = 0; i < ring.length; i++) { const u = ring[i], v = ring[(i + 1) % ring.length]; a2 += u[0] * v[1] - v[0] * u[1]; }
        const out = {}; let unsure = 0, roads = 0, open = 0; const jm = {};
        Object.keys(list).forEach((k) => { const q = list[k]; out[k] = { t: q.t, w: q.w || '' }; if (q.unsure) unsure++; if (q.t === 'road') roads++; if (q.t === 'open') { open++; if (q.jimok) jm[q.jimok] = 1; } });
        S.law.edges = { sig: ring.length + '|' + Math.round(Math.abs(a2) / 2) + '|map', list: out };
        aroundNote = { unsure, roads, open, jimok: Object.keys(jm).join('·').slice(0, 20) };
        S.law.map.around = aroundNote; // 다시 열어도 무엇을 읽어 채웠는지 알 수 있게
        save(); recompute('none'); gateSiteSync();
        // 정북 쪽 인접 대지의 용도지역(일조 높이 제한을 적용할지 가르는 값)
        SM.northZone(p, list).then((nz) => {
          const pc2 = S.law.map && S.law.map.parcel; if (!nz || !pc2 || pc2.pnu !== p.pnu) return;
          const res2 = nz.names.some((u) => /전용주거지역|일반주거지역/.test(u));
          const txt = nz.none ? '북쪽을 보는 변이 모두 공지에 접함' : nz.names.length ? '지도 · 정북 쪽' + (nz.road ? ' 도로 건너' : ' 인접 대지') + '의 용도지역 ' + nz.names.join('·') : '정북 쪽의 용도지역을 읽지 못함 · 확인';
          if (setAuto('northRes', nz.none ? true : nz.names.length ? res2 : !!S.law.northRes, txt)) { syncLaw(); save(); recompute('none'); } else { save(); autoTags(); }
        }).catch(() => {});
      },
      moved: () => { save(); recompute('none'); } });
    const markMan = (e) => { const k = e.target && e.target.dataset && e.target.dataset.law; if (!k) return; manOf()[k] = true; delete srcOf()[k]; };
    document.addEventListener('click', (e) => {
      const b = e.target.closest && e.target.closest('[data-auto-reset]'); if (!b) return;
      e.preventDefault(); const k = b.getAttribute('data-auto-reset'); delete manOf()[k];
      if (['north', 'sbRoad', 'sbLot', 'hStreet', 'gNorth', 'gRoad', 'gAvg', 'stairs', 'units', 'bRoom', 'park', 'land', 'zone2Area'].indexOf(k) >= 0) S.law[k] = '';
      const m = S.law.map; if (m && m.lu && m.parcel) landApply({ pnu: m.parcel.pnu, use: m.lu.use, ch: m.lu.ch, own: m.lu.own, fail: m.lu.fail }, m.lu.parts, m.parcel);
      syncLaw(); save(); recompute('none');
    });
    for (const id of ['lawForm', 'siteForm']) {
      $(id).addEventListener('input', markMan, true);
      $(id).addEventListener('change', markMan, true);
      $(id).addEventListener('input', onLaw);
      $(id).addEventListener('change', onLaw);
      $(id).addEventListener('submit', (e) => e.preventDefault());
    }
    // 대지의 변 설정(도로·인접 대지·공지와 너비)
    // 값은 바로 적어 두고(다른 입력의 재계산이 먼저 돌아도 지워지지 않게), 재계산만 늦춘다
    const edgeRun = debounce(() => { save(); recompute('none'); }, 250);
    const onEdge = () => {
      const g = res && res.site.geo; if (!g || !g.ok) return;
      const list = {};
      $('siteEdges').querySelectorAll('tr[data-j]').forEach((tr) => { const t = tr.querySelector('select').value, inp = tr.querySelector('input'); inp.disabled = t === 'lot'; list[tr.dataset.j] = { t, w: inp.value }; });
      S.law.edges = { sig: g.sig, list }; S.law.demo = false;
      edgeRun();
    };
    $('siteEdges').addEventListener('input', onEdge);
    $('siteEdges').addEventListener('change', onEdge);
    document.addEventListener('click', (e) => { const a = e.target.closest && e.target.closest('a[data-go]'); if (a) { e.preventDefault(); showTab(a.dataset.go); } });
    $('rateForm').addEventListener('input', debounce(() => {
      for (const k of ['rFix', 'rMon', 'rOH', 'rCont', 'rEsc', 'adj']) { const v = parseFloat($('r-' + k).value); if (isFinite(v)) S[k] = v; }
      S.vat = $('r-vat').checked; S.fee = $('r-fee').checked; S.region = $('r-region').value;
      save();
      recompute('none');
    }, 250));
    const onOv = debounce(() => {
      const ov = {};
      document.querySelectorAll('[data-ov]').forEach((el) => { const v = parseFloat(el.value); if (el.value !== '' && isFinite(v) && v >= 0) ov[el.dataset.ov] = v; });
      const geo = ['nAbove', 'nBelow', 'fhTyp'].some((k) => ov[k] !== S.ov[k]);
      S.ov = ov;
      recompute(geo ? 'view' : 'facts');
    }, 350);
    $('factsTable').addEventListener('input', onOv);
    $('layersTable').addEventListener('change', (e) => {
      const key = e.target.dataset.layer;
      if (key == null) return;
      if (e.target.value === 'auto') delete S.catMap[key]; else S.catMap[key] = e.target.value;
      saveCats();
      M.assignCats(model, S.catMap, S.objMap);
      recompute('view');
      renderLayers();
      if (pickObj) showPick(pickObj);
    });
    $('recogBox').addEventListener('change', (e) => { if (e.target.id === 'rcHi' && V.ok()) { V.setHighlight(e.target.checked); renderLegend(); if (res) V.setTime(time, res.sc, facts); } });
    $('recogBox').addEventListener('click', (e) => {
      if (e.target.id === 'rcResetAll') { S.catMap = {}; S.objMap = {}; restored = null; }
      else if (e.target.id === 'rcResetObj') S.objMap = {};
      else return;
      saveCats();
      M.assignCats(model, S.catMap, S.objMap);
      recompute('view'); renderLayers();
      if (pickObj) showPick(pickObj);
    });
    $('vpPick').addEventListener('click', (e) => {
      const b = e.target.closest('[data-pick]');
      if (!b) return;
      if (b.dataset.pick === 'close') { closePick(); if (V.ok()) V.select(null); } else applyPick(b.dataset.pick);
    });
    V.onPick((o) => { if (o) showPick(o); else closePick(); });
    $('unitBox').addEventListener('change', (e) => {
      if (e.target.id === 'u-unit') L.setUnit(model, parseFloat(e.target.value));
      else if (e.target.id === 'u-up') L.setUp(model, e.target.value);
      else return;
      M.prep(model); M.assignCats(model, S.catMap, S.objMap);
      recompute('view', false);
      renderLayers();
    });
    $('tabs').addEventListener('click', (e) => { const a = e.target.closest('a'); if (a) { e.preventDefault(); showTab(a.dataset.tab); } });
    $('verdicts').addEventListener('click', (e) => { const b = e.target.closest('[data-go]'); if (b) { showTab(b.dataset.go); $('tabs').scrollIntoView({ block: 'nearest' }); } });
    window.addEventListener('hashchange', () => showTab(location.hash.replace('#', ''), true));
    $('tlPlay').addEventListener('click', play);
    $('tlRange').addEventListener('input', (e) => { stopPlay(); phaseKey = null; const v = +e.target.value; setTime(res && v >= Math.round(res.sc.total) ? null : v); });
    // 도움말 풍선
    const tip = $('tip');
    document.addEventListener('pointermove', (e) => {
      const el = e.target.closest ? e.target.closest('[data-tip]') : null;
      if (!el) { tip.hidden = true; return; }
      tip.textContent = el.getAttribute('data-tip');
      tip.hidden = false;
      const w = tip.offsetWidth, h = tip.offsetHeight;
      let x = e.clientX + 14, y = e.clientY + 14;
      if (x + w > innerWidth - 8) x = e.clientX - w - 12;
      if (y + h > innerHeight - 8) y = e.clientY - h - 12;
      tip.style.left = Math.max(4, x) + 'px'; tip.style.top = Math.max(4, y) + 'px';
    });
    document.addEventListener('pointerleave', () => { tip.hidden = true; });
  }

  // ───────── 시작 ─────────
  function start(saved) {
    try { const ls = JSON.parse(localStorage.getItem(KEY) || 'null'); if (ls) { for (const k of PERSIST) if (ls[k] != null) S[k] = ls[k]; hadSaved = true; if (ls.law != null) hadLaw = true; } } catch (e) { /* 저장소 없음 */ }
    if (saved && saved.s) { for (const k of PERSIST) if (saved.s[k] != null) S[k] = saved.s[k]; hadSaved = true; if (saved.s.law != null) hadLaw = true; }
    S.law = Object.assign({}, LW.DEFAULTS, ST.DEFAULTS, S.law || {});
    const valid = (list, v, d) => (list.some((x) => x.id === v) ? v : d);
    S.use = valid(D.USES, S.use, 'office'); S.system = valid(D.SYSTEMS, S.system, 'rcframe'); S.envelope = valid(D.ENVELOPES, S.envelope, 'metal');
    S.grade = valid(D.GRADES, S.grade, 'std'); S.site = valid(D.SITES, S.site, 'city'); S.soil = valid(D.SOILS, S.soil, 'normal');
    buildForms();
    bind();
    initTheme();
    $('btnReport').addEventListener('click', openReport);
    $('gateStart').addEventListener('click', () => gateGo('load'));
    // 모델 없이 시작(홈페이지에서만: 필지를 지도에서 골라야 한다)
    if (GN && window.BIM_CONFIG && window.BIM_CONFIG.map === 'vworld' && window.BIM_CONFIG.vworldKey) {
      $('gateGen').hidden = false;
      $('gateUse').innerHTML = D.USE_GROUPS.map((g) => '<optgroup label="' + esc(g.name) + '">' + D.USES.filter((u) => u.grp === g.id).map((u) => '<option value="' + u.id + '"' + (u.id === S.use ? ' selected' : '') + '>' + esc(u.name) + (u.asm ? ' · 가정값' : '') + '</option>').join('') + '</optgroup>').join('');
      $('gateUse').addEventListener('change', () => { S.use = $('gateUse').value; save(); });
      $('gateDesign').addEventListener('click', gateDesign);
      $('genOut').addEventListener('click', (e) => { const a = e.target.closest && e.target.closest('[data-gen-alt]'); if (a) { const k = a.getAttribute('data-gen-alt'); if (gen && k !== gen.cur) useAlt(k, false); return; } if (e.target.closest && e.target.closest('[data-gen-redo]')) { $('gateUse').value = S.use; gateShow('site'); } });
    }
    $('gate').addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('[data-gate-go]'); if (!b) return; const k = b.getAttribute('data-gate-go'); if (k === 'sim') gateRun(); else gateGo(k); });
    document.addEventListener('keydown', (e) => { const g = $('gate'); if (e.key !== 'Enter' || !g || g.hidden || e.isComposing || e.repeat) return; const t = e.target; if (t && t.closest && t.closest('button,a,input,select,textarea,dialog')) return; e.preventDefault(); if (g.dataset.pg === 'intro') gateGo('load'); else if (g.dataset.pg === 'site') gateDesign(); else gateRun(); });
    { const d = new Date(), z = (n) => String(n).padStart(2, '0'); $('gateDate').textContent = d.getFullYear() + '.' + z(d.getMonth() + 1) + '.' + z(d.getDate()); }
    $('gateModel').addEventListener('click', () => $('gateModelIn').click());
    $('gatePdf').addEventListener('click', () => $('gatePdfIn').click());
    $('gateModelIn').addEventListener('change', (e) => { const fs = Array.from(e.target.files || []); e.target.value = ''; openFiles(fs, 'model'); });
    $('gatePdfIn').addEventListener('change', (e) => { const fs = Array.from(e.target.files || []); e.target.value = ''; openFiles(fs, 'draw'); });
    $('gateFiles').addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('[data-rm]'); if (!b) return; const nm = b.getAttribute('data-name'); if (b.getAttribute('data-rm') === 'model') removeModelPart(nm); else removeDrawing(nm); });
    $('gateRun').addEventListener('click', gateRun);
    $('btnHome').addEventListener('click', () => curtainRun('00', '모델 · 도면', full(), () => gateShow('load')));
    document.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('#report [data-rp]'); if (!b) return; const k = b.getAttribute('data-rp'); if (k === 'close') closeReport(); else if (k === 'print') window.print(); else if (k === 'html') saveReportHTML(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.body.classList.contains('is-report')) closeReport(); });
    const ok = V.init($('viewport'));
    if (!ok) { $('vpMsg').hidden = false; $('vpMsg').textContent = '이 브라우저에서는 3D 보기를 열 수 없습니다. 검토 결과는 오른쪽에서 그대로 볼 수 있습니다.'; }
    const demo = /[?&]demo\b/.test(location.search);
    if (demo) setModel(M.sampleModel());
    buildForms();
    const h = location.hash.replace('#', '');
    showTab(demo && TABS.indexOf(h) >= 0 ? h : demo ? (saved && saved.tab) || 'plan' : 'plan', true);
    watchPanel();
    gateShow(demo ? null : 'intro');
  }
  const hot = window.claude && window.claude.hot;
  if (hot && hot.snapshot) hot.snapshot(() => ({ s: persistable(), tab }));
  if (hot && hot.ready) hot.ready(start); else start((hot && hot.data) || {});
})();
