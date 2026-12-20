// Find a verse from its words or its topic, in the Bibles bundled with the app
// (KJV + WEB), with no internet. "for god so loved the world" -> John 3:16;
// a half-remembered "god so love the world gave his son" still finds it;
// "virtue" -> the verses preached on virtue, even ones without the word.
const fs = require('fs');
const path = require('path');
const { STRUCTURE, BIBLE_BOOK_CODES, scriptureMeta, canonicalReference } = require('./bible');

const DATA = path.join(__dirname, '..', 'data');
const STOP = new Set(('the and of to a in that is for be his he it with as they i shall unto not all him but them their which by from was were ' +
  'are have this there on my me thou thee thy ye you your we our us so or an at if when then hath doth saith did do does has had will would ' +
  'one who whom what were been being shalt wilt art its also even upon into out up about than these those let o oh').split(' '));
// Old English -> modern, so "the lord is my shepherd" and KJV wording meet.
const OLD = { hath: 'has', doth: 'does', saith: 'says', thee: 'you', thou: 'you', ye: 'you', thy: 'your', thine: 'your', shew: 'show',
  shewed: 'showed', spake: 'spoke', unto: 'to', art: 'are', wilt: 'will', shalt: 'shall', hast: 'have', hadst: 'had', didst: 'did',
  canst: 'can', couldest: 'could', wouldest: 'would', knowest: 'know', saviour: 'savior', favour: 'favor', honour: 'honor',
  labour: 'labor', neighbour: 'neighbor', colour: 'color', behaviour: 'behavior', armour: 'armor', endeavour: 'endeavor' };

const norm = (s) => String(s || '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
// Simple stemmer: loved / loveth / loving / love -> lov; virtuous / virtue -> virtu.
function stem(w) {
  w = OLD[w] || w;
  if (w.length <= 3) return w;
  const s = w.replace(/(fulness|ousness|ously|iness|ness|ment|eth|est|ing|edst|ed|ly|ies|es|s|ous|ful)$/, '');
  return (s.length >= 3 ? s : w).replace(/(ie|y|e)$/, '') || w;
}
const tokens = (s) => norm(s).split(' ').filter(Boolean);

let IDX = null;
let BUILD = null; // index being built book by book
function bookCode(i) { return BIBLE_BOOK_CODES[STRUCTURE[i].name.toLowerCase().replace(/\s+/g, '')]; }
function startBuild() {
  const read = (f) => { try { return JSON.parse(fs.readFileSync(path.join(DATA, 'bible', f), 'utf8')); } catch (e) { return null; } };
  BUILD = { kjv: read('kjv.json'), web: read('web.json'), verses: [], post: new Map(), vocab: new Set(), bi: 0 };
}
function buildBook() {
  const B = BUILD; const bi = B.bi++;
  const code = bookCode(bi);
  (B.kjv.books[code] || []).forEach((ch, ci) => ch.forEach((t, vi) => {
    const w = (B.web && B.web.books[code] && B.web.books[code][ci] && B.web.books[code][ci][vi]) || '';
    const id = B.verses.length;
    const nk = ' ' + norm(t) + ' '; const nw = ' ' + norm(w) + ' ';
    const set = new Set((nk + nw).split(' ').filter(Boolean).map(stem));
    set.forEach((x) => { B.vocab.add(x); let p = B.post.get(x); if (!p) B.post.set(x, (p = [])); p.push(id); });
    B.verses.push({ b: bi, c: ci + 1, v: vi + 1, kjv: t, web: w, nk, nw, sk: nk.trim().split(' ').map(stem) });
  }));
}
function finishBuild() {
  const B = BUILD; BUILD = null;
  let topics = [];
  try { topics = JSON.parse(fs.readFileSync(path.join(DATA, 'bible-topics.json'), 'utf8')).topics || []; } catch (e) {}
  const popular = new Map();
  topics.forEach((t) => t.refs.forEach((r, i) => {
    const m = scriptureMeta(r);
    if (m) for (let v = m.verseStart; v <= m.verseEnd; v++) {
      const k = m.bookIndex + ':' + m.chapter + ':' + v;
      popular.set(k, Math.max(popular.get(k) || 0, 12 - Math.min(i, 8)));
    }
  }));
  IDX = { verses: B.verses, post: B.post, vocab: [...B.vocab], topics, popular };
  return IDX;
}
function load() {
  if (IDX) return IDX;
  if (!BUILD) startBuild();
  if (!BUILD.kjv) { BUILD = null; return (IDX = { verses: [], post: new Map(), vocab: [], topics: [], popular: new Map() }); }
  while (BUILD.bi < STRUCTURE.length) buildBook();
  return finishBuild();
}
// Build the index a book at a time so the server keeps answering meanwhile.
function warm() {
  return new Promise((resolve) => {
    if (IDX) return resolve(IDX);
    if (!BUILD) startBuild();
    if (!BUILD.kjv) return resolve(load());
    const step = () => {
      if (IDX) return resolve(IDX); // a search finished it first
      if (!BUILD) return resolve(load());
      buildBook();
      if (BUILD.bi < STRUCTURE.length) setImmediate(step); else resolve(finishBuild());
    };
    setImmediate(step);
  });
}

function editDistance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]; let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, cur[j]);
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}
// A misspelt word ("ressurection") becomes the closest word in the Bible.
function correct(s, idx) {
  if (idx.post.has(s) || s.length < 5) return s;
  let best = null; let bestD = 3;
  for (const v of idx.vocab) {
    if (v[0] !== s[0]) continue;
    const d = editDistance(s, v, 2);
    if (d < bestD || (d === bestD && best && idx.post.get(v).length > idx.post.get(best).length)) { best = v; bestD = d; }
  }
  return best || s;
}

function findTopic(q, idx) {
  const qn = norm(q);
  if (!qn) return null;
  const qs = tokens(qn).map(stem).join(' ');
  for (const t of idx.topics) {
    for (const name of [t.name, ...(t.aliases || [])]) {
      const n = norm(name);
      if (n === qn || tokens(n).map(stem).join(' ') === qs) return t;
    }
  }
  return null;
}

// Cut long verses around the first match and mark matched words: [[text, isMatch], ...]
function segments(text, stems, maxLen = 170) {
  const parts = text.split(/([A-Za-z’']+)/);
  const out = []; let firstMatch = -1; let pos = 0;
  parts.forEach((p) => {
    const isWord = /^[A-Za-z’']+$/.test(p);
    const hit = isWord && stems.size && stems.has(stem(norm(p)));
    if (hit && firstMatch < 0) firstMatch = pos;
    out.push([p, !!hit]); pos += p.length;
  });
  if (text.length <= maxLen) return out;
  const start = Math.max(0, Math.min(firstMatch < 0 ? 0 : firstMatch - 45, text.length - maxLen));
  const res = []; let at = 0;
  for (const [p, m] of out) {
    const end = at + p.length;
    if (end > start && at < start + maxLen) res.push([p, m]);
    at = end;
  }
  if (start > 0) res.unshift(['…', false]);
  if (start + maxLen < text.length) res.push(['…', false]);
  return res;
}

const refOf = (v) => `${STRUCTURE[v.b].name} ${v.c}:${v.v}`;
const testamentOf = (bi) => STRUCTURE[bi].testament;

// opts: { testament: 'all'|'OT'|'NT', limit, offset, version: 'kjv'|'web' }
function search(q, opts = {}) {
  const idx = load();
  const limit = Math.max(1, Math.min(50, opts.limit || 10));
  const offset = Math.max(0, opts.offset || 0);
  const ver = opts.version === 'web' ? 'web' : 'kjv';
  const tf = opts.testament === 'OT' || opts.testament === 'NT' ? opts.testament : null;
  const qn = norm(q);
  const words = tokens(qn);
  if (!words.length || qn.length < 2) return { query: q, total: 0, results: [], topic: null };

  const sig = words.filter((w) => !STOP.has(w));
  const useWords = sig.length ? sig : words;
  const qStems = [...new Set(useWords.map(stem).map((s) => correct(s, idx)))];
  const hl = new Set(qStems);
  const scores = new Map(); // id -> {score, kind}
  const bump = (id, score, kind) => { const cur = scores.get(id); if (!cur || cur.score < score) scores.set(id, { score, kind }); };

  // 1) Topic: the verses preached on it come first, in their curated order.
  const topic = findTopic(qn, idx);
  const topicIds = [];
  if (topic) {
    topic.refs.forEach((r, i) => {
      const m = scriptureMeta(r);
      if (!m) return;
      const first = idx.verses.findIndex((v) => v.b === m.bookIndex && v.c === m.chapter && v.v === m.verseStart);
      if (first >= 0) { topicIds.push({ id: first, ref: canonicalReference(m), n: m.verseEnd - m.verseStart + 1 }); bump(first, 5000 - i, 'topic'); }
    });
  }

  // 2) Words: verses holding the words, best coverage, phrase and order first.
  let cand = null;
  const lists = qStems.map((s) => idx.post.get(s) || []).filter((l) => l.length);
  if (lists.length) {
    const count = new Map();
    lists.forEach((l) => l.forEach((id) => count.set(id, (count.get(id) || 0) + 1)));
    const need = qStems.length <= 2 ? qStems.length : Math.ceil(qStems.length * 0.55);
    cand = [...count].filter(([, c]) => c >= Math.min(need, lists.length));
    const phrase = ' ' + qn + ' ';
    const qSeq = words.map(stem);
    for (const [id, c] of cand) {
      const v = idx.verses[id];
      let score; let kind = 'words';
      if (words.length >= 2 && (v.nk.includes(phrase) || v.nw.includes(phrase))) { score = 3000; kind = 'exact'; }
      else {
        score = (c / qStems.length) * 1000;
        // longest run of the query's words in the same order (bigrams)
        let run = 0; let best = 0;
        for (let i = 0; i + 1 < qSeq.length; i++) {
          const pair = ' ' + qSeq[i] + ' ' + qSeq[i + 1] + ' ';
          if ((' ' + v.sk.join(' ') + ' ').includes(pair)) { run++; best = Math.max(best, run); } else run = 0;
        }
        score += best * 120;
        if (words.length >= 2 && best >= Math.max(2, qSeq.length - 3)) kind = 'phrase';
      }
      score += (idx.popular.get(v.b + ':' + v.c + ':' + v.v) || 0) * 6; // well-known verses break ties
      score -= v.nk.length / 60; // shorter verses read better on screen
      bump(id, score, kind);
    }
  }

  let ranked = [...scores].map(([id, s]) => ({ id, ...s })).filter((r) => !tf || testamentOf(idx.verses[r.id].b) === tf);
  ranked.sort((a, b) => b.score - a.score || a.id - b.id);
  const total = ranked.length;
  const page = ranked.slice(offset, offset + limit).map((r) => {
    const v = idx.verses[r.id];
    const tp = r.kind === 'topic' ? topicIds.find((t) => t.id === r.id) : null;
    let text = ver === 'web' && v.web ? v.web : v.kjv;
    if (tp && tp.n > 1) text = idx.verses.slice(r.id, r.id + tp.n).map((x) => (ver === 'web' && x.web ? x.web : x.kjv)).join(' ');
    return {
      ref: tp ? tp.ref : refOf(v), book: STRUCTURE[v.b].name, testament: testamentOf(v.b), kind: r.kind,
      related: r.kind === 'topic' && !qStems.some((s) => v.sk.includes(s)), parts: segments(text, hl),
    };
  });
  return { query: q, total, results: page, topic: topic ? topic.name : null, version: ver.toUpperCase(), offset, limit };
}

// Topic names for type-ahead hints.
function topicNames() { return load().topics.map((t) => t.name); }

module.exports = { search, topicNames, stem, norm, warm, _load: load };
