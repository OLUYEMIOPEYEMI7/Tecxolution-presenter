// Scripture search in the Scripture box: a reference ("John 3:16") works as
// before; anything else ("for God so loved", "virtue") lists the matching
// verses as you type. Click = Preview, double-click = Live, keyboard friendly.
(function () {
  const $ = (id) => document.getElementById(id);
  const input = $('scripture-input');
  const panel = $('scr-search');
  const list = $('ss-list');
  const more = $('ss-more');
  const countEl = $('ss-count');
  const topicEl = $('ss-topic');
  const clearBtn = $('scr-clear');
  const esc = (t) => { const d = document.createElement('div'); d.textContent = t == null ? '' : String(t); return d.innerHTML; };
  const say = (m, k) => { if (window.toast) window.toast(m, k); };

  let testament = 'all';
  let results = [];
  let active = -1;
  let total = 0;
  let query = '';
  let seq = 0;
  let timer = null;

  // ---- is this a reference / a book name, or something to search for? ----
  function isReferenceLike(q) {
    const m = q.match(/^((?:[1-3]\s*)?[A-Za-z][A-Za-z\s.]*?)\.?\s+\d+(\s*[:.]\s*\d*(\s*-\s*\d*)?)?$/);
    return !!(m && typeof resolveBook === 'function' && (resolveBook(m[1]) || currentBookSuggestions(m[1]).length));
  }
  function isBookTyping(q) {
    if (/\s/.test(q.replace(/^[1-3]\s+/, ''))) return false; // more than one word: searching
    return typeof currentBookSuggestions === 'function' && (!!resolveBook(q) || currentBookSuggestions(q).length > 0);
  }
  function searchVersion() {
    const v = typeof getSelectedBibleVersion === 'function' ? getSelectedBibleVersion() : 'kjv';
    return v === 'web' ? 'web' : 'kjv';
  }

  function open() { panel.hidden = false; input.setAttribute('aria-expanded', 'true'); }
  function close() { panel.hidden = true; input.setAttribute('aria-expanded', 'false'); active = -1; }
  window.closeScriptureSearch = close;

  function onInput() {
    const q = input.value.trim();
    clearBtn.hidden = !input.value;
    clearTimeout(timer);
    if (q.length < 3 || isReferenceLike(q) || isBookTyping(q)) { seq++; close(); return; }
    timer = setTimeout(() => run(q, 0), 170);
  }

  async function run(q, offset) {
    const my = ++seq;
    query = q;
    if (!offset) { panel.classList.add('loading'); }
    try {
      const url = '/api/scripture/search?q=' + encodeURIComponent(q) + '&t=' + testament + '&offset=' + offset + '&limit=10&version=' + searchVersion();
      const d = await fetch(url).then((r) => r.json());
      if (my !== seq) return; // a newer search has started
      document.getElementById('book-suggestions').classList.remove('open');
      total = d.total || 0;
      results = offset ? results.concat(d.results || []) : (d.results || []);
      if (!offset) active = -1;
      render(d);
      open();
    } catch (e) {
      if (my !== seq) return;
      list.innerHTML = `<div class="ss-empty">Could not search right now: ${esc(e.message)}</div>`;
      open();
    } finally { if (my === seq) panel.classList.remove('loading'); }
  }

  const KIND = { exact: 'Exact words', phrase: 'Close match', topic: 'Topic' };
  function render(d) {
    countEl.textContent = total ? (total === 1 ? '1 verse' : total.toLocaleString() + ' verses') : '';
    if (d.topic) {
      topicEl.hidden = false;
      topicEl.innerHTML = `<span class="ss-topic-tag">Topic</span> <strong>${esc(d.topic)}</strong><span class="ss-topic-sub">verses often read on this subject, then every verse with the word</span>`;
    } else topicEl.hidden = true;
    if (!results.length) {
      list.innerHTML = `<div class="ss-empty"><strong>No verses found for “${esc(query)}”.</strong><br>Try fewer words, check the spelling, or switch to All.</div>`;
      more.hidden = true;
      return;
    }
    list.innerHTML = results.map((r, i) => {
      const text = r.parts.map(([t, m]) => (m ? '<mark>' + esc(t) + '</mark>' : esc(t))).join('');
      const badge = r.related ? '<span class="ss-badge rel">Related</span>' : (KIND[r.kind] ? `<span class="ss-badge ${r.kind}">${KIND[r.kind]}</span>` : '');
      return `<div class="ss-item${i === active ? ' active' : ''}" role="option" id="ss-opt-${i}" aria-selected="${i === active}" data-i="${i}" title="Click to preview · double-click to go live">
        <div class="ss-row"><span class="ss-ref">${esc(r.ref)}</span>${badge}<span class="ss-tm">${r.testament === 'OT' ? 'OT' : 'NT'}</span>
          <button type="button" class="ss-add secondary" data-add="${i}" title="Add to the schedule">+ Schedule</button></div>
        <div class="ss-text">${text}</div></div>`;
    }).join('');
    more.hidden = results.length >= total;
    more.textContent = `Show more results (${Math.min(10, total - results.length)} more)`;
    const v = typeof getSelectedBibleVersion === 'function' ? getSelectedBibleVersion() : 'kjv';
    $('ss-ver').textContent = v === 'kjv' || v === 'web' ? 'Searching ' + v.toUpperCase() + ' + WEB' : `Searching KJV + WEB · shows in ${v.toUpperCase()}`;
  }

  function setActive(i, scroll = true) {
    if (!results.length) return;
    active = Math.max(0, Math.min(results.length - 1, i));
    list.querySelectorAll('.ss-item').forEach((el, k) => { el.classList.toggle('active', k === active); el.setAttribute('aria-selected', String(k === active)); });
    input.setAttribute('aria-activedescendant', 'ss-opt-' + active);
    const el = list.querySelector('.ss-item.active');
    if (el && scroll) el.scrollIntoView({ block: 'nearest' });
  }

  // Show the chosen verse in Preview (or Live) in the selected Bible version.
  async function choose(i, live) {
    const r = results[i];
    if (!r) return;
    setActive(i, false);
    const status = $('scripture-status');
    status.textContent = 'Looking up ' + r.ref + '…';
    try {
      const data = await fetch(scriptureUrl(r.ref)).then((x) => x.json());
      if (data.error) { status.textContent = 'Not found: ' + data.error; return; }
      const parts = stageScriptureResult(r.ref, data, !!live);
      status.textContent = (live ? 'Live: ' : 'In Preview: ') + data.reference + (live ? '' : ' — press GO LIVE or Shift+Enter') + (parts > 1 ? ` (${parts} slides, use ← →)` : '');
      list.querySelectorAll('.ss-item').forEach((el, k) => { el.classList.toggle('staged', k === i); el.classList.toggle('is-live', k === i && !!live); });
    } catch (e) { status.textContent = 'Error: ' + e.message; }
  }

  // ---- events ----
  input.addEventListener('input', onInput);
  // Capture phase: when the results list is open, Enter/arrows belong to it.
  input.addEventListener('keydown', (e) => {
    if (panel.hidden) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); e.stopImmediatePropagation(); setActive(active + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); e.stopImmediatePropagation(); setActive(active - 1); }
    else if (e.key === 'Enter') {
      e.preventDefault(); e.stopImmediatePropagation();
      if (results.length) choose(active >= 0 ? active : 0, e.shiftKey);
    } else if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); }
  }, true);
  list.addEventListener('click', (e) => {
    const add = e.target.closest('[data-add]');
    if (add) {
      e.stopPropagation();
      const r = results[Number(add.dataset.add)];
      if (r && typeof pushScheduleItem === 'function') { pushScheduleItem({ displayTitle: 'Scripture: ' + r.ref, stateType: 'scripture-ref', ref: r.ref }); say('Added ' + r.ref + ' to the schedule', 'ok'); }
      return;
    }
    const item = e.target.closest('.ss-item');
    if (item) choose(Number(item.dataset.i), false);
  });
  list.addEventListener('dblclick', (e) => {
    if (e.target.closest('[data-add]')) return;
    const item = e.target.closest('.ss-item');
    if (item) choose(Number(item.dataset.i), true);
  });
  more.addEventListener('click', () => run(query, results.length));
  panel.querySelectorAll('.ss-chip').forEach((b) => b.addEventListener('click', () => {
    testament = b.dataset.t;
    panel.querySelectorAll('.ss-chip').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); });
    if (query) run(query, 0);
  }));
  clearBtn.addEventListener('click', () => { input.value = ''; clearBtn.hidden = true; seq++; close(); input.focus(); });
  const verSel = $('bible-version-select');
  if (verSel) verSel.addEventListener('change', () => { if (!panel.hidden && query) run(query, 0); });
  input.addEventListener('focus', () => { const q = input.value.trim(); if (panel.hidden && results.length && q === query) open(); });
})();
