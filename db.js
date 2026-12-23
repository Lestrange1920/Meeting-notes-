// db.js: keeps notes on this device (in the browser's IndexedDB storage),
// so the app works with no internet connection.
//
// Each note looks like:
// { id, title, date: "2026-12-23", body, created, updated,   (times are milliseconds)
//   dirty: true/false     -> changed since the last sync to Google Drive
//   deleted: true/false   -> deleted here, waiting to be removed from Drive
//   fileId, remoteModified -> which Drive file it matches, and that file's version }

const DB = (() => {
  let dbPromise = null;

  function open() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open('meeting-notes', 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          db.createObjectStore('notes', { keyPath: 'id' });
          db.createObjectStore('meta'); // small key/value settings, like the Drive folder id
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dbPromise;
  }

  // Runs one request inside a transaction and returns its result.
  async function run(store, mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onerror = () => reject(tx.error);
    });
  }

  return {
    allNotes: () => run('notes', 'readonly', s => s.getAll()),
    getNote: id => run('notes', 'readonly', s => s.get(id)),
    putNote: note => run('notes', 'readwrite', s => s.put(note)),
    removeNote: id => run('notes', 'readwrite', s => s.delete(id)),
    getMeta: key => run('meta', 'readonly', s => s.get(key)),
    setMeta: (key, value) => run('meta', 'readwrite', s => s.put(value, key)),
    // Ask the browser not to clear our storage when the device is low on space.
    persist: () => navigator.storage && navigator.storage.persist ? navigator.storage.persist() : Promise.resolve(false),
  };
})();

// Makes a short random id for a new note.
function newId() {
  return 'n_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

// Today's date as "YYYY-MM-DD" in your own time zone.
function todayStr() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
