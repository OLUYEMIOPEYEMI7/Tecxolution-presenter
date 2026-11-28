// Turns song files from other worship software into plain drafts the operator
// reviews before saving: { title, artist, author, copyright, ccliSongNo, lyrics, arrangement }.
// `lyrics` uses the presenter's own paste format (label line, lines, blank line).
// Supported: ChordPro, OpenSong, OpenLP, CCLI SongSelect (.usr and .txt), plain
// text, and Word (.docx) lyric sheets. ProPresenter / EasyWorship binary files
// are proprietary and are NOT readable — export them as text or ChordPro first.

let unzipper = null; // loaded only when a .docx is imported

const decodeXml = (s) => String(s || '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&');
const tag = (xml, name) => {
  const m = new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>', 'i').exec(xml);
  return m ? decodeXml(m[1]).trim() : '';
};
const clean = (t) => String(t || '').replace(/\r/g, '').trim();
const stripChords = (l) => l.replace(/\[[^\]]*\]/g, '').replace(/\s{2,}/g, ' ').trimEnd();

const LABELS = { v: 'Verse', c: 'Chorus', b: 'Bridge', p: 'Pre-Chorus', i: 'Intro', o: 'Outro', t: 'Tag', e: 'Ending', r: 'Refrain' };
function labelFromCode(code) {
  const m = /^([a-z]+?)\s*(\d*)$/i.exec(String(code || '').trim());
  if (!m) return String(code || '').trim() || 'Verse';
  const k = m[1].toLowerCase();
  const name = LABELS[k] || (k === 'pc' ? 'Pre-Chorus' : m[1].charAt(0).toUpperCase() + m[1].slice(1));
  return m[2] ? `${name} ${m[2]}` : name;
}
const block = (label, lines) => (label ? label + '\n' : '') + lines.join('\n');

function parseChordPro(text) {
  const t = clean(text);
  const dir = (n) => { const m = new RegExp('^\\{\\s*(?:' + n + ')\\s*:\\s*(.*?)\\s*\\}', 'im').exec(t); return m ? m[1].trim() : ''; };
  const song = {
    title: dir('title|t'), artist: dir('artist|subtitle|st'), author: dir('composer|lyricist|author'),
    copyright: dir('copyright'), ccliSongNo: dir('ccli|ccli_song|ccli_number').replace(/\D/g, ''),
  };
  const blocks = []; let label = ''; let lines = []; let inTab = false;
  const flush = () => { if (lines.length) blocks.push(block(label, lines)); lines = []; label = ''; };
  let verse = 0;
  for (const raw of t.split('\n')) {
    const line = raw.trimEnd();
    const d = /^\{\s*([a-z_]+)\s*(?::\s*(.*?))?\s*\}$/i.exec(line.trim());
    if (d) {
      const name = d[1].toLowerCase();
      if (/^(start_of_chorus|soc|start_of_refrain)$/.test(name)) { flush(); label = d[2] || 'Chorus'; }
      else if (/^(start_of_verse|sov)$/.test(name)) { flush(); label = d[2] || 'Verse ' + (++verse); }
      else if (/^(start_of_bridge|sob)$/.test(name)) { flush(); label = d[2] || 'Bridge'; }
      else if (/^(end_of_chorus|eoc|end_of_verse|eov|end_of_bridge|eob)$/.test(name)) flush();
      else if (/^(start_of_tab|sot)$/.test(name)) inTab = true;
      else if (/^(end_of_tab|eot)$/.test(name)) inTab = false;
      else if (/^(comment|c|ci|cb)$/.test(name) && d[2]) { flush(); label = d[2]; }
      continue;
    }
    if (inTab || /^#/.test(line)) continue;
    if (!line.trim()) { flush(); continue; }
    const l = stripChords(line).trim();
    if (l) lines.push(l);
  }
  flush();
  song.lyrics = blocks.join('\n\n');
  return song.lyrics ? [song] : [];
}

function parseOpenSong(xml) {
  const lyricsRaw = tag(xml, 'lyrics');
  if (!lyricsRaw) return [];
  const sections = []; let label = ''; let lines = [];
  const flush = () => { if (lines.length) sections.push({ label, lines }); lines = []; };
  for (const raw of lyricsRaw.replace(/\r/g, '').split('\n')) {
    const h = /^\[([^\]]+)\]\s*$/.exec(raw.trim());
    if (h) { flush(); label = labelFromCode(h[1]); continue; }
    if (/^\./.test(raw) || /^;/.test(raw)) continue; // chord / comment lines
    let l = raw.replace(/^[ 0-9]/, '').replace(/\|/g, ' ').replace(/_/g, '').trim();
    if (!raw.trim()) { l = ''; }
    if (/^---$/.test(l)) { flush(); continue; }
    if (l) lines.push(l); else if (!raw.trim()) flush();
  }
  flush();
  const used = {};
  sections.forEach((s) => { s.label = s.label || 'Verse'; used[s.label] = true; });
  const pres = tag(xml, 'presentation');
  return [{
    title: tag(xml, 'title'), artist: '', author: tag(xml, 'author'), copyright: tag(xml, 'copyright'),
    ccliSongNo: tag(xml, 'ccli').replace(/\D/g, ''),
    lyrics: sections.map((s) => block(s.label, s.lines)).join('\n\n'),
    arrangement: pres ? pres.split(/\s+/).filter(Boolean).map(labelFromCode) : undefined,
  }];
}

function parseOpenLP(xml) {
  const title = tag(xml, 'title');
  const verses = [...xml.matchAll(/<verse\b([^>]*)>([\s\S]*?)<\/verse>/gi)].map((m) => {
    const type = /type="([^"]*)"/i.exec(m[1]); const lab = /label="([^"]*)"/i.exec(m[1]);
    const body = decodeXml(m[2]).replace(/<chord[^>]*\/>/gi, '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '');
    return { label: labelFromCode((type ? type[1] : 'v') + (lab ? lab[1] : '')), lines: body.split('\n').map((x) => x.trim()).filter(Boolean) };
  }).filter((v) => v.lines.length);
  if (!title || !verses.length) return [];
  const order = tag(xml, 'verseOrder');
  return [{
    title, artist: '', author: tag(xml, 'author'), copyright: tag(xml, 'copyright'), ccliSongNo: tag(xml, 'ccliNumber').replace(/\D/g, ''),
    lyrics: verses.map((v) => block(v.label, v.lines)).join('\n\n'),
    arrangement: order ? order.split(/\s+/).filter(Boolean).map(labelFromCode) : undefined,
  }];
}

// SongSelect .usr: INI-like, "Words=" uses "/t" as a line break and "/n" between sections.
function parseUsr(text) {
  const t = clean(text);
  const get = (k) => { const m = new RegExp('^' + k + '\\s*=\\s*(.*)$', 'im').exec(t); return m ? m[1].trim() : ''; };
  const fields = get('Fields');
  const words = get('Words');
  const titleLine = get('Title');
  if (!titleLine && !words) return [];
  const names = fields ? fields.split('/t').map((x) => x.trim()) : [];
  const sections = (words || '').split('/t').map((x) => x.trim()).filter(Boolean);
  const out = [];
  sections.forEach((s, i) => {
    const lines = s.split('/n').map((x) => x.trim()).filter(Boolean);
    if (lines.length) out.push(block(names[i] || '', lines));
  });
  return [{
    title: titleLine, artist: '', author: get('Author'), copyright: get('Copyright'),
    ccliSongNo: (get('CCLI') || get('SongID') || '').replace(/\D/g, ''),
    lyrics: out.join('\n\n') || sections.join('\n\n').replace(/\/n/g, '\n'),
  }];
}

// SongSelect .txt / any plain lyric sheet: first line title, then labelled sections,
// optionally followed by a "CCLI Song # 12345" footer and a copyright line.
function parsePlain(text, fileName) {
  const t = clean(text);
  if (!t) return [];
  const lines = t.split('\n');
  let ccli = ''; let copyright = '';
  const body = [];
  for (const l of lines) {
    const c = /CCLI\s*(?:Song)?\s*(?:#|No\.?|Number)?\s*[:#]?\s*(\d{4,9})/i.exec(l);
    if (c) { ccli = ccli || c[1]; continue; }
    if (/^\s*(©|\(c\)|copyright)/i.test(l)) { copyright = copyright || l.trim(); continue; }
    if (/for use solely with the SongSelect|CCLI License|Used by permission|^\s*Words and Music by/i.test(l)) continue;
    body.push(l);
  }
  const rest = body.join('\n').trim().split('\n');
  const fileTitle = String(fileName || '').replace(/\.[^.]+$/, '').replace(/_/g, ' ').trim();
  const looksLikeTitle = rest.length > 1 && rest[1].trim() === '' && rest[0].trim().length < 90;
  const m = fileTitle.match(/^(.+?)\s+-\s+(.+)$/);
  const title = looksLikeTitle ? rest[0].trim() : (m ? m[2] : fileTitle);
  const artist = looksLikeTitle ? '' : (m ? m[1] : '');
  const lyrics = (looksLikeTitle ? rest.slice(1) : rest).join('\n').trim();
  return lyrics ? [{ title, artist, author: '', copyright, ccliSongNo: ccli, lyrics }] : [];
}

async function docxText(buf) {
  unzipper = unzipper || require('unzipper');
  const dir = await unzipper.Open.buffer(buf);
  const f = dir.files.find((x) => x.path === 'word/document.xml');
  if (!f) return '';
  const xml = (await f.buffer()).toString('utf8');
  return decodeXml(xml.replace(/<w:tab\/>/g, '\t').replace(/<\/w:p>/g, '\n').replace(/<w:br\/>/g, '\n').replace(/<[^>]+>/g, ''));
}

// Detects the format from the name + content. `buf` may be a Buffer (for .docx) or text.
async function parseSongFile(name, content) {
  const ext = (/\.([a-z0-9]+)$/i.exec(name || '') || [])[1] || '';
  const e = ext.toLowerCase();
  if (e === 'docx') return parsePlain(await docxText(Buffer.isBuffer(content) ? content : Buffer.from(content, 'base64')), name);
  const text = Buffer.isBuffer(content) ? content.toString('utf8') : String(content || '');
  if (/^\s*</.test(text) || e === 'xml' || e === 'opensong' || e === 'osz') {
    if (/<lyrics[\s>]/i.test(text) && /<song\b/i.test(text)) {
      if (/<verse\b/i.test(text) && /<properties/i.test(text)) return parseOpenLP(text);
      return parseOpenSong(text);
    }
    return [];
  }
  if (['cho', 'crd', 'chopro', 'chordpro', 'chord'].includes(e) || /\{\s*(title|t|start_of_)/i.test(text)) return parseChordPro(text);
  if (e === 'usr' || /^\s*\[File\]/im.test(text) && /^Words\s*=/im.test(text)) return parseUsr(text);
  return parsePlain(text, name);
}

module.exports = { parseSongFile, parseChordPro, parseOpenSong, parseOpenLP, parseUsr, parsePlain, labelFromCode };
