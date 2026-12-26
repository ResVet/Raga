# Engine contract

The engine and the interface are kept apart, so that either side can change without breaking the other.
- Engine side owns `src/engine/**`, `src/data/**`, `pipeline/**`, `public/models/**`, `public/data/*` except content.json.
- Interface side owns `src/App.tsx`, `src/ui/**`, `src/i18n.ts`, `src/styles.css`, `src/main.tsx`, `index.html`, `public/icons/**`, `public/manifest.webmanifest`.
- `window.__raga = { engine, db }` must stay exposed by App.tsx (used by automated visual tests).

## Quality tiers

`type Quality = 'ultra' | 'high' | 'lite'`
- `ultra`: full-resolution source meshes from `public/models/ultra/*.glb` with baked
  per-vertex ambient occlusion, MSAA post chain, GTAO, device pixel ratio up to 2, all material features.
- `high`: `public/models/*.glb` (simplified), GTAO, DPR up to 2.
- `lite`: `public/models/lite/*.glb`, no post-processing, DPR up to 1.5, cheap materials.
- `new Engine(container, { quality, base })` picks the model folder from the tier. Changing tier needs a reload
  (the interface stores the choice and reloads). The interface decides which tier a device starts on
  (`src/ui/tier.ts`): software rendering and small phones get `lite`, other phones, tablets and laptops with
  integrated graphics get `high`, and `ultra` is kept for dedicated GPUs and Apple silicon.
- The engine fires `onContextLost(cb)` when WebGL is lost and `onContextRestored(cb)` when the browser hands
  the context back (it rebuilds the environment map and shadow state itself). `engine.contextLost` tells
  which state it is in. The interface waits 2.5 s after a loss; if the context is still gone it stores the
  next tier down and reloads.

## Existing API that stays

`loadPack, isLoaded, batch, setLayer, setLayerOpacity, setHidden, setIsolate, setSide, setXray, setRegion,
setAttachments, setColorMode, setTint(Map<id, 'hover'|'select'|'target'|'right'|'wrong'|'related'>),
setExplode, setClip, frameIds, frameVisible, frameBox, framePoint, view, setInsets(left, right, bottom, top),
setLandmarks, highlightLandmark, setPin, getPinHead, project, pickAt, onHover, onPick, onDoublePick, onFrame,
worldPointOn, registerAttachmentBone, screenshot, objects, dispose`.
Visual meaning changes only: `select`/`target` render as an eosin (#ff5d8f) rim glow plus light tint,
`related` as a violet (#7b6cff) rim, `right` mint (#6ff0c4), `wrong` orange (#ff8a3d). `outline` draws a structure
as clear glass with an eosin edge, for a muscle whose attachments are being shown.

- `setXray(on, focus, body = 0.1)` turns everything outside `focus` into glass. Glass is clear where it is looked at
  face on and keeps its outline (`uGlass` in the shader); `body` says how much of the surface is left.

- `setInsets` takes the space the panels cover on each side, in CSS pixels. The specimen is centred in what is
  left and the frame calls fit it there. The quiz station measures its placard and answer panel and passes
  both a top and a bottom inset.
- With a cut plane on (`setClip`), picking and `project()` only see what the plane keeps. A click passes through
  the removed half and lands on the first structure behind the cut surface, and a landmark dot on the removed
  side cannot be picked.
- `visibleShare(ids, dir, solid?)` returns how much of some structures can be seen from a direction (0 to 1):
  the share of sample points on their surfaces that no other visible structure covers. `solid` narrows what
  counts as cover, for example to bone only while the X-ray fades everything else. The quiz uses it to look at
  a small or deep target from the side where it is not hidden. `covers(ids, dir)` names what stands in front, point
  by point.
- `faceOn(ids, solid?)` returns the direction from which thin areas, such as an origin and an insertion, are seen
  best: about the way they look, turned until no bone is in front.
- `framePoint(p, n, dist)` returns the position the camera flies to, and `covered(p, eye, own?)` tells whether
  another visible structure stands between a point and that position. The quiz uses the pair for landmark
  questions: a joint surface faces the neighbouring bone, so when that bone is in the way everything except
  the bone of the landmark is faded with `setXray`.

## Motion API (`src/engine/motion.ts`, reachable as `engine.motion`)

```ts
interface MotionClip {
  id: string;                 // 'elbow-flexion-r', 'body-walking-r'
  side: 'l' | 'r';
  joint: JointId; movement: MovementId;
  def: MovementDef;           // the row of motionTable.ts: track, range, view, angles to show, gait phases
  moves: { joint; movement; deg }[];
  muscles: string[]; assist: string[]; stretch: string[]; // structure ids that work, help and give way
  range: [number, number];    // start and end on the track
  label: { la; en; id };
  packs: PackId[];
  solo: boolean;              // made for one muscle rather than for the movement
}

clipsForKey(db, key, side): MotionClip[]   // muscle, head, group or joint key; [] if there is none
jointClips(db, side): MotionClip[]         // every movement, for Motion mode and the quiz

await engine.motion.prepare(clip)          // loads the track and ties the muscles that matter to it
engine.motion.play(clip, { loop, speed, quiet })
engine.motion.pause(); resume(); stop(atOnce = false)
engine.motion.scrub(t)                     // 0..1 along the cycle, pauses playback
engine.motion.setSpeed(x); setLoop(on)
engine.motion.setQuiet(on)                 // true: plays without marking the muscles (the quiz asks for them)
engine.motion.state()                      // { clip, t, playing, angles }
engine.motion.rhythm()                     // share of scapula and humerus in lifting the arm, else null
engine.motion.view(clip)                   // { box, dir, fade }: where to look from, at what, and what to draw as glass
engine.motion.onTick(cb): () => void
engine.motion.hold(id, point); held(hold)  // a point of a structure that keeps its place on it while it moves
```

One cycle goes out and back with a short rest at the end, or round for walking. Angles come in the order of
`clip.def.show` and carry a sign. `clip.def.bones` narrows the bones that are shown, for the larynx, and `bonesOf(clip, ids)`
applies it. A new clip starts from the pose that is on screen, so changing movements
never jumps. While a clip is loaded, explode is forced to 0. Picking, hover, labels and `boxNow` see the bones and
the soft tissue where they are drawn.

## Effects

```ts
export interface Effects { shadows: boolean; dof: boolean; bloom: boolean; ao: boolean; adaptive: boolean }
engine.setEffects(e: Partial<Effects>)   // takes effect on the next frame, no reload
engine.getEffects(): Effects
```
Defaults by tier: `ultra` all true (depth of field is subtle); `high` ao, bloom, adaptive (no shadows, no
depth of field); `lite` none (ao, dof and bloom need the post chain and stay off in lite; shadows and
adaptive can be switched on). Turning shadows on or off recompiles materials once (short hitch).
- `shadows`: one camera-relative key light with soft PCF shadows (17-tap, radius-scaled); the shadow camera is
  fitted to the visible structures around the view and refreshed only when the light, the visible set,
  explode or a motion pose changes.
- `ao`: GTAO tuned for body scale on top of the baked per-vertex AO (baked AO is always on).
- `dof`: gentle depth of field focused on the selected structure (or the orbit target).
- `bloom`: only the selection rim, the highlighted landmark ring and the quiz pin glow.
- `adaptive`: while the camera or a motion clip moves, frames are rendered cheaper (lower resolution,
  no GTAO or depth of field, shadows hidden on slow devices); about 200 ms after the view settles the
  full-quality frame fades in. Moving-frame resolution steps down below ~45 fps and back up above ~57 fps.
Rendering is on demand only. Ultra renders at device pixel ratio (cap 2), never below a 1080p drawing
buffer on desktop, capped at 3840x2160 pixels.

## Landmark areas and colours

```ts
import { landmarkKind, LANDMARK_COLORS, LANDMARK_KINDS, LANDMARK_KIND_LABELS, landmarkRadius,
         type LandmarkKind } from './engine/Engine';   // also exported from './engine/landmarks'
type LandmarkKind = 'process' | 'fossa' | 'line' | 'surface' | 'foramen' | 'part';
landmarkKind(name: string): LandmarkKind   // pass `${rec.en} ${rec.la ?? ''}`
LANDMARK_COLORS: Record<LandmarkKind, string>            // for the colour legend
LANDMARK_KIND_LABELS: Record<LandmarkKind, { la: string; en: string; id: string }>
engine.setLandmarkAreas(list: LandmarkRec[], highlightKey: string | null)
```
Each landmark is drawn as a surface decal on the bone it sits on (moves with explode and motion): a soft
fill in its kind colour with a thin bright outline ring; at most 32 per frame (the highlighted one, then
those nearest the orbit target). The highlighted landmark gets a stronger fill and a pulsing, glowing ring.
`setLandmarks(list, key)` keeps drawing the dots (now in the kind colour) and also sets the areas to the
same list; `highlightLandmark(key)` updates both. Call `setLandmarkAreas([], null)` to show dots only.
Palette (kept apart from the eosin selection rim): processes, tubercles, heads, condyles #ffa94d; fossae
and notches #9b8cff; lines, crests, borders, grooves #ffe066; articular facets and surfaces #3ddcf0;
foramina, canals, pits #4ade80; parts of a bone (body, neck, ramus, angle) #2f7bd6. Decal radius: processes 9-14 mm, fossae and surfaces 12-20 mm, lines 6-8 mm,
foramina 4-6 mm, scaled by bone size. Origin (#e5484d) and insertion (#3b82f6) patches are emissive with
an outline rim.

## Data that the engine reads

Beside name, side, pack and path a record of `catalog.json` can carry:
- `open`: the mesh has an open edge, so both sides are drawn (`pipeline/open_ends.mjs`).
- `on`: the bone that takes it along in a movement; it has no nodes of its own (the eyes).
- `pull`: metres it moves forwards when the model is taken apart, for parts that lie inside each other.
A landmark has `r` when it is an opening: the radius of the marked area.

`layerOf(record)` gives the layer of a structure and `alongOf(record)` more layers that it is shown with. The eyeballs
count as organs and are also there with muscles, nerves and skin; the conjunctiva belongs to the skin. `COMPANION` names
the pack that is loaded together with another one. All three are in `src/engine/layers.ts`.

`db.showing(key)` answers what to light up for an entry: `{ ids, as }`, where `as` is `self`, `examples` or `place`.
`src/data/places.ts` has the lists for entries that the model has no shape for.

Skin, hair and nails are drawn 1.6 to 1.9 mm nearer to the camera than they are (`front` in `materials.ts`, `uFront` in the
shader), so that a muscle or a vessel that lies just under the skin of the source model does not come through. During
a movement it is up to 16 mm, since the skin goes along with the bones and does not know how far a muscle swells.

Models, movements and data are asked for with `?v=` and a fingerprint of all of them (`src/stamp.ts`, worked out in
`vite.config.ts` at build time). A new version of the page therefore never works with old files from the browser cache or the
service worker.

## Tier switch

`new Engine(container, { quality, base })` with `quality` omitted means `'ultra'`. Models load from
`models/ultra/`, `models/` (high) or `models/lite/`. `engine.getQuality()` returns the tier.
`engine.onContextLost(cb): () => void` fires if the WebGL context is lost, `engine.onContextRestored(cb)` if it
comes back. The settings (`loadSettings` in `src/ui/ctx.ts`) are interface-owned: `autoQuality` is on until the
user picks a tier, and while it is on `quality` holds the tier chosen for the device by `autoTier()`.

## How the movements work

**Skeleton.** `skeleton.ts` turns `public/motion/skeleton.json` into bone matrices. The file is a tree of segments with
joint centres and axes that `pipeline/rig/frames.py` fits to the bones (spheres for hip and shoulder, hinges for elbow,
knee and fingers, the condyles for the jaw, the necks of the ribs for breathing). A pose is a list of joint angles.
Lifting the arm also moves clavicle and scapula through tables (scapulohumeral rhythm), bending the knee moves the
patella, bending the spine is shared out over the vertebrae. The left side is the mirror image of the right.

**Tracks.** `tracks.ts` lists 41 paths through poses, for example the knee from 0 to 135 degrees. A movement in
`motionTable.ts` is a stretch of such a path, with the muscles and their roles. Flexion and extension share a track.

**Muscles.** `pipeline/rig` turns every muscle, or group of muscles that share a belly, into a mesh of points and solves
for its shape step by step along each track (`solve.c`): fibres resist stretching along their course, the volume stays,
tendons keep their length and are laid through their sheaths, contact keeps the muscle off the bones and off the muscles
beneath it. `clear.c` then compares the real surfaces over the whole movement and lifts a muscle where a deeper one would
come out through it. The settings per muscle are in `muscles.py`. What the app gets is, for a few hundred nodes per
muscle, a small affine motion at 4 to 21 stored positions, relative to the bone the node lies on (`rigStore.ts`).

**Playback.** The first time a structure moves, a worker finds the four nodes that carry each of its vertices
(`soft.ts`, `bind.worker.ts`) and stores them as vertex attributes. For every frame the node motions are blended
between two stored positions, written into a float texture, and the vertex shader does the rest. Bones are moved
by their matrices.

**Everything else.** Vessels, nerves, ligaments, fasciae, skin, organs and small muscles are not simulated. `follow.mjs`
gives them their own nodes, each of which holds on to up to six bones or muscle nodes near it. Structures that touch share
nodes, so a vessel does not come apart where two of its parts meet.

**Files.** `public/motion` holds the skeleton, `rig.json` and `rig.bin` (nodes), one `.bin` per track, and `follow.json`
and `follow.bin`. All of them carry the stamp of the nodes they were made for, and files from two different bakes are refused.

**Tests.** `tests/motion.test.mjs` checks that left and right mirror each other, that every movement goes the way its name
says, that muscles have their own shape in the anatomical position and are nowhere torn, that the carried structures hold
on to something that exists, and that the table names only muscles of the catalogue.
