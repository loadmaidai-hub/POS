/* ==========================================================
   AUTH — PIN login, role check, auto-lock.
   Keys/secrets never go in this file. PINs are stored as SHA-256
   hashes only. For production, verify the PIN on the server and
   issue a short-lived session token instead.
   ========================================================== */

import { STAFF, PERMISSIONS, AUTO_LOCK_MS } from "./config.js";

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

let current = null;
let lockTimer = null;
const lockListeners = new Set();

function resetIdle() {
  clearTimeout(lockTimer);
  if (current) lockTimer = setTimeout(lock, AUTO_LOCK_MS);
}

["pointerdown", "keydown", "touchstart"].forEach((evt) =>
  window.addEventListener(evt, resetIdle, { passive: true })
);

function lock() {
  current = null;
  clearTimeout(lockTimer);
  lockListeners.forEach((fn) => fn(null));
}

export const auth = {
  get user() { return current; },
  can(action) {
    return current ? !!PERMISSIONS[current.role]?.[action] : false;
  },
  /* Returns the staff record on success, or null. */
  /* userId: the person picked on the lock screen; the PIN must belong to them */
  async login(pin, userId) {
    const hash = await sha256Hex(pin);
    const match = STAFF.find((s) => s.pinHash === hash && (!userId || s.id === userId));
    if (!match) return null;
    current = { id: match.id, name: match.name, role: match.role };
    resetIdle();
    return current;
  },
  lock,
  onChange(fn) { lockListeners.add(fn); return () => lockListeners.delete(fn); },
  /* Name recorded in the audit log for every action */
  actor() { return current ? `${current.name}` : "unknown"; },
};

export { sha256Hex };
