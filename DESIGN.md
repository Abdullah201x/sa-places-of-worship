---
name: Manara
description: Road-sign design of the Saudi places of worship map and its review tools
colors:
  manara: "#006b4f"
  ink: "#17202a"
  road: "#3c464e"
  steel: "#7d888f"
  muted: "#4d5a65"
  line: "#c9d0d4"
  land: "#e1e6e9"
  ground: "#eceeef"
  panel: "#ffffff"
  orange: "#e07a00"
  works: "#f6a800"
  stop: "#c8102e"
typography:
  sign: "Overpass, Noto Kufi Arabic (700)"
  text: "IBM Plex Sans Arabic (400, 500)"
---

# Design

Manara shares one look with saudiosm.org and its other tools: Saudi road signs. `frontend/src/styles/signs.css` and the drawings in `signs/` are unchanged copies from the saudiosm.org repository. Change them there first, then copy them here.

## Signs

- A sign carries a name, a choice, a state or a short list with numbers. Text that needs reading stays on a plain ground.
- Green is Manara's colour. It marks its name, the counts and the main action. Ink marks what is chosen. Do not use the colour of another tool.
- A name sign shows both languages, the page language first.
- The gantry holds choices of equal weight (the three map modes). The distance board holds counts. The route shield holds an OSM object. The road shows progress.

## Colour

- Light only: `ground` behind pages, `land` under the map, white panels.
- Orange is work to do, red a problem, yellow the thing to look at now. Pair each with a word or a mark.
- The map leads. The light basemap is the default, and data uses one colour per map mode: green for places, orange for data to improve, yellow to dark red for coverage gaps.
- No gradients, glass, glow or emoji.

## Text and layout

- Arabic first, English equal. Use logical properties; Western digits in both languages. Wrap names and IDs of the other direction in `bdi`.
- Text is 13 px or larger with a contrast of at least 4.5:1. Main touch targets are 44 px high.
- The side panel is on the right in both languages, so the map controls keep the left. A chosen place opens at the top of the panel. On phones the panel is a sheet from the bottom.
- Review asks one question about one place at a time, with at most three answers of equal weight; the last one is always "I can't tell". The answers never suggest which one is right. Show the drawn outline over the satellite image, and keep the image in view while editing. Hide private sources until the session confirms access.

## Interaction

Keep focus visible, and respect reduced motion. An answer about a satellite find or a recent edit waits for the server, and a failure leaves the question open. Other answers are kept in the browser at once; say so when one did not reach the server.
