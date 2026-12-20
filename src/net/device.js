// Which device a player is playing from (0.5.02).
//
// A phone that leaves the game's page (to open the invite link again, to answer a message, or
// because its screen locked) often does not close its link to the host, so the host went on
// counting the old page as a connected player. Coming back, the player then could not take his
// own place by name (only an away player's place is given back by name) and was seated as a
// brand-new player, with a new player's money. So each browser makes a random id once and keeps
// it, sends it when it joins, and the host gives a returning device its own place: see findPlace
// in src/sim/state.js and HostSession in session.js.
//
// The id itself never goes into the game state, which every player receives: the host keeps only
// a fingerprint of it (deviceKey), so seeing the state does not let anyone take another's place.

/** Where the browser keeps its id. */
const STORE_KEY = 'nrnm-device';

/** A fresh random id: 16 letters and digits. (Not the simulation: Math.random is fine here.) */
export function newDeviceId(random = Math.random) {
  let id = '';
  for (let i = 0; i < 16; i++) id += '0123456789abcdefghijklmnopqrstuvwxyz'[Math.floor(random() * 36)];
  return id;
}

/**
 * The id this page plays as.
 * @param {Object} o
 * @param {string|null} [o.param] the page's `&device=` option (testing): `new` gives this page an
 *   id of its own, anything else is used as the id, so two tabs given the same one count as one
 *   device and two given different ones as two
 * @param {boolean} [o.ownId] no `&device=`: give this page an id of its own rather than the
 *   browser's. main.js asks for it on the between-tabs transport and the test-only addresses
 *   (`?local=`, `?online=`), so the test pages that open several players in one browser keep
 *   working; a game reached through the menu always uses the browser's id, so on a phone the
 *   invite link opened again in a new tab replaces the old tab
 * @param {Object|null} [o.storage] where the browser's id is kept (localStorage); without it, or
 *   if it fails (private browsing), this page's own id
 * @param {string} o.page this page's own id (newDeviceId(), made once per page)
 */
export function pickDevice({ param = null, ownId = false, storage = null, page }) {
  if (param !== null && param !== undefined && String(param).trim()) {
    const p = String(param).trim().slice(0, 64);
    return p === 'new' ? page : p;
  }
  if (ownId || !storage) return page;
  try {
    let id = storage.getItem(STORE_KEY);
    if (!id || typeof id !== 'string' || id.length < 8) {
      id = newDeviceId();
      storage.setItem(STORE_KEY, id);
    }
    return id;
  } catch {
    return page;
  }
}

/**
 * The fingerprint the host keeps of a device id (Player.dev in the state): 11 base-36 characters
 * (53 bits) from two 32-bit mixes of it. '' for anything that is not a usable id.
 */
export function deviceKey(id) {
  if (typeof id !== 'string' || !id) return '';
  const s = id.slice(0, 64);
  let h1 = 0xdeadbeef ^ s.length, h2 = 0x41c6ce57 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36).padStart(11, '0');
}
