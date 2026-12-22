/* lawdata.js — 법규 검토용 기준값. 국가법령정보센터(law.go.kr)의 현행 조문과 별표에서 옮겼다(2026-12-21 확인).
   조문 번호와 수치만 담고, 판정 문장은 law.js가 만든다. 조례 값은 서울특별시만 넣었다. */
(function (root) {
  'use strict';

  // 건축법 시행령 별표 1의 용도 가운데 이 앱이 다루는 19가지. 순서는 PERMIT 문자열의 자리와 같다.
  // 끝의 세 자리: power 발전시설(제25호) · recycle 자원순환 관련 시설(제22호) · hazard 위험물 저장 및 처리 시설(제19호, 제조소·저장소·취급소 기준)
  const CATS = ['apt', 'multi', 'office', 'retail', 'hotel', 'exhibit', 'perform', 'hospital', 'research', 'school', 'library', 'sport', 'religion', 'factory', 'warehouse', 'broadcast', 'power', 'recycle', 'hazard'];

  // 앱의 용도 → 법령상 용도와 각종 기준
  // park: 부설주차장 시설면적(㎡)당 1대(주차장법 시행령 별표 1), ev: 승용승강기 구분(설비규칙 별표 1의2), fire: 내화 성능 구분(피난방화규칙 별표 1),
  // st: 직통계단 2개소 기준 구분(영 제34조②), multi: 다중이용 건축물 용도, semi: 준다중이용 용도, open: 공개공지 대상 용도, hall: 관람실·집회실이 있는 용도
  const USE = {
    apt: { c: 'apt', n: '공동주택(아파트)', park: 0, ev: 3, fire: 'res', st: 'c', home: 1 },
    house: { c: 'multi', n: '공동주택(연립·다세대)', park: 0, ev: 3, fire: 'res', st: 'c', home: 1 },
    office: { c: 'office', n: '업무시설', park: 150, ev: 2, fire: 'gen', st: 'd', open: 1 },
    retail: { c: 'retail', n: '판매시설', park: 150, ev: 1, fire: 'gen', st: 'b', open: 1, multi: 1, semi: 1 },
    hotel: { c: 'hotel', n: '숙박시설(관광숙박)', park: 200, ev: 2, fire: 'res', st: 'b', open: 1, multi: 1, semi: 1 },
    museum: { c: 'exhibit', n: '문화 및 집회시설(전시장)', park: 150, ev: 2, fire: 'gen', st: 'd', open: 1, multi: 1, semi: 1 },
    hall: { c: 'perform', n: '문화 및 집회시설(공연장·관람장)', park: 150, ev: 1, fire: 'gen', st: 'a', open: 1, multi: 1, semi: 1, hall: 1 },
    hospital: { c: 'hospital', n: '의료시설(종합병원)', park: 150, ev: 1, fire: 'res', st: 'b', multi: 1, semi: 1 },
    lab: { c: 'research', n: '교육연구시설(연구소)', park: 300, ev: 3, fire: 'gen', st: 'd', semi: 1 },
    fab: { c: 'factory', n: '공장', park: 350, ev: 3, fire: 'ind', st: 'd', ind: 1 },
    datacenter: { c: 'broadcast', n: '방송통신시설(데이터센터)', park: 400, ev: 3, fire: 'gen', st: 'd' },
    logistics: { c: 'warehouse', n: '창고시설', park: 400, ev: 3, fire: 'ind', st: 'd', ind: 1 },
    school: { c: 'school', n: '교육연구시설(학교)', park: 300, ev: 3, fire: 'gen', st: 'd', semi: 1 },
    library: { c: 'library', n: '교육연구시설(도서관)', park: 300, ev: 3, fire: 'gen', st: 'd', semi: 1 },
    gym: { c: 'sport', n: '운동시설', park: 150, ev: 3, fire: 'gen', st: 'd', semi: 1 },
    religion: { c: 'religion', n: '종교시설', park: 150, ev: 3, fire: 'gen', st: 'a', open: 1, multi: 1, semi: 1, hall: 1 },
    factory: { c: 'factory', n: '공장', park: 350, ev: 3, fire: 'ind', st: 'd', ind: 1 },
    // 아래 6개는 가정으로 연 용도. 법령상 용도는 건축법 시행령 별표 1(2026. 11. 10. 개정) 원문과 대조했다
    mixed: { c: 'office', n: '복합 용도(공동주택 + 업무시설 + 판매시설)', park: 150, ev: 1, fire: 'res', st: 'b', open: 1, multi: 1, semi: 1, also: ['apt', 'retail'], asm: 1 },
    battery: { c: 'factory', n: '공장(이차전지)', park: 350, ev: 3, fire: 'ind', st: 'd', ind: 1, asm: 1 },
    bio: { c: 'factory', n: '공장(바이오의약)', park: 350, ev: 3, fire: 'ind', st: 'd', ind: 1, asm: 1 },
    chem: { c: 'factory', n: '공장(석유화학)과 위험물 저장 및 처리 시설', park: 350, ev: 3, fire: 'ind', st: 'd', ind: 1, asm: 1, also: ['hazard'] },
    power: { c: 'power', n: '발전시설', park: 350, ev: 3, fire: 'ind', st: 'd', ind: 1, asm: 1 },
    water: { c: 'recycle', n: '자원순환 관련 시설(하수 등 처리시설)', park: 350, ev: 3, fire: 'ind', st: 'd', ind: 1, asm: 1 }
  };

  // 용도지역 21종. bcr: 건폐율 상한(영 제84조①), far: 용적률 범위(영 제85조①), seoul: [건폐율, 용적률](서울특별시 도시계획 조례 제44·48조),
  // tbl: 영 별표 번호, cap: 별표 머리말의 층수 제한, sun: 정북 일조 높이 제한 적용(건축법 제61조①), open: 공개공지 대상 지역(건축법 제43조①),
  // noLand: 조경 의무 제외 지역(건축법 시행령 제27조①), permit: CATS 순서로 o 가능 · p 가능하나 조례로 금지할 수 있음 · c 조례가 정하면 가능 · x 불가
  const ZONES = [
    { id: 'r1x', name: '제1종전용주거지역', grp: '주거지역', bcr: 50, far: [50, 100], seoul: [50, 100], tbl: 2, sun: 1, permit: 'xcxxxcxxxcxxcxxxxxx' },
    { id: 'r2x', name: '제2종전용주거지역', grp: '주거지역', bcr: 50, far: [50, 150], seoul: [40, 120], tbl: 3, sun: 1, permit: 'ooxxxcxxxcxxcxxxxxx' },
    { id: 'r1', name: '제1종일반주거지역', grp: '주거지역', bcr: 60, far: [100, 200], seoul: [60, 150], tbl: 4, cap: 4, sun: 1, open: 1, permit: 'xoccxcxccocccccccxx' },
    { id: 'r2', name: '제2종일반주거지역', grp: '주거지역', bcr: 60, far: [100, 250], seoul: [60, 200], tbl: 5, sun: 1, open: 1, permit: 'ooccxccccoccoccccxx' },
    { id: 'r3', name: '제3종일반주거지역', grp: '주거지역', bcr: 50, far: [100, 300], seoul: [50, 250], tbl: 6, sun: 1, open: 1, permit: 'ooccxccccoccoccccxx' },
    { id: 'rs', name: '준주거지역', grp: '주거지역', bcr: 70, far: [200, 500], seoul: [60, 400], tbl: 7, open: 1, permit: 'ooopxooooooooppopxp' },
    { id: 'cc', name: '중심상업지역', grp: '상업지역', bcr: 90, far: [200, 1500], seoul: [60, 1000], tbl: 8, open: 1, com: 1, permit: 'xxooooooopoooxpooxp' },
    { id: 'cg', name: '일반상업지역', grp: '상업지역', bcr: 80, far: [200, 1300], seoul: [60, 800], tbl: 9, open: 1, com: 1, permit: 'ppooooooooooopoooxp' },
    { id: 'cn', name: '근린상업지역', grp: '상업지역', bcr: 70, far: [200, 900], seoul: [60, 600], tbl: 10, open: 1, com: 1, permit: 'ppopoooooooooppopxp' },
    { id: 'cd', name: '유통상업지역', grp: '상업지역', bcr: 80, far: [200, 1100], seoul: [60, 600], tbl: 11, open: 1, com: 1, permit: 'xxoopooxpppppxoppxp' },
    { id: 'ix', name: '전용공업지역', grp: '공업지역', bcr: 70, far: [150, 300], seoul: [60, 200], tbl: 12, ind: 1, permit: 'xxxcxcxccxxxxoocooo' },
    { id: 'ig', name: '일반공업지역', grp: '공업지역', bcr: 70, far: [150, 350], seoul: [60, 200], tbl: 13, ind: 1, permit: 'xxcoxcxccccxcoocooo' },
    { id: 'is', name: '준공업지역', grp: '공업지역', bcr: 70, far: [150, 400], seoul: [60, 400], tbl: 14, open: 1, semiInd: 1, permit: 'ppoppoooooopppooooo' },
    { id: 'gp', name: '보전녹지지역', grp: '녹지지역', bcr: 20, far: [50, 80], seoul: [20, 50], tbl: 15, cap: 4, noLand: 1, permit: 'xxxxxcxcxoxxcxxxxxx' },
    { id: 'ga', name: '생산녹지지역', grp: '녹지지역', bcr: 20, far: [50, 100], seoul: [20, 50], tbl: 16, cap: 4, noLand: 1, permit: 'xcxxxcxccoxcxccoocc' },
    { id: 'gn', name: '자연녹지지역', grp: '녹지지역', bcr: 20, far: [50, 100], seoul: [20, 50], tbl: 17, cap: 4, noLand: 1, permit: 'xcxcccccoooocccoooc' },
    { id: 'mp', name: '보전관리지역', grp: '관리·농림·자연환경', bcr: 20, far: [50, 80], tbl: 18, cap: 4, noLand: 1, permit: 'xxxxxxxcxoxxcxxccxc' },
    { id: 'ma', name: '생산관리지역', grp: '관리·농림·자연환경', bcr: 20, far: [50, 80], tbl: 19, cap: 4, noLand: 1, permit: 'xcxxxxxcxoxxxcxcocc' },
    { id: 'mg', name: '계획관리지역', grp: '관리·농림·자연환경', bcr: 40, far: [50, 100], tbl: 20, cap: 4, noLand: 1, permit: 'xpxxpppppooppcpooop' },
    { id: 'af', name: '농림지역', grp: '관리·농림·자연환경', bcr: 20, far: [50, 80], tbl: 21, noLand: 1, permit: 'xxxxxxxcxoxxcxxcocx' },
    { id: 'ne', name: '자연환경보전지역', grp: '관리·농림·자연환경', bcr: 20, far: [50, 80], tbl: 22, noLand: 1, permit: 'xxxxxxxxxoxxcxxxcxx' }
  ];

  // 별표의 세부 조건. max: 해당 용도 바닥면적 합계 한도(㎡), incl: 한도 값 포함(이하), road: 접해야 하는 도로 너비(m)
  const house90 = '주거 외 용도와 복합한 건축물로서 공동주택 부분이 연면적 합계의 90% 미만이면 금지 대상에서 빠집니다(주상복합).';
  const stay = '일반숙박시설과 생활숙박시설은 주거지역과 차단되거나 조례로 정한 거리 밖에 있을 때만 지을 수 있습니다.';
  const shop = { max: 2000, road: 15, t: '소매시장·상점으로 해당 용도 바닥면적 합계 2,000㎡ 미만이고, 너비 15 m 이상으로 조례가 정한 도로에 접한 대지여야 합니다.' };
  const cleanFab = { lim: 1, t: '인쇄·봉제·컴퓨터 조립 같은 공해 없는 업종의 공장과 지식산업센터만 해당합니다.' };
  const mixed = { warn: 1, v: '단독 공동주택은 불가 · 주상복합은 가능', t: '다만 주거 외 용도와 복합하고 공동주택 부분이 연면적 합계의 90% 미만(조례로 더 낮출 수 있음)인 주상복합은 지을 수 있고, 지자체가 조례로 금지할 수도 있습니다.' };
  const elem = { t: '초등학교는 법령상 가능하고, 유치원·중학교·고등학교는 조례가 정해야 합니다.' };
  const agri = { t: '농업·임업·축산업·수산업용 창고만 지을 수 있습니다.' };
  const NOTE = {
    // 발전시설·자원순환·위험물(국토계획법 시행령 별표 4~11·15·16·21)
    'r1.hazard': { t: '조례로 허용할 수 있는 위험물 시설은 주유소·석유판매소·액화가스 취급소와 판매소·도료류 판매소 등에 한합니다. 위험물 제조소·저장소는 지을 수 없습니다.' },
    'r2.hazard': { t: '조례로 허용할 수 있는 위험물 시설은 주유소·석유판매소·액화가스 취급소와 판매소·도료류 판매소 등에 한합니다. 위험물 제조소·저장소는 지을 수 없습니다.' },
    'r3.hazard': { t: '조례로 허용할 수 있는 위험물 시설은 주유소·석유판매소·액화가스 취급소와 판매소·도료류 판매소 등에 한합니다. 위험물 제조소·저장소는 지을 수 없습니다.' },
    'rs.hazard': { t: '시내버스 차고지 밖의 액화석유가스 충전소와 고압가스 충전소는 법령으로 금지됩니다.' },
    'cc.hazard': { t: '시내버스 차고지 밖의 액화석유가스 충전소와 고압가스 충전소는 법령으로 금지됩니다.' },
    'cg.hazard': { t: '시내버스 차고지 밖의 액화석유가스 충전소와 고압가스 충전소는 법령으로 금지됩니다.' },
    'cn.hazard': { t: '시내버스 차고지 밖의 액화석유가스 충전소와 고압가스 충전소는 법령으로 금지됩니다.' },
    'cd.hazard': { t: '시내버스 차고지 밖의 액화석유가스 충전소와 고압가스 충전소는 법령으로 금지됩니다.' },
    'gp.hazard': { t: '조례로 허용할 수 있는 것은 액화석유가스 충전소와 고압가스 충전·저장소뿐입니다.' },
    'af.hazard': { t: '조례로 허용할 수 있는 것은 액화석유가스 충전소와 고압가스 충전·저장소뿐입니다.' },
    'ga.hazard': { t: '액화석유가스 충전소와 고압가스 충전·저장소는 법령상 지을 수 있고, 그 밖의 위험물 시설은 조례가 정해야 합니다.' },
    'r1x.multi': { t: '연립주택과 다세대주택만 해당합니다.' }, 'r1x.apt': { t: '아파트는 지을 수 없습니다.' },
    'r1x.exhibit': { max: 1000, t: '박물관·미술관·기념관으로 바닥면적 합계 1,000㎡ 미만이어야 합니다.' }, 'r2x.exhibit': { max: 1000, t: '박물관·미술관·기념관으로 바닥면적 합계 1,000㎡ 미만이어야 합니다.' },
    'r1x.religion': { max: 1000, t: '바닥면적 합계 1,000㎡ 미만이어야 합니다.' }, 'r2x.religion': { max: 1000, t: '바닥면적 합계 1,000㎡ 미만이어야 합니다.' },
    'r1x.school': { t: '유치원·초등학교·중학교·고등학교가 해당합니다.' }, 'r2x.school': { t: '유치원·초등학교·중학교·고등학교가 해당합니다.' },
    'r1.apt': { t: '아파트는 제외됩니다. 연립·다세대주택은 지을 수 있습니다.' }, 'r1.office': { lim: 1, max: 3000, t: '업무시설 가운데 오피스텔로서 바닥면적 합계 3,000㎡ 미만인 것만 해당합니다.' },
    'r1.retail': shop, 'r2.retail': shop, 'r3.retail': shop, 'r1.factory': cleanFab, 'r2.factory': cleanFab, 'r3.factory': cleanFab,
    'r1.exhibit': { t: '공연장과 관람장을 뺀 문화 및 집회시설이 해당합니다.' }, 'r1.perform': { t: '공연장과 관람장은 제외됩니다.' },
    'r2.perform': { t: '관람장은 제외됩니다. 공연장은 조례가 정하면 가능합니다.' }, 'r3.perform': { t: '관람장은 제외됩니다. 공연장은 조례가 정하면 가능합니다.' },
    'r1.hospital': { t: '격리병원은 제외됩니다.' }, 'r2.hospital': { t: '격리병원은 제외됩니다.' }, 'r3.hospital': { t: '격리병원은 제외됩니다.' },
    'r2.office': { max: 3000, t: '오피스텔·금융업소·사무소·공공업무시설로 바닥면적 합계 3,000㎡ 미만이어야 합니다.' }, 'r3.office': { max: 3000, incl: 1, t: '바닥면적 합계 3,000㎡ 이하여야 합니다.' },
    'rs.hotel': { t: '준주거지역에서는 숙박시설을 지을 수 없습니다. 주택 밀집지역과 차단되거나 떨어진 생활숙박시설만 예외입니다.' }, 'rs.factory': { t: '대기·수질·소음 배출 기준에 걸리는 공해 업종은 지을 수 없습니다.' },
    'cc.apt': mixed, 'cc.multi': mixed, 'cg.apt': { t: house90 }, 'cg.multi': { t: house90 }, 'cn.apt': { t: house90 }, 'cn.multi': { t: house90 },
    'cc.hotel': { t: stay }, 'cg.hotel': { t: stay }, 'cn.hotel': { t: stay }, 'cd.hotel': { t: stay },
    'cc.factory': { t: '출판·인쇄·금은세공·기록매체복제업 공장만 예외로 가능합니다.' }, 'cg.factory': { t: '공해 업종은 지을 수 없습니다.' }, 'cn.factory': { t: '공해 업종은 지을 수 없습니다.' },
    'cn.retail': { t: '바닥면적 합계 3,000㎡ 이상인 판매시설은 조례로 금지할 수 있습니다.' }, 'cd.hospital': { t: '유통상업지역에서는 의료시설을 지을 수 없습니다.' },
    'ix.retail': { lim: 1, t: '그 지역 공장에서 만든 제품을 파는 판매시설만 해당합니다.' }, 'ig.retail': { lim: 1, t: '그 지역 공장에서 만든 제품을 파는 판매시설만 해당합니다.' },
    'ix.exhibit': { lim: 1, t: '산업전시장과 박람회장만 해당합니다.' }, 'ix.research': { lim: 1, t: '공업 관련 연구소·직업훈련소·기술계 학원만 해당합니다.' },
    'ig.office': { lim: 1, t: '지식산업센터에 입주하는 지원시설인 일반업무시설만 해당합니다.' }, 'is.factory': { t: '해당 용도 바닥면적 합계 5,000㎡ 이상인 공장은 조례로 금지할 수 있습니다.' },
    'gp.school': elem, 'mp.school': elem, 'ma.school': elem, 'af.school': { t: '초등학교만 해당합니다.' }, 'ne.school': { t: '초등학교만 해당합니다.' }, 'ga.school': { t: '유치원·초등학교는 법령상 가능하고, 중·고등학교는 조례가 정해야 합니다.' },
    'gp.warehouse': agri, 'mp.warehouse': agri, 'ma.warehouse': agri, 'af.warehouse': agri,
    'ga.research': { lim: 1, t: '농림수산업 관련 연구소·교육원·직업훈련소만 해당합니다.' }, 'ga.factory': { lim: 1, t: '도정·식품·1차산업 가공·첨단업종 공장만 해당합니다.' },
    'gn.retail': { lim: 1, t: '농수산물공판장·직판장 같은 한정된 판매시설만 해당합니다.' }, 'gn.hotel': { lim: 1, t: '관광지·관광단지 안에 짓는 것만 해당합니다.' },
    'gn.factory': { lim: 1, t: '첨단업종·지식산업센터·도정·식품 공장 같은 한정된 공장만 해당합니다.' }, 'ma.factory': { lim: 1, t: '도정·식품·제재업 같은 한정된 공장만 해당합니다.' },
    'mg.factory': { t: '성장관리계획이나 지구단위계획이 수립된 지역에서, 공해 업종이 아닐 때만 가능합니다.' }, 'mg.retail': { t: '성장관리계획·지구단위계획 지역의 3,000㎡ 미만 판매시설만 예외입니다.' },
    'mg.office': { t: '계획관리지역에서는 업무시설을 지을 수 없습니다.' }, 'ne.religion': { lim: 1, t: '지목이 종교용지인 토지에 짓는 것만 해당합니다.' }
  };

  // 내화구조 성능기준(시간) — 피난방화규칙 별표 1. [12층·50 m 초과, 12층·50 m 이하, 4층·20 m 이하] × { 보·기둥, 바닥, 내력벽 }
  const FIRE = {
    gen: { name: '일반시설', bc: [3, 2, 1], fl: [2, 2, 1], wall: [3, 2, 1] },
    res: { name: '주거시설(주택·숙박·의료)', bc: [3, 2, 1], fl: [2, 2, 1], wall: [2, 2, 1] },
    ind: { name: '산업시설(공장·창고)', bc: [3, 2, 1], fl: [2, 2, 1], wall: [2, 2, 1] }
  };
  // 승용승강기(설비규칙 별표 1의2): 6층 이상 거실면적 합계 3,000㎡ 이하의 대수, 초과분을 나누는 면적
  const EV = { 1: { base: 2, per: 2000, n: '공연장·집회장·관람장, 판매, 의료' }, 2: { base: 1, per: 2000, n: '전시장, 업무, 숙박' }, 3: { base: 1, per: 3000, n: '공동주택, 교육연구, 그 밖의 시설' } };

  // 읽은 법령과 기준일
  const LAWS = [
    { n: '건축법', d: '법률 제21901호(2026. 9. 8.). 제61조제1항 개정분은 2026. 11. 12. 시행', u: 'https://www.law.go.kr/법령/건축법' },
    { n: '건축법 시행령', d: '대통령령 제36817호, 시행 2026. 11. 12. 별표 2 포함', u: 'https://www.law.go.kr/법령/건축법시행령' },
    { n: '건축물의 피난·방화구조 등의 기준에 관한 규칙', d: '시행 2026. 10. 6. 별표 1 포함', u: 'https://www.law.go.kr/법령/건축물의피난ㆍ방화구조등의기준에관한규칙' },
    { n: '건축물의 구조기준 등에 관한 규칙', d: '시행 2024. 12. 17. 별표 8·10·11·12 포함', u: 'https://www.law.go.kr/법령/건축물의구조기준등에관한규칙' },
    { n: '건축물의 설비기준 등에 관한 규칙', d: '별표 1의2(개정 2026. 8. 24.)', u: 'https://www.law.go.kr/법령/건축물의설비기준등에관한규칙' },
    { n: '국토의 계획 및 이용에 관한 법률', d: '제52·54·76~78조', u: 'https://www.law.go.kr/법령/국토의계획및이용에관한법률' },
    { n: '국토의 계획 및 이용에 관한 법률 시행령', d: '시행 2026. 12. 3. 별표 2~22 전부', u: 'https://www.law.go.kr/법령/국토의계획및이용에관한법률시행령' },
    { n: '주차장법 시행령', d: '시행 2026. 8. 28. 별표 1', u: 'https://www.law.go.kr/법령/주차장법시행령' },
    { n: '지하안전관리에 관한 특별법 시행령', d: '제13·23조', u: 'https://www.law.go.kr/법령/지하안전관리에관한특별법시행령' },
    { n: '초고층 및 지하연계 복합건축물 재난관리에 관한 특별법', d: '제2·6조', u: 'https://www.law.go.kr/법령/초고층및지하연계복합건축물재난관리에관한특별법' },
    { n: '주택건설기준 등에 관한 규정', d: '제14조의2(개정 2026. 5. 6.)', u: 'https://www.law.go.kr/법령/주택건설기준등에관한규정' },
    { n: '건설기술 진흥법 시행령', d: '제98조', u: 'https://www.law.go.kr/법령/건설기술진흥법시행령' },
    { n: '서울특별시 도시계획 조례', d: '시행 2026. 7. 13. 제44·48·49조', u: 'https://www.law.go.kr/자치법규/서울특별시도시계획조례' },
    { n: '서울특별시 건축 조례', d: '시행 2026. 11. 12. 제24·26·35조', u: 'https://www.law.go.kr/자치법규/서울특별시건축조례' },
    { n: '소방시설 설치 및 관리에 관한 법률 시행령', d: '별표 4(개정 2026. 9. 29.)·별표 7, 제9조', u: 'https://www.law.go.kr/법령/소방시설설치및관리에관한법률시행령' },
    { n: '장애인·노인·임산부 등의 편의증진 보장에 관한 법률 시행령', d: '별표 1(개정 2024. 9. 19.)·별표 2(개정 2026. 11. 10.)', u: 'https://www.law.go.kr/법령/장애인ㆍ노인ㆍ임산부등의편의증진보장에관한법률시행령' },
    { n: '녹색건축물 조성 지원법 시행령', d: '제10조·제11조의3·제12조, 별표 1(개정 2025. 10. 1.)', u: 'https://www.law.go.kr/법령/녹색건축물조성지원법시행령' },
    { n: '도시교통정비 촉진법 시행령', d: '별표 1(개정 2024. 2. 6.) 교통영향평가 대상', u: 'https://www.law.go.kr/법령/도시교통정비촉진법시행령' },
    { n: '지하안전관리에 관한 특별법 시행령', d: '제13조·제23조 지하안전평가 대상', u: 'https://www.law.go.kr/법령/지하안전관리에관한특별법시행령' },
    { n: '초고층 및 지하연계 복합건축물 재난관리에 관한 특별법', d: '제2조·제6조 사전재난영향평가', u: 'https://www.law.go.kr/법령/초고층및지하연계복합건축물재난관리에관한특별법' },
    { n: '경관법', d: '제28조 건축물의 경관 심의', u: 'https://www.law.go.kr/법령/경관법' },
    { n: '교육환경 보호에 관한 법률', d: '제6조 교육환경평가', u: 'https://www.law.go.kr/법령/교육환경보호에관한법률' },
    { n: '주택건설기준 등에 관한 규정', d: '제14조의2·제15조·제25조·제27조·제55조의2', u: 'https://www.law.go.kr/법령/주택건설기준등에관한규정' },
    { n: '주택법 시행령', d: '제27조 사업계획승인 대상', u: 'https://www.law.go.kr/법령/주택법시행령' }
  ];

  const api = { CATS, USE, ZONES, NOTE, FIRE, EV, LAWS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BimLawData = api;
})(typeof self !== 'undefined' ? self : this);
