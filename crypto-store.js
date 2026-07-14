// Encryption-at-rest for Profile & Medical Info.
//
// Design: a random AES-256-GCM "data key" actually encrypts the JSON. That data key is
// never stored raw — it's wrapped (encrypted) once per PIN, using a key derived from that
// PIN via PBKDF2. The real PIN and the duress PIN (if set) each get their own wrapped copy
// of the SAME data key, so either PIN decrypts identical data — required so a duress unlock
// looks indistinguishable from a real one.
//
// Honest limit, on purpose: a 4-digit PIN is only 10,000 possible values. A high PBKDF2
// iteration count (below) makes each guess slower, but it cannot turn a 4-digit PIN into
// strong protection against someone who has extracted the encrypted blob and is willing to
// brute-force it offline. What this DOES raise the bar against: casual/opportunistic access —
// someone glancing at browser storage, a synced backup file opened in a text editor, a
// browser extension scanning localStorage for readable JSON. If window.crypto.subtle isn't
// available (very old browser, or a non-HTTPS context), encryption is skipped entirely and
// app.js falls back to plain storage rather than pretending to protect anything.

(() => {
  "use strict";

  const te = new TextEncoder();
  const td = new TextDecoder();
  const PBKDF2_ITERATIONS = 250000;

  function isSupported() {
    return !!(window.crypto && window.crypto.subtle);
  }

  function b64(buf) {
    return btoa(String.fromCharCode(...new Uint8Array(buf)));
  }
  function unb64(str) {
    return Uint8Array.from(atob(str), (c) => c.charCodeAt(0));
  }

  function newSaltB64() {
    return b64(crypto.getRandomValues(new Uint8Array(16)));
  }
  function newIv() {
    return crypto.getRandomValues(new Uint8Array(12));
  }

  async function deriveWrappingKey(pin, saltB64) {
    const salt = unb64(saltB64);
    const baseKey = await crypto.subtle.importKey("raw", te.encode(pin), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey(
      { name: "PBKDF2", salt, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
      baseKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["wrapKey", "unwrapKey"]
    );
  }

  // Generates the random data key that actually protects Profile/Medical content.
  async function generateDataKey() {
    return crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  }

  // Wraps (encrypts) the data key under a key derived from `pin`. Returns a JSON-able record.
  async function wrapDataKeyForPin(dataKey, pin) {
    const salt = newSaltB64();
    const wrappingKey = await deriveWrappingKey(pin, salt);
    const iv = newIv();
    const wrapped = await crypto.subtle.wrapKey("raw", dataKey, wrappingKey, { name: "AES-GCM", iv });
    return { salt, iv: b64(iv), wrapped: b64(wrapped) };
  }

  // Reverses wrapDataKeyForPin. Throws if `pin` doesn't match the one used to wrap.
  async function unwrapDataKeyForPin(record, pin) {
    const wrappingKey = await deriveWrappingKey(pin, record.salt);
    const iv = unb64(record.iv);
    const wrappedBuf = unb64(record.wrapped);
    return crypto.subtle.unwrapKey(
      "raw", wrappedBuf, wrappingKey, { name: "AES-GCM", iv },
      { name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]
    );
  }

  async function encryptJSON(dataKey, obj) {
    const iv = newIv();
    const plain = te.encode(JSON.stringify(obj));
    const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, dataKey, plain);
    return { enc: true, iv: b64(iv), data: b64(cipher) };
  }

  async function decryptJSON(dataKey, record) {
    const iv = unb64(record.iv);
    const cipher = unb64(record.data);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, dataKey, cipher);
    return JSON.parse(td.decode(plain));
  }

  window.RakshaCrypto = {
    isSupported, generateDataKey, wrapDataKeyForPin, unwrapDataKeyForPin, encryptJSON, decryptJSON,
  };
})();
