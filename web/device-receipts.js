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
 * @param {DeviceReceipt} receipt @param {string} [file] in base64; left out, the one kept stays
 * @returns {Promise<boolean>} whether it is kept
 */
export async function holdReceipt(receipt, file) {
  let kept = true;
  await within("readwrite", (receipts, files) => {
    const there = receipts.get(receipt.ID);
    there.onsuccess = () => {
      kept = !!(file || receipt.removed || (there.result ? !there.result.removed : receipt.kept));
      if (!kept) return;
      receipts.put(receipt);
      if (file) files.put(file, receipt.ID);
      if (receipt.removed) files.delete(receipt.ID);
    };
  });
  return kept;
}
/** @param {string} user @returns {Promise<DeviceReceipt[]>} in the order they were taken */
export const heldReceipts = async (user) =>
  ((await within("readonly", (receipts) => receipts.index("User").getAll(user))) || []).sort((a, b) => a.At.localeCompare(b.At));
/** @param {string} id @returns {Promise<DeviceReceipt | undefined>} */
export const heldReceipt = (id) => within("readonly", (receipts) => receipts.get(id));
/** @param {string} id @returns {Promise<string | undefined>} */
export const heldFile = (id) => within("readonly", (_, files) => files.get(id));
/**
 * The name of one removed stays until the server knows: another tab may have sent it meanwhile.
 * @param {string} id @param {boolean} [told]
 */
export const letReceiptGo = (id, told) =>
  within("readwrite", (receipts, files) => {
    const there = receipts.get(id);
    there.onsuccess = () => {
      if (there.result?.removed && !told) return;
      receipts.delete(id);
      files.delete(id);
    };
  });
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
