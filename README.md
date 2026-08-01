# Ticket

A ticket-shaped frame for any image — perforated edges, 3D tilt, drag, flip.
Modelled on the Claude Code `cli_landing` ticket; the clip-path generator emits
the same geometry that page uses.

## Files

| File | Role |
|---|---|
| `ticket.js` | The engine. `createTicket(hostEl, options)` |
| `ticket.css` | Engine styles, all scoped under `.tkt-stage` |
| `ticket.html` | Studio: live preview, controls, export button |
| `embed.html` | Bare renderer that reads its options from the query string — also the template the exporter inlines |

Serve the folder over http — `file://` blocks the `fetch` the exporter uses:

```
python3 -m http.server 8765
```

Then open <http://localhost:8765/ticket.html>.

## Embedding

**Exported file** — click *Export embeddable page* in the studio. You get
`ticket-embed.html`: engine, styles and image all inlined, options baked in.
Drop it anywhere and point an iframe at it.

The embed scales itself to whatever box the iframe gives it, so size the iframe
however you like — `w`/`h` become the design size it scales from, not a cap.
Give it a fluid width and hold the aspect ratio:

```html
<iframe src="ticket-embed.html" title="Ticket" scrolling="no" loading="lazy"
        style="width:100%;max-width:606px;aspect-ratio:606/356;border:0"></iframe>
```

**Query params** — for images already on your server, skip the export and drive
`embed.html` directly. Any option below works as a param; the exported file
accepts them too, overriding its baked-in values.

```html
<iframe src="embed.html?src=./art.jpg&w=460&h=280&notches=14&shadow=0.2"
        width="540" height="360" style="border:0" scrolling="no" title="Ticket"></iframe>
```

**Direct** — no iframe:

```html
<link rel="stylesheet" href="ticket.css">
<div id="host"></div>
<script src="ticket.js"></script>
<script>createTicket(document.getElementById('host'), { src: './art.jpg', w: 550 });</script>
```

## Options

| Option | Default | Notes |
|---|---|---|
| `src` | `''` | URL or data URI |
| `mode` | `cover` | `cover` = image is the whole ticket; `contain` = logo centred on paper |
| `chrome` | `false` | Printed text: edge strips, side stubs, tagline, dashed rule |
| `w` `h` | `550` `300` | Ticket size in px |
| `r` | `30` | Corner bite radius |
| `notches` | `12` | Scallops per vertical edge |
| `depth` | `8` | Scallop depth |
| `fit` `pos` | `cover` `center` | `object-fit` / `object-position` for the image |
| `matchAspect` | `false` | Derive `h` from the image's aspect ratio |
| `accent` | `auto` | `auto` samples the image; or any CSS colour |
| `shadow` | `1` | 0–1. Turn down on dark host pages or it reads as a halo |
| `paper` `ink` | cream / brown | Base colours |
| `bg` | `''` | Background painted behind the ticket; transparent when unset |
| `tagline` `stripText` `stubText` `serial` `backNote` | | Printed strings |
| `entrance` `float` `tilt` `drag` `flip` `grain` `gloss` | `true` | Motion and texture toggles |
| `autoFit` | `false` | Scale the scene to fill the host element. `embed.html` and exports turn it on; pass `autoFit=0` to pin the ticket at its px size |
| `fitPadding` | `28` | Margin left around the ticket when fitting, for the shadow and hover lift |
| `fitMax` | `4` | Ceiling on upscaling |

`DEFAULTS` in `ticket.js` is the single source of truth: a value's *type* tells
the query-string codec how to read and write it, and the studio panel seeds every
control from it. Adding an option means editing that one object.

The export is not a second copy of the embed page — `embed.html` *is* the
template. The exporter inlines its stylesheet and script tags and replaces its
`const baked = {}` line with the options you authored, so the two delivery paths
cannot drift.

## How the shape works

`ticketPath({w,h,r,notches,depth})` builds one SVG path string: concave
quarter-circle arcs bite the four corners, cubic curves scallop the two vertical
edges. Every layer — face, both shadow copies, photo, grain, gloss — is clipped
by that same string via `clip-path: path(...)`. The dashed inner rule
regenerates with `notches: 0` so it stays smooth, as on the original print.

Because that path is in real px, the ticket cannot be laid out fluidly. `autoFit`
keeps the geometry and scales the whole scene instead, measuring the host with a
`ResizeObserver`. The scaled wrapper is positioned by script rather than by grid
centring — centring an item wider than its container gets clamped to the start
edge, which would shove the ticket off to one side. Pointer maths is unaffected:
it reads `getBoundingClientRect`, which already accounts for the scale.

## How the motion works

One `requestAnimationFrame` loop owns the ticket's `transform`. Pointer tilt,
drag, flip and idle float all write to *targets*; per-channel springs chase them.
Nothing assigns `style.transform` directly, so no two inputs fight mid-animation.
Shadow layers lag behind the card's rotation, which is what sells the depth.
`prefers-reduced-motion` disables the entrance and the float.
