// Wedding + business event inquiry forms.
(function () {
  [].forEach.call(document.querySelectorAll('form.inquiry'), function (form) {
    var msg = form.querySelector('.form-msg'), btn = form.querySelector('button[type=submit]');
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      msg.textContent = '';
      var data = { kind: form.getAttribute('data-kind') };
      new FormData(form).forEach(function (v, k) { data[k] = v; });
      if (!data.name || !data.name.trim()) return fail('Please add your name.', 'name');
      if ((data.phone || '').replace(/\D/g, '').length < 10) return fail('Please add a 10-digit phone number.', 'phone');
      if (data.kind === 'business' && !(data.business || '').trim()) return fail('What\'s the business called?', 'business');
      btn.disabled = true; btn.textContent = 'Sending…';
      fetch('/api/inquiries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
        .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
        .then(function (res) {
          if (!res.ok) throw new Error(res.j.error || 'Something went wrong.');
          form.querySelector('.inq-body').hidden = true;
          var d = form.querySelector('.done'); d.hidden = false; d.focus();
        })
        .catch(function (err) { fail(err.message || 'Couldn\'t send. Please text (585) 877-2984.'); })
        .finally(function () { btn.disabled = false; btn.textContent = 'Send my inquiry'; });
    });
    function fail(t, field) {
      msg.textContent = t;
      if (field) { var f = form.querySelector('[name=' + field + ']'); if (f) f.focus(); }
    }
  });
})();
