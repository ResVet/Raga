# Raga

Raga is a free 3D anatomy atlas with Latin short-answer quizzes. You can turn the body around, peel it layer by layer, click any structure for its Latin name and the facts you get examined on, watch the muscles work while a joint moves, then test yourself the way an OSPE station does: a pin on a specimen and an empty line for the name.

**Open it:** https://resvet.github.io/Raga/

It runs in the browser on laptops, tablets and phones and can be installed to the home screen. What you have opened once keeps working offline. There is no account and no tracking. Quiz progress stays on your device.

![Raga showing the muscles of the head and trunk with the biceps brachii selected](docs/screenshot.jpg)

## What is inside

The model has 2,819 structures. Every bone is there with its landmarks placed on the surface (1,055 landmarks in all, including the borders and surfaces of the heart), along with the joints and their ligaments, capsules, discs and menisci, the muscles and tendons, 1,108 origin and insertion areas drawn on the bones, the heart with its valves and coronary vessels, arteries, veins, nerves, the airways and lungs, the eyes, lymphoid organs and the skin regions.

### Atlas

- The depth gauge on the left peels the body from skin down to bone. Drag the handle to peel everything above it, or switch a single layer on or off.
- The body map below it frames a region: upper limb, knee, thorax, heart, larynx and others.
- The tray at the bottom has explode, a sagittal, coronal or transverse cut, x-ray (the rest of the body turns to glass), isolate, one side only, preset views and a photo button. Isolate an eyeball and explode it to see its coats one behind the other.
- Clicking a bone paints its landmarks on the bone in colour. Orange marks processes, tubercles and heads, violet marks fossae and notches, yellow marks lines, crests, borders and grooves, cyan marks surfaces and articular facets, and green marks foramina and canals. The list in the side panel uses the same colours and shapes, so it still works for colour-blind readers, and hovering a name flies the camera to that spot.
- Clicking a muscle and choosing "Origin and insertion" leaves only the bones and turns the muscle into clear glass. The areas where it is attached are painted on the bones, red for the origin and blue for the insertion, and the camera moves to the side from which you see them best.
- Picking something that lies deep, such as a small ganglion or the retina, turns on the x-ray by itself, and it goes off again with the next choice.
- The address bar keeps the structure or movement you are looking at, so you can send someone the link to exactly that view.

Each structure has a card with the Latin name (Terminologia Anatomica), the English name, a short description in English and Bahasa Indonesia, and the exam facts that fit it: origin, insertion, action, innervation with spinal roots, blood supply, joint class and shape, articulating surfaces, ligaments, nerve course and lesion patterns.

### Motion

The Motion tab has 71 movements. They cover the scapula and shoulder, elbow, forearm, wrist, fingers and thumb, the hip, knee, ankle, subtalar joint and toes, the spine and neck, the jaw, breathing, the larynx, and two that use the whole body: walking and squatting. You pick a joint on a small figure and get its movements with their range. While one plays you can scrub, loop it, change the speed, swap sides and keep only the working muscles in view.

The shapes come from a simulation made beforehand, in which each muscle is a soft body: the fibres keep their course, the belly keeps its volume, the tendons keep their length and run through their pulleys, and the whole lies on the bones and on the muscles underneath without passing through them. The browser only plays the result back, so it also runs on a phone. Vessels, nerves, ligaments, fasciae and skin go along with what they lie on.

Muscles at work light up red and the ones that give way turn violet, and the list beside the model says who is prime mover, synergist and antagonist. What lies in front of the working muscles fades to glass, so that you can also watch the deep ones. A few things are worth looking at on purpose:

- Lifting the arm turns the shoulder blade too. The bar below the model shows how many degrees come from the scapula and how many from the humerus.
- Walking runs through its eight phases, with a chart of when each leg muscle is active.
- In opposition the thumb swings in front of the palm, turns, and meets the little finger.
- Opening the mouth turns the mandible and slides its head forwards at the same time.

194 muscles, heads and groups know their own movements. The card of a muscle lists them, and each one plays with a tap.

### Quiz

The quiz follows the Blok 4 anatomy practicals at FK Universitas Sriwijaya (PA1 to PA8): general osteology, the skeleton of the upper and lower limb, the muscles of both limbs, the thoracic wall with larynx and airways, the heart and lungs, and the vessels and nerves of the limbs. Two more decks hold movements, where the model moves and you name the movement or a muscle that makes it, and 76 clinical cases. There are about 3,400 questions in all. Question types:

- name the highlighted structure, or the landmark at the pin, in Latin
- find a named structure on the model
- origin, insertion, innervation and action of a muscle
- joint type, axes of movement and ligaments of a joint
- bone type, the bones a bone articulates with, and the bone a landmark belongs to
- spinal roots of a nerve, and what a nerve, artery or bronchus arises from
- where a vein drains and what a vessel continues as
- the lobe of a lung segment
- the movement a joint makes, or a prime mover of it, with the model playing it unmarked
- clinical cases with one best answer: nerve injuries, fractures, dislocations, pulses, the chest wall, the larynx and the heart

You can type the answer or pick it from options. Typed answers are graded as short Latin text. Prefixes such as "M.", "N.", "Os" or "Lig." are optional, the bone name after a landmark is optional ("tuberculum majus" and "tuberculum majus humeri" both count), and a small spelling slip is accepted with a note. Words that are easy to mix up in an exam, such as externus and internus, major and minor, or coracoideus and coronoideus, are never treated as typos. In multiple choice the wrong options come from the same deck, from the same muscle compartment or the same bone where possible, and an option that could also be argued as correct is left out.

A wrong answer shows the right one and points it out on the model: the bone, muscle or vessel lights up, the origin or insertion is painted on the bone, the joint surface you were asked about comes to the front. The description and the clinical note of the structure stand beside it. A case shows its explanation and the structures it is about. Cards you miss come back sooner (spaced repetition), and the deck page offers the cards from all decks that are due today. The OSPE simulation gives a fixed number of seconds per station and shows the results at the end. A session you leave, by closing the tab or by looking something up in the atlas, can be continued where you stopped.

## Graphics

Raga picks a tier when it first opens on a device: Lite or High on phones and tablets, High on most laptops, and Ultra on computers with a dedicated graphics card or Apple silicon. You can change it at any time from the tier switch at the top of the page or in Settings, and "Auto" hands the choice back.

| Tier | Models | Effects | Download for all layers |
|---|---|---|---|
| Ultra | full source resolution and rounder, about 11.8 million triangles | soft shadows, ambient occlusion, depth of field, bloom | about 93 MB |
| High | about 3.7 million triangles | ambient occlusion, bloom | about 29 MB |
| Lite | about 1.9 million triangles | none | about 19 MB |

On a phone each layer downloads only when you open it, so the skeleton alone is a few megabytes. On a computer the joints and muscles also load in the background once the skeleton is up. Every tier has ambient occlusion baked into the vertices. The surfaces have no image textures; a shader adds the close-up detail instead, with porous bone, fibre striation along each muscle, wet tendons and cartilage, and light that scatters a little under the surface of muscle and organs. While you turn the model the frame gets cheaper, and full quality fades back in about a fifth of a second after you stop. If the browser drops the 3D view, Raga waits a moment for it to come back. If it stays lost, Raga steps down one tier, reloads and says so, and a quiz session in progress is offered again after the reload.

## Accuracy

The descriptions and exam facts were written from standard references (Moore's Clinically Oriented Anatomy, Gray's Anatomy for Students, Netter, Sobotta for the Latin) and the FK Unsri practical module. There are 1,844 written entries, covering the topics of all eight practicals: the bones, landmarks, joints, ligaments, muscles, vessels and nerves of both limbs, the skull and vertebral column with their joints and discs, the thoracic wall with its joints, muscles and intercostal vessels and nerves, the larynx, airways and lungs, the pleura and mediastinum, the heart with its chambers, valves, coronary vessels, cardiac veins, pericardium and great vessels, and, outside the practicals, the parts of the eye. Every entry lights up what it is about on the model. Where the module uses a spelling or a convention that differs from Terminologia Anatomica (for example margo acutus and margo obtusus for the borders of the heart), the module's term is accepted as an answer and the card explains the difference.

A second pass checked the muscle facts (origin, insertion, action, innervation and roots), the joint classifications and the thorax entries against the references. The 31 entries where the sources disagree or are thin carry a notice in the app. The clinical cases were written from the same references and cover the classic correlations of the limbs and the thorax. If you find a mistake, or something that differs from what your lecturer teaches, follow your lecturer and open an issue here so it can be fixed for everyone.

## Bahasa Indonesia

Raga adalah atlas anatomi 3D dan kuis isian singkat berbahasa Latin yang gratis. Model bisa diputar, dikupas per lapisan, dan setiap struktur bisa diklik untuk melihat nama Latin, origo, insersio, aksi, persarafan, dan penanda tulangnya. Penanda tulang diberi warna sesuai jenisnya (prosesus, fossa, linea, permukaan sendi, foramen). Origo dan insersio setiap otot tergambar langsung di tulangnya, merah untuk origo dan biru untuk insersio. Tab Gerak berisi 71 gerakan, dari skapula, bahu, siku, tangan, panggul, lutut, dan kaki sampai tulang belakang, rahang, pernapasan, laring, berjalan, dan jongkok. Setiap otot disimulasikan lebih dulu sebagai jaringan lunak, jadi bentuknya tetap wajar saat memendek dan meregang. Otot yang bekerja menyala merah dan yang meregang berubah ungu. Tingkat grafis dipilih otomatis sesuai perangkat dan bisa diubah kapan saja. Materi kuis mengikuti praktikum anatomi Blok 4 FK Unsri (PA1 sampai PA8), ditambah kuis gerakan dan 76 kasus klinis. Jawaban bisa diketik atau dipilih dari pilihan ganda, dan kalau salah, struktur yang benar langsung ditunjukkan pada model. Ada simulasi OSPE dengan waktu per stase, dan sesi yang terputus bisa dilanjutkan. Antarmuka tersedia dalam bahasa Indonesia dan Inggris. Kalau menemukan kesalahan, buka issue di repositori ini.

## Running it locally

```bash
npm install
npm run dev      # development server
npm run build    # static site in dist/
npm test         # grader, decks, answer options, clinical cases, movements, data
npm run cases    # rebuild public/data/cases.json from content/cases
```

The site is plain static files. `BASE=/ npm run build` builds it for hosting at a domain root instead of `/Raga/`.

## How the data is made

Everything in `public/models` and `public/data` is generated from the Z-Anatomy Blender file by the scripts in `pipeline/`:

1. `export_pack.py` (run with the `bpy` Python module, Blender 5.2) evaluates each system and writes one glTF pack per system with world-space meshes and a canonical tissue material name. `RAGA_TIER=ultra` keeps the full subdivision and tube resolution.
2. `export_meta.py` reads the label leader lines to place every landmark on the bone surface (left-sided landmarks are mirrored and snapped to the left bone), maps the origin and insertion patches to their bones, and extracts the group tree and the encyclopedia texts.
3. `build_catalog.py` attaches TA2 Latin names and the French, Spanish, Portuguese and Italian names.
4. `optimize.mjs` welds, simplifies (meshoptimizer), quantizes and compresses each pack, once per tier. Ultra is not simplified.
5. `bake_ao.mjs` ray-casts ambient occlusion into every vertex. `build_models.sh` runs steps 4 and 5 for all tiers.
6. `finish.sh` runs the corrections and refinements in their order:
   - `fix_attachments.mjs`, `fix_landmarks.py` and `fix_names.py` put right what is wrong in the source: areas with origin and insertion exchanged, the surfaces of the heart swapped, names, and pairs that lie on each other's side.
   - `refine.mjs` rounds the bones along their own normals, closes seams between bone and cartilage, turns ligaments that were plain boxes into round cords, joins the pieces of vessels and lays the attachment areas on the new surface.
   - `paint_attachments.mjs` works out the attachment areas that the source lacks from where muscle and bone touch, with a table that says which bone the textbooks name.
   - `snap_foramina.mjs` moves the landmark of an opening into the middle of the opening.
   - `skin_seams.mjs` closes the hairlines between the regions of the skin, `open_ends.mjs` marks what has to be drawn from both sides, and `eyes.mjs` builds the eyeballs from their measurements.
7. `build_content.py` merges the hand-written entries in `content/` into `public/data/content.json`.
8. `build_cases.py` checks the clinical cases in `content/cases` and merges them into `public/data/cases.json`.
9. `rig/bake.sh` makes the movements. It fits joint centres and axes to the bones, turns every muscle into a mesh of points, simulates it along each movement in C, checks that deep muscles stay covered, and packs the shapes into `public/motion` (7.7 MB, loaded one movement at a time). On two cores this takes about half an hour.

The renderer is three.js with a deferred ambient occlusion pass, shadow maps, selective bloom and depth of field. A movement moves a few hundred points per muscle, and the vertex shader bends the surface along with them. `npm test` checks, among other things, that every movement goes the way its name says. `docs/ENGINE_API.md` describes the engine and `docs/DESIGN.md` the interface.

## Credits and licences

- 3D models: [Z-Anatomy](https://github.com/Z-Anatomy/The-blend) by Gauthier Kervyn, Marcin Zielinski and Lluís Vinent, CC BY-SA 4.0, based on [BodyParts3D](https://dbarchive.biosciencedbc.jp/en/bodyparts3d/download.html) by The Database Center for Life Science, CC BY-SA 2.1 JP. Its cranial nerves draw on *Cranial Nerves and Foramina* by the University of Dundee, CAHID, CC BY 4.0. Parts that Z-Anatomy took from non-commercial sources (inner ear, kidney) are not included. The meshes were changed for Raga as described above, and the eyeballs were made for it (`pipeline/eyes.mjs`).
- Latin and multilingual names: the Terminologia Anatomica 2 table shipped with Z-Anatomy.
- Movements: the walking cycle follows the joint angles in Winter, *Biomechanics and Motor Control of Human Movement*, and the muscle activity in Perry and Burnfield, *Gait Analysis*. The share of the shoulder blade in lifting the arm follows Ludewig and co-workers (2009).
- Encyclopedia texts: Wikipedia, CC BY-SA, as packaged by Z-Anatomy.
- Fonts: Schibsted Grotesk (The Schibsted Grotesk Project Authors) and Brygada 1918 (The Brygada 1918 Project Authors), both SIL Open Font License.
- Libraries: three.js, three-mesh-bvh, meshoptimizer, React (all MIT).

Raga's source code is under the [MIT licence](LICENSE). The models, movements, data and written content in `public/models`, `public/motion`, `public/data` and `content` are under [CC BY-SA 4.0](LICENSE-CONTENT.md), as the Z-Anatomy licence requires.

Made by Raffa Gamadan Rifandi ([ResVet](https://github.com/ResVet)), FK Universitas Sriwijaya, because education should be free.
