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
    o += '<path id="mapSite" d="' + path(geo.poly) + '" fill="rgba(17,17,17,.06)" stroke="#111111" stroke-width="2" stroke-linejoin="round"/>';
    for (const P of (geo.bldPolys || [geo.bld])) o += '<path d="' + path(P) + '" fill="rgba(17,17,17,.38)" stroke="#111111" stroke-width="1.2" pointer-events="none"/>';
    for (const e of geo.E) if (e.t !== 'lot') o += '<line x1="' + X(e.a) + '" y1="' + Y(e.a) + '" x2="' + X(e.b) + '" y2="' + Y(e.b) + '" stroke="' + (e.t === 'road' ? '#c8402a' : '#111111') + '" stroke-width="' + (e.t === 'road' ? 4 : 2) + '"' + (e.t === 'road' ? '' : ' stroke-dasharray="2 5"') + ' stroke-linecap="round" pointer-events="none"/>';
    svg.innerHTML = o;
  }
  function tools() {
    const s = st(), on = !!(s && isFinite(s.lat));
    $('mapTools').hidden = !on;
    if (!on) return;
    $('mapZoom').textContent = '배율 ' + s.zoom;
    $('mapStyleBtn').textContent = s.style === 'sat' ? '일반 지도' : '위성 사진';
    const m = mpp(s.lat, s.zoom) * W;
    $('mapCap').textContent = (s.name ? s.name + ' · ' : '') + '화면 가로 약 ' + Math.round(m) + ' m. 파란 면이 건물, 굵은 테두리가 대지 경계, 주황 선이 도로로 지정한 변입니다. 대지를 끌거나 화살표로 옮겨 실제 필지에 맞추고, 방향이 어긋나면 아래 대지 조건의 정북 방향 값을 고치세요.';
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
        showResults(list, pick);
      }
    } catch (e) { msg(explain(e), 'err'); }
    busy = false;
  }
  function pick(r) {
    $('mapResults').hidden = true;
    io.set({ lat: r.lat, lng: r.lng, name: r.name, addr: r.addr || '', zoom: fitZoom(r.lat), style: (st() && st().style) || 'map', ox: 0, oy: 0 });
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

  // ───────────── 독립 홈페이지: 브이월드 지도(Leaflet) ─────────────
  // 요청 형식은 브이월드 API 레퍼런스(WMTS, WMS 2.0, 검색 2.0)를 확인하고 실제 호출로 맞췄다(2026-12-21).
  const VW = 'https://api.vworld.kr/req/';
  const OVERLAYS = [
    { id: 'cad', name: '지적도', layers: 'lp_pa_cbnd_bubun,lp_pa_cbnd_bonbun', styles: 'lp_pa_cbnd_bubun_line,lp_pa_cbnd_bonbun_line', op: 1, on: true },
    { id: 'zone', name: '용도지역', layers: 'lt_c_uq111,lt_c_uq112,lt_c_uq113,lt_c_uq114', op: 0.55 },
    { id: 'dist', name: '용도지구(경관·고도·방화·방재)', layers: 'lt_c_uq121,lt_c_uq123,lt_c_uq124,lt_c_uq125', op: 0.6 },
    { id: 'dup', name: '지구단위계획', layers: 'lt_c_upisuq161', op: 0.5 },
    { id: 'etc', name: '개발제한·교육환경·국가유산 보호구역', layers: 'lt_c_ud801,lt_c_uo101,lt_c_uo301', op: 0.5 }
  ];
  let L = null, map = null, baseL = null, hybL = null, ovL = {}, shapes = null, leafP = null;
  function loadLeaflet() {
    if (leafP) return leafP;
    leafP = new Promise((res, rej) => {
      if (root.L && root.L.map) return res(root.L);
      const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css'; document.head.appendChild(css);
      const js = document.createElement('script'); js.src = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js';
      js.onload = () => (root.L && root.L.map ? res(root.L) : rej(new Error('leaflet')));
      js.onerror = () => rej(new Error('leaflet'));
      document.head.appendChild(js);
    });
    return leafP;
  }
  // 브이월드 검색은 다른 출처의 fetch를 허용하지 않아 callback 방식으로 부른다
  function jsonp(url) {
    return new Promise((res, rej) => {
      const cb = '__vw' + Math.random().toString(36).slice(2), s = document.createElement('script');
      const done = (f, v) => { clearTimeout(t); try { delete root[cb]; } catch (e) { root[cb] = undefined; } s.remove(); f(v); };
      const t = setTimeout(() => done(rej, new Error('timeout')), 9000);
      root[cb] = (d) => done(res, d);
      s.onerror = () => done(rej, new Error('network'));
      s.src = url + '&callback=' + cb;
      document.head.appendChild(s);
    });
  }
  // 브이월드 2D 데이터 API(GetFeature): 대지 위치의 한 점에 걸린 용도지역·지구·구역을 읽는다.
  // 서비스 ID는 브이월드 API 레퍼런스(2026-12-22 확인): 용도지역 UQ111~114, 방화 UQ124, 고도 UQ123, 경관 UQ121, 방재 UQ125, 보호 UQ126,
  // 특정용도제한 UQ130, 개발제한구역 UD801, 지구단위계획 UPISUQ161, 교육환경보호구역 UO101. 높이·건폐율 같은 값은 이 자료에 없다.
  const ZL = [['LT_C_UQ111', 'zone'], ['LT_C_UQ112', 'zone'], ['LT_C_UQ113', 'zone'], ['LT_C_UQ114', 'zone'], ['LT_C_UQ124', 'dzFire'], ['LT_C_UQ123', 'dzAlt'], ['LT_C_UQ121', 'dzView'], ['LT_C_UQ125', 'dzPrevent'],
    ['LT_C_UQ126', 'dzProtect'], ['LT_C_UQ130', 'dzRestrict'], ['LT_C_UD801', 'dzGb'], ['LT_C_UPISUQ161', 'dup'], ['LT_C_UO101', 'dzEdu']];
  async function readZones() {
    const s = st();
    if (!WEB || !CFG.vworldKey || !s || !isFinite(s.lat)) return null;
    const lat = s.lat + (+s.oy || 0) / 111320, lng = s.lng + (+s.ox || 0) / (111320 * Math.cos(s.lat * Math.PI / 180));
    const base = VW + 'data?service=data&request=GetFeature&version=2.0&format=json&errorformat=json&geometry=false&size=10&crs=EPSG:4326&key=' + encodeURIComponent(CFG.vworldKey) +
      '&domain=' + encodeURIComponent(location.hostname) + '&geomFilter=' + encodeURIComponent('POINT(' + lng.toFixed(7) + ' ' + lat.toFixed(7) + ')') + '&data=';
    const runs = await Promise.all(ZL.map((x) => jsonp(base + x[0]).catch(() => null)));
    const out = { lat, lng, zones: [], sido: '', sigg: '', flags: {}, names: {}, ok: {}, fail: 0 };
    runs.forEach((j, i) => {
      const r = j && j.response, k = ZL[i][1];
      if (!r || (r.status !== 'OK' && r.status !== 'NOT_FOUND')) { out.fail++; return; }
      out.ok[k] = true;
      const ps = r.status === 'OK' ? ((((r.result || {}).featureCollection || {}).features) || []).map((f) => f.properties || {}) : [];
      if (k === 'zone') { for (const p of ps) { const u = String(p.uname || '').trim(); if (!u) continue; if (out.zones.indexOf(u) < 0) out.zones.push(u.slice(0, 40)); out.sido = out.sido || String(p.sido_name || '').slice(0, 20); out.sigg = out.sigg || String(p.sigg_name || '').slice(0, 20); } }
      else if (k === 'dup') { if (ps.length) { out.flags.dup = true; out.names.dup = String(ps[0].dgm_nm || '').slice(0, 40); } }
      else if (k === 'dzEdu') { if (ps.length) { out.flags.dzEdu = ps.some((p) => /절대/.test(String(p.uname || ''))) ? 'abs' : 'rel'; out.names.dzEdu = String((ps.find((p) => p.remark) || {}).remark || '').slice(0, 40); } }
      else if (ps.length) out.flags[k] = true;
    });
    return out;
  }
  async function webSearch(q) {
    const base = VW + 'search?service=search&request=search&version=2.0&crs=EPSG:4326&size=5&page=1&format=json&errorformat=json&key=' + encodeURIComponent(CFG.vworldKey) + '&query=' + encodeURIComponent(q.slice(0, 120));
    const runs = await Promise.all(['&type=address&category=road', '&type=address&category=parcel', '&type=place'].map((x) => jsonp(base + x).catch(() => null)));
    if (runs.every((r) => !r)) throw new Error('network');
    const out = [], seen = new Set();
    for (const r of runs) {
      const items = r && r.response && r.response.status === 'OK' && r.response.result && r.response.result.items;
      if (!Array.isArray(items)) continue;
      for (const it of items) {
        const lat = +(it.point && it.point.y), lng = +(it.point && it.point.x), a = it.address || {};
        if (!isFinite(lat) || !isFinite(lng) || !lat || !lng) continue;
        const name = String(it.title || a.road || a.parcel || '').slice(0, 120), addr = String(it.title ? a.road || a.parcel || '' : [a.parcel, a.bldnm].filter(Boolean).join(' · ')).slice(0, 160);
        const k = lat.toFixed(5) + ',' + lng.toFixed(5) + name;
        if (!seen.has(k)) { seen.add(k); out.push({ name, addr, lat, lng }); }
      }
    }
    return out.slice(0, 9);
  }
  const DEF = { lat: 37.5664, lng: 126.9778 };
  // 대지 좌표(m, 정북이 위) → 위도·경도. 기준점은 고른 위치 + 옮긴 거리
  function toLL(p) {
    const s = st(), c = center(), e = p[0] - c[0] + (+s.ox || 0), n = p[1] - c[1] + (+s.oy || 0);
    return [s.lat + n / 111320, s.lng + e / (111320 * Math.cos(s.lat * Math.PI / 180))];
  }
  function webDraw() {
    if (!map) return;
    if (shapes) { shapes.remove(); shapes = null; }
    const s = st();
    if (!s || !isFinite(s.lat) || !geo || !geo.ok) { webTools(); return; }
    shapes = L.layerGroup();
    L.polygon(geo.poly.map(toLL), { color: '#ffffff', weight: 6, opacity: 0.9, fill: false, interactive: false }).addTo(shapes);
    const byMap = geo.src === 'map';
    const site = L.polygon(geo.poly.map(toLL), { color: '#111111', weight: 2.5, fillColor: '#111111', fillOpacity: 0.06, className: byMap ? '' : 'map-site', interactive: !byMap }).addTo(shapes);
    const blds = [];
    for (const P of (geo.bldPolys || [geo.bld])) blds.push(L.polygon(P.map(toLL), { color: '#111111', weight: 1.5, fillColor: '#111111', fillOpacity: 0.38, interactive: byMap, className: byMap ? 'map-site' : '' }).addTo(shapes));
    // 지도에서 고른 필지가 대지일 때: 필지는 제자리에 두고 건물을 끌어 필지 안의 자리를 맞춘다
    if (byMap) for (const bl of blds) bl.on('mousedown', (ev) => {
      const s0 = st(), a = ev.latlng, k = 111320, kc = k * Math.cos(s0.lat * Math.PI / 180), bx = +s0.bx || 0, by = +s0.by || 0, base = blds.map((q) => q.getLatLngs());
      map.dragging.disable();
      const shift = (dLat, dLng) => blds.forEach((q, i) => q.setLatLngs(base[i].map((ring) => ring.map((p) => [p.lat + dLat, p.lng + dLng]))));
      let moved = false; const p0 = ev.containerPoint;
      const move = (m) => { if (!moved && p0 && m.containerPoint && p0.distanceTo(m.containerPoint) < 4) return; moved = true; shift(m.latlng.lat - a.lat, m.latlng.lng - a.lng); };
      const end = (m) => { map.off('mousemove', move); map.dragging.enable(); if (!moved) { pickAt(a); return; } s0.bx = bx + (m.latlng.lng - a.lng) * kc; s0.by = by + (m.latlng.lat - a.lat) * k; io.set(s0); if (io.moved) io.moved(); else webDraw(); };
      map.on('mousemove', move); map.once('mouseup', end);
      if (ev.originalEvent) { ev.originalEvent.preventDefault(); ev.originalEvent.stopPropagation(); }
    });
    for (const e of geo.E) if (e.t !== 'lot') L.polyline([toLL(e.a), toLL(e.b)], { color: e.t === 'road' ? '#c8402a' : '#111111', weight: e.t === 'road' ? 5 : 3, dashArray: e.t === 'road' ? null : '2 7', interactive: false }).addTo(shapes);
    // 대지를 끌어서 옮기기
    site.on('mousedown', (ev) => {
      const s0 = st(), a = ev.latlng, ox = +s0.ox || 0, oy = +s0.oy || 0, k = 111320, kc = k * Math.cos(s0.lat * Math.PI / 180);
      map.dragging.disable();
      let moved = false; const p0 = ev.containerPoint;
      const move = (m) => { if (!moved && p0 && m.containerPoint && p0.distanceTo(m.containerPoint) < 4) return; moved = true; s0.ox = ox + (m.latlng.lng - a.lng) * kc; s0.oy = oy + (m.latlng.lat - a.lat) * k; site.setLatLngs(geo.poly.map(toLL)); };
      // 끌지 않고 누르기만 했으면 그 자리의 필지를 고른다
      const end = () => { map.off('mousemove', move); map.dragging.enable(); if (!moved) { pickAt(a); return; } io.set(s0); webDraw(); };
      map.on('mousemove', move); map.once('mouseup', end);
      if (ev.originalEvent) ev.originalEvent.preventDefault();
    });
    shapes.addTo(map);
    webTools();
  }
  function setBase() {
    const s = st() || {}, sat = s.style === 'sat', key = encodeURIComponent(CFG.vworldKey);
    if (baseL) baseL.remove(); if (hybL) { hybL.remove(); hybL = null; }
    const opt = { minZoom: 6, maxNativeZoom: 19, maxZoom: 21, attribution: '지도 © 브이월드(국토교통부)' };
    baseL = L.tileLayer(VW + 'wmts/1.0.0/' + key + '/' + (sat ? 'Satellite' : 'Base') + '/{z}/{y}/{x}.' + (sat ? 'jpeg' : 'png'), opt).addTo(map);
    if (sat) hybL = L.tileLayer(VW + 'wmts/1.0.0/' + key + '/Hybrid/{z}/{y}/{x}.png', opt).addTo(map);
    baseL.setZIndex(1); if (hybL) hybL.setZIndex(2);
  }
  function setOverlay(o, on) {
    if (ovL[o.id]) { ovL[o.id].remove(); delete ovL[o.id]; }
    if (!on) return;
    ovL[o.id] = L.tileLayer.wms(VW + 'wms', { layers: o.layers, styles: o.styles || o.layers, format: 'image/png', transparent: true, version: '1.3.0', key: CFG.vworldKey, domain: CFG.vworldDomain || location.origin + location.pathname, opacity: o.op, minZoom: o.id === 'cad' ? 15 : 9, maxZoom: 21, tileSize: 512, zIndex: 5 }).addTo(map);
  }
  function webTools() {
    const s = st(), has = !!(s && isFinite(s.lat));
    $('mapStyleBtn').textContent = s && s.style === 'sat' ? '일반 지도' : '위성 사진';
    const pk = !!(s && s.parcel), mv = document.querySelector('#mapTools .lab'), un = document.querySelector('#mapTools [data-map="unpick"]');
    if (mv) mv.textContent = geo && geo.src === 'map' ? '건물 옮기기' : '대지 옮기기';
    if (un) un.hidden = !pk;
    document.querySelectorAll('#mapTools [data-need="site"]').forEach((b) => { b.disabled = !has || !geo || !geo.ok; });
    $('mapCap').textContent = geo && geo.ok && geo.src === 'map' && has ? (s.name ? s.name + ' · ' : '') + '굵은 테두리가 지도에서 고른 필지, 진한 면이 건물입니다. 건물을 끌거나 화살표로 옮겨 필지 안의 자리를 맞추세요. 방향이 어긋나면 아래 대지 조건의 정북 방향 값을 고치세요. 다른 필지를 누르면 대지를 바꿉니다.'
      : !geo || !geo.ok ? '지도를 확대해 필지를 누르면 그 필지를 대지로 고를 수 있습니다. 모델에 대지 경계가 있으면 그 경계를 지도 위에 겹쳐 그립니다.'
      : has ? (s.name ? s.name + ' · ' : '') + '파란 면이 건물, 굵은 테두리가 대지 경계, 주황 선이 도로로 지정한 변입니다. 대지를 끌거나 화살표로 옮겨 지적도의 필지에 맞추고, 방향이 어긋나면 아래 대지 조건의 정북 방향 값을 고치세요. 지적도는 가까이 확대해야 나옵니다.'
        : '주소를 찾거나, 지도를 움직인 뒤 "지도 가운데에 대지 놓기"를 누르면 대지 경계와 건물 윤곽을 지도에 겹쳐 그립니다.';
  }
  async function webStart() {
    if (map || !CFG.vworldKey) return;
    try { L = await loadLeaflet(); } catch (e) { msg('지도 그리기 도구를 불러오지 못했습니다. 잠시 뒤에 새로 고쳐 보세요.', 'err'); return; }
    const s = st(), box = $('mapLeaf');
    box.hidden = false;
    // 배율은 정수 단계로만: 지도 조각을 늘리거나 줄여 그리지 않아 글자와 선이 또렷하다
    map = L.map(box, { center: s && isFinite(s.lat) ? [s.lat, s.lng] : [DEF.lat, DEF.lng], zoom: Math.round(s && isFinite(s.lat) ? s.zoom || 18 : 12), zoomSnap: 1, zoomDelta: 1, wheelPxPerZoomLevel: 90, scrollWheelZoom: true });
    // 칸의 크기가 바뀌면(쪽 넘김·창 크기) 지도를 다시 맞춘다
    if (root.ResizeObserver) { let rt = 0; new root.ResizeObserver(() => { clearTimeout(rt); rt = setTimeout(() => { if (map && box.offsetWidth) map.invalidateSize(); }, 80); }).observe(box); }
    map.on('click', (e) => { const t = e.originalEvent && e.originalEvent.target; if (t && t.closest && t.closest('.map-site')) return; pickAt(e.latlng); });
    box.classList.add('is-pick');
    $('mapPickOk').addEventListener('click', pickUse); $('mapPickNo').addEventListener('click', pickClear);
    L.control.scale({ imperial: false }).addTo(map);
    setBase();
    const saved = (s && s.ov) || {};
    $('mapLayers').innerHTML = OVERLAYS.map((o) => '<label class="chk"><input type="checkbox" data-ov="' + o.id + '"' + ((o.id in saved ? saved[o.id] : o.on) ? ' checked' : '') + '>' + o.name + '</label>').join('');
    $('mapLayers').hidden = false;
    for (const o of OVERLAYS) setOverlay(o, o.id in saved ? saved[o.id] : !!o.on);
    $('mapLayers').addEventListener('change', (e) => {
      const id = e.target && e.target.dataset && e.target.dataset.ov, o = OVERLAYS.find((x) => x.id === id); if (!o) return;
      setOverlay(o, e.target.checked);
      const cur = st() || { style: 'map' }; cur.ov = Object.assign({}, cur.ov, { [id]: e.target.checked }); io.set(cur);
    });
    map.on('zoomend', () => { const cur = st(); if (cur && isFinite(cur.lat)) { cur.zoom = map.getZoom(); io.set(cur); } });
    $('mapTools').innerHTML = '<span class="grp"><button type="button" data-map="style" id="mapStyleBtn">위성 사진</button></span>' +
      '<span class="grp"><button type="button" data-map="here">지도 가운데에 대지 놓기</button><button type="button" data-map="unpick" hidden>필지 선택 풀기</button></span>' +
      '<span class="grp"><span class="lab">대지 옮기기</span><button type="button" data-map="w" data-need="site" aria-label="서쪽으로">←</button><button type="button" data-map="n" data-need="site" aria-label="북쪽으로">↑</button><button type="button" data-map="s" data-need="site" aria-label="남쪽으로">↓</button><button type="button" data-map="e" data-need="site" aria-label="동쪽으로">→</button><button type="button" data-map="fit" data-need="site">대지로 이동</button></span>';
    $('mapTools').hidden = false;
    msg('');
    webDraw();
    setTimeout(() => map && map.invalidateSize(), 60);
  }
  function webAct(k) {
    if (!map) return;
    let s = st();
    if (k === 'style') { s = s || {}; s.style = s.style === 'sat' ? 'map' : 'sat'; io.set(s); setBase(); webTools(); return; }
    if (k === 'unpick') { if (s) { delete s.parcel; s.bx = 0; s.by = 0; io.set(s); } pickClear(); if (io.parcel) io.parcel(null); return; }
    if (k === 'here') { const c = map.getCenter(); io.set(Object.assign({ style: 'map' }, s, { lat: c.lat, lng: c.lng, zoom: map.getZoom(), ox: 0, oy: 0, name: (s && s.name) || '' })); webDraw(); return; }
    if (!s || !isFinite(s.lat)) return;
    if (k === 'fit') { if (shapes && geo && geo.ok) map.fitBounds(L.latLngBounds(geo.poly.map(toLL)).pad(0.8)); return; }
    const step = map.getZoom() >= 19 ? 0.5 : map.getZoom() >= 17 ? 1 : 5;
    if (geo && geo.src === 'map') { s.bx = (+s.bx || 0) + (k === 'e' ? step : k === 'w' ? -step : 0); s.by = (+s.by || 0) + (k === 'n' ? step : k === 's' ? -step : 0); io.set(s); if (io.moved) io.moved(); else webDraw(); return; }
    s.ox = (+s.ox || 0) + (k === 'e' ? step : k === 'w' ? -step : 0); s.oy = (+s.oy || 0) + (k === 'n' ? step : k === 's' ? -step : 0);
    io.set(s); webDraw();
  }
  // ───── 지도에서 필지 고르기: 누른 자리의 필지(연속지적도)를 읽어 경계와 면적을 보여 주고, 고르면 그 필지를 대지로 쓴다
  let pickL = null, pickCur = null, pickBusy = false;
  function pickClear() { if (pickL) { pickL.remove(); pickL = null; } pickCur = null; const b = $('mapPick'); if (b) b.hidden = true; }
  async function pickAt(ll) {
    if (!map || pickBusy) return;
    if (map.getZoom() < 16) { msg('필지를 고르려면 지도를 더 확대하세요. 지적도의 필지 선이 보일 만큼 가까이 가면 됩니다.'); return; }
    pickBusy = true; msg('필지를 찾는 중입니다.');
    const url = VW + 'data?service=data&request=GetFeature&version=2.0&format=json&errorformat=json&geometry=true&size=1&crs=EPSG:4326&key=' + encodeURIComponent(CFG.vworldKey) +
      '&domain=' + encodeURIComponent(location.hostname) + '&geomFilter=' + encodeURIComponent('POINT(' + ll.lng.toFixed(7) + ' ' + ll.lat.toFixed(7) + ')') + '&data=LP_PA_CBND_BUBUN';
    let j = null;
    try { j = await jsonp(url); } catch (e) { pickBusy = false; msg('브이월드 지적도에 연결하지 못했습니다. 잠시 뒤에 다시 눌러 보세요.', 'err'); return; }
    pickBusy = false;
    const r = j && j.response, f = r && r.status === 'OK' ? ((((r.result || {}).featureCollection || {}).features) || [])[0] : null;
    if (!f || !f.geometry) { msg(r && r.status === 'NOT_FOUND' ? '이 자리에는 필지 자료가 없습니다. 도로나 하천일 수 있습니다.' : '필지를 읽지 못했습니다. 잠시 뒤에 다시 눌러 보세요.', 'err'); return; }
    const p = parcelOf(f);
    if (!p) { msg('필지의 경계를 읽지 못했습니다.', 'err'); return; }
    msg('');
    pickClear(); pickCur = p;
    pickL = L.polygon(p.ll, { color: '#c8402a', weight: 2.5, fillColor: '#c8402a', fillOpacity: 0.12, interactive: false }).addTo(map);
    const t = $('mapPickTxt'); t.textContent = '';
    const b = document.createElement('b'); b.textContent = p.addr || '필지'; t.append(b);
    t.append(document.createTextNode(' · ' + (p.jimok ? '지목 ' + p.jimok + ' · ' : '') + '면적 약 ' + Math.round(p.area).toLocaleString('ko-KR') + ' ㎡' + (p.jiga ? ' · 공시지가 ' + Math.round(p.jiga / 10000).toLocaleString('ko-KR') + '만원/㎡' : '')));
    $('mapPick').hidden = false;
  }
  // 응답의 필지 하나 → { addr, jibun, jimok, pnu, jiga, lat, lng(기준점 = 꼭짓점 평균), ring(기준점에서 동·북으로 m), area, ll }
  function parcelOf(f) {
    const g = f.geometry, pr = f.properties || {}, polys = g.type === 'MultiPolygon' ? g.coordinates : g.type === 'Polygon' ? [g.coordinates] : [];
    let best = null, ba = 0;
    for (const pg of polys) {
      let ring = (pg && pg[0]) || []; if (ring.length < 4) continue;
      ring = ring.filter((q) => Array.isArray(q) && isFinite(q[0]) && isFinite(q[1]));
      const a0 = ring[0], an = ring[ring.length - 1]; if (a0 && an && a0[0] === an[0] && a0[1] === an[1]) ring = ring.slice(0, -1);
      if (ring.length < 3) continue;
      while (ring.length > 400) ring = ring.filter((q, i) => i % 2 === 0);
      let la = 0, ln = 0; for (const q of ring) { ln += q[0]; la += q[1]; } la /= ring.length; ln /= ring.length;
      const kc = 111320 * Math.cos(la * Math.PI / 180), en = ring.map((q) => [Math.round((q[0] - ln) * kc * 100) / 100, Math.round((q[1] - la) * 111320 * 100) / 100]);
      let ar = 0; for (let i = 0; i < en.length; i++) { const u = en[i], v = en[(i + 1) % en.length]; ar += u[0] * v[1] - v[0] * u[1]; } ar = Math.abs(ar) / 2;
      if (ar > ba) { ba = ar; best = { lat: la, lng: ln, ring: en, area: ar, ll: ring.map((q) => [q[1], q[0]]) }; }
    }
    if (!best || !(best.area > 1)) return null;
    const jb = String(pr.jibun || '').trim(), m = jb.match(/^([\d\-산 ]+?)\s*([가-힣]{1,2})$/);
    return Object.assign(best, { addr: String(pr.addr || '').slice(0, 80), jibun: jb.slice(0, 30), jimok: m ? m[2] : '', pnu: String(pr.pnu || '').slice(0, 24), jiga: +pr.jiga || 0 });
  }
  function pickUse() {
    const p = pickCur; if (!p || !map) return;
    const s0 = st() || { style: 'map' };
    io.set(Object.assign({ style: 'map' }, s0, { lat: p.lat, lng: p.lng, name: p.addr, addr: p.addr, zoom: map.getZoom(), ox: 0, oy: 0, bx: 0, by: 0, parcel: { pnu: p.pnu, addr: p.addr, jibun: p.jibun, jimok: p.jimok, jiga: p.jiga, area: Math.round(p.area * 10) / 10, ring: p.ring } }));
    pickClear();
    if (io.parcel) io.parcel(p);
    if (io.picked) setTimeout(io.picked, 0);
  }
  async function webFind(q) {
    if (busy) return;
    busy = true; msg('찾는 중입니다.'); $('mapResults').hidden = true;
    try {
      const list = await webSearch(q);
      if (!list.length) msg('찾은 곳이 없습니다. 도로명 주소, 지번 주소, 가까운 건물 이름으로 다시 찾아 보세요.', 'err');
      else { msg(''); showResults(list, (r) => { $('mapResults').hidden = true; io.set(Object.assign({ style: 'map' }, st(), { lat: r.lat, lng: r.lng, name: r.name, addr: r.addr || '', zoom: 18, ox: 0, oy: 0 })); if (io.picked) setTimeout(io.picked, 0); map.setView([r.lat, r.lng], 18); webDraw(); }); }
    } catch (e) { msg('브이월드 검색에 연결하지 못했습니다. 잠시 뒤에 다시 시도하세요.', 'err'); }
    busy = false;
  }
  function showResults(list, onPick) {
    const ul = $('mapResults'); ul.textContent = '';
    list.forEach((r) => {
      const li = document.createElement('li'), b = document.createElement('button'), n = document.createElement('b'), a = document.createElement('span');
      b.type = 'button'; n.textContent = r.name; a.textContent = r.addr; b.append(n, a);
      b.addEventListener('click', () => onPick(r));
      li.append(b); ul.append(li);
    });
    ul.hidden = false;
  }

  const api = {
    init(o) {
      io = o;
      if (WEB) {
        $('mapHint').textContent = '지도에서 대지를 고릅니다. 주소로 찾아간 뒤 지도를 확대해 필지를 누르면 그 필지의 경계와 면적을 읽어 대지로 씁니다. 대지 경계와 건물 윤곽을 지도 위에 겹쳐 봅니다. 지적도와 용도지역, 용도지구, 지구단위계획구역을 켜서 대지에 걸린 규제를 지도에서 확인할 수 있습니다. 주소를 고르거나 "이 위치의 용도지역·지구 읽기"를 누르면 그 위치의 용도지역과 지구·구역 지정을 브이월드에서 읽어 아래 대지 조건에 채웁니다(위치 좌표가 브이월드로 전송됩니다).';
        if (!CFG.vworldKey) { $('mapSearch').hidden = true; msg('브이월드 인증키가 설정되지 않아 지도를 표시하지 못합니다.'); return; }
        $('mapSearch').addEventListener('submit', (e) => { e.preventDefault(); const q = $('mapQ').value.trim(); if (q && map) webFind(q); });
        $('mapTools').addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('button[data-map]'); if (b) webAct(b.dataset.map); });
        return;
      }
      $('mapSearch').addEventListener('submit', (e) => { e.preventDefault(); const q = $('mapQ').value.trim(); if (q) search(q); });
      $('mapTools').addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('button[data-map]'); if (b) act(b.dataset.map); });
      bindDrag();
    },
    readZones, canRead() { const s = st(); return !!(WEB && CFG.vworldKey && s && isFinite(s.lat)); },
    // 대지 형상이 바뀔 때마다
    update(g) { geo = g; if (!started) return; if (WEB) webDraw(); else { drawOverlay(); tools(); } },
    // 대지 분석 탭이 열릴 때: 저장해 둔 위치가 있으면 지도를 다시 받는다
    show() { started = true; if (WEB) { if (map) { setTimeout(() => map.invalidateSize(), 30); webDraw(); } else webStart(); return; } const s = st(); if (s && isFinite(s.lat)) load(); else { $('mapView').hidden = true; tools(); } },
    parseSearch, imageOf, mpp, explain
  };
  root.BimSiteMap = api;
})(typeof self !== 'undefined' ? self : this);
