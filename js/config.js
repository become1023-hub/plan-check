/* config.js — 독립 홈페이지 설정. 브이월드 지도를 직접 불러온다. */
window.BIM_CONFIG = { map: 'vworld', vworldKey: '4E80FAE5-3F63-4C28-9B45-183174B0FD71', vworldDomain: 'https://become1023-hub.github.io/plan-check/', build: '1937dd17ad' };
/* 브라우저에 남은 예전 화면과 새 스크립트가 섞이면(올린 직후 몇 분) 화면을 한 번만 새로 받는다 */
(function () {
  var jb = window.BIM_CONFIG.build, hb = document.documentElement.getAttribute('data-build');
  if (!jb || hb === jb) return;
  try { if (sessionStorage.getItem('plancheck.fresh') === jb) return; sessionStorage.setItem('plancheck.fresh', jb); } catch (e) { return; }
  var u = new URL(location.href); u.searchParams.set('v', jb); location.replace(u.href);
})();
