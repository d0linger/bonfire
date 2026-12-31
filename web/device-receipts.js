// @ts-check
// Receipts this device holds until the server has confirmed them: BONFIRE can
// be closed meanwhile. Each lies under the account that took it, and only that
// account finds it again. A browser that keeps nothing refuses, and the page
// then says that a receipt is on this page only.

/**
 * What is kept of one beside its file. noted: the note as the server has it.
 * kept: the server has the receipt already, and only its note is still to go.
 * Printed, Amount: what its code says, looked: whether anybody has looked for one.
 * removed: nothing is left of it here but its name, for the server may have it.
 * @typedef {{ ID: string, User: string, At: string, Note?: string, noted?: string, kept?: boolean, Name?: string, Preview?: string,
 *   Printed?: string, Amount?: number, looked?: boolean, removed?: boolean }} DeviceReceipt
 */

/** @type {Promise<IDBDatabase> | undefined} */
let connection;
function open() {
  const opening = (connection ??= new Promise((done, failed) => {
    const asked = indexedDB.open("bonfire-receipts", 1);
    asked.onupgradeneeded = () => {
      asked.result.createObjectStore("receipts", { keyPath: "ID" }).createIndex("User", "User");
      // Read one by one: many photos at once are too much for a phone's memory.
      asked.result.createObjectStore("files");
    };
    asked.onsuccess = () => {
      // Another tab may bring a later version of this.
      asked.result.onversionchange = () => asked.result.close();
      done(asked.result);
    };
    asked.onerror = () => failed(asked.error);
  }));
  opening.catch(() => (connection = undefined));
  return opening;
}
/**
 * One transaction over both, done once it is written.
 * @template T
 * @param {IDBTransactionMode} mode @param {(receipts: IDBObjectStore, files: IDBObjectStore) => IDBRequest<T> | void} work
 * @returns {Promise<T | undefined>}
 */
async function within(mode, work, again = true) {
  try {
    const db = await open();
    return await new Promise((done, failed) => {
      // On the disk when it is done, not only on its way there.
      const all = db.transaction(["receipts", "files"], mode, { durability: "strict" }), asked = work(all.objectStore("receipts"), all.objectStore("files"));
      all.oncomplete = () => done(asked?.result);
      all.onabort = all.onerror = () => failed(all.error);
    });
  } catch (error) {
    // A phone closes the connection of a page that was long in the background.
    connection = undefined;
    if (!again) throw error;
    return within(mode, work, false);
  }
}

/**
 * One that another tab has brought or removed meanwhile does not come back without its photo, nor does one that never had any.
 * And one the server has stays one it has, whatever this page knows.
 * @param {DeviceReceipt} receipt @param {string} [file] in base64; left out, the one kept stays
 * @returns {Promise<boolean>} whether it is kept
 */
export async function holdReceipt(receipt, file) {
  let kept = true;
  await within("readwrite", (receipts, files) => {
    const asked = receipts.get(receipt.ID);
    asked.onsuccess = () => {
      const there = asked.result;
      kept = !!(file || receipt.removed || (there ? !there.removed : receipt.kept));
      if (!kept) return;
      receipts.put(there?.kept && !receipt.kept ? { ...receipt, noted: there.noted, Printed: there.Printed, Amount: there.Amount, kept: true } : receipt);
      if (file) files.put(file, receipt.ID);
      if (receipt.removed) files.delete(receipt.ID);
    };
  });
  return kept;
}
/** @param {string} user @returns {Promise<DeviceReceipt[]>} in the order they were taken */
export const heldReceipts = async (user) =>
  ((await within("readonly", (receipts) => receipts.index("User").getAll(user))) || []).sort((a, b) => a.At.localeCompare(b.At));
/**
 * What lies there of one now, its file with it: read in one go, so nothing another tab does comes between.
 * @param {string} id @returns {Promise<(DeviceReceipt & { File?: string }) | undefined>}
 */
export async function heldReceipt(id) {
  /** @type {IDBRequest<string> | undefined} */
  let file;
  const receipt = await within("readonly", (receipts, files) => {
    file = files.get(id);
    return receipts.get(id);
  });
  return receipt && { ...receipt, File: file?.result };
}
/**
 * Takes one off the device. Where another tab has given it a note or removed it meanwhile, the server does not know that yet: then it stays.
 * @param {string} id @param {{ Note?: string }} [known] as the page knows it to lie here; left out, it goes whatever lies there
 * @returns {Promise<DeviceReceipt | undefined>} what has stayed
 */
export async function letReceiptGo(id, known) {
  /** @type {DeviceReceipt | undefined} */
  let stays;
  await within("readwrite", (receipts, files) => {
    // Asked once more after a failure, it may lie there otherwise.
    stays = undefined;
    const there = receipts.get(id);
    there.onsuccess = () => {
      if (known && there.result && (there.result.removed || there.result.Note !== known.Note)) return void (stays = there.result);
      receipts.delete(id);
      files.delete(id);
    };
  });
  return stays;
}
/**
 * All of an account's at once. Where the device refuses one, every one of them stays.
 * @param {string} user @returns {Promise<boolean>} false where nothing can be opened, as in a browser that keeps nothing: what the page knows to lie there then stays
 */
export async function letAllGo(user) {
  if (!(await open().catch(() => null))) return false;
  await within("readwrite", (receipts, files) => {
    const all = receipts.index("User").getAllKeys(user);
    all.onsuccess = () => {
      for (const id of all.result) {
        receipts.delete(id);
        files.delete(id);
      }
    };
  });
  return true;
}
