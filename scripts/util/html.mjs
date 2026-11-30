/* HTML escaping for the module's markup, one file instead of a copy per file (cleanup MM-16, 2026-11-30).
   Two forms, each kept exactly as its callers had it: they differ only in how a ' is written (&#39; here, &#x27; in Foundry's),
   which the browser reads the same. `esc` needs no Foundry (node tests, workers); `escapeHTML` is Foundry's. */
const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** & < > " ' escaped; null / undefined -> "" (no Foundry needed) */
export const esc = (x) => String(x ?? "").replace(/[&<>"']/g, (c) => ESC[c]);

/** foundry.utils.escapeHTML of any value; null / undefined -> "" */
export const escapeHTML = (s) => foundry.utils.escapeHTML(String(s ?? ""));
