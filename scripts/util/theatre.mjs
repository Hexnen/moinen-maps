/**
 * 2026-12-14: moinens-ai-gen keeps a scene's theatre-of-the-mind pictures on its own levels (level flag sceneMode "totm"). A
 * picture is not the map: nothing of this module (damage, water, fire, zones, roads, weather, presets, sound words, districts,
 * pins) loads or is edited while one is on the board.
 */
export const onTheatre = (level = globalThis.canvas?.level) => level?.flags?.["moinens-ai-gen"]?.sceneMode === "totm";
