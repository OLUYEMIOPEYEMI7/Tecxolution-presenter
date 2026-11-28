// Per-song settings that go beyond the lyrics: slide order ("arrangement"),
// two-language layout, a song's own look, and licence/copyright details.
// Kept free of Express so it can be unit-tested directly.

const FONTS = ['sans', 'serif', 'display', 'mono'];
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const SAFE_PATH = /^\/(images|api)\/[A-Za-z0-9._\-\/]{1,200}$/;
const SAFE_MEDIA = /^(https?:\/\/[^\s"'<>\\]{1,1900}|\/(images|api)\/[A-Za-z0-9._\-\/]{1,200})$/;
const COLOR = /^#[0-9a-f]{6}$/i;

function cleanMeta(m) {
  m = m && typeof m === 'object' ? m : {};
  const look = m.look && typeof m.look === 'object' ? m.look : {};
  const out = {
    arrangement: (Array.isArray(m.arrangement) ? m.arrangement : []).slice(0, 80).map((x) => str(x, 60).trim()).filter(Boolean),
    bilingual: m.bilingual === 'stack' || m.bilingual === 'side' ? m.bilingual : null,
    author: str(m.author, 200).trim(),
    copyright: str(m.copyright, 300).trim(),
    ccliSongNo: str(m.ccliSongNo, 20).replace(/[^0-9]/g, ''),
    look: {
      fontFamily: FONTS.includes(look.fontFamily) ? look.fontFamily : null,
      caps: look.caps === true ? true : look.caps === false ? false : null,
      align: look.align === 'left' || look.align === 'center' ? look.align : null,
      color: COLOR.test(look.color || '') ? look.color : null,
    },
    background: typeof m.background === 'string' && SAFE_PATH.test(m.background) ? m.background : null,
    motion: typeof m.motion === 'string' && SAFE_MEDIA.test(m.motion) ? m.motion : null,
  };
  return out;
}

// Does this meta actually change anything? (Used to keep stored songs tidy.)
function isEmptyMeta(m) {
  const c = cleanMeta(m);
  return !c.arrangement.length && !c.bilingual && !c.author && !c.copyright && !c.ccliSongNo && !c.background && !c.motion &&
    !Object.values(c.look).some((v) => v !== null);
}

const normLabel = (l) => String(l || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// "Verse 1, Chorus, Verse 2, Chorus x2" -> ['Verse 1','Chorus','Verse 2','Chorus','Chorus']
function parseArrangement(text) {
  const out = [];
  for (const part of String(text || '').split(/[,\n;>→]+/)) {
    const p = part.trim();
    if (!p) continue;
    const m = /^(.*?)\s*(?:x|×)\s*(\d{1,2})$/i.exec(p);
    const label = (m ? m[1] : p).trim();
    const times = m ? Math.max(1, Math.min(20, Number(m[2]))) : 1;
    if (label) for (let i = 0; i < times; i++) out.push(label);
  }
  return out.slice(0, 80);
}

// Collapse consecutive repeats back to the short form for editing.
function arrangementToText(arr) {
  const out = [];
  for (const l of arr || []) {
    const last = out[out.length - 1];
    if (last && last.label === l) last.n++;
    else out.push({ label: l, n: 1 });
  }
  return out.map((x) => (x.n > 1 ? `${x.label} x${x.n}` : x.label)).join(', ');
}

// Reorders / repeats a song's sections following the arrangement. A label can
// be a full label ("Verse 2"), a short form ("V2", "C", "B") or "Chorus".
// Unknown labels are skipped; if nothing matches, the original order is kept.
function resolveLabel(sections, label) {
  const n = normLabel(label);
  if (!n) return null;
  let i = sections.findIndex((s) => normLabel(s.label) === n);
  if (i >= 0) return i;
  const short = /^(v|c|b|p|pc|i|o|t|r)\s*(\d*)$/.exec(n);
  if (short) {
    const kinds = { v: 'verse', c: 'chorus', b: 'bridge', p: 'pre chorus', pc: 'pre chorus', i: 'intro', o: 'outro', t: 'tag', r: 'refrain' };
    const want = kinds[short[1]] + (short[2] ? ' ' + short[2] : '');
    i = sections.findIndex((s) => normLabel(s.label) === want);
    if (i >= 0) return i;
    i = sections.findIndex((s) => normLabel(s.label).startsWith(kinds[short[1]]));
    if (i >= 0) return i;
  }
  i = sections.findIndex((s) => normLabel(s.label).startsWith(n));
  return i >= 0 ? i : null;
}
function applyArrangement(sections, arrangement) {
  if (!Array.isArray(sections) || !sections.length || !Array.isArray(arrangement) || !arrangement.length) return sections;
  const out = [];
  for (const l of arrangement) {
    const i = resolveLabel(sections, l);
    if (i != null) out.push({ ...sections[i] }); // copy: a repeated chorus must be its own slide
  }
  return out.length ? out : sections;
}

// The small credit line shown on a song's first slide (CCLI style).
function creditLine(song, license) {
  const m = (song && song.meta) || {};
  const parts = [];
  if (m.author) parts.push(m.author);
  if (m.copyright) parts.push(m.copyright);
  if (m.ccliSongNo) parts.push('CCLI Song # ' + m.ccliSongNo);
  if (parts.length && license) parts.push('CCLI Licence # ' + license);
  return parts.join(' · ');
}

const api = { FONTS, cleanMeta, isEmptyMeta, parseArrangement, arrangementToText, applyArrangement, creditLine, normLabel };
// Works both in Node (require) and in the browser (window.SongMeta).
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else if (typeof window !== 'undefined') window.SongMeta = api;
