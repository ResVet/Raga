// Decks, multiple-choice options, clinical cases, the stored session and the graphics tier, checked against the real data files.
import { readFileSync } from 'node:fs';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => void store.set(k, String(v)),
  removeItem: (k) => void store.delete(k),
};

const { CLASSES, DB, DECKS, JOINT_SITES, PLACES, answerOnModel, buildDeck, questionIndex, makeSession, choicesFor, grade, optionText, loadSession, saveSession, tierFor, lowerTier } = await import('../.cache/app.mjs');

const data = (f) => JSON.parse(readFileSync(new URL(`../public/data/${f}`, import.meta.url), 'utf8'));
const db = new DB('/');
db.ingest(data('catalog.json'), data('landmarks.json'), data('attachments.json'), data('content.json'), data('cases.json'));

let failed = 0;
let checks = 0;
const check = (ok, msg) => {
  checks++;
  if (!ok) {
    failed++;
    console.log('FAIL', msg);
  }
};

// ---------------------------------------------------------------- decks
const decks = new Map(DECKS.map((d) => [d.id, buildDeck(db, d, false)]));
for (const d of DECKS) {
  const qs = decks.get(d.id);
  check(qs.length > 0, `${d.code}: has questions`);
  check(new Set(qs.map((q) => q.id)).size === qs.length, `${d.code}: card ids are unique`);
  check(buildDeck(db, d, false) === qs, `${d.code}: the built deck is cached`);
  for (const q of qs) {
    const ok = q.answers.length > 0 && !!q.display && q.packs.length > 0 && q.layers.length > 0 && d.types.includes(q.type) && q.deck === d.id;
    if (!ok) check(false, `${d.code}: ${q.id} is incomplete`);
    if (q.type !== 'case' && !q.landmark && !q.ids.length) check(false, `${d.code}: ${q.id} has no mesh to show`);
  }
  console.log(`ok   ${d.code.padEnd(4)} ${String(qs.length).padStart(4)} questions`);
}
const has = (deck, id) => decks.get(deck).some((q) => q.id === id);
// unpaired bones belong to general osteology (they were once dropped because the right side was preferred)
for (const k of ['frontal-bone', 'mandible', 'sacrum', 'vertebra-t5', 'manubrium-of-sternum', 'humerus']) check(has('pa1', `name:${k}`), `PA1 asks ${k}`);
check(has('pa6', 'name:diaphragm') && has('pa6', 'name:trachea') && has('pa6', 'name:thyroid-cartilage'), 'PA6 holds the unpaired thoracic and laryngeal structures');
check(!decks.get('pa6').some((q) => /coccygeus|levator-ani|pubo/.test(q.key)), 'PA6 holds no muscles of the pelvic floor');
// a muscle whose heads are separate meshes is asked as one muscle, with its facts
for (const k of ['gastrocnemius-muscle', 'biceps-femoris-muscle']) check(has('pa5', `name:${k}`) && has('pa5', `origin:${k}`) && has('pa5', `nerve:${k}`), `PA5 asks ${k} as a whole`);
for (const k of ['flexor-carpi-ulnaris-muscle', 'pronator-teres-muscle', 'biceps-brachii-muscle']) check(has('pa4', `name:${k}`) && has('pa4', `action:${k}`), `PA4 asks ${k} as a whole`);
check(!has('pa5', 'name:lateral-head-of-gastrocnemius'), 'a muscle head is not asked apart from its muscle');
// the limb deck is built from the written vessel and nerve entries
check(has('pa8', 'name:median-nerve') && has('pa8', 'roots:median-nerve') && has('pa8', 'from:deep-brachial-artery') && has('pa8', 'drains:great-saphenous-vein'), 'PA8 asks names, roots, parent vessels and drainage');
check(decks.get('pa8').every((q) => db.content.get(q.key)?.domain === 'vn'), 'every PA8 card has a written entry');
check(questionIndex(db, false).size >= 2500, 'the index holds every card once');

// the movement deck: the clip exists, the movement is accepted in three languages and never taken for its opposite
const mv = new Map(decks.get('mv').map((q) => [q.id, q]));
check([...mv.values()].every((q) => /^[a-z]+-[a-z-]+-r$/.test(q.clip) && q.label && q.key === `motion:${q.clip}`), 'every movement card names its clip and joint');
const abd = mv.get('movement:shoulder-abduction');
check(['Abductio', 'abduksi', 'abduction', 'abductio humeri'].every((a) => grade(a, abd.answers).ok) && ['adductio', 'aduksi', 'adduction'].every((a) => !grade(a, abd.answers).ok), 'abduction is not taken for adduction');
check(grade('deltoideus', mv.get('mover:shoulder-abduction').answers).ok && grade('m. supraspinatus', mv.get('mover:shoulder-abduction').answers).ok && !grade('infraspinatus', mv.get('mover:shoulder-abduction').answers).ok, 'either prime mover of abduction counts');
check(grade('masseter', mv.get('mover:jaw-closing').answers).ok, 'a muscle is accepted for its parts');
check(!mv.has('movement:body-walking') && !mv.has('mover:body-squatting'), 'walking and squatting are not asked');

// ---------------------------------------------------------------- multiple choice
let withOptions = 0, typedOnly = 0;
for (const d of DECKS) {
  const qs = decks.get(d.id);
  for (const q of qs) {
    if (q.type === 'find') continue;
    const act = db.content.get(q.key)?.facts?.action;
    const opts = { exclude: [db.latin(q.key)], context: act ? `${act.en ?? ''} ${act.id ?? ''}` : '' };
    const a = choicesFor(q, qs, 'seed-a', opts);
    if (!a) {
      typedOnly++;
      continue;
    }
    withOptions++;
    const right = a.filter((c) => c.ok);
    if (right.length !== 1) check(false, `${q.id}: ${right.length} right options`);
    if (new Set(a.map((c) => c.text.toLowerCase())).size !== a.length) check(false, `${q.id}: an option appears twice`);
    if (a.length < 3 || a.length > 5) check(false, `${q.id}: ${a.length} options`);
    if (JSON.stringify(choicesFor(q, qs, 'seed-a', opts)) !== JSON.stringify(a)) check(false, `${q.id}: the same seed gave different options`);
    if (q.type === 'case') continue;
    if (!grade(right[0].text, q.answers).ok) check(false, `${q.id}: the right option "${right[0].text}" is not an accepted answer`);
    for (const c of a) if (!c.ok && grade(c.text, q.answers).ok) check(false, `${q.id}: the wrong option "${c.text}" would be accepted when typed`);
  }
}
check(withOptions > 2300, `most questions have options (${withOptions})`);
check(typedOnly < 30, `few questions fall back to typing (${typedOnly})`);
console.log(`ok   options for ${withOptions} questions, ${typedOnly} typed only`);

// ---------------------------------------------------------------- joints shown by their bones
for (const [key, site] of Object.entries(JOINT_SITES)) {
  if (!db.content.get(key)) check(false, `${key}: a joint without a text`);
  for (const b of site.bones) if (!db.byKey.has(b)) check(false, `${key}: no bone ${b}`);
  if (site.at && !site.bones.includes(db.byId.get(db.siteOf(key)?.on)?.k)) check(false, `${key}: the landmark is not on one of its bones`);
  if (db.idsForKey(key).length < site.bones.length) check(false, `${key}: the model has parts of its own for this joint`);
}
const named = [...db.content.values()].filter((c) => c.kind === 'joint' && c.facts?.surfaces);
const lost = named.filter((c) => !db.idsForKey(c.key).length && !db.partsOf(c.key).length).map((c) => c.key);
check(!lost.length, `every joint with joint surfaces can be shown on the model ${lost.join(' ')}`);

// ---------------------------------------------------------------- something to look at for every entry
for (const [key, place] of PLACES) {
  if (!db.content.has(key)) check(false, `places: no entry ${key}`);
  if (db.idsForKey(key).length) check(false, `places: the model has a shape for ${key}`);
  for (const k of place.keys) if (!db.idsForKey(k).length) check(false, `places: nothing in the model is called ${k}`);
}
for (const [key, re] of Object.entries(CLASSES)) if (!db.structures.some((s) => s.pack === 'skeleton' && re.test(s.k))) check(false, `places: no bone for ${key}`);
const blank = [...db.content.keys()].filter((k) => !db.lmByKey.has(k) && !db.showing(k).ids.length);
check(!blank.length, `every entry lights up something on the model ${blank.join(' ')}`);
check(db.showing('biceps-femoris-muscle').ids.length === 4 && db.showing('biceps-femoris-muscle').as === 'self', 'a muscle with two heads lights up as a whole');
check(db.showing('os-longum').as === 'examples' && db.showing('vocal-fold').as === 'place', 'examples and places are told apart');

// ---------------------------------------------------------------- answers shown on the model
// ends on tendons, on an aponeurosis or on the other side have no area on a bone
const NO_AREA = /^(lumbrical-muscles-of-(hand|foot)|oblique-arytenoid-muscle)$|^(palmaris-longus-muscle|quadratus-plantae-muscle|diaphragm):insertion$|^(opponens-digiti-minimi-muscle-of-foot|transverse-arytenoid-muscle):origin$/;
const shown = { origin: 0, insertion: 0, action: 0 };
for (const q of [...decks.values()].flat()) {
  if (!(q.type in shown)) continue;
  const m = answerOnModel(db, q);
  if (m) shown[q.type]++;
  if (m && q.type !== 'action') for (const id of m.ids) if (db.attachments.find((a) => a.id === id)?.kind !== q.type) check(false, `${q.id}: ${id} has the other role`);
  if (!m && q.type !== 'action' && !NO_AREA.test(q.key) && !NO_AREA.test(`${q.key}:${q.type}`)) check(false, `${q.id}: no painted area for the answer`);
}
check(shown.origin > 100 && shown.insertion > 100 && shown.action > 85, `origins, insertions and actions can be shown on the model (${Object.values(shown).join(', ')})`);

// ---------------------------------------------------------------- links between entries
let links = 0, dead = 0;
for (const c of db.content.values())
  for (const f of ['articulates', 'motor', 'ligaments', 'branches', 'blood']) for (const n of c.facts?.[f] ?? []) if (db.keyOf(n.replace(/\s*\(.*$/, ''))) links++;
for (const c of db.content.values())
  for (const f of ['parts', 'shapes', 'joint', 'muscle', 'part_of']) for (const k of [c.facts?.[f] ?? []].flat()) if (!db.search.some((s) => s.key === k)) { dead++; check(false, `${c.key}: ${f} leads to ${k}, which does not exist`); }
check(links > 1150, `names in the facts lead to their entries (${links})`);
check(db.keyOf('Nervus musculocutaneus') === 'musculocutaneous-nerve' && db.keyOf('Ossa parietalia') === 'parietal-bone', 'a name leads to its own entry');

// ---------------------------------------------------------------- clinical cases
const cases = decks.get('dx');
check(cases.length >= 70, `clinical cases (${cases.length})`);
for (const q of cases) {
  const c = q.case;
  const ok = c && c.options.length >= 3 && c.stem.en && c.stem.id && c.explain.en && c.explain.id;
  if (!ok) check(false, `${q.id}: incomplete case`);
  if (!q.reveal?.length) check(false, `${q.id}: nothing to show on the model`);
  if (!(q.lead >= 1 && q.lead <= q.reveal.length)) check(false, `${q.id}: the first focus structure has no mesh`);
  if (new Set(q.reveal).size !== q.reveal.length) check(false, `${q.id}: a mesh is listed twice`);
  if (!q.packs.includes('skeleton')) check(false, `${q.id}: the skeleton is not staged`);
  for (const lang of ['en', 'id']) {
    const texts = c.options.map((o) => optionText(o, lang));
    if (texts.some((x) => !x) || new Set(texts).size !== texts.length) check(false, `${q.id}: options in ${lang}`);
    // a stem must not give the answer away by naming it
    const answer = texts[0].toLowerCase();
    if (answer.length > 12 && c.stem[lang].toLowerCase().includes(answer)) check(false, `${q.id}: the stem contains the answer (${lang})`);
  }
}
console.log(`ok   ${cases.length} clinical cases`);

// ---------------------------------------------------------------- sessions
const exam = makeSession(decks.get('pa4'), { types: ['origin', 'nerve'], size: 20, mode: 'exam' });
check(exam.length === 20 && new Set(exam.map((q) => q.id)).size === 20 && exam.every((q) => q.type === 'origin' || q.type === 'nerve'), 'an exam is a sample of the chosen types without repeats');
const practice = makeSession(decks.get('pa2'), { types: ['name'], size: 10, mode: 'practice' });
check(practice.length === 10 && practice.every((q) => q.type === 'name'), 'a practice session keeps to the chosen types');

const now = Date.now();
const saved = { v: 1, deck: 'pa4', mode: 'exam', choice: true, ids: exam.map((q) => q.id), answers: [{ id: exam[0].id, ok: true, typo: false, input: 'x' }], seed: 's1', at: now };
saveSession(saved);
check(JSON.stringify(loadSession(now)) === JSON.stringify(saved), 'a stored session comes back unchanged');
check(loadSession(now + 4 * 86_400_000) === null, 'a session older than three days is dropped');
saveSession({ ...saved, answers: saved.ids.map((id) => ({ id, ok: true, typo: false, input: '' })) });
check(loadSession(now) === null, 'a finished session is not offered again');
store.set('raga.quiz.session.v1', '{"v":1,"ids":"nope"}');
check(loadSession(now) === null, 'a damaged session is ignored');
saveSession(null);
check(loadSession(now) === null, 'a cleared session is gone');

// ---------------------------------------------------------------- graphics tier
const hint = (o) => ({ gpu: '', memory: undefined, cores: 8, touch: false, shortSide: 900, ...o });
check(tierFor(hint({ gpu: 'google swiftshader' })) === 'lite', 'software rendering starts on Lite');
check(tierFor(hint({ touch: true, memory: 4, shortSide: 390 })) === 'lite', 'a phone with little memory starts on Lite');
check(tierFor(hint({ touch: true, memory: 8, shortSide: 412 })) === 'high', 'a strong phone starts on High');
check(tierFor(hint({ touch: true, cores: 6, shortSide: 390 })) === 'lite', 'a six-core phone starts on Lite');
check(tierFor(hint({ gpu: 'angle (nvidia geforce rtx 3060)', memory: 8, cores: 12 })) === 'ultra', 'a desktop with a dedicated GPU starts on Ultra');
check(tierFor(hint({ gpu: 'angle (apple, angle metal renderer: apple m2)', memory: 8 })) === 'ultra', 'Apple silicon starts on Ultra');
check(tierFor(hint({ gpu: 'angle (intel(r) uhd graphics 620)', memory: 8 })) === 'high', 'integrated graphics start on High');
check(tierFor(hint({ gpu: 'angle (intel(r) uhd graphics 620)', memory: 4, cores: 4 })) === 'high', 'a small laptop starts on High');
check(lowerTier('ultra') === 'high' && lowerTier('high') === 'lite' && lowerTier('lite') === null, 'tiers step down one at a time');

console.log(failed ? `${failed} of ${checks} checks failing` : `all ${checks} checks passing`);
process.exit(failed ? 1 : 0);
