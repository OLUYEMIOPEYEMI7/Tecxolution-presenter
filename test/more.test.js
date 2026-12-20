// Camera state, extra screens, sermon notes, two Bible versions, timer options, Planning Center, run sheet.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { io } = require('socket.io-client');

const PORT = 6050 + Math.floor(Math.random() * 40);
const PCO_PORT = PORT + 100;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-more-'));
let proc; let cookie = ''; let pcoSrv; const pcoSeen = [];
before(async () => {
  pcoSrv = http.createServer((req, res) => {
    pcoSeen.push({ url: req.url, auth: req.headers.authorization });
    if (req.headers.authorization !== 'Basic ' + Buffer.from('myappid1:mysecret12').toString('base64')) { res.writeHead(401); return res.end('{}'); }
    res.setHeader('content-type', 'application/json');
    if (req.url.startsWith('/services/v2/service_types?')) return res.end(JSON.stringify({ data: [{ id: '11', attributes: { name: 'Sunday' } }] }));
    if (/\/service_types\/11\/plans\?/.test(req.url)) return res.end(JSON.stringify({ data: [{ id: '501', attributes: { title: 'Thanksgiving', dates: 'Nov 30, 2026', sort_date: '2026-11-30T09:00:00Z' } }] }));
    if (/\/plans\/501\/items/.test(req.url)) return res.end(JSON.stringify({ data: [
      { attributes: { item_type: 'header', title: 'Worship' } },
      { attributes: { item_type: 'song', title: 'Amazing Grace' } },
      { attributes: { item_type: 'song', title: 'A Brand New Unknown Song' } },
      { attributes: { item_type: 'item', title: 'Welcome', description: 'Pastor greets' } },
    ] }));
    res.writeHead(404); res.end('{}');
  });
  await new Promise((r) => pcoSrv.listen(PCO_PORT, '127.0.0.1', r));
  await new Promise((resolve, reject) => {
    proc = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: String(PORT), DATA_DIR, MEDIA_DIR: path.join(DATA_DIR, 'm'), THEME_DIR: path.join(DATA_DIR, 't'), BIND_HOST: '127.0.0.1', OPERATOR_PASSWORD: 'pw-123456', NODE_ENV: 'test', DATABASE_URL: '', PCO_HOST: `http://127.0.0.1:${PCO_PORT}`, PCO_INSECURE: '1' } });
    proc.stdout.on('data', (d) => { if (String(d).includes('running at')) resolve(); });
    proc.on('error', reject); setTimeout(() => reject(new Error('no start')), 15000);
  });
  const r = await fetch(BASE + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'pw-123456' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => new Promise((r) => { pcoSrv.close(); proc.once('exit', () => { fs.rmSync(DATA_DIR, { recursive: true, force: true }); r(); }); proc.kill('SIGTERM'); }));

const api = (p, method = 'GET', body) => fetch(BASE + p, { method, headers: { cookie, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const connect = (role, name, withCookie = true) => new Promise((res) => {
  const s = io(BASE, { extraHeaders: withCookie ? { cookie } : {}, transports: ['websocket'], forceNew: true });
  s.once('connect', () => { s.emit('hello', role, name); setTimeout(() => res(s), 200); });
});
const waitFor = (s, ev, pred = () => true, ms = 3000) => new Promise((res, rej) => {
  const t = setTimeout(() => { s.off(ev, h); rej(new Error('timeout waiting for ' + ev)); }, ms);
  const h = (v) => { if (pred(v)) { clearTimeout(t); s.off(ev, h); res(v); } };
  s.on(ev, h);
});

test('camera + two-version scripture states are accepted and cleaned', async () => {
  const c = await connect('control');
  try {
    const cam = waitFor(c, 'live-state', (v) => v && v.type === 'camera');
    c.emit('project', { type: 'camera', deviceId: 'abc123', camLabel: 'Altar cam', evil: '<script>' });
    const v = await cam; assert.strictEqual(v.deviceId, 'abc123'); assert.strictEqual(v.camLabel, 'Altar cam'); assert.strictEqual(v.evil, undefined);
    const scr = waitFor(c, 'live-state', (x) => x && x.type === 'scripture');
    c.emit('project', { type: 'scripture', reference: 'John 3:16', text: 'For God so loved', translation: 'KJV', text2: 'Nitori Ọlọrun fẹ', translation2: 'Yoruba' });
    const s = await scr; assert.strictEqual(s.text2, 'Nitori Ọlọrun fẹ'); assert.strictEqual(s.translation2, 'Yoruba');
  } finally { c.close(); }
});

test('camera scan goes to the projector and the device list comes back to control only', async () => {
  const c = await connect('control'); const d = await connect('display', 'main'); const stage = await connect('stage');
  try {
    const asked = waitFor(d, 'camera-scan');
    c.emit('camera-scan'); await asked;
    const got = waitFor(c, 'camera-devices');
    d.emit('camera-devices', [{ id: 'dev1', label: 'USB cam' }, { id: '', label: 'bad' }]);
    const r = await got; assert.deepStrictEqual(r.devices, [{ id: 'dev1', label: 'USB cam' }]);
    // a control socket cannot pretend to be a projector
    let leaked = false; c.once('camera-devices', () => { leaked = true; });
    c.emit('camera-devices', [{ id: 'x', label: 'y' }]); await wait(300); assert.strictEqual(leaked, false);
  } finally { c.close(); d.close(); stage.close(); }
});

test('extra screens can be blacked out on their own', async () => {
  const c = await connect('control'); const main = await connect('display', 'main'); const foyer = await connect('display', 'Foyer Room!');
  try {
    const out = await waitFor(c, 'outputs', (o) => o.screens && o.screens.some((s) => s.name === 'foyer-room'), 3000).catch(() => null);
    const f = waitFor(foyer, 'overlay-state', (m) => m === 'black');
    let mainChanged = false; main.on('overlay-state', (m) => { if (m === 'black') mainChanged = true; });
    c.emit('screen-overlay', { name: 'foyer-room', mode: 'black' });
    await f; await wait(200); assert.strictEqual(mainChanged, false);
    // global black wins for everyone else; foyer follows again when released
    const back = waitFor(foyer, 'overlay-state', (m) => m === 'none');
    c.emit('screen-overlay', { name: 'foyer-room', mode: '' });
    await back;
    const both = waitFor(foyer, 'overlay-state', (m) => m === 'black');
    c.emit('overlay', 'black'); await both;
    c.emit('overlay', 'none');
  } finally { c.close(); main.close(); foyer.close(); }
});

test('sermon notes reach the stage monitor and controls, never the projector', async () => {
  const c = await connect('control'); const stage = await connect('stage'); const disp = await connect('display', 'main');
  try {
    let leaked = false; disp.on('notes-state', () => { leaked = true; });
    const s = waitFor(stage, 'notes-state', (n) => n.text === 'Point 1: Grace');
    c.emit('notes-update', { title: 'The Good Shepherd', text: 'Point 1: Grace', size: 140 });
    const n = await s; assert.strictEqual(n.size, 140); assert.strictEqual(n.title, 'The Good Shepherd');
    await wait(300); assert.strictEqual(leaked, false);
    // a late-joining stage monitor gets the notes straight away
    const stage2 = io(BASE, { transports: ['websocket'], forceNew: true });
    const got = waitFor(stage2, 'notes-state', (x) => x.text === 'Point 1: Grace');
    await new Promise((r) => stage2.once('connect', r)); stage2.emit('hello', 'stage');
    await got; stage2.close();
  } finally { c.close(); stage.close(); disp.close(); }
});

test('timer keeps the new full / autoStart options', async () => {
  const c = await connect('control');
  try {
    const t = waitFor(c, 'timer-state', (x) => x.active && x.full);
    c.emit('timer-set', { active: true, mode: 'down', target: Date.now() + 60000, label: 'Service starts', onDisplay: true, full: true, autoStart: true });
    const r = await t; assert.strictEqual(r.autoStart, true);
    c.emit('timer-set', { active: false, target: 0 });
  } finally { c.close(); }
});

test('Planning Center: connect, list plans, import into the schedule; run sheet prints', async () => {
  assert.strictEqual((await (await api('/api/pco/status')).json()).configured, false);
  const bad = await api('/api/pco/key', 'POST', { appId: 'myappid1', secret: 'wrongsecret1' });
  assert.strictEqual(bad.status, 400);
  const ok = await (await api('/api/pco/key', 'POST', { appId: 'myappid1', secret: 'mysecret12' })).json();
  assert.strictEqual(ok.configured, true); assert.strictEqual(ok.appIdTail, 'pid1');
  assert.ok(!JSON.stringify(await (await api('/api/pco/status')).json()).includes('mysecret12'), 'secret is never returned');
  const raw = fs.readFileSync(path.join(DATA_DIR, 'pco.json'), 'utf8'); assert.ok(!raw.includes('mysecret12'), 'stored encrypted');
  const plans = await (await api('/api/pco/plans')).json();
  assert.strictEqual(plans.plans[0].id, '501'); assert.strictEqual(plans.plans[0].typeName, 'Sunday');
  const imp = await (await api('/api/pco/import', 'POST', { typeId: '11', planId: '501' })).json();
  assert.strictEqual(imp.added, 3); assert.deepStrictEqual(imp.songsMissing, ['A Brand New Unknown Song']);
  const sched = await (await api('/api/schedule')).json();
  assert.ok(sched.items.some((i) => i.stateType === 'whole-song' && /Amazing Grace/.test(i.displayTitle)), 'known hymn matched to the library');
  assert.ok(sched.items.some((i) => i.stateType === 'free-text' && /Welcome/.test(i.displayTitle)));
  assert.strictEqual((await api('/api/pco/import', 'POST', { typeId: 'x', planId: '1' })).status, 400);
  // run sheet
  const html = await (await api('/schedule/print')).text();
  assert.match(html, /Order of service/); assert.match(html, /Amazing Grace/); assert.match(html, /Welcome/);
  assert.ok(!/Amazing Grace/.test(await (await fetch(BASE + '/schedule/print')).text()), 'needs sign-in');
  await api('/api/pco/key', 'DELETE');
  assert.strictEqual((await (await api('/api/pco/status')).json()).configured, false);
});

test('scripture search endpoint: words, topic, filter, sign-in', async () => {
  const j = await (await api('/api/scripture/search?q=' + encodeURIComponent('for god so loved the world'))).json();
  assert.strictEqual(j.results[0].ref, 'John 3:16');
  const t = await (await api('/api/scripture/search?q=virtue&t=OT&limit=3&version=web')).json();
  assert.strictEqual(t.topic, 'Virtue'); assert.ok(t.results.every((r) => r.testament === 'OT')); assert.strictEqual(t.version, 'WEB');
  assert.strictEqual((await (await api('/api/scripture/search?q=')).json()).total, 0);
  assert.strictEqual((await fetch(BASE + '/api/scripture/search?q=love')).status, 401);
});
