/* sitemap.js — 대지 위치 지도. 보는 사람의 Mapbox 커넥터로 주소를 찾고 지도 그림을 받아,
   그 위에 대지 경계와 건물 윤곽을 겹쳐 그린다. 커넥터를 쓸 수 없는 화면에서는 안내만 보여 준다.
   도구 입력 형식은 연결된 커넥터의 실제 도구 정의와 호출 결과를 확인해 맞췄다(2026-12-21). */
(function (root) {
  'use strict';
  const SERVER = 'Mapbox', T_SEARCH = 'search_and_geocode_tool', T_MAP = 'static_map_image_tool';
  const W = 640, H = 460, ZMIN = 14, ZMAX = 20;
  const STYLES = { map: 'mapbox/streets-v12', sat: 'mapbox/satellite-v9' };
  const $ = (id) => document.getElementById(id);
  const CFG = root.BIM_CONFIG || {};
  // 독립 홈페이지: 브이월드 지도를 쓴다. 인증키가 들어오기 전에는 안내만 보여 준다.
  const WEB = CFG.map === 'vworld';
  let io = null, geo = null, mcpP = null, busy = false, shownKey = '', shown = null, lowRes = false, started = false;

  const st = () => (io && io.get()) || null;
  const mpp = (lat, zoom) => 78271.517 * Math.cos(lat * Math.PI / 180) / Math.pow(2, zoom);
  function mcp() {
    if (!mcpP) mcpP = root.claude && typeof root.claude.use === 'function' ? Promise.resolve(root.claude.use('mcp')).catch(() => null) : Promise.resolve(null);
    return mcpP;
  }
  // 오류 코드마다 다른 안내. 메시지 문구로 가르지 않는다.
  function explain(e) {
    const c = e && e.code;
    if (c === 'no_capability') return '이 화면에서는 지도 커넥터를 쓸 수 없습니다. claude.ai에서 이 앱을 연 상태인지 확인하세요.';
    if (c === 'server_not_connected' || c === 'server_not_found' || c === 'selection_required') return 'Mapbox 커넥터가 연결되어 있지 않습니다. claude.ai 설정의 커넥터에서 Mapbox를 연결한 뒤 다시 시도하세요.';
    if (c === 'needs_reauth') return 'Mapbox 로그인이 만료되었습니다. claude.ai 설정의 커넥터에서 다시 연결하세요.';
    if (c === 'not_in_manifest' || c === 'not_granted' || c === 'consent_required' || c === 'approval_required' || c === 'blocked_by_policy' || c === 'self_only' || c === 'capability_disabled' || c === 'capability_removed') return '이 앱이 Mapbox를 쓰도록 허용되지 않았습니다. 허용을 묻는 창에서 허용하거나, 조직 정책을 확인하세요.';
    if (c === 'rate_limited') return '요청이 너무 잦습니다. 잠시 뒤에 다시 시도하세요.';
    if (c === 'cancelled') return '요청을 취소했습니다.';
    if (c === 'bad_request' || c === 'tool_error') return 'Mapbox가 이 요청을 처리하지 못했습니다. 검색어나 위치를 바꿔 보세요.';
    if (c === 'response_too_large') return '지도 그림이 너무 커서 받지 못했습니다.';
    return 'Mapbox에 연결하지 못했습니다. 잠시 뒤에 다시 시도하세요.';
  }
  function msg(text, kind) { const m = $('mapMsg'); m.textContent = text || ''; m.className = 'map-msg' + (kind ? ' is-' + kind : ''); m.hidden = !text; }
  async function call(tool, input) {
    const m = await mcp();
    if (!m) throw { code: 'no_capability' };
    return m.callTool(SERVER, tool, input);
  }

  // 검색 결과: 구조화된 결과가 있으면 그것을, 없으면 확인한 글 형식("이름 / Address: / Coordinates: 위도, 경도")을 읽는다
  function parseSearch(res) {
    const out = [];
    const add = (name, addr, lat, lng) => { lat = +lat; lng = +lng; if (isFinite(lat) && isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat || lng)) out.push({ name: String(name || '').slice(0, 120), addr: String(addr || '').slice(0, 160), lat, lng }); };
    const sc = res && res.structuredContent, feats = sc && typeof sc === 'object' ? sc.features : null;
    if (Array.isArray(feats)) for (const ft of feats) { const c = ft && ft.geometry && ft.geometry.coordinates, p = (ft && ft.properties) || {}; if (Array.isArray(c)) add(p.name || p.name_preferred, p.full_address || p.place_formatted, c[1], c[0]); }
    if (!out.length) for (const b of (res && res.content) || []) {
      if (!b || b.type !== 'text' || typeof b.text !== 'string') continue;
      for (const blk of b.text.split(/\n(?=\s*\d+\.\s)/)) {
        const head = /^\s*\d+\.\s+(.+)$/m.exec(blk), co = /Coordinates:\s*(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/.exec(blk), ad = /Address:\s*(.+)$/m.exec(blk);
        if (head && co) add(head[1].trim(), ad ? ad[1].trim() : '', co[1], co[2]);
      }
    }
    return out.slice(0, 8);
  }
  function imageOf(res) {
    for (const b of (res && res.content) || []) {
      if (b && b.type === 'image' && /^image\/(png|jpeg)$/.test(b.mimeType) && typeof b.data === 'string' && /^[A-Za-z0-9+/=\s]+$/.test(b.data)) return 'data:' + b.mimeType + ';base64,' + b.data.replace(/\s+/g, '');
    }
    return null;
  }

  // 대지 크기에 맞는 처음 배율
  function fitZoom(lat) {
    if (!geo || !geo.ok) return 18;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of geo.poly) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
    const need = Math.max((x1 - x0) / (W * 0.4), (y1 - y0) / (H * 0.4), 0.05);
    return Math.max(ZMIN, Math.min(19, Math.floor(Math.log2(78271.517 * Math.cos(lat * Math.PI / 180) / need))));
  }
  function center() {
    let sx = 0, sy = 0; for (const p of geo.poly) { sx += p[0]; sy += p[1]; }
    return [sx / geo.poly.length, sy / geo.poly.length];
  }
  // 지도 위에 대지와 건물을 그린다(지도는 정북이 위, 대지 좌표도 정북이 위)
  function drawOverlay() {
    const s = st(), svg = $('mapOver');
    if (!s || !isFinite(s.lat) || !geo || !geo.ok) { svg.innerHTML = ''; return; }
    const k = 1 / mpp(s.lat, s.zoom), c = center(), ox = +s.ox || 0, oy = +s.oy || 0;
    const X = (p) => (W / 2 + (p[0] - c[0] + ox) * k).toFixed(1), Y = (p) => (H / 2 - (p[1] - c[1] + oy) * k).toFixed(1);
    const path = (poly) => 'M' + poly.map((p) => X(p) + ' ' + Y(p)).join('L') + 'Z';
    let o = '<path d="' + path(geo.poly) + '" fill="none" stroke="#fff" stroke-width="5" stroke-linejoin="round" opacity=".9"/>';
    o += '<path id="mapSite" d="' + path(geo.poly) + '" fill="rgba(31,85,214,.10)" stroke="#16202e" stroke-width="2" stroke-linejoin="round"/>';
    o += '<path d="' + path(geo.bld) + '" fill="rgba(31,85,214,.45)" stroke="#123a9c" stroke-width="1.2" pointer-events="none"/>';
    for (const e of geo.E) if (e.t !== 'lot') o += '<line x1="' + X(e.a) + '" y1="' + Y(e.a) + '" x2="' + X(e.b) + '" y2="' + Y(e.b) + '" stroke="' + (e.t === 'road' ? '#d97706' : '#2f9e56') + '" stroke-width="4" stroke-linecap="round" pointer-events="none"/>';
    svg.innerHTML = o;
  }
  function tools() {
    const s = st(), on = !!(s && isFinite(s.lat));
    $('mapTools').hidden = !on;
    if (!on) return;
    $('mapZoom').textContent = '배율 ' + s.zoom;
    $('mapStyleBtn').textContent = s.style === 'sat' ? '일반 지도' : '위성 사진';
    const m = mpp(s.lat, s.zoom) * W;
    $('mapCap').textContent = (s.name ? s.name + ' · ' : '') + '화면 가로 약 ' + Math.round(m) + ' m. 파란 면이 건물, 굵은 테두리가 대지 경계, 주황 선이 도로로 지정한 변입니다. 대지를 끌거나 화살표로 옮겨 실제 필지에 맞추고, 방향이 어긋나면 위의 정북 방향 값을 고치세요.';
  }
  async function load(force) {
    const s = st();
    if (!s || !isFinite(s.lat) || busy) return;
    const key = [s.lat.toFixed(6), s.lng.toFixed(6), s.zoom, s.style, lowRes].join('|');
    if (!force && key === shownKey) { drawOverlay(); tools(); return; }
    busy = true; msg('지도를 불러오는 중입니다.');
    try {
      const res = await call(T_MAP, { center: { longitude: s.lng, latitude: s.lat }, zoom: s.zoom, size: { width: W, height: H }, style: STYLES[s.style] || STYLES.map, highDensity: !lowRes });
      const src = imageOf(res);
      if (!src) throw { code: 'tool_error' };
      $('mapImg').src = src; $('mapView').hidden = false; shownKey = key; shown = { zoom: s.zoom, style: s.style }; msg('');
    } catch (e) {
      if (e && e.code === 'response_too_large' && !lowRes) { lowRes = true; busy = false; return load(true); }
      msg(explain(e), 'err');
      // 받지 못했으면 화면에 있는 지도의 배율과 종류로 되돌려, 겹친 그림이 어긋나지 않게 한다
      if (shown && shownKey.indexOf(s.lat.toFixed(6) + '|' + s.lng.toFixed(6)) === 0) { s.zoom = shown.zoom; s.style = shown.style; io.set(s); }
    }
    busy = false; drawOverlay(); tools();
  }
  async function search(q) {
    if (busy) return;
    busy = true; msg('찾는 중입니다.'); $('mapResults').hidden = true;
    try {
      const res = await call(T_SEARCH, { q: q.slice(0, 120), country: ['KR'], language: 'ko', limit: 6 });
      const list = parseSearch(res), ul = $('mapResults');
      ul.textContent = '';
      if (!list.length) msg('찾은 곳이 없습니다. 도로명 주소나 가까운 건물 이름으로 다시 찾아 보세요.', 'err');
      else {
        msg('');
        list.forEach((r) => {
          const li = document.createElement('li'), b = document.createElement('button'), n = document.createElement('b'), a = document.createElement('span');
          b.type = 'button'; n.textContent = r.name; a.textContent = r.addr; b.append(n, a);
          b.addEventListener('click', () => pick(r));
          li.append(b); ul.append(li);
        });
        ul.hidden = false;
      }
    } catch (e) { msg(explain(e), 'err'); }
    busy = false;
  }
  function pick(r) {
    $('mapResults').hidden = true;
    io.set({ lat: r.lat, lng: r.lng, name: r.name, zoom: fitZoom(r.lat), style: (st() && st().style) || 'map', ox: 0, oy: 0 });
    load(true);
  }
  function act(k) {
    const s = st(); if (!s) return;
    const step = Math.max(0.5, Math.round(mpp(s.lat, s.zoom) * 4 * 2) / 2);
    if (k === 'zin' && s.zoom < ZMAX) { s.zoom++; io.set(s); load(); }
    else if (k === 'zout' && s.zoom > ZMIN) { s.zoom--; io.set(s); load(); }
    else if (k === 'style') { s.style = s.style === 'sat' ? 'map' : 'sat'; io.set(s); load(); }
    else if ('nsew'.indexOf(k) >= 0 || k === 'reset') {
      if (k === 'reset') { s.ox = 0; s.oy = 0; } else { s.ox = (+s.ox || 0) + (k === 'e' ? step : k === 'w' ? -step : 0); s.oy = (+s.oy || 0) + (k === 'n' ? step : k === 's' ? -step : 0); }
      io.set(s); drawOverlay();
    }
  }
  function bindDrag() {
    const svg = $('mapOver'); let d = null;
    svg.addEventListener('pointerdown', (e) => {
      if (!e.target || e.target.id !== 'mapSite') return;
      const s = st(); if (!s) return;
      d = { x: e.clientX, y: e.clientY, ox: +s.ox || 0, oy: +s.oy || 0, k: mpp(s.lat, s.zoom) * W / svg.getBoundingClientRect().width };
      try { svg.setPointerCapture(e.pointerId); } catch (err) { /* 잡지 못해도 끌기는 된다 */ }
      e.preventDefault();
    });
    svg.addEventListener('pointermove', (e) => { if (!d) return; const s = st(); s.ox = d.ox + (e.clientX - d.x) * d.k; s.oy = d.oy - (e.clientY - d.y) * d.k; drawOverlay(); });
    const end = () => { if (d) { d = null; io.set(st()); } };
    svg.addEventListener('pointerup', end); svg.addEventListener('pointercancel', end);
  }

  const api = {
    init(o) {
      io = o;
      if (WEB) {
        $('mapHint').textContent = '실제 지도 위에 대지 경계와 건물 윤곽을 겹쳐 보는 자리입니다.';
        $('mapSearch').hidden = true;
        msg('브이월드 지도를 연결하는 중입니다. 인증키를 넣으면 이 자리에 배경지도와 지적도, 용도지역이 표시됩니다.');
        return;
      }
      $('mapSearch').addEventListener('submit', (e) => { e.preventDefault(); const q = $('mapQ').value.trim(); if (q) search(q); });
      $('mapTools').addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('button[data-map]'); if (b) act(b.dataset.map); });
      bindDrag();
    },
    // 대지 형상이 바뀔 때마다
    update(g) { geo = g; if (started && !WEB) { drawOverlay(); tools(); } },
    // 대지 분석 탭이 열릴 때: 저장해 둔 위치가 있으면 지도를 다시 받는다
    show() { started = true; if (WEB) return; const s = st(); if (s && isFinite(s.lat)) load(); else { $('mapView').hidden = true; tools(); } },
    parseSearch, imageOf, mpp, explain
  };
  root.BimSiteMap = api;
})(typeof self !== 'undefined' ? self : this);
