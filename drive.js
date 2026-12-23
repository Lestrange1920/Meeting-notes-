// drive.js: signs in to Google and syncs notes with a "Meeting Notes" folder in your Drive.
//
// Every note becomes a plain text (Markdown) file, so you can open them in Drive
// or any text editor, even without this app.
//
// The app only asks for the "drive.file" permission, which means it can only see
// files it created itself, never the rest of your Drive.

const Drive = (() => {
  const SCOPE = 'https://www.googleapis.com/auth/drive.file';
  const FOLDER_NAME = 'Meeting Notes';
  const API = 'https://www.googleapis.com/drive/v3';
  const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';

  // ---------- Settings kept on this device ----------
  const store = {
    get: k => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} },
  };
  const clientId = () => (store.get('gClientId') || '').trim();
  const setClientId = v => store.set('gClientId', (v || '').trim() || null);
  const isConnected = () => store.get('gConnected') === '1';

  function tokenIfValid() {
    const t = store.get('gToken');
    const exp = Number(store.get('gTokenExp') || 0);
    return t && Date.now() < exp - 60000 ? t : null; // treat as expired a minute early
  }

  // The address Google sends you back to after signing in: this page, without any #...
  const redirectUri = () => location.origin + location.pathname;

  // ---------- Signing in ----------
  // We send you to Google's sign-in page; Google sends you straight back with a
  // temporary key ("access token") in the address. This works in a Home Screen app.
  function signIn(opts = {}) {
    if (!clientId()) throw new Error('Add your Google Client ID in Settings first.');
    const state = Math.random().toString(36).slice(2);
    store.set('gState', state);
    store.set('gLastRedirect', String(Date.now()));
    const params = new URLSearchParams({
      client_id: clientId(),
      redirect_uri: redirectUri(),
      response_type: 'token',
      scope: SCOPE,
      include_granted_scopes: 'true',
      state,
    });
    if (opts.firstTime) params.set('prompt', 'consent select_account');
    const hint = store.get('gEmail');
    if (hint) params.set('login_hint', hint);
    location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + params);
  }

  // Called when the page loads: if we've just come back from Google, keep the key.
  function handleRedirect() {
    if (!location.hash.includes('access_token') && !location.hash.includes('error=')) return null;
    const p = new URLSearchParams(location.hash.slice(1));
    history.replaceState(null, '', location.pathname + location.search); // tidy the address bar
    if (p.get('error')) return { error: p.get('error') };
    if (p.get('state') !== store.get('gState')) return { error: 'state_mismatch' };
    store.set('gToken', p.get('access_token'));
    store.set('gTokenExp', String(Date.now() + Number(p.get('expires_in') || 3600) * 1000));
    store.set('gConnected', '1');
    store.set('gState', null);
    return { ok: true };
  }

  function disconnect() {
    ['gToken', 'gTokenExp', 'gConnected', 'gEmail'].forEach(k => store.set(k, null));
    return Promise.all([DB.setMeta('folderId', null), DB.setMeta('lastSync', null)]);
  }

  // Should we quietly pop over to Google to renew the key? Only when the app opens,
  // only if you've connected before, and at most once every 10 minutes (so it can never loop).
  function shouldAutoRenew() {
    if (!isConnected() || !clientId() || tokenIfValid() || !navigator.onLine) return false;
    const last = Number(store.get('gLastRedirect') || 0);
    return Date.now() - last > 10 * 60 * 1000;
  }

  // ---------- Talking to the Drive API ----------
  class AuthError extends Error {}

  async function api(url, options = {}) {
    const token = tokenIfValid();
    if (!token) throw new AuthError('Signed out');
    const res = await fetch(url, {
      ...options,
      headers: { Authorization: 'Bearer ' + token, ...(options.headers || {}) },
    });
    if (res.status === 401) { store.set('gToken', null); throw new AuthError('Signed out'); }
    if (!res.ok) throw new Error('Google Drive said: ' + res.status + ' ' + (await res.text()).slice(0, 200));
    return res;
  }
  const json = async (url, options) => (await api(url, options)).json();

  async function getFolderId() {
    let id = await DB.getMeta('folderId');
    if (id) {
      try {
        const f = await json(`${API}/files/${id}?fields=id,trashed`);
        if (!f.trashed) return id;
      } catch (e) { if (e instanceof AuthError) throw e; }
    }
    const q = `mimeType='application/vnd.google-apps.folder' and name='${FOLDER_NAME}' and trashed=false`;
    const found = await json(`${API}/files?q=${encodeURIComponent(q)}&fields=files(id)&spaces=drive`);
    if (found.files.length) {
      id = found.files[0].id;
    } else {
      const made = await json(`${API}/files?fields=id`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' }),
      });
      id = made.id;
    }
    await DB.setMeta('folderId', id);
    return id;
  }

  async function listFiles(folderId) {
    const files = [];
    let pageToken = '';
    do {
      const q = `'${folderId}' in parents and trashed=false`;
      const url = `${API}/files?q=${encodeURIComponent(q)}&pageSize=1000&spaces=drive` +
        `&fields=nextPageToken,files(id,name,modifiedTime)` + (pageToken ? `&pageToken=${pageToken}` : '');
      const page = await json(url);
      files.push(...page.files);
      pageToken = page.nextPageToken || '';
    } while (pageToken);
    return files;
  }

  async function download(fileId) {
    return (await api(`${API}/files/${fileId}?alt=media`)).text();
  }

  // Creates the file if fileId is empty, otherwise replaces its contents.
  async function upload(note, folderId) {
    const meta = { name: fileName(note), mimeType: 'text/markdown' };
    if (!note.fileId) meta.parents = [folderId];
    const boundary = 'b' + Math.random().toString(36).slice(2);
    const body =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n` +
      `--${boundary}\r\nContent-Type: text/markdown; charset=UTF-8\r\n\r\n${toMarkdown(note)}\r\n` +
      `--${boundary}--`;
    const url = note.fileId
      ? `${UPLOAD}/files/${note.fileId}?uploadType=multipart&fields=id,modifiedTime`
      : `${UPLOAD}/files?uploadType=multipart&fields=id,modifiedTime`;
    return json(url, {
      method: note.fileId ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'multipart/related; boundary=' + boundary },
      body,
    });
  }

  async function trash(fileId) {
    await api(`${API}/files/${fileId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trashed: true }),
    });
  }

  // ---------- The sync itself ----------
  // 1. Send every note changed on this device up to Drive.
  // 2. Bring down every file changed in Drive (by your other device).
  // 3. If the same note changed in both places, keep both copies.
  let running = false;

  async function sync() {
    if (running) return { skipped: true };
    running = true;
    try {
      const folderId = await getFolderId();
      const remote = await listFiles(folderId);
      const remoteById = new Map(remote.map(f => [f.id, f]));
      const locals = await DB.allNotes();
      const linked = new Set();
      let up = 0, down = 0, conflicts = 0, gone = 0;

      for (const n of locals) {
        const r = n.fileId ? remoteById.get(n.fileId) : null;
        if (n.fileId) linked.add(n.fileId);

        if (n.deleted) {
          if (r) await trash(r.id);
          await DB.removeNote(n.id);
          continue;
        }
        if (n.fileId && !r) {
          // The file was deleted in Drive on your other device.
          if (n.dirty) { n.fileId = null; } // but you've edited it here since, so keep it
          else { await DB.removeNote(n.id); gone++; continue; }
        }
        if (r && r.modifiedTime !== n.remoteModified) {
          const theirs = fromMarkdown(await download(r.id), r);
          if (n.dirty) {
            // Changed in both places: keep the Drive version as its own note too.
            conflicts++;
            await DB.putNote({ ...theirs, id: newId(), title: theirs.title + ' (other copy)', dirty: true, fileId: null });
          } else {
            down++;
            await DB.putNote({ ...theirs, id: n.id, fileId: r.id, remoteModified: r.modifiedTime, dirty: false });
            continue;
          }
        }
        if (n.dirty) {
          const res = await upload(n, folderId);
          up++;
          // If you kept typing while this was uploading, leave it marked as changed.
          const fresh = await DB.getNote(n.id);
          if (fresh) {
            fresh.fileId = res.id;
            fresh.remoteModified = res.modifiedTime;
            if (fresh.updated === n.updated) fresh.dirty = false;
            await DB.putNote(fresh);
          }
          linked.add(res.id);
        }
      }

      // Files in Drive that this device hasn't seen yet.
      for (const r of remote) {
        if (linked.has(r.id) || !r.name.endsWith('.md')) continue;
        const note = fromMarkdown(await download(r.id), r);
        const existing = note.id && (await DB.getNote(note.id));
        if (existing && existing.fileId && existing.fileId !== r.id) note.id = newId();
        await DB.putNote({ ...note, id: note.id || newId(), fileId: r.id, remoteModified: r.modifiedTime, dirty: false });
        down++;
      }

      await DB.setMeta('lastSync', Date.now());
      return { up, down, conflicts, gone };
    } finally {
      running = false;
    }
  }

  return {
    clientId, setClientId, isConnected, tokenIfValid, redirectUri,
    signIn, handleRedirect, disconnect, shouldAutoRenew, sync, AuthError,
    isRunning: () => running,
  };
})();

// ---------- Note <-> Markdown file ----------
// A file looks like this:
//   ---
//   id: n_abc123
//   title: "Catch-up with Jack"
//   date: 2026-12-23
//   created: 2026-12-23T09:00:00.000Z
//   updated: 2026-12-23T09:30:00.000Z
//   ---
//   The notes you wrote...

function toMarkdown(n) {
  return [
    '---',
    'id: ' + n.id,
    'title: ' + JSON.stringify(n.title || ''),
    'date: ' + (n.date || ''),
    'created: ' + new Date(n.created || Date.now()).toISOString(),
    'updated: ' + new Date(n.updated || Date.now()).toISOString(),
    '---',
    '',
    n.body || '',
  ].join('\n');
}

function fromMarkdown(text, file = {}) {
  const note = { title: '', date: '', body: text, created: Date.now(), updated: Date.now(), deleted: false };
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (m) {
    note.body = text.slice(m[0].length).replace(/^\r?\n/, '');
    for (const line of m[1].split(/\r?\n/)) {
      const i = line.indexOf(':');
      if (i < 0) continue;
      const key = line.slice(0, i).trim();
      let val = line.slice(i + 1).trim();
      if (val.startsWith('"')) { try { val = JSON.parse(val); } catch {} }
      if (key === 'id') note.id = val;
      else if (key === 'title') note.title = val;
      else if (key === 'date') note.date = val;
      else if (key === 'created' || key === 'updated') { const t = Date.parse(val); if (!isNaN(t)) note[key] = t; }
    }
  } else if (file.name) {
    // A plain file you added to the folder yourself: use its name as the title.
    note.title = file.name.replace(/\.md$/, '');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(note.date)) {
    note.date = file.modifiedTime ? file.modifiedTime.slice(0, 10) : todayStr();
  }
  return note;
}

// "2026-12-23 Catch-up with Jack.md"
function fileName(n) {
  const safe = (n.title || 'Untitled').replace(/[\\/:*?"<>|\n\r]+/g, ' ').trim().slice(0, 80) || 'Untitled';
  return `${n.date || todayStr()} ${safe}.md`;
}
