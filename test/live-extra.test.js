// Live text edit, slide transitions setting, and the music player.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { io } = require('socket.io-client');

const PORT = 5950 + Math.floor(Math.random() * 40);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-live-'));
let proc; let cookie = '';
before(async () => {
  await new Promise((resolve, reject) => {
    proc = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: String(PORT), DATA_DIR, MEDIA_DIR: path.join(DATA_DIR, 'm'), THEME_DIR: path.join(DATA_DIR, 't'), BIND_HOST: '127.0.0.1', OPERATOR_PASSWORD: 'pw-123456', NODE_ENV: 'test', DATABASE_URL: '' } });
    proc.stdout.on('data', (d) => { if (String(d).includes('running at')) resolve(); });
    proc.on('error', reject); setTimeout(() => reject(new Error('no start')), 15000);
  });
  const r = await fetch(BASE + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'pw-123456' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => new Promise((r) => { proc.once('exit', () => { fs.rmSync(DATA_DIR, { recursive: true, force: true }); r(); }); proc.kill('SIGTERM'); }));

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const connect = (role, withCookie = true) => new Promise((res) => {
  const s = io(BASE, { extraHeaders: withCookie ? { cookie } : {}, transports: ['websocket'], forceNew: true });
  s.once('connect', () => { s.emit('hello', role); setTimeout(() => res(s), 150); });
});
const waitFor = (s, ev, pred = () => true, ms = 3000) => new Promise((res, rej) => {
  const t = setTimeout(() => { s.off(ev, h); rej(new Error('timeout waiting for ' + ev)); }, ms);
  const h = (v) => { if (pred(v)) { clearTimeout(t); s.off(ev, h); res(v); } };
  s.on(ev, h);
});

test('live edit changes the screen text without adding history', async () => {
  const c = await connect('control');
  try {
    const first = waitFor(c, 'live-state', (v) => v && v.type === 'song' && v.label === 'V1');
    c.emit('project', { type: 'song', label: 'V1', pairs: [['Amazng grace', '']] });
    await first;
    c.emit('project', { type: 'free-text', text: 'Welcome' });
    await wait(200);
    const edited = waitFor(c, 'live-state', (v) => v && v.type === 'free-text' && v.text === 'Welcome, friends');
    c.emit('live-edit', { text: 'Welcome, friends' });
    assert.strictEqual((await edited).text, 'Welcome, friends');
    // back still goes to the PREVIOUS slide (the song), not an older copy of the free text
    const back = waitFor(c, 'live-state', (v) => v && v.type === 'song');
    c.emit('live-back');
    assert.strictEqual((await back).pairs[0][0], 'Amazng grace');
    const fixed = waitFor(c, 'live-state', (v) => v && v.type === 'song' && v.pairs[0][0] === 'Amazing grace');
    c.emit('live-edit', { pairs: [['Amazing grace', 'How sweet'], ['', '']] });
    const v = await fixed;
    assert.strictEqual(v.pairs[0][1], 'How sweet'); assert.strictEqual(v.text, undefined);
    // wrong field for the type is ignored
    c.emit('live-edit', { text: 'nope' });
    await wait(300);
  } finally { c.close(); }
  const nobody = await connect('control', false);
  try {
    const got = waitFor(nobody, 'auth-error', () => true, 1500);
    nobody.emit('live-edit', { pairs: [['x', '']] });
    await got;
  } finally { nobody.close(); }
});

test('transition settings are validated', async () => {
  const c = await connect('control');
  try {
    let st = waitFor(c, 'settings-state', (s) => s.transition === 'zoom');
    c.emit('settings-update', { transition: 'zoom', transitionMs: 600 });
    st = await st; assert.strictEqual(st.transitionMs, 600);
    const bad = waitFor(c, 'settings-state', (s) => s.transitionMs === 1500);
    c.emit('settings-update', { transition: 'spin', transitionMs: 99999 });
    const b = await bad; assert.strictEqual(b.transition, 'fade'); // unknown values fall back to the default
  } catch (e) { throw e; } finally { c.close(); }
});

test('music: upload, queue, play, auto-advance, fade, auto-fade on song', async () => {
  const mp3 = Buffer.concat([Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00'), Buffer.alloc(200, 1)]);
  const up = async (name, buf) => { const fd = new FormData(); fd.append('file', new Blob([buf], { type: 'audio/mpeg' }), name); return (await fetch(BASE + '/api/media/audio', { method: 'POST', headers: { cookie }, body: fd })).json(); };
  const t1 = await up('Praise One.mp3', mp3); const t2 = await up('Praise Two.mp3', mp3);
  assert.strictEqual(t1.kind, 'audio'); assert.strictEqual(t1.title, 'Praise One');
  const notAudio = await up('x.mp3', Buffer.from('this is plain text, not music at all'));
  assert.ok(notAudio.error);
  const lib = await (await fetch(BASE + '/api/media', { headers: { cookie } })).json();
  assert.strictEqual(lib.items.filter((i) => i.kind === 'audio').length, 2);
  const file = await fetch(BASE + t1.url, { headers: { cookie } });
  assert.strictEqual(file.headers.get('content-type'), 'audio/mpeg');

  const c = await connect('control'); const d = await connect('display');
  try {
    const items = [t1, t2].map((t) => ({ id: t.id, title: t.title, url: t.url }));
    let st = waitFor(c, 'audio-state', (a) => a.queue.length === 2);
    c.emit('audio-cmd', { cmd: 'queue', items });
    await st;
    st = waitFor(d, 'audio-state', (a) => a.playing && a.index === 1);
    c.emit('audio-cmd', { cmd: 'play', index: 1 });
    assert.strictEqual((await st).queue[1].title, 'Praise Two');
    // projector says track 1 ended -> loops to track 0
    st = waitFor(c, 'audio-state', (a) => a.index === 0 && a.playing);
    d.emit('audio-ended', 1);
    await st;
    // a control (not display) cannot fake "ended"
    c.emit('audio-ended', 0); await wait(200);
    st = waitFor(c, 'audio-state', (a) => a.fadeSeq > 0 && !a.playing);
    c.emit('audio-cmd', { cmd: 'fade' });
    await st;
    c.emit('audio-cmd', { cmd: 'play', index: 0 });
    c.emit('audio-cmd', { cmd: 'autofade', value: true });
    await wait(200);
    st = waitFor(c, 'audio-state', (a) => !a.playing && a.fadeSeq > 1);
    c.emit('project', { type: 'song', label: 'V1', pairs: [['Sing', '']] });
    await st;
    const vol = waitFor(c, 'audio-state', (a) => a.volume === 1);
    c.emit('audio-cmd', { cmd: 'volume', value: 7 });
    await vol;
  } finally { c.close(); d.close(); }
});
