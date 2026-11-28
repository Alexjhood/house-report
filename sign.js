/* Signing helper for the house report.
   The passphrase is never stored in this file. Callers pass it in. */
(function (root, factory) {
  const api = factory();
  root.houseSign = api;
  if (typeof module === "object" && module && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  function bytesToHex(buffer) {
    const bytes = new Uint8Array(buffer);
    let hex = "";
    for (let i = 0; i < bytes.length; i += 1) {
      hex += bytes[i].toString(16).padStart(2, "0");
    }
    return hex;
  }

  async function hmacSha256Hex(passphrase, message) {
    if (!globalThis.crypto || !crypto.subtle) {
      throw new Error("Web Crypto is not available in this browser");
    }
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey(
      "raw",
      enc.encode(String(passphrase)),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const signature = await crypto.subtle.sign(
      "HMAC",
      key,
      enc.encode(String(message))
    );
    return bytesToHex(signature);
  }

  /**
   * Stripe-style header.
   * Signed message is `${unixSeconds}.${rawBody}` with HMAC-SHA256, hex-encoded.
   */
  async function signHeader(passphrase, rawBody, unixSeconds) {
    const t = String(unixSeconds);
    const v1 = await hmacSha256Hex(passphrase, `${t}.${rawBody}`);
    return `t=${t},v1=${v1}`;
  }

  return {
    hmacSha256Hex,
    signHeader,
  };
});
