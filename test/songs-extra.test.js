// Song arrangements, two-language lyrics, per-song look, CCLI log and file imports.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { io } = require('socket.io-client');
const meta = require('../lib/songmeta');
const imp = require('../lib/songimport');
const lyrics = require('../lib/lyrics');

test('arrangement parsing and ordering', () => {
  assert.deepStrictEqual(meta.parseArrangement('Verse 1, Chorus, V2, C x2'), ['Verse 1', 'Chorus', 'V2', 'C', 'C']);
  assert.strictEqual(meta.arrangementToText(['Verse 1', 'Chorus', 'Chorus']), 'Verse 1, Chorus x2');
  const secs = [{ label: 'VERSE 1' }, { label: 'CHORUS' }, { label: 'VERSE 2' }, { label: 'BRIDGE' }];
  const out = meta.applyArrangement(secs, meta.parseArrangement('V1, C, V2, C, B, C x2'));
  assert.deepStrictEqual(out.map((s) => s.label), ['VERSE 1', 'CHORUS', 'VERSE 2', 'CHORUS', 'BRIDGE', 'CHORUS', 'CHORUS']);
  assert.notStrictEqual(out[1], out[3], 'repeated slides must be distinct objects');
  assert.deepStrictEqual(meta.applyArrangement(secs, ['Nonsense']), secs); // nothing matched: keep original
  assert.deepStrictEqual(meta.applyArrangement(secs, []), secs);
});

test('meta is sanitised', () => {
  const m = meta.cleanMeta({ bilingual: 'evil', ccliSongNo: '12ab34', copyright: 'x'.repeat(999), look: { fontFamily: 'comic', color: 'red', caps: true, align: 'right' }, motion: 'javascript:alert(1)', background: '/api/media/file/abc' });
  assert.strictEqual(m.bilingual, null); assert.strictEqual(m.ccliSongNo, '1234'); assert.strictEqual(m.copyright.length, 300);
  assert.strictEqual(m.look.fontFamily, null); assert.strictEqual(m.look.color, null); assert.strictEqual(m.look.caps, true); assert.strictEqual(m.look.align, null);
  assert.strictEqual(m.motion, null); assert.strictEqual(m.background, '/api/media/file/abc');
  assert.ok(meta.isEmptyMeta({}));
  assert.strictEqual(meta.creditLine({ meta: { copyright: '© 2020 Test', ccliSongNo: '99' } }, '555'), '© 2020 Test · CCLI Song # 99 · CCLI Licence # 555');
  assert.strictEqual(meta.creditLine({ meta: {} }, '555'), '');
});

test('ChordPro import strips chords and finds sections', async () => {
  const [s] = await imp.parseSongFile('amazing.cho', '{title: Amazing Grace}\n{artist: John Newton}\n{ccli: 22025}\n{copyright: Public Domain}\n\n[G]Amazing [C]grace how [G]sweet\nthe sound\n\n{start_of_chorus}\n[D]Praise Him\n{end_of_chorus}\n');
  assert.strictEqual(s.title, 'Amazing Grace'); assert.strictEqual(s.ccliSongNo, '22025'); assert.strictEqual(s.copyright, 'Public Domain');
  assert.match(s.lyrics, /^Amazing grace how sweet\nthe sound/);
  assert.match(s.lyrics, /Chorus\nPraise Him/);
  const parsed = lyrics.parseLyrics(s.lyrics);
  assert.strictEqual(parsed.length, 2); assert.strictEqual(parsed[1].label, 'CHORUS');
});

test('OpenSong and OpenLP import keep the slide order', async () => {
  const os1 = '<?xml version="1.0"?><song><title>Great Is Thy Faithfulness</title><author>Chisholm</author><copyright>PD</copyright><ccli>11111</ccli><presentation>V1 C V2 C</presentation><lyrics>[V1]\n.G   C\n Great is thy faithfulness\n O God my Father\n\n[C]\n Great is thy faithfulness\n\n[V2]\n Summer and winter</lyrics></song>';
  const [a] = await imp.parseSongFile('great.xml', os1);
  assert.strictEqual(a.title, 'Great Is Thy Faithfulness'); assert.deepStrictEqual(a.arrangement, ['Verse 1', 'Chorus', 'Verse 2', 'Chorus']);
  assert.match(a.lyrics, /Verse 1\nGreat is thy faithfulness\nO God my Father/); assert.ok(!/\.G/.test(a.lyrics));
  const olp = '<song><properties><titles><title>Way Maker</title></titles><authors><author>Sinach</author></authors><ccliNumber>7115744</ccliNumber><verseOrder>v1 c1 c1</verseOrder></properties><lyrics><verse type="v" label="1"><![CDATA[You are here<br/>Moving in our midst]]></verse><verse type="c" label="1"><![CDATA[Way maker]]></verse></lyrics></song>';
  const [b] = await imp.parseSongFile('waymaker.xml', olp);
  assert.strictEqual(b.title, 'Way Maker'); assert.strictEqual(b.ccliSongNo, '7115744'); assert.deepStrictEqual(b.arrangement, ['Verse 1', 'Chorus 1', 'Chorus 1']);
  assert.match(b.lyrics, /Verse 1\nYou are here\nMoving in our midst/);
});

test('SongSelect .usr and .txt import', async () => {
  const usr = '[File]\nType=SongSelect Song File\n[S A1234]\nTitle=Good Good Father\nAuthor=Pat Barrett\nCopyright=© 2014 Capitol CMG\nCCLI=7036612\nFields=Verse 1/tChorus\nWords=I\'ve heard a thousand stories/nof what they think You\'re like/tYou\'re a good good Father/nIt\'s who You are\n';
  const [u] = await imp.parseSongFile('ggf.usr', usr);
  assert.strictEqual(u.title, 'Good Good Father'); assert.strictEqual(u.ccliSongNo, '7036612');
  assert.match(u.lyrics, /Verse 1\nI've heard a thousand stories\nof what they think You're like\n\nChorus\nYou're a good good Father/);
  const txt = 'Good Good Father\n\nVerse 1\nI\'ve heard a thousand stories\n\nChorus\nYou\'re a good good Father\n\nCCLI Song # 7036612\nPat Barrett\n© 2014 Capitol CMG\nFor use solely with the SongSelect Terms of Use. All rights reserved. www.ccli.com\nCCLI License # 555';
  const [t] = await imp.parseSongFile('Good Good Father.txt', txt);
  assert.strictEqual(t.title, 'Good Good Father'); assert.strictEqual(t.ccliSongNo, '7036612'); assert.ok(/Capitol/.test(t.copyright));
  assert.ok(!/SongSelect|CCLI/i.test(t.lyrics));
  assert.deepStrictEqual(await imp.parseSongFile('x.xml', '<foo/>'), []);
});

// ----- end to end -----
const PORT = 5600 + Math.floor(Math.random() * 300);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-songs-'));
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
const api = (p, method = 'GET', body) => fetch(BASE + p, { method, headers: { cookie, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('song meta saves, reads back, survives edit; import carries order', async () => {
  const body = { title: 'Mo Yin Oluwa', artist: 'Choir', sections: [{ label: 'VERSE 1', pairs: [['Mo yin Oluwa', 'I praise the Lord']] }, { label: 'CHORUS', pairs: [['Halleluyah', 'Hallelujah']] }],
    meta: { arrangement: ['Verse 1', 'Chorus', 'Chorus'], bilingual: 'stack', ccliSongNo: '4242', copyright: '© Test', look: { fontFamily: 'serif', caps: false, color: '#ffcc00' } } };
  const made = await (await api('/api/songs', 'POST', body)).json();
  const got = await (await api('/api/songs/' + made.id)).json();
  assert.strictEqual(got.meta.bilingual, 'stack'); assert.deepStrictEqual(got.meta.arrangement, ['Verse 1', 'Chorus', 'Chorus']);
  assert.strictEqual(got.sections[0].pairs[0][1], 'I praise the Lord');
  // editing without sending meta keeps it; sending empty meta clears it
  await api('/api/songs/' + made.id, 'PUT', { title: 'Mo Yin Oluwa', artist: 'Choir', sections: body.sections });
  assert.strictEqual((await (await api('/api/songs/' + made.id)).json()).meta.ccliSongNo, '4242');
  await api('/api/songs/' + made.id, 'PUT', { title: 'Mo Yin Oluwa', artist: 'Choir', sections: body.sections, meta: {} });
  assert.strictEqual((await (await api('/api/songs/' + made.id)).json()).meta, undefined);
  // parse -> import with arrangement
  const parsed = await (await api('/api/songs/parse', 'POST', { files: [{ name: 'a.cho', text: '{title: Test Song}\n{ccli: 777}\n[C]Line one\n\n{soc}\nLine two\n{eoc}' }, { name: 'bad.xml', text: '<nothing/>' }] })).json();
  assert.strictEqual(parsed.drafts.length, 1); assert.strictEqual(parsed.problems.length, 1);
  const d = parsed.drafts[0];
  const imported = await (await api('/api/songs/import', 'POST', { songs: [{ title: d.title, lyrics: d.lyrics, ccliSongNo: d.ccliSongNo, arrangement: ['Verse 1', 'Chorus', 'Chorus'] }] })).json();
  assert.strictEqual(imported.created, 1);
  const list = await (await api('/api/songs?q=Test+Song')).json();
  const back = await (await api('/api/songs/' + list.songs[0].id)).json();
  assert.strictEqual(back.meta.ccliSongNo, '777'); assert.strictEqual(back.meta.arrangement.length, 3);
  // backup keeps meta
  const bk = await (await api('/api/backup')).json();
  assert.ok(bk.songs.some((s) => s.meta && s.meta.ccliSongNo === '777'));
});

test('song state carries extras; CCLI log counts once and exports CSV', async () => {
  await api('/api/ccli', 'PUT', { license: '55 66-77', showCredit: true });
  assert.strictEqual((await (await api('/api/ccli')).json()).license, '556677');
  const s = io(BASE, { extraHeaders: { cookie }, transports: ['websocket'], forceNew: true });
  try {
    await new Promise((r) => s.once('connect', r)); s.emit('hello', 'control');
    const st = { type: 'song', label: 'VERSE 1', pairs: [['Mo yin Oluwa', 'I praise the Lord']], songId: 'song-x', songTitle: 'Mo Yin Oluwa', ccliSongNo: '4242', copyright: '© Test', credit: '© Test · CCLI Song # 4242', bilingual: 'side', look: { fontFamily: 'serif', color: '#ffcc00', caps: true, align: 'left' }, motion: 'https://example.com/loop.mp4' };
    const nextSong = (label) => new Promise((r) => { const h = (v) => { if (v && v.type === 'song' && v.label === label) { s.off('live-state', h); r(v); } }; s.on('live-state', h); });
    await wait(300); // let the initial state from hello arrive first
    const got = nextSong('VERSE 1');
    s.emit('project', st);
    const live = await got;
    assert.strictEqual(live.bilingual, 'side'); assert.strictEqual(live.look.color, '#ffcc00'); assert.strictEqual(live.credit, st.credit); assert.strictEqual(live.motion, st.motion);
    s.emit('project', { ...st, label: 'CHORUS' });
    await wait(300);
    const badP = nextSong('x');
    s.emit('project', { ...st, label: 'x', bilingual: 'javascript', look: { fontFamily: 'x', color: 'red' }, motion: 'javascript:1' });
    const bad = await badP;
    assert.strictEqual(bad.bilingual, null); assert.strictEqual(bad.look.fontFamily, null); assert.strictEqual(bad.look.color, null); assert.strictEqual(bad.motion, null);
  } finally { s.close(); }
  const info = await (await api('/api/ccli')).json();
  assert.strictEqual(info.thisMonth, 1, 'same song within a service counts once');
  const csv = await (await api('/api/ccli/report')).text();
  assert.match(csv, /556677/); assert.match(csv, /Mo Yin Oluwa/); assert.match(csv, /4242/);
});
