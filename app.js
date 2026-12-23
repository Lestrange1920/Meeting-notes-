// app.js: the screens, the tags, search and when to sync.

(() => {
  const $ = id => document.getElementById(id);

  // ---------- State ----------
  let notes = [];               // every note on this device (not deleted ones)
  let currentId = null;         // the note open in the editor
  const filters = new Set();    // tags you've tapped, e.g. "@jack" or "#budget"
  let lastSync = null;
  let syncError = '';

  // ---------- Small helpers ----------
  // Always escape text before putting it into the page, so nothing in a note can break it.
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function niceDate(str) {
    if (!str) return '';
    const [y, m, d] = str.split('-').map(Number);
    const date = new Date(y, m - 1, d);
    const sameYear = y === new Date().getFullYear();
    return date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: sameYear ? undefined : 'numeric' });
  }

  function ago(ms) {
    const s = Math.round((Date.now() - ms) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return Math.round(s / 60) + ' min ago';
    if (s < 86400) return Math.round(s / 3600) + ' h ago';
    return new Date(ms).toLocaleDateString('en-GB');
  }

  // ---------- Tags ----------
  // @Name = a person, #topic = a topic. Letters, numbers, - and _ are allowed,
  // so use @Jack-Smith or @JackSmith for full names. Emails (a@b.com) are ignored.
  const PERSON_RE = /(^|[^\p{L}\p{N}_@.])@([\p{L}\p{N}][\p{L}\p{N}_-]*)/gu;
  const TOPIC_RE = /(^|[^\p{L}\p{N}_&#/])#([\p{L}\p{N}][\p{L}\p{N}_-]*)/gu;

  function tagsOf(note) {
    const text = (note.title || '') + '\n' + (note.body || '');
    const found = new Map(); // key "@jack" -> display "@Jack"
    for (const m of text.matchAll(PERSON_RE)) { const t = m[2].replace(/[-_]+$/, ''); found.set('@' + t.toLowerCase(), '@' + t); }
    for (const m of text.matchAll(TOPIC_RE)) { const t = m[2].replace(/[-_]+$/, ''); if (!/^\d+$/.test(t)) found.set('#' + t.toLowerCase(), '#' + t); }
    return found;
  }

  // Every tag across all notes, with how many notes use it.
  function allTags() {
    const map = new Map(); // key -> {label, count, kind}
    for (const n of notes) {
      for (const [key, label] of tagsOf(n)) {
        const t = map.get(key) || { key, label, count: 0, kind: key[0] === '@' ? 'person' : 'topic' };
        t.count++;
        map.set(key, t);
      }
    }
    return [...map.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  }

  const chip = (t, extraClass = '') =>
    `<button type="button" class="chip ${t.kind} ${filters.has(t.key) ? 'on' : ''} ${extraClass}" data-tag="${esc(t.key)}" data-label="${esc(t.label)}">${esc(t.label)}${t.count != null ? ` <small>${t.count}</small>` : ''}</button>`;

  // ---------- Filtering and search ----------
  function visibleNotes() {
    const words = $('search').value.toLowerCase().split(/\s+/).filter(Boolean);
    return notes
      .filter(n => {
        if (filters.size) {
          const tags = tagsOf(n);
          for (const f of filters) if (!tags.has(f)) return false;
        }
        if (words.length) {
          const hay = (n.title + ' ' + n.body + ' ' + niceDate(n.date)).toLowerCase();
          return words.every(w => hay.includes(w));
        }
        return true;
      })
      .sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.updated - a.updated);
  }

  // ---------- Drawing the list ----------
  function renderList() {
    const tags = allTags();
    const people = tags.filter(t => t.kind === 'person');
    const topics = tags.filter(t => t.kind === 'topic');
    $('peopleList').innerHTML = people.length ? people.map(t => chip(t)).join('') : '<p class="empty-tags">No @people yet</p>';
    $('topicsList').innerHTML = topics.length ? topics.map(t => chip(t)).join('') : '<p class="empty-tags">No #topics yet</p>';

    const active = tags.filter(t => filters.has(t.key));
    $('activeFilters').innerHTML = filters.size
      ? 'Showing: ' + active.map(t => chip({ ...t, count: null })).join('') + '<button type="button" class="clear-link" id="clearFilters">Clear</button>'
      : '';

    const list = visibleNotes();
    $('count').textContent = notes.length
      ? `${list.length} of ${notes.length} note${notes.length === 1 ? '' : 's'}`
      : 'No notes yet. Tap + New to write your first one.';
    $('notesList').innerHTML = list.map(n => {
      const snippet = (n.body || '').replace(/\s+/g, ' ').slice(0, 160);
      return `<li class="${n.id === currentId ? 'current' : ''}"><button type="button" data-id="${esc(n.id)}">
        <span class="when">${esc(niceDate(n.date))}</span>${n.dirty && Drive.isConnected() ? '<span class="unsynced">not synced yet</span>' : ''}
        <span class="ttl">${esc(n.title || 'Untitled')}</span>
        <span class="snip">${esc(snippet)}</span>
      </button></li>`;
    }).join('');
  }

  // ---------- The editor ----------
  async function openNote(id) {
    await saveNow(); // make sure the note we're leaving is saved
    const prev = currentId;
    currentId = id;
    await dropIfEmpty(prev);
    const n = notes.find(x => x.id === id);
    if (!n) return showList();
    $('emptyEditor').hidden = true;
    $('editor').hidden = false;
    $('noteDate').value = n.date || todayStr();
    $('noteTitle').value = n.title || '';
    $('noteBody').value = n.body || '';
    $('savedState').textContent = n.updated ? 'Last edited ' + ago(n.updated) : '';
    renderNoteTags();
    hideSuggest();
    document.body.className = 'show-editor';
    renderList();
  }

  async function newNote() {
    const now = Date.now();
    const n = { id: newId(), title: '', date: todayStr(), body: '', created: now, updated: now, dirty: false, deleted: false };
    notes.push(n);
    await DB.putNote(n);
    await openNote(n.id);
    $('noteTitle').focus();
  }

  // A brand new note you left without typing anything is thrown away.
  async function dropIfEmpty(id) {
    if (!id || id === currentId) return;
    const n = notes.find(x => x.id === id);
    if (n && !n.title.trim() && !n.body.trim() && !n.fileId) {
      notes = notes.filter(x => x.id !== id);
      await DB.removeNote(id);
    }
  }

  function showList() {
    saveNow();
    const prev = currentId;
    document.body.className = 'show-list';
    if (window.matchMedia('(max-width: 760px)').matches) {
      currentId = null;
      dropIfEmpty(prev).then(renderList);
      $('editor').hidden = true;
      $('emptyEditor').hidden = false;
    }
    renderList();
  }

  function renderNoteTags() {
    const n = notes.find(x => x.id === currentId);
    if (!n) return;
    const tags = [...tagsOf(n)].map(([key, label]) => ({ key, label, kind: key[0] === '@' ? 'person' : 'topic' }));
    $('noteTags').innerHTML = tags.map(t => chip(t)).join('');
  }

  // Saving: every change is kept on this device half a second after you stop typing.
  let saveTimer = null;
  function scheduleSave() {
    clearTimeout(saveTimer);
    $('savedState').textContent = 'Saving...';
    saveTimer = setTimeout(saveNow, 500);
  }

  async function saveNow() {
    if (!saveTimer) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    const n = notes.find(x => x.id === currentId);
    if (!n) return;
    const title = $('noteTitle').value, body = $('noteBody').value, date = $('noteDate').value || todayStr();
    if (title === n.title && body === n.body && date === n.date) { $('savedState').textContent = 'Saved'; return; }
    Object.assign(n, { title, body, date, updated: Date.now(), dirty: true });
    await DB.putNote(n);
    $('savedState').textContent = 'Saved on this device';
    renderNoteTags();
    renderList();
    syncSoon();
  }

  async function deleteCurrent() {
    const n = notes.find(x => x.id === currentId);
    if (!n) return;
    if (!confirm(`Delete "${n.title || 'Untitled'}"?`)) return;
    clearTimeout(saveTimer); saveTimer = null;
    notes = notes.filter(x => x.id !== n.id);
    if (n.fileId) await DB.putNote({ ...n, deleted: true }); // remove from Drive at next sync
    else await DB.removeNote(n.id);
    currentId = null;
    $('editor').hidden = true;
    $('emptyEditor').hidden = false;
    document.body.className = 'show-list';
    renderList();
    syncSoon();
  }

  // ---------- Tag suggestions while you type ----------
  function currentFragment() {
    const ta = $('noteBody');
    const before = ta.value.slice(0, ta.selectionStart);
    const m = /(^|[\s(])([@#])([\p{L}\p{N}_-]*)$/u.exec(before);
    return m ? { sign: m[2], text: m[3], start: ta.selectionStart - m[3].length - 1 } : null;
  }

  function updateSuggest() {
    const f = currentFragment();
    if (!f) return hideSuggest();
    const kind = f.sign === '@' ? 'person' : 'topic';
    const matches = allTags()
      .filter(t => t.kind === kind && t.key.slice(1).startsWith(f.text.toLowerCase()) && t.key.slice(1) !== f.text.toLowerCase())
      .slice(0, 8);
    if (!matches.length) return hideSuggest();
    $('suggest').innerHTML = matches.map(t => `<button type="button" class="chip ${t.kind}" data-insert="${esc(t.label)}">${esc(t.label)}</button>`).join('');
    $('suggest').hidden = false;
  }
  function hideSuggest() { $('suggest').hidden = true; }

  function insertTag(label) {
    const f = currentFragment();
    if (!f) return;
    const ta = $('noteBody');
    const after = ta.value.slice(ta.selectionStart);
    ta.value = ta.value.slice(0, f.start) + label + ' ' + after.replace(/^[\p{L}\p{N}_-]*/u, '');
    const pos = f.start + label.length + 1;
    ta.setSelectionRange(pos, pos);
    ta.focus();
    hideSuggest();
    scheduleSave();
  }

  // ---------- Dictation (where the browser supports it) ----------
  // On iPhone you can also just tap the microphone on the keyboard.
  const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null;
  function toggleDictation() {
    if (rec) { rec.stop(); return; }
    rec = new Speech();
    rec.lang = 'en-GB';
    rec.continuous = true;
    rec.interimResults = false;
    rec.onresult = e => {
      const ta = $('noteBody');
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (!e.results[i].isFinal) continue;
        const said = e.results[i][0].transcript.trim();
        const pos = ta.selectionStart ?? ta.value.length;
        const spacer = pos > 0 && !/\s$/.test(ta.value.slice(0, pos)) ? ' ' : '';
        ta.value = ta.value.slice(0, pos) + spacer + said + ta.value.slice(pos);
        const end = pos + spacer.length + said.length;
        ta.setSelectionRange(end, end);
      }
      scheduleSave();
    };
    rec.onend = () => { rec = null; $('micBtn').classList.remove('on'); $('micBtn').innerHTML = '&#127908; Dictate'; };
    rec.onerror = e => { if (e.error === 'not-allowed') alert('Microphone access was blocked. You can still use the microphone on your keyboard.'); };
    rec.start();
    $('micBtn').classList.add('on');
    $('micBtn').textContent = 'Stop';
  }

  // ---------- Sync ----------
  function renderSync() {
    const b = $('syncBtn');
    b.className = 'sync';
    const pending = notes.filter(n => n.dirty).length;
    if (!Drive.isConnected()) { b.textContent = 'Not syncing'; b.title = 'Set up Google Drive in Settings'; return; }
    if (Drive.isRunning()) { b.textContent = 'Syncing...'; return; }
    if (!navigator.onLine) { b.textContent = pending ? `Offline · ${pending} to sync` : 'Offline'; b.classList.add('warn'); return; }
    if (!Drive.tokenIfValid()) { b.textContent = 'Tap to sync'; b.classList.add('warn'); b.title = 'Sign in to Google again to sync'; return; }
    if (syncError) { b.textContent = 'Sync problem'; b.classList.add('warn'); b.title = syncError; return; }
    b.textContent = lastSync ? 'Synced ' + ago(lastSync) : 'Synced';
    b.classList.add('ok');
    b.title = '';
  }

  async function doSync() {
    if (!Drive.isConnected() || !navigator.onLine || !Drive.tokenIfValid()) return renderSync();
    await saveNow();
    const p = Drive.sync();
    renderSync();
    try {
      const r = await p;
      if (r.skipped) return;
      syncError = '';
      lastSync = Date.now();
      if (r.down || r.conflicts || r.up || r.gone) await reload();
    } catch (e) {
      syncError = e instanceof Drive.AuthError ? '' : e.message;
      console.error(e);
    }
    renderSync();
  }

  let syncTimer = null;
  function syncSoon() { clearTimeout(syncTimer); syncTimer = setTimeout(doSync, 3000); renderSync(); }

  // Load notes from this device's storage, keeping whatever's open in the editor.
  async function reload() {
    notes = (await DB.allNotes()).filter(n => !n.deleted);
    const n = notes.find(x => x.id === currentId);
    if (currentId && !n) { currentId = null; $('editor').hidden = true; $('emptyEditor').hidden = false; }
    // If the open note changed on your other device and you're not typing, show the new text.
    if (n && !saveTimer && document.activeElement !== $('noteBody') && document.activeElement !== $('noteTitle')) {
      $('noteTitle').value = n.title; $('noteBody').value = n.body; $('noteDate').value = n.date;
      renderNoteTags();
    }
    renderList();
    renderSync();
  }

  function syncButtonClicked() {
    if (!Drive.isConnected()) return openSettings();
    if (!navigator.onLine) return alert("You're offline. Your notes are safe on this device and will sync when you're back online.");
    if (!Drive.tokenIfValid()) { saveNow().then(() => Drive.signIn()); return; }
    doSync();
  }

  // ---------- Settings ----------
  function openSettings() {
    $('clientId').value = Drive.clientId();
    renderDriveState();
    $('settings').showModal();
  }

  function renderDriveState() {
    const connected = Drive.isConnected();
    $('connectBtn').textContent = connected ? 'Sign in again' : 'Connect Google Drive';
    $('disconnectBtn').hidden = !connected;
    $('driveState').innerHTML = connected
      ? 'Connected. ' + (lastSync ? 'Last synced ' + esc(ago(lastSync)) + '.' : '')
      : `Not connected. Use <code>${esc(Drive.redirectUri())}</code> as the address when you set up Google (see the setup guide).`;
  }

  async function connectClicked() {
    Drive.setClientId($('clientId').value);
    if (!Drive.clientId()) { $('driveState').textContent = 'Paste your Google Client ID first.'; return; }
    if (!navigator.onLine) { $('driveState').textContent = 'You need to be online to connect.'; return; }
    await saveNow();
    Drive.signIn({ firstTime: !Drive.isConnected() });
  }

  async function disconnectClicked() {
    await Drive.disconnect();
    lastSync = null;
    // Notes stay on this device; mark them all to upload if you connect again.
    for (const n of await DB.allNotes()) { n.fileId = null; n.remoteModified = null; n.dirty = !n.deleted; if (n.deleted) await DB.removeNote(n.id); else await DB.putNote(n); }
    await reload();
    renderDriveState();
  }

  async function importRoam(file) {
    $('importState').textContent = 'Reading...';
    try {
      const pages = JSON.parse(await file.text());
      const incoming = roamToNotes(pages);
      for (const n of incoming) {
        const existing = await DB.getNote(n.id);
        await DB.putNote(existing ? { ...existing, ...n, fileId: existing.fileId, remoteModified: existing.remoteModified } : n);
      }
      await reload();
      $('importState').textContent = `Imported ${incoming.length} notes from Roam.` + (Drive.isConnected() ? ' They will sync to Drive next.' : '');
      syncSoon();
    } catch (e) {
      $('importState').textContent = "Couldn't import that file: " + e.message;
    }
  }

  function downloadBackup() {
    const sorted = [...notes].sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    const text = sorted.map(n => `# ${n.title || 'Untitled'}\n\n_${n.date}_\n\n${n.body}\n`).join('\n---\n\n');
    const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `meeting-notes-backup-${todayStr()}.md` });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  // ---------- Wiring up the buttons ----------
  function onTagClick(e) {
    const btn = e.target.closest('[data-tag]');
    if (!btn) return;
    const key = btn.dataset.tag;
    if (btn.closest('#noteTags')) { filters.clear(); filters.add(key); showList(); return; }
    filters.has(key) ? filters.delete(key) : filters.add(key);
    renderList();
  }

  function bind() {
    $('newBtn').addEventListener('click', newNote);
    $('backBtn').addEventListener('click', showList);
    $('search').addEventListener('input', renderList);
    $('listPane').addEventListener('click', e => {
      if (e.target.id === 'clearFilters') { filters.clear(); renderList(); return; }
      const item = e.target.closest('[data-id]');
      if (item) openNote(item.dataset.id); else onTagClick(e);
    });
    $('noteTags').addEventListener('click', onTagClick);
    for (const id of ['noteTitle', 'noteBody', 'noteDate']) $(id).addEventListener('input', scheduleSave);
    $('noteBody').addEventListener('input', updateSuggest);
    $('noteBody').addEventListener('click', updateSuggest);
    $('noteBody').addEventListener('keydown', e => {
      if (e.key === 'Tab' && !$('suggest').hidden) { e.preventDefault(); insertTag($('suggest').querySelector('[data-insert]').dataset.insert); }
      if (e.key === 'Escape') hideSuggest();
    });
    // pointerdown + preventDefault keeps the keyboard open on phones when you tap a suggestion
    $('suggest').addEventListener('pointerdown', e => {
      const b = e.target.closest('[data-insert]');
      if (b) { e.preventDefault(); insertTag(b.dataset.insert); }
    });
    $('editor').addEventListener('submit', e => e.preventDefault());
    $('deleteBtn').addEventListener('click', deleteCurrent);
    $('syncBtn').addEventListener('click', syncButtonClicked);
    $('settingsBtn').addEventListener('click', openSettings);
    $('connectBtn').addEventListener('click', connectClicked);
    $('disconnectBtn').addEventListener('click', disconnectClicked);
    $('clientId').addEventListener('change', () => Drive.setClientId($('clientId').value));
    $('roamFile').addEventListener('change', e => { if (e.target.files[0]) importRoam(e.target.files[0]); e.target.value = ''; });
    $('backupBtn').addEventListener('click', downloadBackup);
    if (Speech) { $('micBtn').hidden = false; $('micBtn').addEventListener('click', toggleDictation); }

    // Keyboard shortcut on the computer: Ctrl+K (or Cmd+K) jumps to search.
    document.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); showList(); $('search').focus(); }
    });

    // When to sync: coming back online, reopening the app, and every 2 minutes.
    window.addEventListener('online', () => doSync());
    window.addEventListener('offline', renderSync);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') doSync();
      else saveNow(); // save straight away if you switch apps
    });
    window.addEventListener('pagehide', () => saveNow());
    setInterval(() => { doSync(); renderSync(); }, 120000);
  }

  // Phones can say "online" with almost no signal. Try a tiny request to Google first.
  async function reallyOnline() {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 3000);
      await fetch('https://www.googleapis.com/generate_204', { mode: 'no-cors', cache: 'no-store', signal: ctrl.signal });
      clearTimeout(t);
      return true;
    } catch { return false; }
  }

  // ---------- Start ----------
  async function start() {
    bind();
    // The service worker keeps a copy of the app on your phone so it opens with no signal.
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(console.error);
    DB.persist();
    const back = Drive.handleRedirect();
    lastSync = await DB.getMeta('lastSync');
    await reload();
    if (back && back.error) syncError = 'Google sign-in did not finish (' + back.error + '). Tap to try again.';

    // Coming back from Google, or have a valid key: sync now.
    if (Drive.tokenIfValid()) doSync();
    // Key expired since last time: quietly renew it (Google sends you straight back).
    // We check the connection really works first, so weak signal never leaves you on an error page.
    else if (Drive.shouldAutoRenew() && await reallyOnline()) { await saveNow(); Drive.signIn(); return; }

    if (!window.matchMedia('(max-width: 760px)').matches && notes.length) {
      const first = visibleNotes()[0];
      if (first) openNote(first.id);
    }

  }

  start();
})();
