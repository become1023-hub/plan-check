/* data.js — 검토 기준값. 금액 단위는 만원, 길이는 m, 하중은 kN/㎡. 단가는 2026년 말 수준의 개략값이다.
   구조 형식의 스팬·춤·높이 기준에는 근거 표시(basis)를 붙였다: 기준(법·KDS), 문헌(예비 설계 경험식), 사례(국내 실적),
   레퍼런스(BIM·AI 건설 시뮬레이터의 공법 규칙), 가정(근거 자료 없이 정한 값). */
(function (root) {
  'use strict';

  // 용도 묶음과 목록(사용자와 확정). 레퍼런스 사이트의 17종에 교육·생활·기타 6종을 더한 23종.
  const USE_GROUPS = [
    { id: 'live', name: '주거·복합' }, { id: 'city', name: '업무·상업·숙박' }, { id: 'civic', name: '문화·의료' },
    { id: 'tech', name: '첨단 산업' }, { id: 'infra', name: '데이터·물류' }, { id: 'plant', name: '플랜트' },
    { id: 'etc', name: '교육·생활·기타' }
  ];
  // fh 기준 층고, ceil 필요한 천장고, mep 천장 속 설비 공간, ff 바닥 마감 두께, span 통상 기둥 간격,
  // fin/mech/elec/special 연면적당 단가(만원/㎡), finF 마감 공기 계수, comm 시운전 일수,
  // elevPer 승강기 1대당 면적, bench ㎡당 총공사비 참고 범위(만원/㎡). sys는 대표 구조 형식(레퍼런스 사이트의 용도별 대표 구조를 따름).
  const USES = [
    { id: 'apt', grp: 'live', name: '공동주택', fh: 2.9, ceil: 2.3, mep: 0.12, ff: 0.12, span: 5.0, sys: 'rcwall', env: 'stucco', fin: 68, mech: 33, elec: 23, special: 3, finF: 1.0, comm: 30, elevPer: 2500, bench: [230, 330] },
    { id: 'office', grp: 'city', name: '업무시설 (오피스)', fh: 4.0, ceil: 2.7, mep: 0.5, ff: 0.1, span: 9.0, sys: 'hybrid', env: 'cw_unit', fin: 52, mech: 55, elec: 42, special: 5, finF: 1.0, comm: 45, elevPer: 3000, bench: [300, 460] },
    { id: 'retail', grp: 'city', name: '상업시설 (복합몰)', fh: 5.0, ceil: 3.5, mep: 0.6, ff: 0.08, span: 9.0, sys: 'steel', env: 'metal', fin: 48, mech: 50, elec: 38, special: 4, finF: 0.95, comm: 30, elevPer: 3500, bench: [250, 400] },
    { id: 'hotel', grp: 'city', name: '호텔·리조트', fh: 3.4, ceil: 2.5, mep: 0.35, ff: 0.08, span: 8.0, sys: 'rcwall', env: 'stone', fin: 88, mech: 58, elec: 40, special: 10, finF: 1.25, comm: 45, elevPer: 3000, bench: [380, 620] },
    { id: 'museum', grp: 'civic', name: '박물관·미술관', fh: 6.0, ceil: 4.0, mep: 0.7, ff: 0.1, span: 12.0, sys: 'rcframe', env: 'stone', fin: 76, mech: 65, elec: 48, special: 25, finF: 1.3, comm: 60, elevPer: 5000, bench: [420, 700] },
    { id: 'hall', grp: 'civic', name: '공연장·아레나', fh: 6.0, ceil: 4.5, mep: 0.9, ff: 0.1, span: 25.0, sys: 'truss', env: 'metal', fin: 82, mech: 65, elec: 55, special: 60, finF: 1.35, comm: 75, elevPer: 5000, bench: [480, 850] },
    { id: 'hospital', grp: 'civic', name: '종합병원', fh: 4.3, ceil: 2.6, mep: 0.75, ff: 0.08, span: 8.4, sys: 'rcframe', env: 'metal', fin: 62, mech: 90, elec: 62, special: 30, finF: 1.35, comm: 90, elevPer: 2500, bench: [450, 700] },
    { id: 'lab', grp: 'tech', name: 'R&D 캠퍼스', fh: 4.5, ceil: 2.7, mep: 0.8, ff: 0.1, span: 9.0, sys: 'rcframe', env: 'metal', fin: 55, mech: 72, elec: 55, special: 15, finF: 1.2, comm: 75, elevPer: 4000, bench: [420, 680] },
    { id: 'fab', grp: 'tech', name: '반도체 팹', fh: 8.0, ceil: 4.5, mep: 2.2, ff: 0.6, span: 12.0, sys: 'truss', env: 'metal', fin: 40, mech: 260, elec: 140, special: 120, finF: 1.5, comm: 120, elevPer: 8000, bench: [900, 2000] },
    { id: 'datacenter', grp: 'infra', name: '데이터센터', fh: 6.0, ceil: 3.6, mep: 1.2, ff: 0.6, span: 10.0, sys: 'pc', env: 'metal', fin: 30, mech: 330, elec: 420, special: 40, finF: 1.4, comm: 120, elevPer: 8000, bench: [1100, 2400] },
    { id: 'logistics', grp: 'infra', name: '물류센터', fh: 10.0, ceil: 8.5, mep: 0.5, ff: 0.05, span: 11.0, sys: 'pc', env: 'sandwich', fin: 14, mech: 20, elec: 16, special: 6, finF: 0.7, comm: 30, elevPer: 15000, bench: [150, 260] },
    { id: 'school', grp: 'etc', name: '학교', fh: 3.9, ceil: 2.7, mep: 0.4, ff: 0.08, span: 8.1, sys: 'rcframe', env: 'brick', fin: 52, mech: 42, elec: 33, special: 4, finF: 0.95, comm: 30, elevPer: 6000, bench: [270, 380] },
    { id: 'library', grp: 'etc', name: '도서관', fh: 4.5, ceil: 3.0, mep: 0.5, ff: 0.08, span: 8.4, sys: 'rcframe', env: 'metal', fin: 68, mech: 55, elec: 42, special: 13, finF: 1.1, comm: 30, elevPer: 5000, bench: [330, 480] },
    { id: 'house', grp: 'etc', name: '다세대·소규모 주거', fh: 2.9, ceil: 2.3, mep: 0.12, ff: 0.12, span: 5.0, sys: 'rcframe', env: 'brick', fin: 60, mech: 26, elec: 18, special: 0, finF: 0.9, comm: 20, elevPer: 2500, bench: [220, 330] },
    { id: 'gym', grp: 'etc', name: '체육관·수영장', fh: 9.0, ceil: 7.0, mep: 0.6, ff: 0.1, span: 35.0, sys: 'truss', env: 'metal', fin: 55, mech: 55, elec: 30, special: 21, finF: 1.0, comm: 45, elevPer: 8000, bench: [320, 520] },
    { id: 'religion', grp: 'etc', name: '종교·문화집회', fh: 5.0, ceil: 3.5, mep: 0.5, ff: 0.08, span: 18.0, sys: 'steel', env: 'brick', fin: 60, mech: 40, elec: 30, special: 10, finF: 1.1, comm: 30, elevPer: 5000, bench: [300, 520] },
    { id: 'factory', grp: 'etc', name: '일반 공장', fh: 8.0, ceil: 6.0, mep: 0.8, ff: 0.05, span: 15.0, sys: 'steel', env: 'sandwich', fin: 22, mech: 35, elec: 35, special: 10, finF: 0.75, comm: 45, elevPer: 12000, bench: [180, 320] },
    // 아래 6개 용도는 공개된 기준 자료가 거의 없어 층고·스팬·단가·하중을 가정값으로 정했다(asm). 대표 구조는 레퍼런스 사이트의 용도별 대표 구조를 따랐다.
    { id: 'mixed', grp: 'live', name: '복합개발 (MXD)', asm: '주거 55% · 업무 25% · 판매 20%가 섞인 복합 건물로 보고 층고·단가·하중을 정했습니다.', fh: 3.6, ceil: 2.5, mep: 0.4, ff: 0.1, span: 8.4, sys: 'hybrid', env: 'cw_unit', fin: 62, mech: 48, elec: 36, special: 6, finF: 1.1, comm: 45, elevPer: 2800, bench: [280, 420] },
    { id: 'battery', grp: 'tech', name: '이차전지 공장', asm: '전극·조립·화성 공정이 이어지는 생산동으로 보고 층고·단가·하중을 정했습니다. 드라이룸 설비는 설비 단가에 넣었습니다.', fh: 8.0, ceil: 5.0, mep: 1.8, ff: 0.1, span: 12.0, sys: 'pc', env: 'sandwich', fin: 28, mech: 85, elec: 50, special: 20, finF: 1.2, comm: 90, elevPer: 12000, bench: [250, 420] },
    { id: 'bio', grp: 'tech', name: '바이오의약 공장', asm: 'GMP 청정 구역이 있는 생산동으로 보고 층고·단가·하중을 정했습니다. 밸리데이션 기간은 시운전 일수에 넣었습니다.', fh: 6.5, ceil: 3.0, mep: 2.0, ff: 0.1, span: 9.0, sys: 'rcframe', env: 'metal', fin: 60, mech: 260, elec: 110, special: 110, finF: 1.5, comm: 150, elevPer: 6000, bench: [600, 950] },
    { id: 'chem', grp: 'plant', name: '석유화학 플랜트', asm: '공정 구조물과 제어동 같은 건물 부분만 다룹니다. 증류탑·탱크·배관은 건축물이 아니어서 구조 검토에서 빠지고, 단가에만 공정 설비 몫을 가정해 넣었습니다.', fh: 7.0, ceil: 5.0, mep: 1.0, ff: 0.05, span: 9.0, sys: 'steel', env: 'metal', fin: 15, mech: 420, elec: 160, special: 350, finF: 1.3, comm: 180, elevPer: 15000, bench: [900, 1400] },
    { id: 'power', grp: 'plant', name: '발전 (LNG·수소)', asm: '터빈동 같은 건물 부분만 다룹니다. 터빈·보일러의 기초와 연돌은 별도 구조물이어서 구조 검토에서 빠지고, 단가에만 발전 설비 몫을 가정해 넣었습니다.', fh: 12.0, ceil: 10.0, mep: 1.0, ff: 0.05, span: 27.0, sys: 'truss', env: 'metal', fin: 15, mech: 380, elec: 260, special: 260, finF: 1.2, comm: 180, elevPer: 15000, bench: [800, 1300] },
    { id: 'water', grp: 'plant', name: '수처리 시설', asm: '기계·전기실과 관리동 같은 건물 부분만 다룹니다. 수조는 수심 1 m마다 약 10 kN/㎡의 수압을 받는 별도 구조물이어서 구조 검토에서 빠집니다.', fh: 6.0, ceil: 4.5, mep: 0.8, ff: 0.05, span: 8.0, sys: 'rcframe', env: 'metal', fin: 20, mech: 200, elec: 90, special: 110, finF: 1.0, comm: 120, elevPer: 15000, bench: [400, 650] }
  ];
  // 목록에는 확정했지만 층고·단가 기준을 아직 정하지 않아 고를 수 없는 용도
  const USES_PENDING = [];

  /* 구조 형식 10종. 레퍼런스 사이트의 지상 골조 시스템 8종(건물용)에 무량판과 목구조를 더했다.
     ecoLo~ecoHi 경제 스팬, maxSpan 만들 수 있는 한계, ecoFloors/maxFloors 층수, beam·slab 스팬 대비 춤 비율(incl: 보 춤에 슬래브 포함),
     wet 현장 타설(거푸집·동바리·동절기 영향), bearing 벽이나 모듈이 하중을 받음(기둥 검토 생략), mepIn 설비가 구조 춤 안을 지남,
     w 층당 평균 하중, cost 지상 골조 단가(만원/㎡), cycle 층당 골조 일수(달력일), prov 단가·공기가 임시값,
     kds 내진설계범주 D에서의 높이 제한(m), fit 흔히 쓰는 용도, only 이 용도에만 맞음, avoid 불리한 용도와 이유. */
  const SYSTEMS = [
    {
      id: 'rcwall', name: '철근콘크리트 벽식', short: 'RC 벽식', mat: 'rc', wet: true, bearing: true,
      ecoLo: 3, ecoHi: 6, maxSpan: 8, ecoFloors: 35, maxFloors: 60, beam: 0, slab: 28, slabMin: 0.21, w: 13.5, cost: 56, cycle: 9, cantOk: 1.8, cantMax: 3,
      kds: { h: 60, what: '철근콘크리트 보통전단벽', fix: '벽체를 특수전단벽 상세로 설계' },
      only: ['apt', 'house', 'hotel'], onlyWhy: '벽식은 내력벽 자리가 고정돼서, 넓은 실이나 바뀌는 평면이 필요한 용도에는 맞지 않습니다.',
      trade: '벽을 옮길 수 없어 평면을 바꾸기 어렵고, 층간 소음이 벽을 타고 전달됩니다.',
      memo: '벽과 슬래브가 하중을 받는 국내 아파트의 표준 형식', basis: { span: '사례·가정', depth: '사례', floors: '기준·레퍼런스' }
    },
    {
      id: 'rcframe', name: '철근콘크리트 라멘조', short: 'RC 라멘', mat: 'rc', wet: true, incl: true,
      ecoLo: 6, ecoHi: 9, maxSpan: 12, ecoFloors: 20, maxFloors: 30, beam: 12, slab: 40, slabMin: 0.15, w: 13, cost: 66, cycle: 16, cantOk: 2.5, cantMax: 5,
      kds: { h: 30, what: '철근콘크리트 보통모멘트골조', fix: '중간·특수모멘트골조 상세를 쓰거나 코어 전단벽을 함께 사용' },
      fit: ['school', 'library', 'museum', 'hospital', 'lab', 'office', 'retail', 'house', 'hotel', 'religion', 'factory', 'apt', 'bio', 'water'],
      trade: '보 때문에 층고가 커지고, 습식 공사라 층당 공기가 깁니다.',
      memo: '기둥과 보로 받치는 가장 일반적인 형식', basis: { span: '문헌', depth: '문헌', floors: '문헌·기준' }
    },
    {
      id: 'flat', name: '무량판 (플랫 플레이트)', short: '무량판', mat: 'rc', wet: true,
      ecoLo: 6, ecoHi: 9, maxSpan: 10.5, ecoFloors: 35, maxFloors: 50, beam: 0, slab: 30, slabMin: 0.23, w: 12.5, cost: 66, cycle: 11, cantOk: 2.0, cantMax: 3.5,
      kds: { h: 60, what: '코어를 이루는 철근콘크리트 보통전단벽', fix: '코어 벽을 특수전단벽 상세로 설계' },
      fit: ['apt', 'office', 'retail', 'hotel', 'house'], avoid: { fab: '장비 하중이 크고 스팬이 길어 슬래브가 지나치게 두꺼워집니다.', datacenter: '바닥 하중이 커서 기둥 둘레 뚫림 전단이 불리합니다.', logistics: '바닥 하중과 스팬이 커서 보가 있는 형식이 유리합니다.' },
      trade: '기둥 둘레 전단 보강을 빠뜨리면 위험하고, 횡력은 코어 벽이 따로 받아야 합니다.',
      memo: '보 없이 기둥이 슬래브를 직접 받침. 층고를 줄일 수 있음', basis: { span: '문헌', depth: '문헌', floors: '가정' }
    },
    {
      id: 'hybrid', name: 'RC 코어 + 철골', short: 'RC 코어+철골', mat: 'steel', wet: false, incl: true, prov: true,
      ecoLo: 9, ecoHi: 15, maxSpan: 20, ecoFloors: 60, maxFloors: 100, beam: 21, slab: 0, slabMin: 0.15, w: 9.5, cost: 92, cycle: 8, cantOk: 3.5, cantMax: 8,
      fit: ['office', 'hotel', 'apt', 'hospital', 'mixed'], lowRise: 15,
      trade: '코어와 철골의 시공 순서·접합 관리가 필요하고 강재 가격 변동에 민감합니다.',
      memo: '콘크리트 코어가 횡력을, 외곽 철골이 바닥을 받는 고층 업무시설의 대표 형식', basis: { span: '문헌', depth: '문헌', floors: '문헌' }
    },
    {
      id: 'src', name: '철골철근콘크리트(SRC)조', short: 'SRC조', mat: 'src', wet: true, incl: true,
      ecoLo: 8, ecoHi: 14, maxSpan: 18, ecoFloors: 60, maxFloors: 90, beam: 16, slab: 0, slabMin: 0.15, w: 11.5, cost: 90, cycle: 15, cantOk: 3.5, cantMax: 8,
      fit: ['office', 'hotel', 'hospital', 'fab', 'datacenter', 'retail', 'museum', 'mixed'],
      trade: '철골과 철근이 만나는 접합부 시공이 복잡하고 공기가 깁니다.',
      memo: '철골 둘레에 철근콘크리트를 입힌 형식. 큰 하중과 긴 스팬에 씀', basis: { span: '가정', depth: '가정', floors: '가정' }
    },
    {
      id: 'steel', name: '철골조 + 데크', short: '철골', mat: 'steel', wet: false, incl: true,
      ecoLo: 8, ecoHi: 15, maxSpan: 20, ecoFloors: 30, maxFloors: 60, beam: 21, slab: 0, slabMin: 0.15, w: 9, cost: 90, cycle: 9, cantOk: 3.5, cantMax: 8,
      fit: ['office', 'retail', 'factory', 'logistics', 'religion', 'gym', 'lab', 'school', 'museum', 'library', 'chem', 'power', 'battery'],
      avoid: { apt: '철골 바닥은 가볍고 잘 울려 주거에서는 층간 소음과 진동을 잡기 어렵습니다.', house: '철골 바닥은 가볍고 잘 울려 주거에서는 층간 소음과 진동을 잡기 어렵습니다.', hotel: '객실 사이 소음·진동 차단이 불리합니다.', hospital: '진동에 민감한 의료 장비와 병실에 불리합니다.' },
      trade: '내화 피복과 바닥 진동 검토가 필요하고 강재 가격 변동에 민감합니다.',
      memo: '공장 제작한 기둥·보를 조립하고 데크 위에 슬래브를 침', basis: { span: '문헌', depth: '문헌', floors: '문헌·가정' }
    },
    {
      id: 'pc', name: '프리캐스트 콘크리트(PC)', short: 'PC', mat: 'rc', wet: false, incl: true, prov: true,
      ecoLo: 8, ecoHi: 12, maxSpan: 18, ecoFloors: 10, maxFloors: 30, beam: 15, slab: 0, slabMin: 0.25, w: 12, cost: 68, cycle: 6, cantOk: 2.0, cantMax: 4,
      fit: ['logistics', 'fab', 'datacenter', 'retail', 'lab', 'factory', 'battery'],
      avoid: { apt: '국내 PC 공동주택은 접합부 누수와 층간 소음 검증이 진행 중이고 생산 공장 수급도 제약입니다.', house: '소규모 현장은 부재 종류에 비해 물량이 적어 공장 제작의 이점이 작습니다.', hospital: '의료 설비용 개구부와 용도 변경이 잦아 미리 만든 부재가 불리합니다.' },
      trade: '부재 운반·양중 계획과 접합부 품질 관리가 필요하고, 형태가 반복되지 않으면 비싸집니다.',
      memo: '공장에서 만든 기둥·보·슬래브를 현장에서 조립. 반복되는 큰 평면에 유리', basis: { span: '문헌·사례', depth: '문헌', floors: '가정' }
    },
    {
      id: 'modular', name: '모듈러 (OSC)', short: '모듈러', mat: 'steel', wet: false, bearing: true, prov: true,
      ecoLo: 3, ecoHi: 4, maxSpan: 6, ecoFloors: 12, maxFloors: 20, beam: 0, slab: 0, slabMin: 0.45, w: 5, cost: 92, cycle: 4, cantOk: 1.5, cantMax: 3,
      only: ['apt', 'house', 'hotel', 'hospital', 'school'], onlyWhy: '모듈러는 같은 크기의 실이 반복되는 용도에 맞습니다. 큰 실이나 층마다 다른 평면에는 이점이 없습니다.',
      trade: '모듈 크기가 도로 운반 폭에 묶여 실 폭이 제한되고, 13층부터는 3시간 내화가 필요합니다.',
      memo: '공장에서 마감까지 끝낸 상자형 모듈을 쌓음', basis: { span: '가정', depth: '가정', floors: '사례·기준' }
    },
    {
      id: 'truss', name: '대공간 철골 트러스', short: '트러스', mat: 'steel', wet: false, mepIn: true,
      ecoLo: 20, ecoHi: 60, maxSpan: 130, ecoFloors: 3, maxFloors: 6, beam: 13, slab: 0, slabMin: 0.15, w: 6.5, cost: 122, cycle: 14, cantOk: 6, cantMax: 15,
      only: ['hall', 'gym', 'museum', 'retail', 'fab', 'logistics', 'datacenter', 'factory', 'religion', 'power', 'battery', 'chem'], onlyWhy: '대공간 트러스는 기둥 없는 큰 공간이 필요한 용도의 형식입니다. 일반 실 위주 건물에는 과합니다.',
      trade: '트러스 춤만큼 건물이 높아지고, 지상 조립·인양 같은 특수 공법이 필요합니다.',
      memo: '삼각형으로 짠 깊은 부재로 20 m가 넘는 무주 공간을 덮음', basis: { span: '문헌·사례', depth: '문헌', floors: '가정' }
    },
    {
      id: 'timber', name: '목구조 (글루램·CLT)', short: '목구조', mat: 'timber', wet: false,
      ecoLo: 4, ecoHi: 8, maxSpan: 12, ecoFloors: 7, maxFloors: 18, beam: 16, slab: 0, slabMin: 0.2, w: 6, cost: 102, cycle: 8, cantOk: 2.0, cantMax: 4,
      fit: ['house', 'school', 'library', 'religion', 'office', 'museum', 'lab'],
      avoid: { fab: '진동·청정 조건과 큰 장비 하중에 맞추기 어렵습니다.', datacenter: '바닥 하중과 내화 조건에 불리합니다.', logistics: '바닥 하중과 스팬이 커서 목구조로는 부재가 지나치게 커집니다.' },
      trade: '내화·차음·수분 관리 설계가 따로 필요하고, 국내 고층 시공 경험이 적습니다.',
      memo: '집성재 기둥·보와 CLT 바닥. 가볍고 탄소 배출이 적음', basis: { span: '가정', depth: '문헌', floors: '사례' }
    }
  ];

  // 구조 기준의 출처
  const SOURCES = [
    { tag: '기준', t: '건축물 내진설계기준 KDS 41 17 00 — 표 6.2-1 지진력저항시스템의 높이 제한', u: 'https://www.kcsc.re.kr/standardCode/viewer/KDS%2041%2017%2000:2022-10-11' },
    { tag: '기준', t: '건축법 시행령 제2조 제18호 — 특수구조 건축물(3 m 이상 돌출, 기둥 사이 20 m 이상, 무량판)', u: 'https://www.molit.go.kr/USR/policyTarget/dtl.jsp?idx=682' },
    { tag: '문헌', t: 'SteelConstruction.info — 철골 보·트러스의 스팬 대비 춤 비율', u: 'https://steelconstruction.info/resources-for-students/framing-schematics/' },
    { tag: '문헌', t: 'SteelConstruction.info — Long-span beams(장스팬 보 형식별 경제 스팬)', u: 'https://steelconstruction.info/topics/design/long-span-beams/' },
    { tag: '문헌', t: 'Rules of Thumb for Steel Design (ASCE Structures Congress 2004)', u: 'https://engineering.purdue.edu/~frosch/ftp/Talbott/11%20-%20References/files/ASCE%20Structures%20Congress%202004/PDFs/st04-3359.pdf' },
    { tag: '문헌', t: 'The Concrete Centre — Economic Concrete Frame Elements 기반 Concept 안내(자료 범위 12 m)', u: 'https://www.concretecentre.com/Resources/Concrete-Quarterly-New/Past-Issues/Concept4_UserGuide_Sept20.aspx' },
    { tag: '문헌', t: '콘크리트 보·슬래브 예비 치수 경험식 모음(스팬/춤, 권장 최대 스팬)', u: 'http://gmconsult.wikidot.com/technical' },
    { tag: '문헌', t: 'RIBA Journal — How far can you go(보와 트러스가 갈리는 스팬)', u: 'https://ribaj.com/intelligence/how-far-can-you-go' },
    { tag: '문헌', t: 'Ali & Moon (2018) Advances in Structural Systems for Tall Buildings', u: 'https://www.mdpi.com/2075-5309/8/8/104' },
    { tag: '문헌', t: '장스팬 구조 형식별 스팬 범위 조사(국내 논문)', u: 'https://koreascience.or.kr/article/JAKO200210912357090.page' },
    { tag: '사례', t: '정책브리핑 — 벽식·기둥식·무량판 구조의 특징', u: 'https://www.korea.kr/multi/mediaNewsView.do?newsId=148920228' },
    { tag: '사례', t: '국내 최고층 모듈러 주택 13층(용인 영덕, 2023)', u: 'https://mobile.newsis.com/view/NISX20230627_0002354247' },
    { tag: '사례', t: '국내 최고층 목조 건축 7층·28 m(대전 산림복지종합교육센터)', u: 'https://www.news1.kr/amp/local/daejeon-chungnam/5914901' },
    { tag: '사례', t: '반도체 공장용 18 m 장경간 PC 합성보(콘크리트학회지)', u: 'https://koreascience.kr/article/JAKO201620136946640.pdf' },
    { tag: '교재', t: '건축구조역학 교재(올려 주신 PDF) — 단면의 성질, 보의 응력·처짐, 기둥의 좌굴, 부정정보 공식' },
    { tag: '기준', t: '건축물 설계하중 KDS 41 12 00 — 표 3.2-1 기본등분포활하중, 활하중 저감', u: 'https://civilengr.kr/doc/KDS/411200' },
    { tag: '기준', t: '건축물 내진설계기준 KDS 41 17 00 전문 — 지반증폭계수, 내진설계범주, 고유주기 약산식, 허용층간변위', u: 'https://www.kim2kie.com/res/html/0_formula/00%20Dynamics/KDS%2041/KDS%2041%2017%2000.pdf' },
    { tag: '기준', t: '콘크리트구조 사용성 설계기준 KDS 14 20 30 — 처짐을 계산하지 않는 경우의 최소 두께, 최대 허용처짐', u: 'https://civilengr.kr/doc/KDS/142030' },
    { tag: '기준', t: '강구조설계 일반사항 KDS 14 31 05 — 강재의 재료강도와 탄성계수 210,000 MPa', u: 'https://civilengr.kr/doc/KDS/143105' },
    { tag: '기준', t: '목구조 재료 및 허용응력 KDS 41 50 10 — 구조용 집성재의 기준허용응력', u: 'https://civilengr.kr/doc/KDS/415010' },
    { tag: '기준', t: '건축물의 구조기준 등에 관한 규칙(현행, 2024. 12. 17. 개정) — 별표 8 지반 허용지내력, 별표 10 지진구역, 별표 11 중요도, 별표 12 내진등급', u: 'https://www.law.go.kr/법령/건축물의구조기준등에관한규칙' },
    { tag: '문헌', t: 'KBC 2008 콘크리트구조 주요 개정내용 — 콘크리트 탄성계수 식', u: 'https://koreascience.kr/article/JAKO200744948295853.pdf' },
    { tag: '문헌', t: '서울대 강구조 강의 노트 — 오일러 좌굴과 압축재 강도 곡선', u: 'https://ocw.snu.ac.kr/sites/default/files/NOTE/4_Preview%20and%20Brief%20Summary%20of%20Frame%20Stability.pdf' },
    { tag: '문헌', t: '지진응답계수 산정식 정리(국내 논문)', u: 'https://koreascience.kr/article/JAKO201213956028817.pdf' },
    { tag: '레퍼런스', t: 'BIM·AI 건설 시뮬레이터 — 지상 골조 시스템 10종과 용도별 적용 규칙', u: 'https://github.com/jsuggp1234/bim-ai-sim' }
  ];

  // 외장: 외피 면적당 단가(만원/㎡, 창호 포함)
  const ENVELOPES = [
    { id: 'cw_unit', name: '유닛 커튼월', cost: 118 },
    { id: 'cw_stick', name: '스틱 커튼월', cost: 88 },
    { id: 'metal', name: '금속 패널 + 창호', cost: 66 },
    { id: 'stone', name: '석재 + 창호', cost: 62 },
    { id: 'timber', name: '목재 사이딩·루버 + 창호', cost: 58 },
    { id: 'brick', name: '치장 벽돌 + 창호', cost: 46 },
    { id: 'exposed', name: '노출 콘크리트 + 창호', cost: 38 },
    { id: 'stucco', name: '외단열 미장 + 창호', cost: 26 },
    { id: 'sandwich', name: '샌드위치 패널', cost: 15 }
  ];

  // 지반: qa 허용 지내력(kPa), excav 터파기 단가(만원/㎥), f 토공 공기 계수
  // 지반: 「건축물의 구조기준 등에 관한 규칙」 별표 8(개정 2021.8.27., law.go.kr 원문 확인)의 분류와 장기 허용 지내력(kN/㎡). 연약 지반은 표에 없는 값(가정).
  // sc는 내진설계용 지반 종류. 기반암 깊이를 모르므로 암반은 S1, 그 밖은 S4, 연약 지반은 S5로 가정했다.
  // excav·f는 굴착 단가·공기 계수(단가·공정 단계에서 확정할 값).
  const SOILS = [
    { id: 'hard', name: '경암반(화강암·편마암 등)', qa: 4000, rock: true, sc: 'S1', excav: 6.5, f: 1.5 },
    { id: 'rock2', name: '연암반(판암·편암 등 수성암)', qa: 2000, rock: true, sc: 'S1', excav: 6.5, f: 1.5 },
    { id: 'rock', name: '연암반(혈암·토단반 등)', qa: 1000, rock: true, sc: 'S1', excav: 6.5, f: 1.5 },
    { id: 'good', name: '자갈', qa: 300, sc: 'S4', excav: 2.6, f: 1.0 },
    { id: 'mixed', name: '자갈과 모래의 혼합물', qa: 200, sc: 'S4', excav: 2.6, f: 1.0 },
    { id: 'normal', name: '모래 섞인 점토·롬토', qa: 150, sc: 'S4', excav: 2.2, f: 1.0 },
    { id: 'sand', name: '모래 또는 점토', qa: 100, sc: 'S4', excav: 2.2, f: 1.0 },
    { id: 'soft', name: '연약 지반(매립토·연약 점토)', qa: 60, soft: true, sc: 'S5', excav: 2.4, f: 1.3, prov: true }
  ];
  const SITES = [
    { id: 'urban', name: '도심 밀집지' },
    { id: 'city', name: '일반 시가지' },
    { id: 'open', name: '교외·나대지' }
  ];
  const GRADES = [
    { id: 'eco', name: '경제형', f: 0.82, t: 0.95 },
    { id: 'std', name: '표준', f: 1.0, t: 1.0 },
    { id: 'high', name: '고급', f: 1.3, t: 1.15 }
  ];

  const UNIT = {
    // 흙막이: 벽면적당 벽 자체 + 버팀 1단마다. 조달청 자료의 흙막이 직접비(지하 1층 38·2층 64·3층 이상 79만원/㎡, 2025 가격)에 맞춘 값
    retWall: { none: 0, slope: 0, hpile: 24, sheet: 30, pip: 36, cip: 44, scw: 40, slurry: 98 },
    retSup: { self: 0, strut: 7, anchor: 8, raker: 5, topdown: 0 },
    tdCol: 6,            // 탑다운 선기초 기둥: 기초 면적당(가정)
    improve: 12,         // 지반 개량: 기초 면적당(가정)
    shallowExc: 3.0,     // 지하층 없을 때 건축면적당 터파기·되메우기
    matConc: 40,         // 매트 기초 콘크리트(철근·거푸집 포함) ㎥당
    spread: 9,           // 독립·줄기초 건축면적당
    pileEach: 180,       // 말뚝 1본(지지력 1,200kN, 길이 20m 가정)
    pileCap: 1200,
    frameBelow: 82,      // 지하 골조 ㎡당
    roof: 15,            // 지붕 방수·단열 ㎡당
    finBelow: 12, mechBelow: 15, elecBelow: 10,
    landscape: 13        // 조경·부대토목(건축면적만큼의 외부공간 가정) ㎡당
  };

  // 요소 분류
  const CATS = [
    { id: 'column', name: '기둥', color: 0x2f4a6d },
    { id: 'beam', name: '보', color: 0x4a6a94 },
    { id: 'slab', name: '슬래브', color: 0xb9c3d1 },
    { id: 'wall', name: '벽', color: 0x8d99aa },
    { id: 'roof', name: '지붕', color: 0x9aa6b6 },
    { id: 'found', name: '기초', color: 0x6f6a62 },
    { id: 'stair', name: '계단·경사로', color: 0xa7b0bd },
    { id: 'env', name: '외장·창호', color: 0x7fb7c9 },
    { id: 'other', name: '기타', color: 0xc9cfd8 },
    { id: 'mass', name: '매스(덩어리)', color: 0xaab4c2 },
    { id: 'site', name: '대지 경계', color: 0x000000 },
    { id: 'exclude', name: '제외', color: 0x000000 }
  ];


  // ───────── 역학 계산용 기준값 ─────────
  // 올려 주신 구조역학 교재의 장 구성. 계산 과정의 각 단계에 '교재 n장'으로 표시한다.
  const BOOK = { name: '건축구조역학 교재(올려 주신 PDF)', ch: { 1: '힘과 모멘트', 2: '구조물의 판별', 3: '단면의 성질', 4: '응력과 변형률', 5: '정정보', 6: '보 단면의 응력', 7: '보의 처짐·처짐각', 8: '라멘·아치·트러스', 9: '기둥', 10: '부정정 구조물' } };

  // 재료. basis: 기준(KDS·KS) / 가정
  const MATERIALS = {
    conc: { name: '콘크리트', gamma: 24, fy: 400, alpha: 1.0e-5, rho: 0.011, rhoCol: 0.02, phiB: 0.85, phiC: 0.65 },
    steel: { name: '강재 SM355', Fy: 355, E: 210000, alpha: 1.2e-5, gamma: 77, phiB: 0.9, phiC: 0.9 },
    glulam: { name: '구조용 집성재 10S-30B', Fb: 10, Fc: 7.5, E: 9000, Ea: 8000, gamma: 5 }
  };
  // 용도별 기본등분포활하중(kN/㎡) — KDS 41 12 00 표 3.2-1. part는 가동 칸막이 1.0을 더하는 용도(3.2.3), pub는 공중집회 용도(저감 불가).
  const LIVE = {
    apt: { L: 2.0, row: '주택 — 거실' }, house: { L: 2.0, row: '주택 — 거실' },
    office: { L: 2.5, part: 1, row: '사무실 — 일반 사무실' },
    retail: { L: 4.0, pub: 1, row: '판매장 — 상점·백화점 2층 이상', note: '1층은 5.0' },
    hotel: { L: 2.0, row: '숙박시설 — 객실', note: '공용실은 5.0' },
    museum: { L: 5.0, pub: 1, row: '집회 및 유흥장 — 집회장(이동 좌석)', prov: '표에 전시장 항목이 없어 집회장 값을 준용' },
    hall: { L: 5.0, pub: 1, row: '집회 및 유흥장 — 집회장(이동 좌석)', note: '고정 좌석 4.0, 무대 7.0' },
    hospital: { L: 3.0, part: 1, row: '병원 — 수술실·공용실·실험실', note: '병실은 2.0' },
    lab: { L: 3.0, part: 1, row: '학교 — 일반 실험실', note: '중량물 실험실은 5.0', prov: '연구시설 항목이 없어 실험실 값을 준용' },
    fab: { L: 12.0, row: '공장 — 중공업 공장' },
    datacenter: { L: 12.0, row: '서버실 — 데이터센터 설계 표준의 권장값', prov: '국내 기준 표에 서버실 항목이 없어 데이터센터 설계 표준(ANSI/BICSI 002)의 권장값 12 kN/㎡(최소 7.2)를 사용' },
    logistics: { L: 12.0, row: '창고 — 중량품 저장창고', note: '경량품은 6.0' },
    school: { L: 3.0, row: '학교 — 교실' },
    library: { L: 3.0, row: '도서관 — 열람실', note: '서고는 7.5' },
    gym: { L: 5.0, pub: 1, row: '체육시설 — 체육관 바닥' },
    religion: { L: 5.0, pub: 1, row: '집회 및 유흥장 — 집회장(이동 좌석)', note: '고정 좌석 4.0' },
    factory: { L: 6.0, row: '공장 — 경공업 공장' },
    mixed: { L: 3.0, part: 1, row: '주거 2.0 · 업무 2.5 · 판매 4.0의 면적 가중 평균', note: '판매 층은 4.0~5.0', prov: '주거 55% · 업무 25% · 판매 20%로 보고 가중 평균한 값을 사용' },
    battery: { L: 12.0, row: '공장 — 중공업 공장', prov: '전극·조립 장비의 무게를 중공업 공장 값으로 가정' },
    bio: { L: 6.0, row: '공장 — 경공업 공장', note: '배양기·탱크 구역은 12.0', prov: '제약 공장 항목이 없어 경공업 공장 값을 사용' },
    chem: { L: 12.0, row: '공장 — 중공업 공장', prov: '공정 구조물의 바닥을 중공업 공장 값으로 가정' },
    power: { L: 12.0, row: '공장 — 중공업 공장', prov: '터빈동 바닥을 중공업 공장 값으로 가정(터빈 기초는 별도)' },
    water: { L: 12.0, row: '공장 — 중공업 공장', prov: '기계·전기실 바닥을 중공업 공장 값으로 가정(수조는 별도)' }
  };
  // 고정하중 가정값(kN/㎡): 바닥·천장 마감과 설비, 기둥·벽 자중을 바닥면적으로 나눈 값, 바닥판 자중 보정
  const DEAD = {
    fin: 1.5,
    vert: { rcwall: 3.5, rcframe: 1.2, flat: 1.2, src: 1.2, pc: 1.0, hybrid: 0.8, steel: 0.6, truss: 0.6, timber: 0.5, modular: 0 },
    slabK: { rcwall: 1, rcframe: 1, flat: 1, src: 0.85, hybrid: 0.85, steel: 0.85, truss: 0.85, pc: 0.75 },
    modular: 3.0, timberTop: 1.2
  };
  // 처짐 한계와 최소 두께 — KDS 14 20 30 표 4.2-1·4.2-2, 강구조는 건축구조기준의 사용성 기준
  const LIMITS = { liveDefl: 360, totalDefl: 240, cantDefl: 180, rcBeam: { simple: 16, one: 18.5, both: 21, cant: 8 }, rcSlab: { simple: 20, one: 24, both: 28, cant: 10 }, flat: 30, colBraced: 34, colSway: 22, steelKLr: 200 };
  // 내진 — KDS 41 17 00. 지진구역 Ⅰ(Z = 0.11) 가정, S = Z × 2.0
  const SEISMIC = {
    Z: 0.11, S: 0.22,
    Fa: { S1: [1.12, 1.12, 1.12], S2: [1.4, 1.4, 1.3], S3: [1.7, 1.5, 1.3], S4: [1.6, 1.4, 1.2], S5: [1.8, 1.3, 1.3] },
    Fv: { S1: [0.84, 0.84, 0.84], S2: [1.5, 1.4, 1.3], S3: [1.7, 1.6, 1.5], S4: [2.2, 2.0, 1.8], S5: [3.0, 2.7, 2.4] },
    scName: { S1: '암반 지반', S4: '깊고 단단한 지반', S5: '깊고 연약한 지반' },
    // 구조 형식별로 가정한 지진력저항시스템: 반응수정계수 R, 고유주기 약산식의 Ct·x, 범주 D의 높이 제한
    sys: {
      rcwall: { n: '내력벽시스템 — 철근콘크리트 보통전단벽', R: 4, Ct: 0.0488, x: 0.75, hD: 60 },
      rcframe: { n: '건물골조시스템 — 철근콘크리트 보통전단벽(코어)', R: 5, Ct: 0.0488, x: 0.75, hD: 60, bare: { n: '철근콘크리트 보통모멘트골조', R: 3, Ct: 0.0466, x: 0.9, hD: 30 } },
      flat: { n: '건물골조시스템 — 철근콘크리트 보통전단벽(코어)', R: 5, Ct: 0.0488, x: 0.75, hD: 60 },
      hybrid: { n: '건물골조시스템 — 철근콘크리트 보통전단벽(코어)', R: 5, Ct: 0.0488, x: 0.75, hD: 60 },
      src: { n: '건물골조시스템 — 철근콘크리트 보통전단벽(코어)', R: 5, Ct: 0.0488, x: 0.75, hD: 60 },
      pc: { n: '건물골조시스템 — 철근콘크리트 보통전단벽(코어)', R: 5, Ct: 0.0488, x: 0.75, hD: 60 },
      steel: { n: '철골 보통중심가새골조', R: 3.25, Ct: 0.0488, x: 0.75 },
      truss: { n: '철골 보통중심가새골조', R: 3.25, Ct: 0.0488, x: 0.75 },
      modular: { n: '철골 보통중심가새골조', R: 3.25, Ct: 0.0488, x: 0.75 },
      timber: { n: '철근콘크리트 코어 + 목구조(코어가 횡력 부담)', R: 5, Ct: 0.0488, x: 0.75, hD: 60 }
    },
    // 중요도와 내진등급은 law.js의 importance()가 「건축물의 구조기준 등에 관한 규칙」 별표 11·12(개정 2024.12.17.)로 정한다.
    note: '중요도 → law.js importance()'
  };
  // 압연 H형강 보 계열(춤 × 폭 × 웨브 × 플랜지, mm). 단면 성질은 치수에서 직접 계산한다(교재 3장).
  const HBEAMS = [[200, 100, 5.5, 8], [250, 125, 6, 9], [300, 150, 6.5, 9], [350, 175, 7, 11], [400, 200, 8, 13], [450, 200, 9, 14], [500, 200, 10, 16], [600, 200, 11, 17], [700, 300, 13, 24], [800, 300, 14, 26], [900, 300, 16, 28]];

  // ───────── 공사비 기준 자료 ─────────
  // pub: 조달청 「공공건축물공사비정보」(공공데이터포털, 2026-08-06판)의 2015~2025년 발주 1,226건을 회귀한 연도 지수로 2025년 가격에 맞춘
  //      유형별 ㎡당 총공사비 [P25, 중앙, P75] (만원, 부가세·관급자재 포함), 건수, 유형 이름
  const COSTREF = {
    k2526: 1.055, // 2025 → 2026년 말: 건설공사비지수 전년 동월 대비 +5.4%(2026.10), +6.0%(2026.8)
    pub: {
      office: [[320, 354, 398], 203, '일반 청사'], school: [[262, 290, 316], 201, '초·중·고'], library: [[333, 378, 410], 27, '도서관'],
      gym: [[402, 445, 504], 50, '체육시설'], museum: [[366, 418, 464], 53, '전시시설'], lab: [[330, 367, 397], 69, '일반 연구소'],
      hospital: [[378, 401, 436], 16, '대형 의료시설'], factory: [[255, 288, 320], 22, '공장']
    },
    // 공동주택: 기본형건축비(국토교통부 고시 제2026-488호, 2026. 9. 15., 16~25층·전용 60~85㎡, 부가세 포함), 정비사업 전국 평균(주거환경연구원, 2025년 3.3㎡당 807.7만원)
    apt: { base: 232.8, baseB: 123.3, redev: 244.3 },
    // 시·도별 차이(%): 위 회귀에서 유형·연도·규모·구조를 같게 놓았을 때 전국 평균과의 차이. 서울·부산·경남·대전만 통계적으로 뚜렷함
    region: { 서울: 4.4, 부산: 5.9, 대구: 0.0, 인천: -3.9, 광주: -6.2, 대전: -9.1, 울산: -3.3, 세종: -0.3, 경기: -1.4, 강원: 2.1, 충북: -2.3, 충남: -0.1, 전북: 0.1, 전남: 2.7, 경북: 0.6, 경남: 3.9, 제주: -0.2 },
    regionMax: 5, // 기본형건축비의 지역 조정 범위(95~105%)를 한계로 씀
    index: { 2015: 60.1, 2016: 59.7, 2017: 61.3, 2018: 67.1, 2019: 68.2, 2020: 70.3, 2021: 74.6, 2022: 81.5, 2023: 93.8, 2024: 98.4, 2025: 100 },
    mult: 1.384, share: { arch: 57.5, mech: 12.6, elec: 12.1, comm: 4.9, fire: 3.6, civil: 5.2, land: 1.6 },
    days: { a: 4.348, g: 0.192, na: 0.0235, nb: 0.0915, y: 0.0273 }, // 계약 공사일수 회귀(1,223건)
    fee: { design: 4.5, sup: 2.5 } // 설계비·감리비 요율(공사비 대비 %, 가정)
  };

  // ───────── 위험 기준 자료 ─────────
  const RISKREF = {
    // 조달청 공공 건축물 1,226건: 같은 유형·연도·지역·규모일 때 ㎡당 공사비의 흩어짐(회귀 잔차의 로그 표준편차)
    costSD: { all: 0.188, small: 0.212, large: 0.173 },
    // 공사 중 설계 변경에 따른 공사비 증가. 기준: 예정가격 100억 원 이상 공공·문화체육시설(건당 3.4회, 평균 +8.8%).
    // 대조: 1991~2004년 100억 원 이상 공공 공사 중 주택 541건 +6.72%(5.62회), 지자체 공공 건축 13건(2018~2022)은 전체 +33.4%
    change: { perProject: 3.4, total: 8.8, each: 2.6, house: 6.72, big13: 33.4 },
    // 조달청 자료 연도별 공사비 수준의 해마다 상승률(2016~2025, %)
    price: { rates: [-0.7, 2.7, 9.5, 1.6, 3.1, 6.1, 9.2, 15.1, 4.9, 1.6], mean: 5.3, median: 4.0 },
    // 조달청 관리 공공 건축 110건(2014~2018 준공)의 공기 연장 사유: [건수, 연장 일수 합계]. 100건이 연장, 사유 224건·12,821일
    delay: { n: 110, extended: 100, days: 12821, change: [68, 3103], winter: [59, 3152], supply: [15, 438], ground: [21, 1304], weather: [5, 85], other: [23, 1463],
      out: [['예산 부족', 19, 2593], ['공사 부지 미확보', 5, 367], ['문화재 발굴', 3, 124]] },
    // 고용노동부 산업재해 통계(2024): 건설업 사고사망 328명 ÷ 종사자 2,084,092명 = 1.57‱, 재해율 1.45%. 10대 건설사 0.58‱·1.07%
    // 노무비 비중은 조달청 자료(부가세 별도 공사비의 약 31%), 임금은 대한건설협회 2026년 하반기 일 평균. 연 220일과 작업 중지 45일은 가정
    safety: { fatal: 1.57, injury: 1.45, bigFatal: 0.58, bigInjury: 1.07, laborShare: 0.31, wage: 282737, days: 220, stopDays: 45, fallShare: [32, 43] },
    // 국토교통부 하자심사분쟁조정위원회(2021~2026.2, 공동주택): 신청 10,911건 중 68.3% 하자 판정, 유형별 비율(%)
    defects: { n: 10911, ok: 68.3, types: [['기능 불량', 18], ['들뜸·탈락', 15.1], ['균열', 11.1], ['결로', 9.9], ['누수', 7.6], ['오염·변색', 6.8]] },
    bid: 0.86 // 조사금액 대비 계약금액(조달청 4,898건 중앙값)
  };

  const api = { COSTREF, RISKREF, USE_GROUPS, USES, USES_PENDING, SYSTEMS, SOURCES, ENVELOPES, SOILS, SITES, GRADES, UNIT, CATS, PRICE_BASE: '2026-12', BOOK, MATERIALS, LIVE, DEAD, LIMITS, SEISMIC, HBEAMS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BimData = api;
})(typeof self !== 'undefined' ? self : this);
