// Scripture search: by words, by a half-remembered quote, by topic.
const { test } = require('node:test');
const assert = require('node:assert');
const s = require('../lib/bible-search');

const first = (q, o) => s.search(q, o).results[0];
const refs = (q, o) => s.search(q, { limit: 10, ...o }).results.map((r) => r.ref);

test('exact and half-remembered quotes find the verse first', () => {
  assert.strictEqual(first('For God so loved the world').ref, 'John 3:16');
  assert.strictEqual(first('For God so loved the world').kind, 'exact');
  assert.strictEqual(first('god so love the world gave his son').ref, 'John 3:16');
  assert.strictEqual(first('the joy of the lord is my strength').ref, 'Nehemiah 8:10'); // KJV says "your strength"
  assert.strictEqual(first('i can do all things').ref, 'Philippians 4:13');
  assert.strictEqual(first('be still and know').ref, 'Psalm 46:10');
  assert.deepStrictEqual(refs('faith without works').slice(0, 3).sort(), ['James 2:18', 'James 2:20', 'James 2:26']);
});

test('modern wording finds KJV verses, and typos are forgiven', () => {
  assert.strictEqual(first('the lord is my sheperd').ref, 'Psalm 23:1');
  assert.strictEqual(first('ressurection and the life').ref, 'John 11:25');
  assert.ok(refs('you shall know the truth').includes('John 8:32'));
});

test('topics bring the verses preached on them, even without the word', () => {
  const v = s.search('virtue', { limit: 10 });
  assert.strictEqual(v.topic, 'Virtue');
  assert.strictEqual(v.results[0].ref, 'Philippians 4:8');
  assert.ok(v.results.some((r) => r.ref === 'Galatians 5:22-23' && r.related), 'related verse without the word is included and marked');
  assert.ok(v.results.find((r) => r.ref === 'Proverbs 31:10'));
  assert.strictEqual(s.search('worry').topic, 'Anxiety'); // an alias
  assert.strictEqual(s.search('virtuous').topic, 'Virtue'); // a word form
  assert.strictEqual(first('worry').ref, 'Philippians 4:6-7');
  assert.match(first('worry').parts.map((p) => p[0]).join(''), /careful for nothing.*peace of God/); // both verses of the range
});

test('filters, paging, versions and highlights', () => {
  const ot = s.search('virtue', { testament: 'OT' });
  assert.ok(ot.results.length && ot.results.every((r) => r.testament === 'OT'));
  const p1 = s.search('love one another', { limit: 5 });
  const p2 = s.search('love one another', { limit: 5, offset: 5 });
  assert.ok(p1.total > 10);
  assert.strictEqual(new Set([...p1.results, ...p2.results].map((r) => r.ref)).size, 10);
  const web = first('For God so loved the world', { version: 'web' });
  assert.match(web.parts.map((p) => p[0]).join(''), /one and only Son/);
  const marked = first('For God so loved the world').parts.filter((p) => p[1]).map((p) => p[0].toLowerCase());
  assert.deepStrictEqual(marked.slice(0, 3), ['god', 'loved', 'world']);
  // long verses are cut around the match, with an ellipsis
  const long = s.search('virtue', { limit: 1 }).results[0];
  const txt = long.parts.map((p) => p[0]).join('');
  assert.ok(txt.length < 200 && /virtue/i.test(txt), txt);
});

test('nothing silly: empty, nonsense and very short queries', () => {
  assert.strictEqual(s.search('').total, 0);
  assert.strictEqual(s.search('a').total, 0);
  assert.strictEqual(s.search('zxqv wvbnm').total, 0);
  const t = Date.now(); for (let i = 0; i < 20; i++) s.search('the lord is good and his mercy endureth for ever'); 
  assert.ok((Date.now() - t) / 20 < 60, 'searches stay fast');
});
