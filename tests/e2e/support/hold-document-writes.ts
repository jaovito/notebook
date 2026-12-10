export async function holdDocumentWrites() {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("notebook-local-v1");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  function revision() {
    return new Promise<number>((resolve, reject) => {
      const cursor = db.transaction("documents").objectStore("documents").openCursor();
      cursor.onerror = () => reject(cursor.error);
      cursor.onsuccess = () => {
        const row = cursor.result?.value as { revision: number } | undefined;
        if (row) {
          resolve(row.revision);
        } else {
          reject(new Error("Missing fixture document."));
        }
      };
    });
  }
  const initial = await revision();
  const tx = db.transaction("documents", "readwrite");
  const store = tx.objectStore("documents");
  let held = true;
  // A queued request keeps the transaction alive across real browser frames.
  await new Promise<void>((resolve, reject) => {
    tx.onabort = () => reject(tx.error);
    function read() {
      store.count().onsuccess = () => {
        resolve();
        if (held) {
          read();
        }
      };
    }
    read();
  });
  return {
    release() {
      held = false;
    },
    async writes() {
      const latest = await revision();
      db.close();
      return latest - initial;
    },
  };
}
