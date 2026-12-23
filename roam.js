// roam.js: turns a Roam Research JSON export into notes.
//
// In Roam: click ••• (top right) > Export All > choose JSON > Export All.
// Then in this app: Settings > Roam export, and pick that file.
//
// Roam links like [[Jack Smith]] and #[[Project X]] become tags (#Jack-Smith, #Project-X)
// so you can still filter by them. Importing the same file twice updates the
// notes instead of making duplicates.

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july',
  'august', 'september', 'october', 'november', 'december'];

// Roam daily pages are titled like "December 21st, 2026". Returns "2026-12-21" or null.
function roamDailyDate(title) {
  const m = /^([A-Za-z]+) (\d{1,2})(?:st|nd|rd|th), (\d{4})$/.exec(title || '');
  if (!m) return null;
  const month = MONTHS.indexOf(m[1].toLowerCase());
  if (month < 0) return null;
  return `${m[3]}-${String(month + 1).padStart(2, '0')}-${m[2].padStart(2, '0')}`;
}

function dateFromMs(ms) {
  const d = new Date(ms);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

const toTag = name => name.trim().replace(/\s+/g, '-');

// Rewrites Roam's link styles into this app's #tags.
function convertRoamText(s) {
  return (s || '')
    .replace(/\{\{\[\[TODO\]\]\}\}|\{\{TODO\}\}/g, '[ ]')            // to-do boxes
    .replace(/\{\{\[\[DONE\]\]\}\}|\{\{DONE\}\}/g, '[x]')
    .replace(/#\[\[([^\]]+)\]\]/g, (_, n) => '#' + toTag(n))   // #[[Project X]] -> #Project-X
    .replace(/\[\[([^\]]+)\]\]/g, (_, n) => '#' + toTag(n));   // [[Jack Smith]] -> #Jack-Smith
}

// Roam stores notes as nested bullet points; we keep them as an indented list.
function blocksToText(blocks, depth = 0) {
  let out = '';
  for (const b of blocks || []) {
    const text = convertRoamText(b.string).replace(/\n/g, '\n' + '  '.repeat(depth + 1));
    out += '  '.repeat(depth) + '- ' + text + '\n';
    out += blocksToText(b.children, depth + 1);
  }
  return out;
}

// Returns a list of notes ready to save.
function roamToNotes(pages) {
  if (!Array.isArray(pages)) throw new Error("This doesn't look like a Roam JSON export.");
  const notes = [];
  for (const p of pages) {
    if (!p || !p.title || !p.children || !p.children.length) continue; // skip empty pages
    const body = blocksToText(p.children).trimEnd();
    if (!body.replace(/[-\s]/g, '')) continue;
    const daily = roamDailyDate(p.title);
    const created = p['create-time'] || p['edit-time'] || Date.now();
    const slug = p.uid || p.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60);
    notes.push({
      id: 'roam_' + slug,
      title: daily ? 'Daily notes' : p.title,
      date: daily || dateFromMs(created),
      body,
      created,
      updated: p['edit-time'] || created,
      deleted: false,
      dirty: true, // so it gets uploaded to Drive
    });
  }
  return notes;
}
