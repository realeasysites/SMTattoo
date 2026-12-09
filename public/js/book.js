// Booking request: pick a service (or a flash design), describe the idea, add photos,
// pick an open time from her live calendar, then send. Big buttons, plain words.
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var form = $('bookForm'), msg = $('formMsg'), btn = $('submitBtn');
  var cfg = null, service = null, flash = null, pick = { date: '', time: '' }, monthStart = '', cache = {}, photos = [];
  var GROUPS = [['small', 'Small & fine line'], ['big', 'Bigger pieces'], ['special', 'Consults, cover ups & more']];
  var MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function t12(hm) { var p = hm.split(':'), h = +p[0], m = +p[1]; return ((h + 11) % 12 + 1) + (m ? ':' + p[1] : '') + (h < 12 ? ' AM' : ' PM'); }
  function niceDate(d) { return new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }); }
  function hrs(min) { return min < 60 ? min + ' min' : (Math.round(min / 30) / 2) + (min === 60 ? ' hour' : ' hours'); }
  function ymd(y, m, d) { return y + '-' + String(m + 1).padStart(2, '0') + '-' + String(d).padStart(2, '0'); }
  function lastDay(y, m) { return new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); }

  fetch('/api/booking/config', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (c) {
    cfg = c;
    if (!c.open) { $('formBody').hidden = true; $('closedMsg').textContent = c.closed_message; $('closedBox').hidden = false; return; }
    renderServices();
    var fid = Number(new URLSearchParams(location.search).get('flash'));
    if (fid) { var f = c.flash.filter(function (x) { return x.id === fid; })[0]; if (f) setFlash(f); }
  }).catch(function () { $('svcWrap').innerHTML = '<p class="tk-warn">This page didn\'t load right. Refresh, or text <a href="sms:+15858772984">(585) 877-2984</a>.</p>'; });

  function renderServices() {
    var UNSURE = /not sure|don.?t know/i, html = '';
    // The "I don't know" option goes first and big: most people don't know what to pick.
    cfg.services.filter(function (s) { return UNSURE.test(s.name); }).forEach(function (s) {
      html += '<label class="svc svc-unsure"><input type="radio" name="service_id" value="' + s.id + '"><span><b>' + esc(s.name) + '</b><small>Start here if you\'re not sure</small><em>Tell me your idea and I\'ll pick the right appointment and price.</em></span></label>';
    });
    if (html) html += '<p class="tk-tip" style="margin:14px 0 2px">Or pick it yourself:</p>';
    GROUPS.forEach(function (g) {
      var list = cfg.services.filter(function (s) { return s.category === g[0] && !UNSURE.test(s.name); });
      if (!list.length) return;
      html += '<div class="svc-group"><h4>' + g[1] + '</h4><div class="svc-list">' + list.map(function (s) {
        return '<label class="svc"><input type="radio" name="service_id" value="' + s.id + '"><span><b>' + esc(s.name) + '</b><small>' + esc(s.price) + '</small></span></label>';
      }).join('') + '</div></div>';
    });
    $('svcWrap').innerHTML = html;
    $('svcWrap').addEventListener('change', function (e) {
      if (e.target.name !== 'service_id') return;
      service = cfg.services.filter(function (s) { return String(s.id) === e.target.value; })[0];
      flash = null; $('flashPick').hidden = true;
      $('svcBlurb').hidden = false;
      $('svcBlurb').innerHTML = '<b>' + esc(service.name) + ' · ' + esc(service.price) + '</b><br>' + esc(service.blurb) + ' I\'ll hold about ' + hrs(service.minutes) + ' for it.';
      var special = service.category === 'special';
      $('placeReq').hidden = special;
      $('ideaReq').hidden = /consult|not sure|don.?t know/i.test(service.name);
      resetCal();
    });
  }
  function setFlash(f) {
    flash = f; service = null;
    [].forEach.call(document.querySelectorAll('[name=service_id]'), function (r) { r.checked = false; });
    $('flashImg').src = '/media/' + f.file; $('flashImg').alt = f.title || 'Flash design';
    $('flashTitle').textContent = f.title || 'Flash design'; $('flashPrice').textContent = f.price || '';
    $('flashPick').hidden = false; $('svcBlurb').hidden = true;
    $('svcWrap').hidden = true; $('ideaReq').hidden = true; $('placeReq').hidden = false;
    resetCal();
  }
  $('flashClear').addEventListener('click', function () {
    flash = null; $('flashPick').hidden = true; $('svcWrap').hidden = false; $('ideaReq').hidden = false;
    history.replaceState(null, '', '/book'); resetCal(true);
  });

  // ---------- calendar ----------
  function key() { return service ? 's' + service.id : flash ? 'f' + flash.id : ''; }
  function resetCal(hide) {
    pick = { date: '', time: '' }; $('timesWrap').hidden = true; updateSummary();
    if (hide || !key()) { $('cal').hidden = true; $('whenTip').hidden = false; return; }
    $('whenTip').hidden = true; $('cal').hidden = false;
    var first = cfg.window.first;
    if (!monthStart || monthStart < first.slice(0, 8) + '01') monthStart = first.slice(0, 8) + '01';
    loadMonth();
  }
  function loadMonth() {
    var y = +monthStart.slice(0, 4), m = +monthStart.slice(5, 7) - 1;
    var from = monthStart, to = ymd(y, m, lastDay(y, m)), k = key() + from;
    $('calMonth').textContent = MON[m] + ' ' + y;
    $('calPrev').disabled = from <= cfg.window.first.slice(0, 8) + '01';
    $('calNext').disabled = to >= cfg.window.last;
    drawGrid(y, m, null);
    $('calStatus').innerHTML = 'Checking open times…';
    var got = cache[k] ? Promise.resolve(cache[k]) : fetch('/api/booking/slots?from=' + from + '&to=' + to + (service ? '&service=' + service.id : '&flash=' + flash.id), { cache: 'no-store' })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error); cache[k] = j.days; return j.days; }); });
    got.then(function (days) {
      if (k !== key() + monthStart) return;
      drawGrid(y, m, days);
      var n = Object.keys(days).length;
      $('calStatus').innerHTML = n ? '<span style="color:var(--red2)">●</span> Open days · <span style="color:var(--gray)">●</span> I\'m away from the studio that day' : 'No open times this month. Try the next month, or tap "None of these work for me".';
    }).catch(function (e) {
      $('calStatus').textContent = e.message || 'Couldn\'t load times.';
      showAlt(true);
    });
  }
  function drawGrid(y, m, days) {
    var g = $('calGrid'), html = ['S', 'M', 'T', 'W', 'T', 'F', 'S'].map(function (d) { return '<span class="dow" aria-hidden="true">' + d + '</span>'; }).join('');
    var lead = new Date(Date.UTC(y, m, 1)).getUTCDay();
    for (var i = 0; i < lead; i++) html += '<span></span>';
    for (var d = 1; d <= lastDay(y, m); d++) {
      var ds = ymd(y, m, d), info = days && days[ds];
      html += '<button type="button" data-d="' + ds + '"' + (info ? ' class="open' + (info.away ? ' away' : '') + '" aria-label="' + niceDate(ds) + ', open"' : ' disabled aria-label="' + niceDate(ds) + ', not available"') + (pick.date === ds ? ' aria-pressed="true"' : '') + '>' + d + '</button>';
    }
    g.innerHTML = html;
  }
  $('calPrev').addEventListener('click', function () { var y = +monthStart.slice(0, 4), m = +monthStart.slice(5, 7) - 2; if (m < 0) { m = 11; y--; } monthStart = ymd(y, m, 1); loadMonth(); });
  $('calNext').addEventListener('click', function () { var y = +monthStart.slice(0, 4), m = +monthStart.slice(5, 7); if (m > 11) { m = 0; y++; } monthStart = ymd(y, m, 1); loadMonth(); });
  $('calGrid').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-d]'); if (!b || b.disabled) return;
    var info = cache[key() + monthStart][b.getAttribute('data-d')];
    pick = { date: b.getAttribute('data-d'), time: '' };
    [].forEach.call($('calGrid').querySelectorAll('button'), function (x) { x.removeAttribute('aria-pressed'); });
    b.setAttribute('aria-pressed', 'true');
    $('where').innerHTML = '<b>' + esc(niceDate(pick.date)) + '</b>' + esc(info.location) + (info.note ? ' · ' + esc(info.note) : '');
    $('times').innerHTML = info.times.map(function (t) { return '<button type="button" data-t="' + t + '">' + t12(t) + '</button>'; }).join('');
    $('timesWrap').hidden = false; showAlt(false); updateSummary();
    $('timesWrap').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
  $('times').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-t]'); if (!b) return;
    pick.time = b.getAttribute('data-t');
    [].forEach.call($('times').querySelectorAll('button'), function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
    updateSummary();
  });
  function showAlt(on) {
    $('altWrap').hidden = !on;
    $('noneWork').textContent = on ? 'Never mind, I\'ll pick a time' : 'None of these work for me';
    if (on) { pick.time = ''; [].forEach.call($('times').querySelectorAll('button'), function (x) { x.setAttribute('aria-pressed', 'false'); }); updateSummary(); }
  }
  $('noneWork').addEventListener('click', function () { showAlt($('altWrap').hidden); if (!$('altWrap').hidden) form.alt_times.focus(); });

  function updateSummary() {
    var what = service ? service.name : flash ? 'Flash: ' + (flash.title || 'design') : '';
    var s = $('summary');
    if (what && pick.date && pick.time) { s.hidden = false; s.innerHTML = '<b>' + esc(what) + '</b> · ' + esc(niceDate(pick.date)) + ' at ' + t12(pick.time); }
    else s.hidden = true;
  }

  // ---------- photos (shrunk on the phone before upload so it's fast on any connection) ----------
  $('photos').addEventListener('change', function () {
    var files = [].slice.call(this.files || []);
    this.value = '';
    files.slice(0, 5 - photos.length).forEach(function (f) {
      if (!/^image\//.test(f.type)) return;
      shrink(f).then(function (blob) { photos.push(blob); drawThumbs(); });
    });
    if (files.length + photos.length > 5) msg.textContent = 'Up to 5 photos, so I kept the first ones.';
  });
  function shrink(file) {
    return new Promise(function (resolve) {
      var url = URL.createObjectURL(file), im = new Image();
      im.onload = function () {
        var max = 2000, w = im.naturalWidth, h = im.naturalHeight, r = Math.min(1, max / Math.max(w, h));
        if (r === 1 && file.size < 2.5e6) { URL.revokeObjectURL(url); return resolve(file); }
        var c = document.createElement('canvas'); c.width = Math.round(w * r); c.height = Math.round(h * r);
        c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
        c.toBlob(function (b) { URL.revokeObjectURL(url); resolve(b || file); }, 'image/jpeg', 0.86);
      };
      im.onerror = function () { URL.revokeObjectURL(url); resolve(file); };
      im.src = url;
    });
  }
  function drawThumbs() {
    var t = $('thumbs'); t.innerHTML = '';
    photos.forEach(function (p, i) {
      var fig = document.createElement('figure'), im = document.createElement('img'), x = document.createElement('button');
      im.src = URL.createObjectURL(p); im.alt = 'Reference photo ' + (i + 1);
      x.type = 'button'; x.textContent = '×'; x.setAttribute('aria-label', 'Remove photo ' + (i + 1));
      x.onclick = function () { photos.splice(i, 1); drawThumbs(); };
      fig.appendChild(im); fig.appendChild(x); t.appendChild(fig);
    });
  }

  form.addEventListener('change', function () { if (msg.textContent) msg.textContent = ''; });

  // ---------- bottom bar on this page = "Send request" (it used to reload /book and wipe the form) ----------
  var dockGo = document.querySelector('.dock-go');
  if (dockGo) {
    dockGo.textContent = 'Send request';
    dockGo.setAttribute('href', '#book');
    dockGo.addEventListener('click', function (e) {
      e.preventDefault();
      if ($('formBody').hidden) return;
      if (form.requestSubmit) form.requestSubmit(); else btn.click();
    });
  }

  // ---------- keep typed answers if the page reloads or they tap away and come back ----------
  var DRAFT = 'smt_book_draft', KEEP = ['placement', 'size', 'idea', 'first_name', 'last_name', 'phone', 'email', 'alt_times'];
  function saveDraft() {
    try {
      var d = {}; KEEP.forEach(function (k) { if (form[k]) d[k] = form[k].value; });
      var c = form.querySelector('[name=color]:checked'); if (c) d.color = c.value;
      sessionStorage.setItem(DRAFT, JSON.stringify(d));
    } catch (e) {}
  }
  try {
    var d0 = JSON.parse(sessionStorage.getItem(DRAFT) || 'null');
    if (d0) {
      KEEP.forEach(function (k) { if (form[k] && d0[k] && !form[k].value) form[k].value = d0[k]; });
      if (d0.color) { var r = form.querySelector('[name=color][value="' + String(d0.color).replace(/"/g, '') + '"]'); if (r) r.checked = true; }
    }
  } catch (e) {}
  form.addEventListener('input', saveDraft);
  form.addEventListener('change', saveDraft);

  // ---------- send ----------
  function fail(text, el) { msg.textContent = text; if (el) { el.focus(); el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } return false; }
  form.addEventListener('submit', function (e) {
    e.preventDefault(); msg.textContent = '';
    if (!service && !flash) return fail('Pick what you\'re getting.', $('stepWhat'));
    var special = service && service.category === 'special', consult = service && /consult|not sure|don.?t know/i.test(service.name);
    if (!special && !form.placement.value.trim()) return fail('Where on your body is it going?', form.placement);
    if (!flash && !consult && form.idea.value.trim().length < 5) return fail('Tell me a little about your idea.', form.idea);
    var alt = !$('altWrap').hidden;
    if (!alt && !(pick.date && pick.time)) return fail(pick.date ? 'Pick a start time.' : 'Pick a day and time, or tap "None of these work for me".', $('stepWhen'));
    if (alt && form.alt_times.value.trim().length < 3) return fail('Tell me which days and times work for you.', form.alt_times);
    if (!form.first_name.value.trim()) return fail('Please add your first name.', form.first_name);
    if (!form.last_name.value.trim()) return fail('Please add your last name.', form.last_name);
    if (form.phone.value.replace(/\D/g, '').length < 10) return fail('Please add a 10-digit mobile number so I can text you.', form.phone);
    if (!form.adult.checked) return fail('Please confirm you\'re 18 or older.', form.adult);
    if (!form.policy.checked) return fail('Please check the box about cash and cancellations.', form.policy);

    var fd = new FormData();
    ['website', 'placement', 'size', 'idea', 'first_name', 'last_name', 'phone', 'email'].forEach(function (k) { fd.append(k, form[k].value); });
    fd.append('color', (form.querySelector('[name=color]:checked') || {}).value || '');
    if (service) fd.append('service_id', service.id);
    if (flash) fd.append('flash_id', flash.id);
    if (alt) fd.append('alt_times', form.alt_times.value);
    else { fd.append('pref_date', pick.date); fd.append('pref_time', pick.time); }
    fd.append('adult', 'on'); fd.append('policy', 'on');
    photos.forEach(function (p, i) { fd.append('photos', p, 'ref-' + (i + 1) + '.jpg'); });

    btn.disabled = true; btn.textContent = photos.length ? 'Sending photos…' : 'Sending…';
    fetch('/api/requests', { method: 'POST', body: fd })
      .then(function (r) { return r.json().catch(function () { return { error: 'Something went wrong.' }; }).then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (res) {
        if (!res.ok) {
          if (res.j.retake) { cache = {}; resetCal(); }
          throw new Error(res.j.error || 'Something went wrong.');
        }
        $('formBody').hidden = true;
        try { sessionStorage.removeItem(DRAFT); } catch (e) {}
        if (dockGo) dockGo.hidden = true;
        $('doneCode').textContent = res.j.code; $('donePhone').textContent = res.j.phone;
        $('doneBox').hidden = false; $('doneBox').focus();
        $('book').scrollIntoView({ behavior: 'smooth', block: 'start' });
      })
      .catch(function (err) { fail(err.message + (/text/i.test(err.message) ? '' : ' You can also text (585) 877-2984.')); })
      .finally(function () { btn.disabled = false; btn.textContent = 'Send my request'; });
  });
})();
