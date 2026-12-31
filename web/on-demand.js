// What is needed now and then is a script of its own (build.mjs) and is fetched when it is first used.

// Browsers keep in mind that a script did not arrive, as without a network: the next try asks for it by another address.
// The address stands apart from the import, or the build would pack the script into app.js.
const failed = new Map();
/**
 * Fetches such a script by its name. One of another release can lack what this page gives it (shared.js), or ask for what
 * it has not: that fails here too, and only a reload helps.
 * @param {string} name
 */
export const onDemand = (name) => {
  const tries = failed.get(name) || 0, address = "./" + name + ".js" + (tries ? "?" + tries : "");
  return import(address).catch((cause) => {
    failed.set(name, tries + 1);
    throw Error("This part of BONFIRE could not be loaded. Check the connection and try again. After an update, reload the page.", { cause });
  });
};
