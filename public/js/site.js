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

  // Homepage intro: walking up to her booth. Once per visit; tap, Skip or Esc to jump in.
  var intro = document.getElementById('intro'), root = document.documentElement;
  if (intro && root.classList.contains('intro-on')) {
    var vid = document.getElementById('introVid'), closed = false;
    var close = function () {
      if (closed) return; closed = true;
      try { sessionStorage.setItem('smt_intro', '1'); } catch (e) {}
      intro.classList.add('out');
      setTimeout(function () { root.classList.remove('intro-on'); try { vid.pause(); vid.removeAttribute('src'); vid.load(); } catch (e) {} }, 600);
    };
    vid.src = '/img/intro-v3.mp4';
    var p = vid.play();
    if (p && p.catch) p.catch(close); // phone in low-power mode, etc.: skip straight to the site
    vid.addEventListener('ended', close);
    vid.addEventListener('error', close);
    intro.addEventListener('click', close);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
    setTimeout(close, 16000);
  } else if (intro) { intro.remove(); }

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
