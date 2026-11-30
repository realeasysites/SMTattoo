// Menu, style tabs, photo lightbox and expo countdowns.
(function () {
  var btn = document.getElementById('menuBtn'), nav = document.getElementById('nav');
  if (btn && nav) {
    btn.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      document.body.style.overflow = open ? 'hidden' : '';
    });
    nav.addEventListener('click', function (e) { if (e.target.closest('a')) { nav.classList.remove('open'); btn.setAttribute('aria-expanded', 'false'); document.body.style.overflow = ''; } });
  }

  // tabs (arrow keys work too)
  var tabs = [].slice.call(document.querySelectorAll('[role=tab]'));
  function pick(t) {
    tabs.forEach(function (x) {
      var on = x === t;
      x.setAttribute('aria-selected', on ? 'true' : 'false');
      x.tabIndex = on ? 0 : -1;
      document.getElementById(x.getAttribute('aria-controls')).hidden = !on;
    });
  }
  tabs.forEach(function (t, i) {
    t.addEventListener('click', function () { pick(t); });
    t.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { var n = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]; pick(n); n.focus(); e.preventDefault(); }
    });
  });

  // lightbox
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-full]');
    if (!b) return;
    var box = document.createElement('div');
    box.className = 'lightbox'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true');
    var fig = document.createElement('figure'); fig.style.margin = '0';
    var im = document.createElement('img'); im.src = b.getAttribute('data-full'); im.alt = b.getAttribute('data-cap') || 'Tattoo by Selena Maria';
    fig.appendChild(im);
    if (b.getAttribute('data-cap')) { var p = document.createElement('p'); p.textContent = b.getAttribute('data-cap'); fig.appendChild(p); }
    var x = document.createElement('button'); x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.textContent = '×';
    box.appendChild(fig); box.appendChild(x); document.body.appendChild(box); x.focus();
    function close() { box.remove(); document.removeEventListener('keydown', esc); b.focus(); }
    function esc(ev) { if (ev.key === 'Escape') close(); }
    box.addEventListener('click', function (ev) { if (ev.target === box || ev.target === x) close(); });
    document.addEventListener('keydown', esc);
  });

  // countdowns to expo start (midnight Eastern-ish; close enough for a countdown)
  var counts = [].slice.call(document.querySelectorAll('[data-count]'));
  function tick() {
    counts.forEach(function (c) {
      var t = new Date(c.getAttribute('data-count') + 'T10:00:00-05:00').getTime() - Date.now();
      var b = c.querySelectorAll('b');
      if (t <= 0) { c.innerHTML = '<div style="flex:1"><b>Now</b><small>Come say hi</small></div>'; return; }
      b[0].textContent = Math.floor(t / 86400000);
      b[1].textContent = Math.floor(t / 3600000) % 24;
      b[2].textContent = Math.floor(t / 60000) % 60;
    });
  }
  if (counts.length) { tick(); setInterval(tick, 30000); }

  // Hero background loop: skipped for reduced motion and data saver (the still frame shows instead).
  var hv = document.getElementById('heroVid');
  if (hv) {
    var calm = false;
    try { calm = matchMedia('(prefers-reduced-motion: reduce)').matches || (navigator.connection && navigator.connection.saveData); } catch (e) {}
    if (!calm) {
      hv.src = window.innerWidth > 900 ? hv.dataset.srcLg : hv.dataset.srcSm;
      hv.addEventListener('playing', function () { hv.classList.add('on'); });
      var pr = hv.play(); if (pr && pr.catch) pr.catch(function () {});
      document.addEventListener('visibilitychange', function () { if (document.hidden) hv.pause(); else { var q = hv.play(); if (q && q.catch) q.catch(function () {}); } });
    }
  }

  [].forEach.call(document.querySelectorAll('[data-year]'), function (el) { el.textContent = new Date().getFullYear(); });

  // Booth video: only play when on screen, and never for people who prefer less motion.
  var vids = [].slice.call(document.querySelectorAll('.booth video'));
  if (vids.length) {
    if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) vids.forEach(function (v) { v.removeAttribute('autoplay'); v.controls = true; });
    else if ('IntersectionObserver' in window) {
      var io = new IntersectionObserver(function (es) { es.forEach(function (en) { if (en.isIntersecting) { en.target.preload = 'auto'; en.target.play().catch(function () {}); } else en.target.pause(); }); }, { threshold: .25 });
      vids.forEach(function (v) { io.observe(v); });
    }
  }
})();
