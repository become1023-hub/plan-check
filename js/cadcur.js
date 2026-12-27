/* BimCad — 시작 화면의 캐드식 커서
   십자선 · 픽박스 · 좌표 읽기 · 그립(선택 표시) · 객체 스냅 · 창 선택 · 찍은 점 표시
   좌표는 화면 왼쪽 아래의 좌표계 아이콘을 원점으로, 위쪽이 +Y, 화면 10px = 1 m 로 읽는다. */
(function () {
  'use strict';
  const mq = (q) => !!(window.matchMedia && window.matchMedia(q).matches);
  const FINE = mq('(hover: hover) and (pointer: fine)');
  const REDUCED = mq('(prefers-reduced-motion: reduce)');
  const SCALE = 10;   // px per m
  const PAD = 5;      // 그립이 객체에서 떨어지는 거리
  const SNAP = 12;    // 스냅이 걸리는 거리
  const HIT = 'button,a[href],[role="button"]';

  let root = null, layer = null, P = null;
  let on = false, seen = false, raf = 0, parkT = 0;
  let x = -99, y = -99, bx = -99, by = -99;
  let hit = null, tip = '', kb = null, drag = null, dnd = false;
  let tagKey = '', tagW = 0;

  const tr = (el, px, py) => { el.style.transform = 'translate3d(' + px + 'px,' + py + 'px,0)'; };
  const num = (v) => { const a = Math.abs(v).toFixed(1); return v < 0 ? '-' + a.padStart(5, '0') : a.padStart(6, '0'); };
  const usable = (el) => !!(el && el.isConnected && el.getClientRects().length);

  function origin() {
    const o = root.querySelector('[data-cad-origin]');
    if (!usable(o)) return { x: 0, y: window.innerHeight };
    const r = o.getBoundingClientRect(), d = (o.getAttribute('data-cad-origin') || '0,0').split(',');
    return { x: r.left + (+d[0] || 0), y: r.top + (+d[1] || 0) };
  }

  function build() {
    layer = document.createElement('div');
    layer.className = 'cad is-out';
    layer.setAttribute('aria-hidden', 'true');
    const mk = (tag, cls) => { const e = document.createElement(tag); e.className = cls; layer.appendChild(e); return e; };
    P = { h: mk('i', 'cad-h'), v: mk('i', 'cad-v'), sel: mk('div', 'cad-sel'), win: mk('div', 'cad-win'), os: mk('i', 'cad-os'), box: mk('i', 'cad-box'), dot: mk('i', 'cad-dot'), tag: mk('span', 'cad-tag') };
    for (let i = 0; i < 4; i++) P.sel.appendChild(document.createElement('i'));
    P.winLab = document.createElement('b'); P.win.appendChild(P.winLab);
    P.os.innerHTML = '<svg viewBox="0 0 13 13" width="13" height="13"><rect class="e" x="1.5" y="1.5" width="10" height="10"/><path class="m" d="M6.5 1.6 11.6 11H1.4Z"/></svg>';
    root.appendChild(layer);
  }

  function targetOf(node) {
    const t = node && node.closest ? node.closest('[data-cad],[data-cad-tip],' + HIT) : null;
    return t && root.contains(t) ? t : null;
  }
  const active = (t) => !!t && t.matches(HIT) && !t.disabled && t.getAttribute('aria-disabled') !== 'true';
  function over(node) {
    const t = targetOf(node), nh = active(t) ? t : null;
    const nt = t ? (t.getAttribute('data-cad') || t.getAttribute('data-cad-tip') || '') : '';
    if (nh !== hit || nt !== tip) { hit = nh; tip = nt; kick(); }
  }

  function kick() { if (on && !raf) raf = requestAnimationFrame(frame); }

  function frame() {
    raf = 0;
    if (!on || !P) return;
    const W = window.innerWidth, H = window.innerHeight;
    // 선택 표시: 마우스가 올라간 객체, 없으면 키보드로 고른 객체
    const g = usable(hit) ? hit : usable(kb) ? kb : null;
    let sel = null;
    if (g) {
      const r = g.getBoundingClientRect();
      sel = { l: r.left - PAD, t: r.top - PAD, w: r.width + PAD * 2, h: r.height + PAD * 2 };
      tr(P.sel, sel.l, sel.t); P.sel.style.width = sel.w + 'px'; P.sel.style.height = sel.h + 'px';
    }
    layer.classList.toggle('is-sel', !!sel);
    // 객체 스냅: 끝점(모서리) · 중간점(변의 가운데)에 가까우면 표식이 붙는다
    let snap = null;
    if (sel && g === hit && !drag && seen) {
      const xs = [sel.l, sel.l + sel.w / 2, sel.l + sel.w], ys = [sel.t, sel.t + sel.h / 2, sel.t + sel.h];
      let best = SNAP;
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
        if (i === 1 && j === 1) continue;
        const d = Math.hypot(xs[i] - x, ys[j] - y);
        if (d < best) { best = d; snap = { x: xs[i], y: ys[j], k: i !== 1 && j !== 1 ? 'end' : 'mid' }; }
      }
    }
    layer.classList.toggle('is-snap', !!snap);
    if (snap) { P.os.setAttribute('data-kind', snap.k); tr(P.os, snap.x, snap.y); }
    // 십자선 · 점 · 픽박스(조금 늦게 따라온다)
    tr(P.h, 0, y); tr(P.v, x, 0); tr(P.dot, x, y);
    const k = REDUCED || bx < -50 ? 1 : 0.26;
    bx += (x - bx) * k; by += (y - by) * k;
    tr(P.box, bx, by);
    // 창 선택
    if (drag && drag.moved) {
      const l = Math.min(drag.x0, x), t = Math.min(drag.y0, y), w = Math.abs(x - drag.x0), h = Math.abs(y - drag.y0);
      tr(P.win, l, t); P.win.style.width = w + 'px'; P.win.style.height = h + 'px';
      P.win.classList.toggle('is-cross', x < drag.x0);
      P.winLab.textContent = (w / SCALE).toFixed(1) + ' × ' + (h / SCALE).toFixed(1) + ' m';
    }
    // 꼬리표: 객체 위에서는 그 객체가 하는 일, 빈 곳에서는 좌표
    const mode = drag && drag.moved ? 'win' : dnd ? 'hit' : hit ? 'hit' : tip ? 'tip' : 'xy';
    let text;
    if (dnd && mode === 'hit') text = '놓으면 읽습니다';
    else if (mode === 'win') text = (x < drag.x0 ? '걸침 선택' : '창 선택');
    else if (mode === 'hit') text = tip || (hit.textContent || '').trim();
    else if (mode === 'tip') text = tip;
    else { const o = origin(); text = 'X ' + num((x - o.x) / SCALE) + '  Y ' + num((o.y - y) / SCALE) + ' m'; }
    if (P.tag.textContent !== text) P.tag.textContent = text;
    const key = mode + ':' + (mode === 'xy' ? text.length : text);
    if (key !== tagKey) { tagKey = key; layer.setAttribute('data-mode', mode); tagW = P.tag.offsetWidth; }
    let fx = x + 14 + tagW + 6 > W ? x - 14 - tagW : x + 14, fy = y + 12 + 26 > H ? y - 12 - 20 : y + 12;
    // 작은 객체 위에서는 꼬리표가 글자를 가리지 않게 선택 틀 바로 아래에 붙는다
    if (mode === 'hit' && !dnd && sel && g === hit && sel.h <= 64) { fy = sel.t + sel.h + 7; if (fy + 24 > H) fy = sel.t - 27; fx = Math.max(sel.l, Math.min(fx, W - tagW - 6)); }
    tr(P.tag, Math.round(fx), Math.round(fy));
    if (Math.abs(x - bx) > 0.15 || Math.abs(y - by) > 0.15) kick();
  }

  // 찍은 점: 빈 곳을 누르면 십자 표시와 좌표가 잠깐 남는다
  function blip(px, py) {
    const o = origin(), b = document.createElement('i');
    b.className = 'cad-blip'; b.style.left = px + 'px'; b.style.top = py + 'px';
    b.setAttribute('data-c', ((px - o.x) / SCALE).toFixed(1) + ', ' + ((o.y - py) / SCALE).toFixed(1));
    layer.appendChild(b);
    const kill = () => b.remove();
    b.addEventListener('animationend', kill); setTimeout(kill, 2800);
    const all = layer.querySelectorAll('.cad-blip'); if (all.length > 8) all[0].remove();
  }

  function real(e) { seen = true; if (parkT) { cancelAnimationFrame(parkT); parkT = 0; } x = e.clientX; y = e.clientY; layer.classList.remove('is-out'); }

  function bindAll() {
    root.addEventListener('pointermove', (e) => { if (!on || e.pointerType === 'touch') return; dnd = false; real(e); if (drag && !drag.moved && Math.hypot(x - drag.x0, y - drag.y0) > 4) { drag.moved = true; layer.classList.add('is-win'); } kick(); }, { passive: true });
    root.addEventListener('pointerover', (e) => { if (on && e.pointerType !== 'touch') over(e.target); });
    root.addEventListener('pointerdown', (e) => {
      if (!on || e.pointerType === 'touch' || e.button !== 0) return;
      real(e);
      if (targetOf(e.target) || (e.target.closest && e.target.closest('.gx-err'))) return;
      drag = { x0: x, y0: y, moved: false };
      try { root.setPointerCapture(e.pointerId); } catch (err) { /* 잡지 못해도 동작 */ }
    });
    const end = (e) => {
      if (!drag) return;
      const d = drag; drag = null;
      try { root.releasePointerCapture(e.pointerId); } catch (err) { /* 무시 */ }
      layer.classList.remove('is-win');
      if (!d.moved && e.type === 'pointerup') blip(d.x0, d.y0);
      over(document.elementFromPoint(x, y)); kick();
    };
    root.addEventListener('pointerup', end); root.addEventListener('pointercancel', end);
    // 파일을 끌고 들어올 때도 십자선이 따라온다
    root.addEventListener('dragover', (e) => { if (!on) return; dnd = true; real(e); over(e.target); kick(); });
    const undrag = () => { if (dnd) { dnd = false; kick(); } };
    root.addEventListener('drop', undrag); root.addEventListener('dragend', undrag);
    root.addEventListener('dragleave', (e) => { if (!e.relatedTarget) undrag(); });
    document.documentElement.addEventListener('pointerleave', () => { if (layer) { layer.classList.add('is-out'); seen = false; } });
    root.addEventListener('focusin', (e) => { let fv = false; try { fv = e.target.matches(':focus-visible'); } catch (err) { fv = true; } kb = fv && active(e.target) ? e.target : null; kick(); });
    root.addEventListener('focusout', () => { kb = null; kick(); });
    root.addEventListener('scroll', kick, { passive: true, capture: true });
    root.addEventListener('animationend', kick); root.addEventListener('transitionend', kick);
    window.addEventListener('resize', kick);
  }

  window.BimCad = {
    fine: FINE,
    attach(el) { if (root || !el || !FINE) return; root = el; build(); bindAll(); },
    // 화면이 열리고 닫힐 때
    show(v) {
      if (!root) return;
      on = !!v; root.classList.toggle('has-cad', on);
      if (!on) { hit = null; tip = ''; kb = null; drag = null; dnd = false; layer.classList.remove('is-sel', 'is-snap', 'is-win'); if (parkT) { cancelAnimationFrame(parkT); parkT = 0; } }
      else kick();
    },
    // 파일을 읽느라 화면이 멈칫할 때는 보통 커서를 돌려준다
    busy(v) { if (root) root.classList.toggle('is-busy', !!v); },
    refresh() { if (on && seen) over(document.elementFromPoint(x, y)); kick(); },
    // 마우스가 아직 움직이지 않았을 때, 원점에서 지정한 자리로 십자선을 가져다 둔다
    park(px, py) {
      if (!root || !on || seen) return;
      const o = origin(), x0 = o.x, y0 = o.y, t0 = performance.now(), dur = REDUCED ? 1 : 1500;
      layer.classList.remove('is-out');
      const step = (t) => {
        parkT = 0; if (seen || !on) return;
        const u = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - u, 4);
        x = x0 + (px - x0) * e; y = y0 + (py - y0) * e; bx = x; by = y;
        kick();
        if (u < 1) parkT = requestAnimationFrame(step);
      };
      parkT = requestAnimationFrame(step);
    },
  };
})();
