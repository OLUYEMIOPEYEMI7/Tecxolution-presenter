// More live-show tools: second Bible version, live camera, extra screens,
// sermon notes, countdown that starts the service, and Planning Center import.
(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (t) => { const d = document.createElement('div'); d.textContent = t == null ? '' : String(t); return d.innerHTML; };
  const say = (m, k) => { if (window.toast) window.toast(m, k); };
  const json = (r) => r.json();
  const post = (url, body, method = 'POST') => fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }).then(json);

  // ------------------------------------------------- second Bible version
  const sel2 = $('bible-version2-select');
  fetch('/api/bible-versions').then(json).then((d) => {
    sel2.innerHTML = '<option value="">Second version: none</option>' +
      d.versions.filter((v) => v.available).map((v) => `<option value="${v.code}">${esc(v.name)}</option>`).join('');
    try { sel2.value = localStorage.getItem('wp_bible2') || ''; } catch (e) {}
  }).catch(() => {});
  sel2.addEventListener('change', () => { try { localStorage.setItem('wp_bible2', sel2.value); } catch (e) {} });
  // Fetch the second version first, so both appear together on the screen.
  const baseStage = window.stageScriptureResult;
  window.stageScriptureResult = function (ref, data, thenGoLive) {
    const v2 = sel2.value;
    if (!v2 || v2 === (document.getElementById('bible-version-select') || {}).value) return baseStage(ref, data, thenGoLive);
    fetch('/api/scripture?ref=' + encodeURIComponent(ref) + '&version=' + encodeURIComponent(v2)).then(json)
      .then((d2) => baseStage(ref, d2 && !d2.error ? { ...data, second: d2 } : data, thenGoLive))
      .catch(() => baseStage(ref, data, thenGoLive));
    return 1;
  };

  // ------------------------------------------------------------ live camera
  $('cam-scan').addEventListener('click', () => {
    $('cam-status').textContent = 'Asking the projector computer…';
    socket.emit('camera-scan');
    setTimeout(() => { if ($('cam-select').options.length <= 1) $('cam-status').textContent = 'No answer — is the projector window open? Click "Open Projector" first.'; }, 4000);
  });
  socket.on('camera-devices', (r) => {
    const list = (r && r.devices) || [];
    $('cam-select').innerHTML = list.length ? list.map((d) => `<option value="${esc(d.id)}">${esc(d.label)}</option>`).join('') : '<option value="">No camera found</option>';
    $('cam-status').textContent = list.length ? list.length + ' camera' + (list.length === 1 ? '' : 's') + ' found.' : 'No camera was found on the projector computer (or access was refused).';
  });
  const camState = () => {
    const o = $('cam-select').selectedOptions[0];
    if (!o || !o.value) { say('Press Find cameras first', 'err'); return null; }
    return { type: 'camera', deviceId: o.value, camLabel: o.textContent, label: 'Camera', background: null };
  };
  $('cam-stage').addEventListener('click', () => { const s = camState(); if (s) { currentSongSections = []; scriptureChunks = []; stageState(s); } });
  $('cam-live').addEventListener('click', () => { const s = camState(); if (s) { currentSongSections = []; scriptureChunks = []; stageState(s); goLive(); } });

  // ----------------------------------------------------------- extra screens
  socket.on('outputs', (o) => {
    const screens = (o && o.screens) || [];
    $('screens-list').innerHTML = screens.length ? screens.map((s) => {
      const main = s.name === 'main';
      const state = main ? 'Main screen' : esc(s.name);
      const mode = main ? '' : (s.overlay ? ` — <strong>${esc(s.overlay)}</strong>` : '');
      const btns = main ? '' : `<button class="secondary" data-n="${esc(s.name)}" data-m="black">Black</button><button class="secondary" data-n="${esc(s.name)}" data-m="logo">Logo</button><button class="secondary" data-n="${esc(s.name)}" data-m="">Show</button>`;
      return `<div class="screen-row"><span>🖥 ${state}${s.count > 1 ? ' ×' + s.count : ''}${mode}</span><span>${btns}</span></div>`;
    }).join('') : '<p class="hint" style="margin:0;">No projector connected yet.</p>';
    $('screens-list').querySelectorAll('button[data-n]').forEach((b) => b.addEventListener('click', () => socket.emit('screen-overlay', { name: b.dataset.n, mode: b.dataset.m })));
  });
  $('screen-open').addEventListener('click', () => {
    const name = (prompt('Name for this screen (letters and numbers), e.g. foyer or choir:', 'foyer') || '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 20);
    if (!name || name === 'main') return;
    window.open('/display?launch=1&out=' + encodeURIComponent(name), 'screen-' + name, 'popup=yes,width=1280,height=720');
    say('Move the new window to that screen and click "Fullscreen"');
  });

  // ------------------------------------------------------------ sermon notes
  let nDeb = null; let applying = false;
  const sendNotes = () => { if (applying) return; clearTimeout(nDeb); nDeb = setTimeout(() => socket.emit('notes-update', { title: $('notes-title').value, text: $('notes-text').value, size: Number($('notes-size').value) }), 400); };
  ['notes-title', 'notes-text', 'notes-size'].forEach((id) => $(id).addEventListener('input', sendNotes));
  $('notes-clear').addEventListener('click', () => { if (!$('notes-text').value || confirm('Clear the sermon notes?')) { $('notes-title').value = ''; $('notes-text').value = ''; socket.emit('notes-update', { title: '', text: '', size: 100 }); } });
  socket.on('notes-state', (n) => {
    if (!n || document.activeElement === $('notes-text') || document.activeElement === $('notes-title')) return;
    applying = true; $('notes-title').value = n.title || ''; $('notes-text').value = n.text || ''; $('notes-size').value = n.size || 100; applying = false;
  });

  // ------------------------------------------- countdown starts the service
  let firedFor = null;
  setInterval(async () => {
    const t = ctlTimer;
    if (!t || !t.active || t.mode !== 'down' || !t.autoStart || firedFor === t.target) return;
    if (serverNow() < t.target) return;
    firedFor = t.target;
    try {
      const d = await fetch('/api/schedule').then(json);
      const first = (d.items || [])[0];
      socket.emit('timer-set', { active: false, target: 0 });
      if (first) { loadScheduleItem(first, true); say('Countdown finished — started: ' + first.displayTitle, 'ok'); }
      else say('Countdown finished — the schedule is empty');
    } catch (e) { say('Could not start the first item: ' + e.message, 'err'); }
  }, 500);

  // --------------------------------------------------------- Planning Center
  function pcoStatus() {
    return fetch('/api/pco/status').then(json).then((s) => { $('pco-setup').hidden = !!s.configured; $('pco-ready').hidden = !s.configured; }).catch(() => {});
  }
  $('pco-save').addEventListener('click', () => {
    $('pco-result').textContent = 'Checking…';
    post('/api/pco/key', { appId: $('pco-app').value, secret: $('pco-secret').value }).then((d) => {
      if (d.error) { $('pco-result').textContent = d.error; return; }
      $('pco-secret').value = ''; $('pco-result').textContent = 'Connected.'; pcoStatus(); loadPlans();
    });
  });
  $('pco-off').addEventListener('click', () => post('/api/pco/key', {}, 'DELETE').then(() => { $('pco-result').textContent = 'Disconnected.'; $('pco-plans').innerHTML = ''; pcoStatus(); }));
  let plans = [];
  function loadPlans() {
    $('pco-result').textContent = 'Loading plans…';
    return fetch('/api/pco/plans').then(json).then((d) => {
      if (d.error) { $('pco-result').textContent = d.error; return; }
      plans = d.plans || [];
      $('pco-plans').innerHTML = plans.length ? plans.map((p, i) => `<option value="${i}">${esc(p.dates || p.title)} — ${esc(p.typeName)}${p.title && p.title !== p.dates ? ': ' + esc(p.title) : ''}</option>`).join('') : '<option value="">No upcoming plans</option>';
      $('pco-result').textContent = plans.length + ' upcoming plan' + (plans.length === 1 ? '' : 's') + '.';
    }).catch((e) => { $('pco-result').textContent = e.message; });
  }
  $('pco-load').addEventListener('click', loadPlans);
  $('pco-import').addEventListener('click', () => {
    const p = plans[Number($('pco-plans').value)];
    if (!p) { say('Load plans and choose one first', 'err'); return; }
    $('pco-result').textContent = 'Importing…';
    post('/api/pco/import', { typeId: p.typeId, planId: p.id }).then((d) => {
      if (d.error) { $('pco-result').textContent = d.error; return; }
      $('pco-result').innerHTML = `Added ${d.added} item${d.added === 1 ? '' : 's'} to the schedule.` + (d.songsMissing.length ? `<br>Songs not in your library yet (shown as text): ${esc(d.songsMissing.join(', '))}` : '');
      if (window.reloadSchedule) window.reloadSchedule();
    });
  });
  pcoStatus();
})();
