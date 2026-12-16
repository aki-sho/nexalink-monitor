export const historyLimit = 30;
export function historyDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("nexalink-history", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("samples", { keyPath: "capturedAt" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
export async function historyAction(action, key, sample) {
  const db = await historyDb();
  try {
    return await new Promise((resolve, reject) => {
      let result;
      const tx = db.transaction("samples", action === "read" || action === "list" ? "readonly" : "readwrite");
      const store = tx.objectStore("samples");
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error ?? new Error("履歴の処理を中止しました。"));
      if (action === "save") {
        store.put(sample);
        const keys = store.getAllKeys();
        keys.onsuccess = () => {
          for (const id of keys.result.slice(0, -historyLimit)) store.delete(id);
        };
      } else if (action === "remove") {
        store.delete(key);
      } else {
        const req = action === "list" ? store.getAllKeys() : store.get(key);
        req.onsuccess = () => {
          result = req.result;
        };
      }
    });
  } finally {
    db.close();
  }
}
