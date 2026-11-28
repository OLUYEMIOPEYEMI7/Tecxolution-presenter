// Live-show helpers: edit the text on screen, slide transitions, auto-advance
// through slides, and the music player.
(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (t) => { const d = document.createElement('div'); d.textContent = t == null ? '' : String(t); return d.innerHTML; };
  const say = (m, k) => { if (window.toast) window.toast(m, k); };

  // ------------------------------------------------------------ edit live text
  let liveNow = null;
  const editBtn = $('lb-edit');
  socket.on('live-state', (st) => {
    liveNow = st;
    editBtn.disabled = !(st && ['song', 'scripture', 'free-text'].includes(st.type));
  });
  window.openLiveEdit = function () {
    if (!liveNow || editBtn.disabled) return;
    const box = $('le-text');
    box.value = liveNow.type === 'song'
      ? (liveNow.pairs || []).map((p) => (p[1] ? p[0] + ' || ' + p[1] : p[0])).join('\n')
      : (liveNow.text || '');
    $('le-hint').innerHTML = liveNow.type === 'song'
      ? 'Change the words and press <strong>Update screen</strong> — the audience sees the fix straight away. One line per row; use <strong>||</strong> for a second language.'
      : 'Change the words and press <strong>Update screen</strong> — the audience sees the fix straight away.';
    $('live-edit-modal').classList.add('open');
    box.focus();
  };
  window.closeLiveEdit = function () { $('live-edit-modal').classList.remove('open'); };
  window.applyLiveEdit = function () {
    if (!liveNow) return;
    const v = $('le-text').value;
    if (liveNow.type === 'song') {
      const pairs = v.replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
        const k = l.indexOf('||');
        return k >= 0 ? [l.slice(0, k).trim(), l.slice(k + 2).trim()] : [l, ''];
      });
      if (!pairs.length) { say('A slide needs at least one line', 'err'); return; }
      socket.emit('live-edit', { pairs });
    } else {
      if (!v.trim()) { say('The slide cannot be empty', 'err'); return; }
      socket.emit('live-edit', { text: v });
    }
    closeLiveEdit();
    say('Screen updated', 'ok');
  };
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'e' && !e.shiftKey) { e.preventDefault(); if ($('live-edit-modal').classList.contains('open')) closeLiveEdit(); else openLiveEdit(); }
    else if (e.key === 'Escape' && $('live-edit-modal').classList.contains('open')) closeLiveEdit();
    else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && $('live-edit-modal').classList.contains('open')) applyLiveEdit();
  });

  // --------------------------------------------------------------- transitions
  const trans = $('set-trans'); const ms = $('set-trans-ms');
  trans.addEventListener('change', () => socket.emit('settings-update', { transition: trans.value }));
  let tDeb = null;
  ms.addEventListener('input', () => {
    $('set-trans-val').textContent = (Number(ms.value) / 1000).toFixed(2).replace(/0$/, '') + ' s';
    clearTimeout(tDeb); tDeb = setTimeout(() => socket.emit('settings-update', { transitionMs: Number(ms.value) }), 150);
  });
  socket.on('settings-state', (st) => {
    if (!st) return;
    trans.value = st.transition || 'fade';
    ms.value = st.transitionMs || 280;
    $('set-trans-val').textContent = (Number(ms.value) / 1000).toFixed(2).replace(/0$/, '') + ' s';
  });

  // ------------------------------------------------------------- auto-advance
  const pane = $('tab-slides');
  const row = document.createElement('div');
  row.className = 'auto-adv';
  row.innerHTML = '<span>⏱ Auto-advance every</span> <input type="number" id="aa-sec" class="mini-input" min="2" max="300" value="8" style="width:58px"> <span>s</span> ' +
    '<label class="check"><input type="checkbox" id="aa-loop"> repeat</label> <button class="secondary" id="aa-btn" title="Moves to the next slide and puts it on screen automatically — good for announcements and pictures before service">▶ Start</button>';
  pane.insertBefore(row, pane.firstChild);
  let timer = null;
  const stateOf = () => {
    if (scriptureChunks.length > 1) return { n: scriptureChunks.length, i: scriptureChunkIndex, reset: () => { scriptureChunkIndex = -1; } };
    if (currentDeckSlides.length) return { n: currentDeckSlides.length, i: currentDeckIndex, reset: () => { currentDeckIndex = -1; } };
    if (currentSongSections.length) return { n: currentSongSections.length, i: currentSectionIndex, reset: () => { currentSectionIndex = -1; } };
    return null;
  };
  function stopAuto(msg) {
    clearInterval(timer); timer = null;
    $('aa-btn').textContent = '▶ Start'; $('aa-btn').classList.remove('danger'); $('aa-btn').classList.add('secondary');
    if (msg) say(msg);
  }
  function step() {
    const st = stateOf();
    if (!st) { stopAuto('Auto-advance stopped — no slides open'); return; }
    if (st.i >= st.n - 1) {
      if ($('aa-loop').checked) st.reset(); else { stopAuto('Auto-advance finished'); return; }
    }
    nextSlide(); goLive();
  }
  $('aa-btn').addEventListener('click', () => {
    if (timer) { stopAuto('Auto-advance stopped'); return; }
    const st = stateOf();
    if (!st) { say('Open a song, deck or scripture first', 'err'); return; }
    const secs = Math.max(2, Math.min(300, Number($('aa-sec').value) || 8));
    if (st.i < 0) { nextSlide(); } // first slide
    goLive();
    timer = setInterval(step, secs * 1000);
    $('aa-btn').textContent = '⏸ Stop'; $('aa-btn').classList.remove('secondary'); $('aa-btn').classList.add('danger');
  });

  // -------------------------------------------------------------------- music
  let audio = { queue: [], index: -1, playing: false, volume: 0.8, loop: true, autoFade: false };
  let library = [];
  const cmd = (c) => socket.emit('audio-cmd', c);
  function renderMusic() {
    const t = audio.queue[audio.index];
    $('music-now').textContent = t ? (audio.playing ? '♪ ' : '⏸ ') + t.title : 'Nothing playing';
    $('mu-play').textContent = audio.playing ? '⏸ Pause' : '▶ Play';
    if (document.activeElement !== $('mu-vol')) $('mu-vol').value = Math.round(audio.volume * 100);
    $('mu-autofade').checked = !!audio.autoFade; $('mu-loop').checked = audio.loop !== false;
    $('music-list').innerHTML = library.length ? library.map((it, i) =>
      `<div class="music-item ${audio.index === i ? 'on' : ''}" data-i="${i}"><span class="mi-t">${esc(it.title)}</span><button class="mi-x" data-id="${esc(it.id)}" title="Remove from library" aria-label="Remove">✕</button></div>`).join('')
      : '<p class="hint" style="margin:6px 0;">No music yet — add MP3 files below.</p>';
    $('music-list').querySelectorAll('.music-item').forEach((el) => el.addEventListener('click', (e) => {
      if (e.target.closest('.mi-x')) return;
      cmd({ cmd: 'play', index: Number(el.dataset.i) });
    }));
    $('music-list').querySelectorAll('.mi-x').forEach((b) => b.addEventListener('click', () => {
      if (!confirm('Remove this track from the library?')) return;
      fetch('/api/media/' + encodeURIComponent(b.dataset.id), { method: 'DELETE' }).then(loadMusic);
    }));
  }
  socket.on('audio-state', (a) => { audio = a; renderMusic(); });
  function loadMusic() {
    return fetch('/api/media').then((r) => r.json()).then((d) => {
      library = (d.items || []).filter((i) => i.kind === 'audio').reverse(); // oldest first = upload order
      const same = library.length === audio.queue.length && library.every((l, i) => audio.queue[i] && audio.queue[i].id === l.id);
      if (!same) cmd({ cmd: 'queue', items: library.map((l) => ({ id: l.id, title: l.title, url: l.url })) });
      renderMusic();
    }).catch(() => {});
  }
  $('mu-play').addEventListener('click', () => cmd({ cmd: audio.playing ? 'pause' : 'play' }));
  $('mu-next').addEventListener('click', () => cmd({ cmd: 'next' }));
  $('mu-prev').addEventListener('click', () => cmd({ cmd: 'prev' }));
  $('mu-fade').addEventListener('click', () => cmd({ cmd: 'fade' }));
  let vDeb = null;
  $('mu-vol').addEventListener('input', () => { clearTimeout(vDeb); vDeb = setTimeout(() => cmd({ cmd: 'volume', value: Number($('mu-vol').value) / 100 }), 80); });
  $('mu-autofade').addEventListener('change', () => cmd({ cmd: 'autofade', value: $('mu-autofade').checked }));
  $('mu-loop').addEventListener('change', () => cmd({ cmd: 'loop', value: $('mu-loop').checked }));
  $('mu-file').addEventListener('change', async (e) => {
    const files = [...e.target.files]; e.target.value = '';
    for (const f of files) {
      $('mu-status').textContent = 'Uploading ' + f.name + '…';
      const fd = new FormData(); fd.append('file', f);
      try {
        const r = await fetch('/api/media/audio', { method: 'POST', body: fd }); const d = await r.json();
        if (d.error) { $('mu-status').textContent = f.name + ': ' + d.error; continue; }
      } catch (err) { $('mu-status').textContent = f.name + ': ' + err.message; continue; }
    }
    $('mu-status').textContent = 'Music plays from the projector computer\'s speakers. Tracks up to 25 MB (MP3, M4A, OGG, WAV).';
    loadMusic();
  });
  socket.on('connect', () => setTimeout(loadMusic, 500));
  loadMusic();
})();
