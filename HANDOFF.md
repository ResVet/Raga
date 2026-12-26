# Handoff: what is done and what is left

## Working now
- 3D atlas (three.js) from Z-Anatomy: 2,819 structures, 1,055 landmarks, 1,108 origin and insertion areas, layers, regions, explode, cut plane, x-ray, isolate, colour by action, photo, deep links, EN/ID, PWA offline.
- Three graphics tiers. Ultra is the full source geometry in `public/models/ultra/` with shadows, GTAO, bloom and depth of field, High is `public/models/`, Lite is `public/models/lite/`. All tiers have baked vertex AO. The app picks the tier for the device on first load (`src/ui/tier.ts`) until the user chooses one. If the WebGL context is lost and does not come back within 2.5 s, the app saves the next tier down and reloads.
- Cut plane: clicks, hover and landmark dots only see what the plane keeps, so a click on the cut surface selects the structure that is visible there.
- Landmark areas painted on the bone, coloured by kind (`src/engine/landmarks.ts`). The side panel list uses the same palette.
- Origin and insertion of every muscle that has one on a bone. "Origin and insertion" in the tag leaves the bones and turns the muscle into clear glass (`areas` in `App.tsx`, `faceOn` in the engine).
- Every one of the 1,844 entries lights up something on the model: the thing itself, examples of it, or the place where it lies (`showing()` in `src/data/db.ts`, lists in `src/data/places.ts`). The tag says which of the three it is.
- The eyes are made by `pipeline/eyes.mjs`, not taken from the source. They are their own small pack (`senses`), which is loaded with the muscles, the nerves, the skin or the organs.
- Movements (`src/engine/motion.ts`, `motionTable.ts`, `tracks.ts`, `skeleton.ts`): 71 movements per side at 17 joints plus walking and squatting, 194 muscle keys with clips. The bones form one tree of segments with joint centres and axes fitted to the model. The muscles were simulated beforehand along 41 tracks (`pipeline/rig`), and the app plays the stored shapes back through the vertex shader. What covers the prime movers is drawn as glass while a movement plays. Vessels, nerves, ligaments, fasciae, skin and organs hold on to the bones and muscles beside them. `docs/ENGINE_API.md` has the details.
- Interface: "stained glass" design in `docs/DESIGN.md` (depth gauge, body map, specimen tag, instrument tray, movement desk, a box of stained slides for the quiz). It has its own layouts for desktops, tablets, upright phones and phones held sideways.
- Quiz (`src/quiz/`, `src/ui/Quiz.tsx`, `src/ui/QuizStation.tsx`, `src/ui/quizStage.ts`): decks PA1 to PA8, a deck of movements and a deck of 76 clinical cases, 3,445 cards of 21 question types. Answers are typed in Latin and graded with word-level typo rules, or picked from four options. Spaced repetition with a "review due cards" session across decks, OSPE mode with a timer, results and progress pages. After the answer the model shows the right one (`src/quiz/onModel.ts`, `revealAnswer` in `quizStage.ts`). A session survives a reload and a trip to the atlas.
- Content: 1,844 entries in `content/*.json`, built into `public/data/content.json` by `python3 pipeline/build_content.py content`, and 76 cases in `content/cases/*.json`, built into `public/data/cases.json` by `python3 pipeline/build_cases.py`. All eight practicals are covered, including the upper limb ligaments, the heart and great vessels, pleura and mediastinum, the joints of the vertebral column and thorax, the thoracic wall muscles and the intercostal vessels and nerves.
- Tests: `npm test` runs the grader, the decks and options (every card of every deck), the cases, the saved session, the tier choice, the baked movements (direction of every movement, shapes at rest, nothing torn, roles and names) and the data files (every area and every structure on its own side, landmarks on their bones, a Latin name for everything). It needs only node and esbuild.
- Deploy: GitHub Actions runs the tests, builds `main` and publishes the `gh-pages` branch. Pages serves gh-pages / root. Models, movements and data carry a fingerprint in their address, so nobody has to clear a cache after an update.

## Checks done
- Muscle facts of both limbs (origin, insertion, action, nerve and roots) and all joint classifications were read through a second time. No errors found.
- New thorax, trunk and ligament entries were spot-checked against Moore and Gray's.
- Heart landmarks were measured on the ultra meshes and corrected (`pipeline/landmark_fixes.json`): Z-Anatomy had the right and left pulmonary surfaces swapped, the inferior border on the same point as the inferior interventricular sulcus, and no left border.
- Every movement was looked at from its own view and from the far side at four stages. The direction of each one is a test now, because the first version of the new rig had the ribs, the thumb, the trunk rotation and the vocal folds turning the wrong way and nobody could tell from a list of names.
- The quiz was played through in a browser on a desktop and a phone layout: typed answers, options, cases, OSPE, due cards, leaving for the atlas and coming back, reloading in the middle of a session, and losing the WebGL context during a station. A script also went through 40 stations of each deck with right and wrong answers and compared the verdicts.
- All 208 origins and insertions of the right side were drawn and compared with Gray's Anatomy and Moore.
- The skin was compared with and without everything below it from fifteen sides, to find what comes through.

## Still open
- 31 entries carry `"verify": true` because sources disagree or are thin (list them with `python3 -c "import json;print([e['key'] for e in json.load(open('public/data/content.json')) if e.get('verify')])"`). Each shows a notice in the app.
- A full line-by-line review of every entry and every clinical case by a second person would still be worth doing before telling students the data is final. `pipeline/extract_review.py` makes a compact table for that and `pipeline/apply_fixes.py` applies the fixes.
- Keys for the abdomen, pelvis and head that appear in `docs/keys/*.tsv` without content are outside Blok 4.

## Known limits of the engine
- The movements are recorded, not computed live: each of the 41 tracks is one path. Two joints cannot be posed freely against each other.
- The muscles were kept apart where they lie on one another, but a few square centimetres of a deep muscle can still show through the one above it at the end of a wide movement (the abdominal wall under pectoralis major, for example). `pipeline/rig/bake.sh` prints how much per track (`sol/*.chk`).
- Heart and lungs only go along with the ribs and the diaphragm in a breath. There is no heartbeat.
- While the camera moves only the baked AO is shown; the live AO and shadows come back when the view settles.
- The tier choice is a guess from what the browser reports (memory, cores, screen, GPU name). It has been tested in headless Chrome only.

## Rebuilding the models
`pipeline/build_models.sh` re-runs the optimizer and the AO bake for all tiers. The Blender export needs the `bpy` module and about 7 GB of RAM per pack, so run one pack per process (`RAGA_TIER=ultra` for the ultra tier). After that and `export_meta.py`, run `pipeline/finish.sh`: it holds the corrections and refinements in the order in which they build on one another, takes about three minutes on finished files, and can be repeated. If a pack of vessels, nerves, ligaments, organs or skin changed, `rig/geometry.mjs` and `rig/follow.mjs` tie it to the skeleton again (half a minute).

## Rebuilding the movements
`pipeline/rig/bake.sh` does all of it in about half an hour on two cores; `bake.sh kn-flex` redoes one track. Which muscles there are, where they are fixed and how stiff they are is in `muscles.py`, the paths are in `src/engine/tracks.ts`, the joint axes in `frames.py`. Tracks carry the stamp of the nodes they were baked with, and the app refuses to mix two bakes.

## Polish ideas
- Try the automatic tier on a few real phones and laptops and adjust `tierFor` in `src/ui/tier.ts` where it guesses wrong.
- A beating heart with its valves, which would need its own small rig.
- Histology slide quiz for the Blok 4 OSPE histologi.
- More clinical cases for the larynx and the vertebral column, which have few.
- A case could name the exact spot to look at (a landmark), so that the view after the answer closes in on it. Today the view is worked out from the sizes of the structures in `focus`.
