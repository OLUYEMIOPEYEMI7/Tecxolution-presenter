// Song extras for the control room: per-song options (slide order, two languages,
// look, licence), the CCLI licence box, and reviewing songs imported from other software.
(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (t) => { const d = document.createElement('div'); d.textContent = t == null ? '' : String(t); return d.innerHTML; };
  const say = (m, k) => { if (window.toast) window.toast(m, k); };

  // ------------------------------------------------------------- song options
  let mediaLoaded = false;
  function loadMediaOptions() {
    if (mediaLoaded) return Promise.resolve();
    return fetch('/api/media').then((r) => r.json()).then((d) => {
      const items = Array.isArray(d) ? d : (d.items || d.media || []);
      const bg = $('song-bg'); const mo = $('song-motion');
      const addOpt = (sel, url, label) => { const o = document.createElement('option'); o.value = url; o.textContent = label; sel.appendChild(o); };
      ['/images/00_title_bg.jpg', '/images/01_broken_world.jpg', '/images/02_new_creation.jpg', '/images/03_lion_lamb_scroll.jpg', '/images/04_christ_glory.jpg', '/images/05_dove_presence.jpg', '/images/06_every_nation.jpg', '/images/07_final_throne.jpg']
        .forEach((u, i) => addOpt(bg, u, 'Built-in ' + (i + 1)));
      items.filter((i) => i.kind === 'image' && /^\//.test(i.url || '')).forEach((i) => addOpt(bg, i.url, i.title || 'Picture'));
      items.filter((i) => i.kind === 'video' && i.url).forEach((i) => addOpt(mo, i.url, i.title || 'Video'));
      mediaLoaded = true;
    }).catch(() => {});
  }
  function setSelect(sel, value) {
    if (value && ![...sel.options].some((o) => o.value === value)) {
      const o = document.createElement('option'); o.value = value; o.textContent = 'Current choice'; sel.appendChild(o);
    }
    sel.value = value || '';
  }
  window.resetSongMeta = function () { window.fillSongMeta({}); };
  window.fillSongMeta = function (m) {
    m = m || {}; const look = m.look || {};
    loadMediaOptions().then(() => { setSelect($('song-bg'), m.background); setSelect($('song-motion'), m.motion); });
    $('song-arr').value = window.SongMeta ? window.SongMeta.arrangementToText(m.arrangement || []) : '';
    $('song-bi').value = m.bilingual || '';
    $('song-font').value = look.fontFamily || '';
    $('song-caps').value = look.caps === true ? '1' : look.caps === false ? '0' : '';
    $('song-align').value = look.align || '';
    $('song-color').value = look.color || '#ffffff';
    $('song-color-on').checked = !!look.color;
    $('song-author').value = m.author || '';
    $('song-ccli').value = m.ccliSongNo || '';
    $('song-copy').value = m.copyright || '';
    const hasAny = m.arrangement && m.arrangement.length || m.bilingual || m.author || m.ccliSongNo || m.copyright || m.background || m.motion || Object.values(look).some((v) => v !== null && v !== undefined);
    $('song-opts').open = !!hasAny;
  };
  window.readSongMeta = function () {
    return {
      arrangement: window.SongMeta ? window.SongMeta.parseArrangement($('song-arr').value) : [],
      bilingual: $('song-bi').value || null,
      look: {
        fontFamily: $('song-font').value || null,
        caps: $('song-caps').value === '1' ? true : $('song-caps').value === '0' ? false : null,
        align: $('song-align').value || null,
        color: $('song-color-on').checked ? $('song-color').value : null,
      },
      background: $('song-bg').value || null,
      motion: $('song-motion').value || null,
      author: $('song-author').value.trim(),
      ccliSongNo: $('song-ccli').value.replace(/\D/g, ''),
      copyright: $('song-copy').value.trim(),
    };
  };
  $('song-arr-fill').addEventListener('click', (e) => {
    e.preventDefault();
    const labels = [...$('new-song-lyrics').value.replace(/\r/g, '').split(/\n\s*\n+/)]
      .map((b) => b.trim()).filter(Boolean).map((b, i) => {
        const first = b.split('\n')[0].trim();
        return /^(chorus|refrain|bridge|intro|outro|pre-?chorus|tag|vamp|verse)\b/i.test(first) && first.split(/\s+/).length <= 3
          ? first.replace(/:$/, '') : 'Verse ' + (i + 1);
      });
    $('song-arr').value = window.SongMeta.arrangementToText(labels);
  });

  // ------------------------------------------------------------------- CCLI box
  window.ccliInfo = { license: '', showCredit: true };
  function refreshCcli() {
    return fetch('/api/ccli').then((r) => r.json()).then((d) => {
      if (d.error) return;
      window.ccliInfo = { license: d.license || '', showCredit: d.showCredit !== false };
      $('ccli-license').value = d.license || '';
      $('ccli-credit').checked = d.showCredit !== false;
      $('ccli-stats').textContent = `This month: ${d.songsThisMonth} song${d.songsThisMonth === 1 ? '' : 's'} shown (${d.thisMonth} time${d.thisMonth === 1 ? '' : 's'}).`;
      $('ccli-dl-month').href = '/api/ccli/report?month=' + encodeURIComponent(d.month);
    }).catch(() => {});
  }
  window.saveCcli = function () {
    fetch('/api/ccli', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ license: $('ccli-license').value, showCredit: $('ccli-credit').checked }) })
      .then((r) => r.json()).then((d) => { if (d.error) { say(d.error, 'err'); return; } say('CCLI settings saved', 'ok'); refreshCcli(); })
      .catch((e) => say('Could not save: ' + e.message, 'err'));
  };
  $('ccli-credit').addEventListener('change', window.saveCcli);
  refreshCcli();
  socket.on('live-state', (st) => { if (st && st.type === 'song') setTimeout(refreshCcli, 1200); });

  // -------------------------------------------- import from other software (review)
  let drafts = [];
  const readFile = (f) => new Promise((res, rej) => {
    const r = new FileReader();
    r.onerror = () => rej(new Error('read failed'));
    if (/\.docx$/i.test(f.name)) { r.onload = () => res({ name: f.name, base64: String(r.result).split(',')[1] || '' }); r.readAsDataURL(f); }
    else { r.onload = () => res({ name: f.name, text: String(r.result) }); r.readAsText(f); }
  });
  function renderDrafts(problems) {
    const box = $('import-drafts');
    if (!drafts.length && !(problems || []).length) { box.innerHTML = ''; return; }
    box.innerHTML = (drafts.length ? `<div class="drafts-head">${drafts.length} song${drafts.length === 1 ? '' : 's'} read — tick the ones to keep, fix titles if needed:</div>` : '') +
      drafts.map((d, i) => `<div class="draft-row"><label><input type="checkbox" data-i="${i}" ${d.keep ? 'checked' : ''}> </label>
        <input type="text" class="form-input" data-t="${i}" value="${esc(d.title)}" aria-label="Title">
        <span class="muted">${esc((d.lyrics.match(/\n\s*\n/g) || []).length + 1)} sections${d.ccliSongNo ? ' · CCLI ' + esc(d.ccliSongNo) : ''}${d.arrangement ? ' · order kept' : ''}</span></div>`).join('') +
      (drafts.length ? '<div style="margin-top:8px;"><button id="drafts-save">Save selected songs</button></div>' : '') +
      (problems || []).map((p) => `<div class="draft-problem">⚠ ${esc(p.name)} — ${esc(p.reason)}</div>`).join('');
    box.querySelectorAll('input[type=checkbox]').forEach((c) => c.addEventListener('change', () => { drafts[c.dataset.i].keep = c.checked; }));
    box.querySelectorAll('input[data-t]').forEach((c) => c.addEventListener('input', () => { drafts[c.dataset.t].title = c.value; }));
    const save = $('drafts-save');
    if (save) save.addEventListener('click', saveDrafts);
  }
  function saveDrafts() {
    const items = drafts.filter((d) => d.keep && d.title.trim()).map((d) => ({ title: d.title.trim(), artist: d.artist, lyrics: d.lyrics, author: d.author, copyright: d.copyright, ccliSongNo: d.ccliSongNo, arrangement: d.arrangement }));
    if (!items.length) { say('Tick at least one song', 'err'); return; }
    const btn = $('drafts-save'); btn.disabled = true; btn.textContent = 'Saving…';
    fetch('/api/songs/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ songs: items }) })
      .then((r) => r.json()).then((d) => {
        if (d.error) { say('Import failed: ' + d.error, 'err'); btn.disabled = false; btn.textContent = 'Save selected songs'; return; }
        $('import-drafts').innerHTML = `<div class="drafts-head">${d.created} added · ${d.updated} filled in · ${d.skipped} skipped</div>` +
          d.results.map((r) => `<div class="import-row ${r.result}"><span>${esc(r.title)}</span><span>${r.result}${r.reason ? ' — ' + esc(r.reason) : ''}</span></div>`).join('');
        drafts = [];
        if (window.reloadSongs) window.reloadSongs();
        say(`Imported: ${d.created} added, ${d.updated} filled in`, 'ok');
      }).catch((e) => { say('Import failed: ' + e.message, 'err'); btn.disabled = false; btn.textContent = 'Save selected songs'; });
  }
  $('import-pro-files').addEventListener('change', async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    if (!files.length) return;
    $('import-drafts').innerHTML = '<div class="drafts-head">Reading files…</div>';
    try {
      const payload = await Promise.all(files.map(readFile));
      const r = await fetch('/api/songs/parse', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ files: payload }) });
      const d = await r.json();
      if (d.error) { $('import-drafts').innerHTML = `<div class="draft-problem">⚠ ${esc(d.error)}</div>`; return; }
      drafts = (d.drafts || []).map((x) => ({ ...x, keep: true }));
      renderDrafts(d.problems);
    } catch (err) { $('import-drafts').innerHTML = `<div class="draft-problem">⚠ Could not read the files: ${esc(err.message)}</div>`; }
  });
})();
