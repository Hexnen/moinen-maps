# Moinen's Maps

[![Foundry VTT v14](https://img.shields.io/badge/Foundry_VTT-v14-f06a2f)](https://foundryvtt.com)
[![Latest release](https://img.shields.io/github/v/release/Hexnen/moinen-maps?label=release)](https://github.com/Hexnen/moinen-maps/releases/latest)

A living layer over any battle or city map in Foundry VTT: animated pins and painted districts, pixel-art water, roads
with traffic, damage and fire you paint on the ground, weather, zones for zone-based movement, and token effects. The GM
paints it all by hand from one toolbar; every player sees the same animated result, and what is sent over the network is
mostly small scene flags.

![The Water workspace: brushes and options in the bar at the top, water settings in the dock](docs/images/workspace.webp)
<sub>Every section opens a workspace: its tools and their options in a bar across the top, its panels in a dock beside the sidebar. Here a pond and a river painted along the edge of a village map, with the marker opacity turned down.</sub>

## Contents

- [Features](#features)
- [Pins and districts](#pins-and-districts)
- [Water](#water)
- [Destruction, fire and smoke](#destruction-fire-and-smoke)
- [Weather](#weather)
- [Roads](#roads)
- [Zones](#zones)
- [Tokens and the director](#tokens-and-the-director)
- [Installation](#installation)
- [Getting started](#getting-started)
- [For module developers](#for-module-developers)
- [Credits](#credits)

## Features

| | |
|---|---|
| **Pins and districts** | Hand-inked animated map pins (Classic, Fantasy, Modern or your own presets) and freehand districts with labels, attributes and night lights |
| **Water** | Paint rivers, lakes and waterfalls; they become a looping pixel-art animation, with ripples, wakes and reflections of tokens |
| **Destruction** | Paint cracks, blasts, collapses, burns, tears and floods, each with a cause (fire, acid, frost...), plus a soundboard of ready presets |
| **Fire and smoke** | Burning fire and drifting smoke that light the scene through Foundry's own lighting |
| **Weather** | Rain, snow, sandstorm, dust, embers, wind, clouds with godrays, tornadoes, wet ground and drops on the lens |
| **Roads** | Paint roads (or trace the map's own) and little cars drive on them, the same for everyone |
| **Zones** | Draw zones with a pencil; distances and movement counted in zones, shown on the ruler |
| **Tokens and director** | Enter, leave, idle and death effects for tokens; a director that shows players the big moments |

## Pins and districts

Map notes become hand-inked pins that drop in with a bounce, hop and idle. The **Pins** section also places pins without
a journal note, from a palette (Classic, Fantasy and Modern presets, or presets you make), and a filter panel shows or
hides pins by type. **Districts** are painted freehand: inked outlines, hatch or halftone fills, labels, attributes in a
hover card, lights in their windows at night, and a list players can read once you reveal a district.

![Pins and painted districts on a village map, with a district's hover card](docs/images/pins-districts.webp)
<sub>Fantasy pins and two painted districts (hatching, dots). Hovering a district shows its card; the italic attribute is the GM's only.</sub>

## Water

Three brushes (still water, river, fall), an eraser and a rod tool. What you paint becomes a seamlessly looping
pixel-art animation between the map and the districts: shore foam, waves, currents, waterfalls with mist and rings.
Rods steer the current and mark the edge a fall goes over.

- 16 looks and every setting of the water engine in the dock, from colours to the art pixel size.
- Tokens in the water get rings, splashes and a foam wake; optional reflections; tokens below elevation 0 are veiled.
- The GM's client bakes the loop once and uploads it as a small PNG; players just download it.

## Destruction, fire and smoke

Paint damage on the map, stroke by stroke. Each stroke has a **kind** (cracks, blast, collapse, burn, tears, flooded), a
**level** (cracked, broken, crater) and a **cause** (fire, acid, lightning, arcane, impact, claws, water, time and rot,
frost) that changes its shape, colours and entry animation. Overlapping strokes build on each other: a tear across a
crater tears the crater.

![Damage strokes with different causes, and fire and smoke, on the village map](docs/images/destruction.webp)
<sub>A blast through a roof and a crater in the road, a hut collapsing from time and rot, an acid blast, lightning cracks by the well, claw tears, a chapel caved in by an impact and a fire with smoke.</sub>

- **Fire and smoke** brushes: three fire levels, smoke levels, colours (natural, blue gas, arcane...), wind; fire lights
  the scene through Foundry's own light sources and goes out with embers.
- **Presets** (the soundboard): ready destruction moves under one gesture (bomb, grenade, Uzi, helicopter gun, rocket, lightning, meteor).
- **Carry**: drag from a token to hurl it along a stroke, in step with the blast.
- Optional comic sound words for impacts and fire, drawn by the module's own lettering engine.

## Weather

Rain, snow, sandstorm, dust, embers and visible wind, each at three levels, plus a cloud layer with shadows and godrays,
tornadoes that travel along a path, ground that gets wet or snowed on, and drops, frost or grit on the camera's lens.
Changes blend over a transition time; everyone sees the same frame.

![Rain with cloud shadows over the village map](docs/images/weather.webp)
<sub>Rain at level 3 with cloud shadows: streaks, wet ground and drops on the lens.</sub>

Each player can cap the weather detail and the lens effects for their own computer.

## Roads

Paint a road freehand or point by point; ends snap to other roads and crossings become junctions. Asphalt, cobblestones,
dirt road or footpath, from 0.05 to 3 squares wide. On a map that already has roads, trace them with a **Guide line**:
it is never painted, only driven on.

![Painted roads with cars on a city alleys map, and the Roads workspace](docs/images/roads.webp)
<sub>A wide asphalt road and two cobbled lanes with junctions, painted in a few strokes on a city alleys map; the cars keep their lanes, take turns at junctions and switch their lights on at night.</sub>

## Zones

For games that count movement in zones, not squares. Draw loose pencil lines; every area they close off becomes a zone.
With a token selected, every zone shows its distance and what reaching it costs, and the token ruler counts zones.
Look presets (Classic, Subtle, Sketch, Bold) and movement presets; zones show always, only in combat, or never.

![Zones on the village map with distances from the selected token](docs/images/zones.webp)
<sub>Nine zones from a few loose pencil lines; each zone shows its number and its distance from the selected token.</sub>

## Tokens and the director

- **Tokens**: how tokens enter (drop, warp in, rise out of the ground...), leave (puff, dissolve, confetti...), idle
  (breathe, bob, hover...) and die (fall over, petrify, soul wisp...), per scene or per token. Nothing is written while it
  plays, and each player can switch it off.
- **Director**: big events (a collapse, a blast, a token hurled across the map) take the players' camera for a moment and
  give it back; small ones get a marker and a caption. Presets Calm, Standard, Dramatic and Documentary; each player
  chooses full, soft or off.

![The Tokens dock and the Director panel](docs/images/tokens-director.webp)
<sub>Left: the Tokens workspace with the entering and reveal styles of the scene. Right: the director's preset, look and sources.</sub>

## Installation

In Foundry: **Add-on Modules → Install Module**, paste this manifest URL and click **Install**:

```
https://github.com/Hexnen/moinen-maps/releases/latest/download/module.json
```

Then enable **Moinen's Maps** in your world.

**Requirements**

- Foundry VTT **v14**.
- A GM to paint; players only see the results (and the districts you reveal).
- For the shared water picture: the GM needs Foundry's permission to upload files (otherwise each client bakes it).
- Optional: **Moinen's Map Parallax** (the map's elements lean with its depth), **Moinen's SoundPad** (weather sounds),
  **Moinen's Pixel VFX** (carried tokens keep their effects).

## Getting started

1. Open a scene with a map and click **Moinen Maps Tools** in the scene controls (left).
2. Pick a section in the second column, for example **Water**.
3. Pick a brush (river), set its size with `[` and `]`, and paint on the map. `Ctrl+Z` undoes a stroke.
4. Open the dock panel on the right for the section's settings. Players see the result a moment later.

## For module developers

Most features have a macro API on `game.modules.get("moinen-maps").api`: paint damage or fire, set the weather, add
tornadoes, read zone distances, set district attributes, fire director events. Every option, the data each feature stores
and the cost of each layer are in [docs/REFERENCE.md](docs/REFERENCE.md). `node dev/run-all.mjs` runs the node tests.

Interface languages: English and Polish.

## Credits

The water is the engine of **WOWe Generator** by Yavuz (MIT), run unmodified in a WebAssembly Lua VM (**wasmoon**, MIT);
see `lib/wowe/NOTICE.md` and `lib/wasmoon/NOTICE.md`. The token reflection effects follow **Reflecto** by Devkidd,
written from scratch (no code of it is used). Details: [docs/REFERENCE.md](docs/REFERENCE.md#credits).

Made by Hexnen. Bugs and ideas: [issues](https://github.com/Hexnen/moinen-maps/issues).
