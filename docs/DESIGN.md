# Raga interface design: "stained glass"

## Idea

Anatomy students spend their first year looking at two things: a body and a glass slide stained with
hematoxylin and eosin (H&E). Raga's interface borrows from the second. Every panel is a piece of slide glass
lying over the specimen: frosted, a little thick at the edge, tinted by the two stains. Hematoxylin gives the
deep blue-violet of the base and of nuclei; eosin gives the pink used for whatever is selected, pinned or
asked about. Behind the 3D body sits an out-of-focus micrograph of tissue (pink fields, violet nuclei), so the
glass has something real to refract.

The memorable element is the specimen itself and its tag: a selected structure gets an eosin rim glow and a
glass tag that floats beside it, joined by a thin leader line, the way labels sit on an atlas plate. Everything
else stays quiet.

## Tokens

Colour
- `--hema-0` #0f0c24 deepest base (page, behind the canvas)
- `--hema-1` #171336 glass tint dark
- `--hema-2` #241d52 raised glass, active segment
- `--nucleus` #7b6cff focus rings, secondary accent, landmark dots
- `--eosin` #ff5d8f primary accent: selection, pins, primary buttons, quiz target
- `--eosin-pale` #ffc3d5 text on eosin-tinted glass, hover
- `--ink-0` #f6f3ff primary text; `--ink-1` #d2cbf2 secondary; `--ink-2` #9f97cb muted
- `--right` #6ff0c4, `--wrong` #ff8a3d (orange, so it never reads as the eosin accent)
- Atlas conventions kept as they are: origin #e5484d, insertion #3b82f6

Glass recipe (one place, reused)
- fill: `linear-gradient(160deg, rgba(255,255,255,.14), rgba(255,255,255,.04) 55%, rgba(123,108,255,.06))`
- `backdrop-filter: blur(22px) saturate(165%)`; fallback fill `rgba(23,19,54,.86)` when unsupported
- edge: 1px border `rgba(255,255,255,.16)` plus an inner top highlight `inset 0 1px 0 rgba(255,255,255,.22)`
- depth: `0 24px 60px -20px rgba(4,2,20,.7)`
- a 2% SVG noise overlay on large glass so it reads as frosted, not flat

Type
- UI: Schibsted Grotesk (variable). 15px body, 13px secondary, 12px meta; weights 450/600/750.
- Latin names: Brygada 1918 Italic (variable). Tag title 30px/1.05, search results 17px, quiz answers 22px.
  Italic Latin is how old atlas plates labelled structures, and it separates the name from the interface.
- Numbers (angles, timers, station numbers): Schibsted Grotesk with tabular figures.
- Sentence case everywhere. No all-caps labels, no eyebrow labels above headings, no middle-dot meta strings.

Shape
- Radii follow hierarchy: large glass panels 22px, tags 18px, instrument buttons 14px, chips full pill,
  slide cards 8px (real slides have small corners).
- Thin rules inside glass: `rgba(255,255,255,.10)`.

## Layout (desktop)

```
+---------------------------------------------------------------------------------------+
| Raga  Atlas  Motion  Quiz  Progress      [ / search the body ...................... ]   Ultra  EN  |
|                                                                                       |
|  +--+                                                                 +-------------+ |
|  |  |  dissection depth gauge                                         |  specimen   | |
|  |  |  (glass column, one stop per                 *--------------------  tag        | |
|  |  |   layer, skin at the top,                    (leader line)        |  (glass)    | |
|  |  |   bone at the bottom)                                             |             | |
|  +--+                                                                 +-------------+ |
|  [body map]                                                                           |
|              [ motion bar: play  goniometer  Flexio cubiti 84 deg  ----o----  1x  loop ] |
|                [ instrument tray: explode  cut  x-ray  isolate  views  photo  reset ]   |
+---------------------------------------------------------------------------------------+
```

- Header is a single glass strip floating 12px from the top edge, not a full-width bar.
- Dissection depth gauge (left): a tall, narrow glass column. Layers are stops from superficial to deep
  (Cutis, Fasciae, Musculi, Vasa, Nervi, Viscera, Juncturae, Ossa). Dragging the handle peels everything
  above it; each stop also has its own toggle and opacity on hover/long-press. This replaces a checkbox list.
- Body map (under the gauge): a small line drawing of a standing figure. Tapping the shoulder, elbow, hand,
  hip, knee, foot, thorax, heart or larynx jumps to that region. Replaces the chip list of regions.
- Specimen tag (right side, follows the selection vertically and draws an SVG leader line to the picked
  point): Latin name, English name, kind and side, then the facts as a definition list, then actions.
- Instrument tray (bottom centre): rounded glass bar of tools. Motion bar sits above it only while a clip
  is loaded.
- Below 1200 px the tag and the header get narrower, and in windows lower than 760 px the gauge goes without its end
  labels.

## Layout (tablet)

- Up to 880 px the phone layout applies. From 640 px on, the sheet, the tray and the motion bar are a column of at most
  736 px in the middle, and all twelve instruments fit in the tray.

## Layout (phone)

- Header collapses to wordmark, mode menu, search button and graphics level; search opens full width.
- Depth gauge becomes a slim vertical column on the left edge (44px), labels appear while dragging.
- Specimen tag becomes a bottom glass sheet with three heights (peek with the Latin name, half, full).
- Instrument tray becomes a horizontal scroller pinned above the safe area; the motion bar above it has two rows.
- Held sideways, the sheet turns into a panel at the right edge, and the tray or the motion bar takes one line at the
  foot. The model keeps the middle.

## Movement desk

The panel of the Motion tab has a line figure with a dot on every joint, like a marionette. A tap on a dot shows the
movements of that joint. Each one carries a small fan: the arc of its range, drawn from the anatomical position, so
that 165 degrees of abduction and 50 of extension can be told apart at a glance. The motion bar has a goniometer whose
arm turns with the joint, the angle in figures, a scrubber with a mark where the movement turns back, speed, loop and
"only the working muscles". For the arm it splits the angle between scapula and humerus, for walking it becomes a ring
of stance and swing. Below the movements stand the muscles by role; in walking each one has a strip that shows when it
is active.

Working muscles light up in a clear red, those that give way turn violet.

## Showing instead of hiding

Three things can be on the stage at once: what was picked, what helps to place it, and what is in the way. What was
picked is eosin. What stands for something the model has no shape for (the bone of a landmark, the heart for the
pericardium) is violet, and the tag says so in a line. What is in the way turns to clear glass that keeps only its outline;
it is never cut away without a trace. This happens with the X-ray, with muscles over a working muscle, and with a muscle over
its own origin and insertion.

## Quiz

- Deck picker: decks are glass microscope slides, each with a frosted label end carrying the practical code (PA2) and
  the title, and a cover slip with a stained section. The section is the tissue the practical is about, drawn in
  `src/ui/tissue.ts`: osteons, cartilage, trabeculae, muscle along and across, airway epithelium, myocardium, an artery
  with its vein and nerve, motor end plates, a blood smear. Its Latin name stands on the label.
- Station: on wide screens and on phones held sideways the placard with the station number, the answer field and the
  feedback stand in a column beside the model. On upright phones the placard is at the top and the answer at the foot.
  OSPE mode adds a ring timer.
- After the answer the model answers too. The answer is mint: the bone a muscle is attached to, the nerve that supplies
  it, the ligaments of a joint. What was asked about stays eosin, and what was tapped by mistake turns orange. The camera
  goes to the side from which the answer is seen best.
- Results: the score in large figures, then every station with what was written. Mistakes can be repeated at once.

## Motion of the interface

One load sequence (the body fades in from the blurred micrograph while the glass settles); after that motion
only answers actions: tags slide from the selection, the gauge handle snaps to stops, the feedback card rises.
`prefers-reduced-motion` turns all of it off.

## Copy

Plain, active, sentence case. Buttons say what happens ("Play action", "Peel to muscles", "Check answer").
No exclamation marks, no filler, no em dashes.

## Review against the generic defaults

- Not a cream or near-black page with one accent: the base is a stained, refracting micrograph and the two
  accents come from the H&E stain.
- No card grid: decks are slides, layers are a depth gauge, regions are a body map.
- No uniform radius or grey drop shadow on everything: radius and depth follow hierarchy.
- No template chrome (eyebrows, all caps, dot-joined meta, arrow suffixes, monospace labels).
