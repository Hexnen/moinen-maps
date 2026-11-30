/* The module's i18n helpers in one place (cleanup MM-17, 2026-11-30). Keys are given without the "MOINENMAPS." prefix.
   `t` is the one helper (format when data is given, localize otherwise); `T` and `F` are its two halves, kept for the call sites
   that always localize / always format. A file with its own sub-prefix wraps `t`:  const L = (k, d) => t(`Zones.${k}`, d);
   dev/lang-audit.mjs follows these helpers, their wrappers and their re-exports. */

/** localize MOINENMAPS.<k> */
export const T = (k) => game.i18n.localize(`MOINENMAPS.${k}`);

/** format MOINENMAPS.<k> with `data` */
export const F = (k, data) => game.i18n.format(`MOINENMAPS.${k}`, data);

/** MOINENMAPS.<k>: formatted with `data` when given, else localized */
export const t = (k, data) => (data ? game.i18n.format(`MOINENMAPS.${k}`, data) : game.i18n.localize(`MOINENMAPS.${k}`));
