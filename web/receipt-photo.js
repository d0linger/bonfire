// What is found out from the photo of a receipt before it is booked. What looks
// into the picture (receipt-code.js) loads once receipts are being photographed.
import { onDemand } from "./on-demand.js";

/** @typedef {import("./receipt-code.js").TillCode} TillCode */
/** @typedef {import("./receipt-code.js").Invoice} Invoice */

const reader = () => onDemand("receipt-code");
/** Fetches it while there is a network, for the photos taken later. */
export const getReady = () => void reader().catch(() => {});

// Nothing waits longer for it: the receipt is worth more than what is read from it.
const within = (ms, work) => Promise.race([work.catch(() => undefined), new Promise((done) => setTimeout(done, ms))]);

/**
 * Day, time and amount from the square code of a till receipt.
 * @param {Blob} photo
 * @returns {Promise<TillCode | null | undefined>} null for a photo without such a code; undefined where nobody looked, as without a network
 */
export const readCode = (photo) => within(6000, reader().then(({ receiptCode }) => receiptCode(photo)));

/**
 * What an incoming invoice says of itself, by the code for its transfer and the text of its PDF.
 * @param {File[]} files the photos of its pages, or its PDF @param {string[]} own the organization's accounts
 * @returns {Promise<{ invoice: Invoice | null, till: TillCode | null } | undefined>} undefined where nobody looked
 */
export const readInvoice = (files, own) =>
  within(15000, reader().then(({ readInvoice }) => readInvoice(files, own, async (file) => (await import("./pdf-preview.js")).openPdf(file))));
