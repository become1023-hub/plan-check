/* lawx.js — 건축법 밖의 법령: 소방시설, 장애인 등 편의시설, 에너지, 심의·평가, 공동주택 기준.
   기준 값은 국가법령정보센터의 조문·별표 원문(2026-12-22 열람)에서 읽었고, 다른 자료와 대조했다(작업 노트 참조).
   · 소방시설 설치 및 관리에 관한 법률 시행령 별표 4 <개정 2026. 9. 29.>, 별표 7(수용인원)
   · 장애인·노인·임산부 등의 편의증진 보장에 관한 법률 시행령 별표 1 <개정 2024. 9. 19.>, 별표 2 <개정 2026. 11. 10.>
   · 녹색건축물 조성 지원법 시행령 제10조·제12조, 별표 1 <개정 2025. 10. 1.>
   · 도시교통정비 촉진법 시행령 별표 1 <개정 2024. 2. 6.>, 건축법 시행령 제5조의5·제10조의3, 지하안전관리에 관한 특별법 시행령 제13조·제23조,
     경관법 제28조, 교육환경 보호에 관한 법률 제6조
   · 주택건설기준 등에 관한 규정 제14조의2·제15조·제25조·제27조·제55조의2, 주택법 시행령 제27조 */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const num = (v) => { const x = parseFloat(v); return isFinite(x) && x > 0 ? x : 0; };
  const OD = node ? require('./orddata.js') : root.BimOrdData;
  // 주택건설기준 제27조①의 지역 구분: a 특별시 / b 광역시·특별자치시·수도권의 시 / c 그 밖의 시와 수도권의 군 / d 그 밖의 지역. 가를 수 없으면 ''
  function parkClass(R) {
    if (!R) return '';
    if (R.sido === '서울특별시') return 'a';
    if (/광역시$/.test(R.sido) || R.sido === '세종특별자치시') return 'b';
    if (R.n === R.sido) return '';
    const metro = R.sido === '경기도';
    if (/시$/.test(R.n)) return metro ? 'b' : 'c';
    if (/군$/.test(R.n)) return metro ? 'c' : 'd';
    return '';
  }
  const PARK = { a: ['특별시', 75], b: ['광역시·특별자치시·수도권의 시', 85], c: ['그 밖의 시·수도권의 군', 95], d: ['그 밖의 지역', 110] };

  const n0 = (x) => Math.round(x).toLocaleString('ko-KR');
  const FS = '소방시설법 시행령 별표 4', BF = '장애인등편의법 시행령', HS = '주택건설기준 등에 관한 규정';

  // 소방에서의 용도 묶음. g2: 옥내소화전 1,500㎡ 기준이 걸리는 용도, det: 자동화재탐지설비 면적 기준(㎡, 0이면 모든 층),
  // asm: 문화집회·종교·운동(수용인원 기준), sp: 스프링클러 면적 기준의 종류
  const FIRE = {
    apt: { n: '공동주택(아파트등)', det: 0 }, house: { n: '공동주택(연립·다세대)', det: null },
    office: { n: '업무시설', g2: 1, det: 1000 }, retail: { n: '판매시설', g2: 1, det: 1000, sp: 'sale', smoke: 1, drench: 1 },
    hotel: { n: '숙박시설', g2: 1, det: 0, sp: 'care', smoke: 1 }, hospital: { n: '의료시설(종합병원)', g2: 1, det: 600, sp: 'care', smoke: 1 },
    museum: { n: '문화 및 집회시설(전시장)', det: 1000, asm: 1 }, hall: { n: '문화 및 집회시설(공연장·관람장)', det: 1000, asm: 1, stage: 1 },
    religion: { n: '종교시설', det: 1000, asm: 1 }, gym: { n: '운동시설', det: 1000, asm: 1 },
    school: { n: '교육연구시설(학교)', det: 2000 }, library: { n: '교육연구시설(도서관)', det: 2000 }, lab: { n: '교육연구시설(연구소)', det: 2000 },
    fab: { n: '공장', g2: 1, det: 1000 }, factory: { n: '공장', g2: 1, det: 1000 }, battery: { n: '공장', g2: 1, det: 1000 }, bio: { n: '공장', g2: 1, det: 1000 },
    chem: { n: '공장·위험물 저장 및 처리 시설', g2: 1, det: 1000 }, power: { n: '발전시설', g2: 1, det: 1000 }, water: { n: '자원순환 관련 시설', det: 2000 },
    datacenter: { n: '방송통신시설', g2: 1, det: 1000 }, logistics: { n: '창고시설', g2: 1, det: 1000, sp: 'store' },
    mixed: { n: '복합건축물', g2: 1, det: 600, sp: 'mix' }
  };

  // 장애인 등 편의시설: 시행령 별표 2의 표. 열 순서는 COLS, O 의무 · v 권장 · . 해당 없음. min: 별표 1의 대상 규모
  const COLS = ['주출입구 접근로', '장애인전용주차구역', '주출입구 높이차이 제거', '출입구(문)', '복도', '계단 또는 승강기', '화장실 대변기', '화장실 소변기', '화장실 세면대', '욕실', '샤워실·탈의실', '점자블록', '유도 및 안내설비', '경보 및 피난설비', '객실·침실', '관람석·열람석', '접수대·작업대', '매표소·판매기·음료대', '임산부 등을 위한 휴게시설'];
  const BFT = {
    office: { n: '일반업무시설', min: 500, p: 'OOOOOOOvv.......v.v' }, retail: { n: '판매시설', min: 1000, p: 'OOOOOOOvv...vO....v' },
    hotel: { n: '관광숙박시설', min: 0, note: '호텔·리조트를 관광숙박시설로 보았습니다. 일반숙박시설이면 객실 30실 이상일 때 대상이고 의무 항목이 줄어듭니다.', p: 'OOOOOOOOOv.OvOO.v.v' }, museum: { n: '전시장', min: 500, p: 'OOOOOOOvv..OvO...vO' },
    hall: { n: '공연장 및 관람장', min: 0, p: 'OOOOOOOOO..OOO.O.OO' }, religion: { n: '종교집회장', min: 500, p: 'OOOOvvvvv....O.v..v' },
    hospital: { n: '병원', min: 0, p: 'OOOOOOOOOvvOOO..vv.' }, school: { n: '학교', min: 0, p: 'OOOOOOOOv..OOO.vv.v' },
    library: { n: '도서관', min: 1000, p: 'OOOOOOOOO..vvO.Ov.v' }, gym: { n: '운동시설', min: 500, p: 'OOOOvvvOv.v....v..v' },
    fab: { n: '공장', min: 0, p: 'OOOOvvOOvvv..v..v.v', job: 1 }, factory: { n: '공장', min: 0, p: 'OOOOvvOOvvv..v..v.v', job: 1 },
    battery: { n: '공장', min: 0, p: 'OOOOvvOOvvv..v..v.v', job: 1 }, bio: { n: '공장', min: 0, p: 'OOOOvvOOvvv..v..v.v', job: 1 }, chem: { n: '공장', min: 0, p: 'OOOOvvOOvvv..v..v.v', job: 1 },
    apt: { n: '아파트', min: 0, p: 'OOOOOOvvvvvv.Ov....' }, house: { n: '연립주택·다세대주택', min: 0, units: 10, p: 'OOOOOvvvvvvv.Ov....' },
    mixed: { n: '아파트 + 일반업무시설 + 판매시설', min: 0, p: '', mix: 1 }
  };
  BFT.mixed.p = COLS.map((c, i) => { const m = [BFT.apt.p[i], BFT.office.p[i], BFT.retail.p[i]]; return m.indexOf('O') >= 0 ? 'O' : m.indexOf('v') >= 0 ? 'v' : '.'; }).join('');
  // 교통영향평가: 도시교통정비지역의 건축연면적 기준(㎡). 교통권역은 1.5배
  const TIA = { apt: 60000, museum: 15000, hall: 15000, religion: 15000, retail: 6000 /* 소매시장(대규모점포). 그 밖의 상점은 11,000 */, hospital: 25000, school: 37000, library: 37000, lab: 37000, gym: 10000, office: 25000, hotel: 40000,
    fab: 75000, factory: 75000, battery: 75000, bio: 75000, chem: 75000, logistics: 55000, datacenter: 43000 };

  function extra(f, L, d, use, sys, lw, U) {
    L = L || {};
    const out = [], add = (o) => { out.push(o); return o; };
    const n = f.nAbove, nb = f.nBelow, gfa = f.gfaA, tot = f.gfaA + f.gfaB, id = use.id;
    const ab = (f.floors || []).filter((x) => !x.below), fpTyp = n > 0 ? gfa / n : f.fpA;
    const up4 = n >= 4 ? Math.max.apply(null, (ab.length === n ? ab.slice(3) : [{ area: fpTyp }]).map((x) => x.area || fpTyp)) : 0;   // 4층 이상인 층 가운데 가장 넓은 층
    const bFloor = nb > 0 ? (f.fpB || f.gfaB / nb) : 0;
    const bUse = nb > 0 ? (L.bUse || 'park') : 'park', bRatio = bUse === 'park' ? 0 : Math.min(1, Math.max(0.05, (num(L.bRoom) || 70) / 100)), bRoomFloor = bFloor * bRatio;
    const units = Math.round(num(L.units)) || (U && U.home ? Math.max(1, Math.round(gfa * 0.75 / 85)) : 0), unitsAsm = !num(L.units);

    // ───────── 1) 소방시설 ─────────
    {
      const F = FIRE[id] || { n: '그 밖의 시설', det: 1000 }, rows = [], yes = [];
      const row = (k, on, basis, ref, part) => { rows.push({ k, f: basis, v: on ? (part || '설치 대상') : '대상 아님', ref }); if (on) yes.push(k); return on; };
      const people = F.asm ? Math.round(gfa * 0.7 / 4.6) : Math.round(gfa * 0.7 / 3);   // 복도·계단·화장실을 뺀 면적을 70%로 가정
      row('소화기구', tot >= 33, '연면적 33㎡ 이상', '제1호 가목');
      const hyd = tot >= 3000 || bFloor >= 600 || up4 >= 600 || (F.g2 && (tot >= 1500 || bFloor >= 300 || up4 >= 300));
      row('옥내소화전설비', hyd, '연면적 3,000㎡ 이상, 또는 지하층·4층 이상인 층의 바닥면적 600㎡ 이상' + (F.g2 ? '. ' + F.n + '은 연면적 1,500㎡ 이상 또는 해당 층 300㎡ 이상' : ''), '제1호 다목');
      // 스프링클러
      let spAll = false, spWhy = [];
      if (n >= 6) { spAll = true; spWhy.push('층수가 6층 이상'); }
      if (F.sp === 'mix' && tot >= 5000) { spAll = true; spWhy.push('복합건축물로서 연면적 5,000㎡ 이상'); }
      if (F.asm && people >= 100) { spAll = true; spWhy.push('수용인원 약 ' + n0(people) + '명(100명 이상)'); }
      if (F.sp === 'sale' && (gfa >= 5000 || people >= 500)) { spAll = true; spWhy.push('판매시설 바닥면적 5,000㎡ 이상 또는 수용인원 500명 이상'); }
      if (F.sp === 'care' && gfa >= 600) { spAll = true; spWhy.push(F.n + ' 바닥면적 합계 600㎡ 이상'); }
      if (F.sp === 'store' && gfa >= 5000) { spAll = true; spWhy.push('창고시설 바닥면적 합계 5,000㎡ 이상'); }
      const spPart = !spAll && (bFloor >= 1000 || up4 >= 1000);
      row('스프링클러설비', spAll || spPart, '6층 이상이면 모든 층. 용도별로 문화집회·종교·운동은 수용인원 100명 이상, 판매 5,000㎡ 또는 500명 이상, 의료·숙박 600㎡ 이상, 창고 5,000㎡ 이상, 복합건축물 5,000㎡ 이상. 그 밖에 지하층·4층 이상인 층이 1,000㎡ 이상이면 그 층', '제1호 라목', spAll ? '모든 층(' + spWhy.join(', ') + ')' : '바닥면적 1,000㎡ 이상인 지하층·4층 이상 층');
      if (id === 'house') row('간이스프링클러설비', !spAll, '공동주택 중 연립주택·다세대주택(주택전용 간이스프링클러설비)', '제1호 마목 1)', '설치 대상(주택전용)');
      if (id === 'hospital' && gfa < 600) row('간이스프링클러설비', true, '병원으로 쓰는 바닥면적 합계 600㎡ 미만', '제1호 마목 3)');
      { const pk = nb > 0 && bUse === 'park' ? bFloor * nb : 0, small = id === 'house' && units < 50, room = id === 'datacenter' || id === 'power';
        row('물분무등소화설비', (pk >= 200 && !small) || room, '건물 안의 주차장 200㎡ 이상인 부분(50세대 미만 연립·다세대 제외), 전기실·발전실·전산실 300㎡ 이상', '제1호 바목', room ? '전산실·전기실(300㎡ 이상으로 가정)' + (pk >= 200 ? '과 지하 주차장' : '') : '지하 주차장 부분'); }
      if (id !== 'apt') row('옥외소화전설비', (ab.length >= 2 ? ab[0].area + ab[1].area : Math.min(n, 2) * fpTyp) >= 9000, '지상 1층과 2층의 바닥면적 합계 9,000㎡ 이상(아파트 제외)', '제1호 사목');
      row('비상경보설비', tot >= 400 || bFloor >= 150, '연면적 400㎡ 이상, 또는 지하층 바닥면적 150㎡(공연장 100㎡) 이상', '제2호 나목');
      const det = F.det === 0 || n >= 6 || (F.det && tot >= F.det) || (nb > 0 && bUse === 'park' && bFloor >= 200);
      row('자동화재탐지설비', det, (F.det === 0 ? F.n + '은 모든 층' : F.det ? F.n + '은 연면적 ' + n0(F.det) + '㎡ 이상' : '연립·다세대주택은 6층 이상일 때만 대상이고, 그 밖에는 단독경보형 감지기를 둠') + '. 6층 이상이면 모든 층, 지하 주차장이 200㎡ 이상이어도 모든 층', '제2호 다목');
      if (id === 'house') row('단독경보형 감지기', true, '공동주택 중 연립주택·다세대주택. 서로 이어져 함께 울리는 연동형으로 설치', '제2호 가목 5)', '설치 대상(연동형)');
      if (det && ['museum', 'hall', 'religion', 'retail', 'hospital', 'gym', 'office', 'hotel', 'power', 'library'].indexOf(id) >= 0) row('시각경보기', true, '자동화재탐지설비를 두는 문화집회·종교·판매·의료·운동·업무·숙박·발전시설, 도서관', '제2호 라목');
      row('비상방송설비', tot >= 3500 || n >= 11 || nb >= 3, '연면적 3,500㎡ 이상, 11층 이상, 또는 지하 3층 이상', '제2호 바목');
      row('상수도 소화용수설비', tot >= 5000, '연면적 5,000㎡ 이상', '제4호');
      const smoke = (F.stage && gfa >= 200) || (F.smoke && bUse !== 'park' && bRoomFloor * nb >= 1000);
      row('제연설비', smoke || !!(lw && (lw.tall || n >= 11)), '무대부 200㎡ 이상, 지하층에 둔 판매·숙박·의료 등 1,000㎡ 이상, 특별피난계단·비상용 승강기의 승강장', '제5호 가목', smoke ? '설치 대상' : '특별피난계단·비상용 승강기 승강장');
      row('연결송수관설비', (n >= 5 && tot >= 6000) || n + nb >= 7 || (nb >= 3 && bFloor * nb >= 1000), '5층 이상이면서 연면적 6,000㎡ 이상, 지하층을 포함해 7층 이상, 또는 지하 3층 이상이면서 지하 합계 1,000㎡ 이상', '제5호 나목');
      row('연결살수설비', (F.drench && gfa >= 1000) || bFloor * nb >= (id === 'school' ? 700 : 150), '지하층 바닥면적 합계 150㎡(학교 700㎡) 이상, 판매시설 1,000㎡ 이상', '제5호 다목');
      row('비상콘센트설비', n >= 11 || (nb >= 3 && bFloor * nb >= 1000), '11층 이상(11층 이상인 층), 또는 지하 3층 이상이면서 지하 합계 1,000㎡ 이상', '제5호 라목');
      row('무선통신보조설비', bFloor * nb >= 3000 || (nb >= 3 && bFloor * nb >= 1000) || n >= 30, '지하층 바닥면적 합계 3,000㎡ 이상, 지하 3층 이상이면서 1,000㎡ 이상, 또는 30층 이상(16층 이상 부분)', '제5호 마목');
      const need = spAll && L.sprinkler === false;
      add({ id: 'fire', grp: 'fire', auto: { spAll: !!spAll }, title: '갖춰야 하는 소방시설', status: need ? 'warn' : 'info', value: yes.length + '종 설치 대상' + (spAll ? ' · 스프링클러 모든 층' : ''),
        why: '이 계획안을 ' + F.n + ', 지상 ' + n + '층·지하 ' + nb + '층, 연면적 ' + n0(tot) + '㎡로 보고 설치 대상을 가렸습니다. 대상: ' + (yes.join(', ') || '없음') + '. 유도등과 피난기구처럼 거의 모든 건물에 두는 설비는 표에서 뺐습니다. 수용인원은 복도·계단·화장실을 뺀 면적을 연면적의 70%로 가정해 셌습니다. 창이 적은 층(무창층), 특수가연물, 전기저장시설에 걸리는 기준은 모델에서 알 수 없어 보지 않았습니다.' + (need ? ' 스프링클러가 모든 층에 필요한데 위 "스프링클러 설치"가 꺼져 있습니다.' : ''),
        fix: need ? '"스프링클러 설치"를 켜고, 배관 공간과 물탱크·펌프실을 계획에 넣으세요.' : '', law: [FS, '같은 영 별표 7'], calc: rows, calcTitle: '설비별 설치 대상 여부' });
    }

    // ───────── 2) 장애인 등 편의시설 ─────────
    {
      const T = BFT[id];
      if (!T) {
        add({ id: 'bf', grp: 'bf', title: '장애인·노인·임산부 등 편의시설', status: 'info', value: '의무 대상에 명시되지 않은 용도', why: use.name.replace(/\s*\(.*\)/, '') + '에 해당하는 시설(' + (U ? U.n : '') + ')은 편의시설 설치 대상 시설을 정한 시행령 별표 1에 이름이 없습니다. 다만 건물 안에 사무소·판매점처럼 대상에 드는 용도가 일정 규모 이상 들어가면 그 부분은 대상이 됩니다. 방송국·전신전화국과 비슷한 시설로 보는 경우(1,000㎡ 이상)도 있으니 허가권자에게 확인하세요.', law: [BF + ' 별표 1'] });
      } else {
        const on = gfa >= (T.min || 0) && (!T.units || units >= T.units);
        const must = [], rec = [];
        COLS.forEach((c, i) => { const m = T.p[i]; if (m === 'O') must.push(c); else if (m === 'v') rec.push(c); });
        let why = T.n + '은 ' + (T.min ? '해당 용도의 바닥면적 합계가 ' + n0(T.min) + '㎡ 이상이면 ' : T.units ? T.units + '세대 이상이면 ' : '규모와 관계없이 ') + '편의시설을 두어야 하는 시설입니다' + (T.job ? '(장애인 고용의무가 있는 사업주가 운영하는 공장에 한함)' : '') + '. ';
        why += on ? '이 계획안은 대상입니다. 반드시 두어야 하는 것: ' + must.join(', ') + '. 권장: ' + (rec.join(', ') || '없음') + '.' : '이 계획안은 ' + (T.units ? '세대수가 ' + units + '세대' + (unitsAsm ? '(가정)' : '') : '연면적이 ' + n0(gfa) + '㎡') + '여서 의무 대상이 아닙니다.';
        if (on) why += ' 장애인전용주차구역은 부설주차장 주차대수의 2~4% 범위에서 조례가 정한 비율 이상을 두고, 주차대수가 10대 미만이면 두지 않아도 됩니다.';
        if (T.note) why += ' ' + T.note;
        if (T.mix) why += ' 복합 용도는 아파트·업무·판매 가운데 의무가 가장 많은 쪽을 합쳐 보였습니다. 용도별 면적이 기준에 못 미치는 부분은 빠질 수 있습니다.';
        add({ id: 'bf', grp: 'bf', title: '장애인·노인·임산부 등 편의시설', status: 'info', value: on ? '의무 ' + must.length + '종 · 권장 ' + rec.length + '종' : '의무 대상 아님', why, law: [BF + ' 별표 1', BF + ' 별표 2 제3호·제4호'],
          calc: on ? COLS.map((c, i) => ({ k: c, f: '', v: T.p[i] === 'O' ? '의무' : T.p[i] === 'v' ? '권장' : '해당 없음', ref: '별표 2' })) : null, calcTitle: '편의시설별 의무·권장' });
      }
    }

    // ───────── 3) 에너지 ─────────
    {
      const home = !!(U && U.home), plan = tot >= 500;
      const pub = !!L.pub, zebCert = pub && (home ? units >= 30 : tot >= 500), zebPriv = !pub && (home ? units >= 30 : tot >= 1000);
      let why = (plan ? '연면적 합계가 500㎡ 이상이어서 건축허가를 신청할 때 에너지 절약계획서를 내야 합니다' : '연면적 합계가 500㎡ 미만이어서 에너지 절약계획서 제출 대상이 아닙니다') + '(냉방과 난방 설비를 모두 두지 않는 공장·창고 등은 제외). ';
      why += pub ? (zebCert ? '공공이 짓는 건축물이고 ' + (home ? '30세대 이상' : '연면적 500㎡ 이상') + '이어서 제로에너지건축물 인증을 받아야 합니다.' : '공공이 짓는 건축물이지만 규모가 작아 제로에너지건축물 인증 의무 대상이 아닙니다.')
        : (zebPriv ? '민간 건축물이지만 ' + (home ? '30세대 이상 공동주택' : '연면적 1,000㎡ 이상') + '이어서 제로에너지건축물 5등급 수준으로 강화된 에너지 설계 기준이 적용됩니다(인증 의무는 공공 건축물에 있습니다).' : '민간 건축물이고 규모가 작아 강화된 에너지 설계 기준의 대상이 아닙니다.');
      if (pub && tot >= 3000 && plan) why += ' 공공 건축물이고 연면적 3,000㎡ 이상이어서 녹색건축 인증도 받아야 합니다.';
      if (zebPriv) why += ' 민간 기준은 국토교통부 고시(공동주택은 「에너지절약형 친환경주택의 건설기준」 2025. 6. 30. 시행, 그 밖의 건축물은 「건축물의 에너지절약설계기준」 개정)로 정하므로 허가 시점의 고시를 확인하세요.';
      why += ' 단열, 창 면적 비율, 설비 효율, 태양광 같은 신재생에너지 설비가 평가 항목입니다.' + (home && unitsAsm ? ' 세대수는 전용 85㎡ 기준으로 어림한 ' + units + '세대입니다(가정). 위 칸에 세대수를 넣으면 그 값으로 봅니다.' : '');
      add({ id: 'energy', grp: 'energy', title: '에너지 절약과 제로에너지건축물', status: 'info', value: (plan ? '절약계획서 제출' : '절약계획서 대상 아님') + (zebCert ? ' · ZEB 인증 의무' : zebPriv ? ' · ZEB 5등급 수준 설계' : ''), why,
        law: ['녹색건축물 조성 지원법 제14조·제16조·제17조', '같은 법 시행령 제10조·제11조의3·제12조·별표 1', '건축물의 에너지절약설계기준(국토교통부 고시)'] });
    }

    // ───────── 4) 심의와 평가 ─────────
    {
      const rows = [], yes = [];
      const row = (k, on, basis, ref, note) => { rows.push({ k, f: basis, v: on === null ? (note || '확인 필요') : on ? '대상' : '대상 아님', ref }); if (on) yes.push(k); };
      let tia = null, tiaTxt;
      if (id === 'mixed') { const sw = (tot * 0.55 / 60000 + tot * 0.25 / 25000 + tot * 0.20 / 6000) * 10000; tia = sw >= 10000; tiaTxt = '복합 용도: 용도별 면적 ÷ 그 용도의 최소 규모를 더한 값 × 10,000 = ' + n0(sw) + ' (10,000 이상이면 대상). 주거 55% · 업무 25% · 판매 20%로 가정'; }
      else if (TIA[id]) { tia = tot >= TIA[id]; tiaTxt = (FIRE[id] ? FIRE[id].n : use.name) + ': 건축연면적 ' + n0(TIA[id]) + '㎡ 이상(도시교통정비지역 기준, 그 밖의 교통권역은 ' + n0(TIA[id] * 1.5) + '㎡)'; }
      else tiaTxt = '이 용도는 읽은 대상 건축물 표에 없음';
      row('교통영향평가', tia === null ? false : tia, tiaTxt, '도시교통정비 촉진법 시행령 별표 1');
      const st = !!(lw && lw.supertall);
      row('건축물 안전영향평가', st || (tot >= 100000 && n >= 16), '초고층(50층 이상 또는 200 m 이상), 또는 연면적 10만㎡ 이상이면서 16층 이상', '건축법 제13조의2, 시행령 제10조의3');
      const dep = d && d.depth ? d.depth : 0;
      row('지하안전평가', dep >= 20, '굴착 깊이 20 m 이상 (이 계획안 약 ' + (Math.round(dep * 10) / 10) + ' m)', '지하안전법 시행령 제13조');
      row('소규모 지하안전평가', dep >= 10 && dep < 20, '굴착 깊이 10 m 이상 20 m 미만', '지하안전법 시행령 제23조');
      const allF = n + nb, H = f.H || 0, apt = id === 'apt';
      const pbd = (!apt && tot >= 200000) || (apt && (n >= 50 || H >= 200)) || (!apt && (allF >= 30 || H >= 120)) || (id === 'logistics' && (tot >= 100000 || (nb >= 2 && bFloor * nb >= 30000)));
      row('성능위주설계(소방)', pbd, '연면적 20만㎡ 이상(아파트 제외), 아파트는 50층 이상 또는 200 m 이상, 그 밖은 지하층 포함 30층 이상 또는 120 m 이상, 창고시설은 연면적 10만㎡ 이상 또는 지하 2개 층 이상이면서 지하 합계 3만㎡ 이상', '소방시설법 시행령 제9조');
      row('사전재난영향평가', st, '초고층 건축물(50층 이상 또는 200 m 이상). 지하역사·지하도상가와 이어진 11층 이상 건축물도 대상', '초고층재난관리법 제6조');
      row('구조 안전에 관한 건축위원회 심의', !!(lw && (lw.multi || lw.isSpecial)), '다중이용 건축물 또는 특수구조 건축물', '건축법 시행령 제5조의5①4호');
      row('경관 심의', L.dzView ? true : null, '경관지구의 건축물, 그 밖에 조례로 정한 건축물', '경관법 제28조', L.dzView ? '' : '경관지구가 아니면 조례 확인');
      row('교육환경평가', !!L.dzEdu && (n >= 21 || tot >= 100000), '교육환경보호구역 안에서 21층 이상 또는 연면적 10만㎡ 이상', '교육환경법 제6조①5호');
      if (!(U && U.ind)) row('특별시장·광역시장의 허가', n >= 21 || tot >= 100000, '특별시·광역시에서 21층 이상 또는 연면적 합계 10만㎡ 이상(공장·창고 제외). 구청장이 아니라 시장이 허가', '건축법 제11조①, 시행령 제8조①');
      row('건축위원회 건축 심의(조례)', null, '지자체가 지정·공고한 지역에서 건축조례로 정한 건축물', '건축법 제4조의2, 시행령 제5조의5①8호', '지자체 조례 확인');
      add({ id: 'review', grp: 'review', title: '허가 전에 거치는 심의와 평가', status: yes.length ? 'warn' : 'info', value: yes.length ? yes.length + '건 대상' : '규모 기준으로는 대상 없음',
        why: yes.length ? '이 계획안의 규모와 조건이면 ' + yes.join(', ') + '을(를) 거쳐야 합니다. 평가서 작성과 심의에 몇 달이 걸리므로 공정에 미리 넣어야 합니다.' : '규모 기준으로 걸리는 평가는 없습니다. 지자체 조례로 정한 건축 심의와 경관 심의는 대지가 있는 곳의 조례를 확인하세요.',
        fix: yes.length ? '설계 초기에 해당 평가의 범위와 기간을 확인하고, 결과에 따라 주차·진출입구, 굴착 공법, 구조 계획이 바뀔 수 있음을 감안하세요.' : '', law: ['도시교통정비 촉진법 시행령 별표 1', '건축법 시행령 제5조의5·제8조·제10조의3', '지하안전관리에 관한 특별법 시행령 제13조·제23조', '소방시설법 시행령 제9조', '초고층 및 지하연계 복합건축물 재난관리에 관한 특별법 제6조', '경관법 제28조', '교육환경 보호에 관한 법률 제6조'], calc: rows, calcTitle: '심의·평가별 대상 여부' });
    }

    // ───────── 5) 공동주택 기준 ─────────
    if (U && U.home || id === 'mixed') {
      const u = id === 'mixed' ? Math.max(1, Math.round(gfa * 0.55 * 0.75 / 85)) : units;
      const road = u < 300 ? 6 : u < 500 ? 8 : u < 1000 ? 12 : u < 2000 ? 15 : 20;
      const pc = parkClass(OD && OD.get(L.ord));
      const rows = [
        { k: '사업계획승인', f: '공동주택 30세대(일부 50세대) 이상', v: u >= 30 ? '대상 — 주택건설기준 적용' : '대상 아님(건축허가)', ref: '주택법 시행령 제27조' },
        { k: '진입도로 폭', f: '300세대 미만 6 m · 500세대 미만 8 m · 1,000세대 미만 12 m · 2,000세대 미만 15 m · 그 이상 20 m', v: road + ' m 이상', ref: HS + ' 제25조' },
        { k: '주차장', f: '전용면적 합계 ÷ (특별시: 85㎡ 이하 75, 초과 65 / 광역시·수도권 시: 85·70 / 그 밖의 시: 95·75 / 그 밖: 110·85), 세대당 1대(전용 60㎡ 이하 0.7대) 이상', v: (PARK[pc] ? PARK[pc][0] : '특별시') + ' 기준 약 ' + n0(Math.max(u, Math.ceil(u * 85 / (PARK[pc] ? PARK[pc][1] : 75)))) + '대' + (PARK[pc] ? '' : '(지역 조례를 고르면 그 지역 기준)'), ref: HS + ' 제27조' },
        { k: '승강기', f: '6층 이상이면 6인승 이상 승용 승강기, 10층 이상이면 비상용 승강기의 구조', v: n >= 10 ? '비상용 구조의 승용 승강기' : n >= 6 ? '승용 승강기' : '의무 없음', ref: HS + ' 제15조' },
        { k: '층간 바닥', f: '콘크리트 슬래브 210 mm(라멘구조 150 mm) 이상', v: sys && sys.bearing ? '210 mm 이상' : '150 mm 이상', ref: HS + ' 제14조의2' },
        { k: '주민공동시설', f: '100세대 이상: 세대당 2.5㎡ / 1,000세대 이상: 500㎡ + 세대당 2㎡. 150세대 이상 경로당·어린이놀이터, 300세대 이상 어린이집 추가, 500세대 이상 주민운동시설·작은도서관·다함께돌봄센터 추가', v: u >= 100 ? n0(u >= 1000 ? 500 + u * 2 : u * 2.5) + '㎡ 이상' + (u >= 500 ? ' · 시설 6종' : u >= 300 ? ' · 시설 3종' : u >= 150 ? ' · 시설 2종' : '') : '의무 없음', ref: HS + ' 제55조의2' }
      ];
      add({ id: 'house', grp: 'house', title: '공동주택에 따로 걸리는 기준', status: 'info', value: '약 ' + n0(u) + '세대' + (unitsAsm || id === 'mixed' ? '(가정)' : '') + (u >= 30 ? ' · 사업계획승인 대상' : ''),
        why: '세대수를 ' + n0(u) + '세대로 보았습니다' + (unitsAsm || id === 'mixed' ? '(넣은 값이 없어 지상 연면적의 75%를 전용면적으로, 한 세대를 전용 85㎡로 가정)' : '') + '. 30세대 이상 공동주택은 건축허가가 아니라 주택법의 사업계획승인을 받고, 그때 「주택건설기준 등에 관한 규정」이 적용됩니다. 진입도로 폭은 ' + road + ' m 이상이어야 합니다. 주차장과 주민공동시설은 지자체 조례로 기준이 달라질 수 있습니다.', law: ['주택법 시행령 제27조', HS + ' 제14조의2·제15조·제25조·제27조·제55조의2'], calc: rows, calcTitle: '세대수로 본 기준' });
    }
    return out;
  }

  const GROUPS = [['fire', '소방시설'], ['bf', '장애인 등 편의시설'], ['energy', '에너지'], ['review', '심의와 평가'], ['house', '공동주택 기준']];
  const api = { extra, GROUPS, FIRE, BFT, COLS, TIA };
  if (node) module.exports = api;
  else root.BimLawX = api;
})(typeof window !== 'undefined' ? window : globalThis);
