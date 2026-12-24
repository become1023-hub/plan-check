# 건축계획안 검토

완성한 건축계획안의 3D 모델(Rhino .3dm, SketchUp .skp, Revit .rvt, AutoCAD .dwg, IFC .ifc)을 올리면 대지 조건, 건축 법규, 구조, 시공·공정, 공사비, 절감 대안, 위험을 개략 검토해 주는 도구입니다. 건축학과 학생이 계획안을 스스로 점검하는 용도로 만들었습니다.

- 서버 없이 브라우저에서만 동작합니다. 올린 모델 파일은 어디로도 전송되지 않습니다.
- 판정은 계획 단계의 사전 검토이며, 인허가·구조 설계·견적을 대신하지 않습니다.
- 법규는 국가법령정보센터의 현행 법령(2026년 12월 확인)을 기준으로 했습니다. 건축법 밖의 소방시설, 장애인 등 편의시설, 에너지, 각종 심의·평가, 주택건설기준도 규모와 용도로 가려 줍니다.
- 지역 조례는 공개 저장소 legalize-kr/ordinance-kr(국가법령정보센터 자치법규, 2026년 12월 20일 기준)의 도시·군계획 조례와 건축 조례 본문에서 건폐율·용적률·조경 비율을 읽어 160개 지역에 반영했습니다. 조례의 별표로 정한 값은 아직 넣지 않았습니다.

## 파일

- `index.html`, `css/app.css` — 화면
- `js/` — 모델 읽기(`ifc.js`, `dwg.js`, `loaders.js`, `model.js`), 계산(`mech.js`, `analysis.js`, `law.js`, `lawx.js`, `site.js`, 공법 선택지 `methods.js`, 지역별 기상·공휴일 `wxdata.js`), 화면(`ui.js`, `charts.js`, `viewer.js`, `sitemap.js`), 기준 자료(`data.js`, `lawdata.js`, `orddata.js`), 설정(`config.js`)

빌드 과정이 없습니다. 파일을 고쳐 올리면 그대로 반영됩니다.

## 계산에 쓴 공개 자료

| 무엇에 | 자료 | 어떻게 썼나 |
|---|---|---|
| 공사비 단가·간접비·지역 차이·연도 지수 | 조달청 「공공건축물공사비정보」(공공데이터포털 15161866, 2026년 8월판, 2015~2025년 발주 1,226건) | 통계로 요약한 값만 `js/data.js`의 `COSTREF`에 넣음 |
| 공동주택 공사비 | 국토교통부 기본형건축비 고시(제2026-488호), 주거환경연구원 정비사업 공사비 집계 | 비교 기준 |
| 물가 | 한국건설기술연구원 건설공사비지수 | 기준 시점 환산과 상승률 범위 |
| 월별 기상 일수 | 기상청 기후평년값(1991~2020) 98개 지점 | `js/wxdata.js` |
| 공사 기간의 틀 | 국토교통부 「공공 건설공사의 공사기간 산정기준」 | `js/analysis.js`의 공정 계산 |

## 함께 쓰는 공개 소프트웨어

| 무엇을 | 이름 | 라이선스 | 어떻게 |
|---|---|---|---|
| Rhino 파일 읽기 | rhino3dm 8.4.0 | MIT | 쓸 때 jsDelivr에서 불러옴 |
| SketchUp 파일 읽기 | openskp 1.11.0 | MIT | `js/vendor/openskp.js`에 포함 |
| Revit 파일 읽기 | rvt-rs 0.29.0 (5a48202) | Apache-2.0 | 소스를 웹어셈블리로 빌드해 `js/vendor/rvt/`에 포함. `LICENSE.txt`, `NOTICE.txt` 동봉. 원본은 바꾸지 않음 |
| AutoCAD 파일 읽기 | LibreDWG (@mlightcad/libredwg-web 0.9.16) | GPL-3.0 | 쓸 때 jsDelivr에서 불러옴. 소스: https://github.com/mlightcad/libredwg-web |
| 3D 화면 | three.js r147 | MIT | jsDelivr에서 불러옴 |
| 지도 | Leaflet 1.9.4 | BSD-2-Clause | jsDelivr에서 불러옴 |

AutoCAD 읽기에 GPL-3.0 라이브러리를 쓰므로, 이 도구를 고쳐 다시 배포할 때는 GPL-3.0의 조건(소스 공개 등)을 따라야 합니다. 이 저장소의 파일은 모두 공개되어 있습니다.
