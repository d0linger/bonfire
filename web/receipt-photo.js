// What is found out from the photo of a receipt before it is booked. What looks
// into the picture (receipt-code.js) loads once receipts are being photographed.

/**
 * @typedef {import("./receipt-code.js").TillCode} TillCode
 */

// Browsers keep in mind that a script did not arrive, as without a network: the next try asks for it by another address.
// It stands apart from the import, or the build would pack the script into app.js.
let failed = 0;
const reader = () => {
  const address = "./receipt-code.js" + (failed ? "?" + failed : "");
  return import(address).catch((error) => {
    failed++;
    throw error;
  });
};
/** Fetches it while there is a network, for the photos taken later. */
export const getReady = () => void reader().catch(() => {});

/**
 * Day, time and amount from the square code of a till receipt.
 * @param {Blob} photo
 * @returns {Promise<TillCode | null | undefined>} null for a photo without such a code; undefined where nobody looked, as without a network
 */
export const readCode = (photo) =>
  Promise.race([
    reader().then(({ receiptCode }) => receiptCode(photo)).catch(() => undefined),
    // Nothing waits longer for it: the photo is worth more than its code.
    new Promise((done) => setTimeout(done, 6000)),
  ]);
