// What the 3D view shows for a quiz station: before the answer, and once it is known.
import * as THREE from 'three';
import type { Engine, SObj, Tint } from '../engine/Engine';
import { LAYERS, layerOf, type LayerId } from '../engine/layers';
import { bonesOf, jointClips, type MotionClip } from '../engine/motion';
import type { DB } from '../data/db';
import { JOINT_SITES } from '../data/joints';
import type { Question } from '../quiz/decks';
import type { OnModel } from '../quiz/onModel';
import { bonesFor, jointRoom } from './engineExtras';
import { idsInRegion } from './regions';

const FRONT = new THREE.Vector3(0, 0.12, 1);

/** Clear the specimen so the slides lie on the bare micrograph. */
export function clearStage(engine: Engine) {
  engine.motion.stop(true);
  engine.batch(() => {
    for (const l of LAYERS) engine.setLayer(l.id, false);
    engine.setLayer('attachments', false);
    engine.setTint(new Map());
    engine.setLandmarks([]);
    engine.setIsolate(null);
    engine.setXray(false, null);
    engine.setClip(null);
    engine.setRegion(null);
  });
  engine.setPin(null);
}

/** Take the marks of the last station off the model while the next one loads, so its answer does not linger. */
export function clearMarks(engine: Engine) {
  engine.motion.stop(true);
  engine.setTint(new Map());
  engine.setXray(false, null);
  engine.setPin(null);
}

/** Question types that keep the target unmarked until the answer is in. */
const hidesTarget = (q: Question) => q.type === 'find' || q.type === 'lmBone' || q.type === 'lobe' || q.type === 'case';

function skeletonOf(engine: Engine, q: Question): string[] {
  return q.region ? idsInRegion(engine, q.region).filter((id) => engine.objects.get(id)?.layer === 'skeleton') : [];
}

/**
 * Pin the landmark of a question. `close` moves in on the pin, for naming the landmark itself. Otherwise the
 * whole bone or lobe stays in view with the pin on it, which is what an answer about that bone needs.
 * Returns true when, in the close view, another structure stands in front of the landmark.
 */
function pinLandmark(engine: Engine, q: Question, close: boolean): boolean {
  const l = q.landmark;
  if (!l) return false;
  const pnt = engine.worldPointOn(l.on, new THREE.Vector3(...l.p));
  const n = new THREE.Vector3(...l.n);
  const bone = engine.objects.get(l.on);
  const out = bone ? pnt.clone().sub(bone.center).normalize() : n.clone();
  const dir = n.clone().multiplyScalar(0.65).add(out.multiplyScalar(0.35)).normalize();
  // the pin is sized for the distance it is seen from
  const dist = close ? Math.max(0.15, (bone?.radius ?? 0.1) * 1.3) : (bone?.radius ?? 0.1) * 4.5;
  const scale = Math.min(close ? 1.4 : 3, Math.max(0.4, dist / 0.3));
  if (close || !bone) {
    engine.setPin(pnt, dir, '#ff5d8f', scale);
    return engine.covered(pnt, engine.framePoint(pnt, dir, dist), l.on);
  }
  const size = bone.box.getSize(new THREE.Vector3()).toArray();
  const long = size.indexOf(Math.max(...size));
  if (size[long] <= 1.8 * Math.max(...size.filter((_, i) => i !== long))) {
    engine.setPin(pnt, dir, '#ff5d8f', scale);
    engine.frameIds([l.on], { dir, pad: 1.4 });
    return false;
  }
  // a long bone is looked at from the side the landmark is on, never along its shaft
  const along = dir.getComponent(long);
  const view = dir.clone().setComponent(long, 0);
  // a joint surface at the end of the shaft faces along it: take the front (the top for a bone that
  // points forward) and tip the view toward that end
  if (view.length() < 0.25) view.set(0, long === 2 ? 1 : 0, long === 2 ? 0 : 1);
  view.normalize().setComponent(long, THREE.MathUtils.clamp(along, -0.35, 0.35));
  view.normalize();
  // a pin along the shaft would run off the picture at the end of the bone, so it is laid across
  const axis = new THREE.Vector3().setComponent(long, 1);
  const across = axis.clone().cross(view).normalize();
  if (across.dot(dir) < 0) across.negate();
  across.addScaledVector(axis, 0.4 * Math.sign(along)).normalize();
  engine.setPin(pnt, across, '#ff5d8f', scale);
  engine.frameIds([l.on], { dir: view, pad: 1.5 });
  return false;
}

/**
 * The side to look from. `dir` is kept unless the target is mostly hidden from there and turning around
 * the body shows clearly more of it (a carpal bone seen from the wrong side sits behind its neighbours).
 */
function clearestSide(engine: Engine, ids: string[], dir: THREE.Vector3, solid?: (id: string) => boolean, tilt = false): THREE.Vector3 {
  let best = dir;
  let share = engine.visibleShare(ids, dir, solid);
  if (share >= 0.6) return dir;
  const up = new THREE.Vector3(0, 1, 0);
  const turns: [number, number][] = [[60, 0], [-60, 0], [120, 0], [-120, 0], [180, 0]];
  // from above or below only when no other side shows it
  if (tilt) turns.push([0, 0.8], [180, 0.8], [0, -0.8], [180, -0.8]);
  for (const [deg, y] of turns) {
    const alt = dir.clone().applyAxisAngle(up, THREE.MathUtils.degToRad(deg));
    if (y) alt.setY(0).normalize().multiplyScalar(0.6).setY(y);
    const s = engine.visibleShare(ids, alt, solid);
    if (s > share + (y ? 0.25 : 0.12)) {
      best = alt;
      share = s;
      if (s >= 0.8) break;
    }
  }
  return best;
}

const clipOf = (db: DB, q: Question): MotionClip | undefined => jointClips(db, 'r').find((c) => c.id === q.clip);

/**
 * Set up a station that asks about a movement: it plays round and round, and nothing marks the muscles that
 * make it. The bones show the movement best; for the question about the muscles these are there as well.
 */
export async function stageMovement(engine: Engine, db: DB, q: Question, alive: () => boolean) {
  const clip = clipOf(db, q);
  if (!clip) return;
  await engine.motion.prepare(clip);
  if (!alive()) return;
  engine.setIsolate(movementIds(engine, clip, q, q.type === 'mover'));
  engine.motion.play(clip, { loop: true, speed: 1, quiet: true });
  const v = engine.motion.view(clip);
  if (v) engine.frameBox(v.box, { dir: v.dir, pad: 1.06 });
}

/** Draws some structures as glass and leaves all others as they are. */
function seeThrough(engine: Engine, glass: string[]) {
  const solid = new Set(engine.objects.keys());
  for (const id of glass) solid.delete(id);
  engine.setXray(glass.length > 0, solid, 0.3);
}

/** The bones of the body part, with all its muscles or only those that take part. */
function movementIds(engine: Engine, clip: MotionClip, q: Question, all: boolean): Set<string> {
  const part = q.region ? idsInRegion(engine, q.region) : [...engine.objects.keys()];
  const work = new Set([...clip.muscles, ...clip.assist, ...clip.stretch]);
  // the bones are never cut off at the edge of the region: a hand is not shown without its arm
  const ids = bonesOf(clip, [...engine.objects.values()].filter((o) => o.layer === 'skeleton').map((o) => o.rec.id));
  if (all) {
    // the pharynx would hide the small muscles of the larynx
    const wanted = (o?: SObj) => o?.layer === 'muscles' && (!clip.def.bones || o.rec.path.some((p) => /laryngeal/i.test(p)));
    ids.push(...part.filter((id) => wanted(engine.objects.get(id))));
  }
  if (!all && q.type === 'mover') ids.push(...work);
  return new Set(ids);
}

/** Set up the model for a station. Call once the packs of the question are loaded. */
export function stageQuestion(engine: Engine, q: Question) {
  const hidden = hidesTarget(q);
  engine.batch(() => {
    for (const l of LAYERS) engine.setLayer(l.id, q.layers.includes(l.id as LayerId));
    for (const l of LAYERS) engine.setLayerOpacity(l.id, 1);
    engine.setLayer('attachments', true);
    engine.setAttachments([]);
    engine.setColorMode('real');
    engine.setClip(null);
    engine.setLandmarks([]);
    engine.setHidden([]);
    engine.setRegion(null);
  });
  engine.setExplode(0, false);
  engine.setSide(q.type === 'find' ? 'both' : (q.side ?? 'both'));
  let iso: Set<string> | null = null;
  if (q.type === 'case') iso = new Set(skeletonOf(engine, q));
  else if (q.region) {
    iso = new Set(idsInRegion(engine, q.region));
    q.ids.forEach((id) => iso!.add(id));
    if (q.landmark) iso.add(q.landmark.on);
  }
  engine.setIsolate(iso);
  const tints = new Map<string, Tint>();
  if (!hidden && q.type !== 'landmark' && !q.clip) q.ids.forEach((id) => tints.set(id, 'target'));
  engine.setTint(tints);
  if (q.clip) {
    // stageMovement does the rest
    engine.setXray(false, null);
    engine.setPin(null);
    return;
  }
  if (q.ghost && !hidden) {
    const focus = new Set(q.ids);
    for (const o of engine.objects.values()) if (o.layer === 'skeleton') focus.add(o.rec.id);
    engine.setXray(true, focus);
  } else engine.setXray(false, null);
  engine.setPin(null);
  if (q.type === 'landmark') {
    // a joint surface faces the next bone; when that bone is in the way, all but the bone of the landmark is faded
    if (pinLandmark(engine, q, true) && q.landmark) engine.setXray(true, new Set([q.landmark.on]));
    return;
  }
  if (hidden) {
    engine.frameVisible({ dir: FRONT });
    return;
  }
  const site = JOINT_SITES[q.key];
  if (site) {
    const dir = new THREE.Vector3(...site.from);
    if (q.near) engine.frameBox(jointRoom(engine, q.near), { dir, pad: 1.7 });
    else engine.frameIds(q.ids, { dir, pad: 1.6 });
    return;
  }
  const box = new THREE.Box3();
  for (const id of q.ids) {
    const o = engine.objects.get(id);
    if (o) box.union(o.box);
  }
  if (box.isEmpty()) {
    engine.frameVisible({ dir: FRONT });
    return;
  }
  const c = box.getCenter(new THREE.Vector3());
  let ref = new THREE.Vector3(0, c.y, 0);
  if (q.region) {
    const rb = new THREE.Box3();
    for (const id of iso ?? []) {
      const o = engine.objects.get(id);
      if (o && o.layer === 'skeleton') rb.union(o.box);
    }
    if (!rb.isEmpty()) ref = rb.getCenter(new THREE.Vector3());
  }
  // look at the structure from the side it lies on, with a little of the front in view
  const d = c.clone().sub(ref);
  d.y *= 0.25;
  const dir = d.lengthSq() > 1e-5 ? d.normalize().multiplyScalar(0.8).add(new THREE.Vector3(0, 0.1, 0.35)).normalize() : FRONT;
  const pad = q.layers.some((l) => l === 'muscles' || l === 'arteries' || l === 'veins' || l === 'nerves') ? 1.5 : 1.9;
  // faded structures do not hide anything; with the X-ray on, only bone can be in the way
  const solid = q.ghost ? (id: string) => engine.objects.get(id)?.layer === 'skeleton' : undefined;
  const view = clearestSide(engine, q.ids, dir, solid);
  // a joint between its bones, the vomer or a bronchus in the lung cannot be seen from any side: the rest is faded
  if (engine.visibleShare(q.ids, view, solid, 60) < 0.35) engine.setXray(true, new Set(q.ids));
  engine.frameBox(box, { dir: view, pad });
}

/**
 * Where a case takes place and what must stay in sight there. Structures much smaller than the longest
 * one mark the spot: a nerve that runs the length of the arm, listed with two muscles of the thumb, is a
 * case about the thumb. The view then closes in on them and keeps some of the surroundings. When all
 * structures are of a size, everything is shown and the first one is kept in sight.
 */
function casePlace(engine: Engine, ids: string[], lead: number): { box: THREE.Box3; look: string[] } {
  const boxOf = (list: string[]) => {
    const b = new THREE.Box3();
    for (const id of list) {
      const o = engine.objects.get(id);
      if (o) b.union(o.box);
    }
    return b;
  };
  const spans = ids.map((id) => Math.max(...boxOf([id]).getSize(new THREE.Vector3()).toArray()));
  const longest = Math.max(...spans);
  const small = ids.filter((_, i) => spans[i] <= 0.3 * longest);
  const all = boxOf(ids).getBoundingSphere(new THREE.Sphere());
  if (!small.length) return { box: boxOf(ids), look: ids.slice(0, Math.max(1, lead)) };
  const spot = boxOf(small).getBoundingSphere(new THREE.Sphere());
  const r = Math.max(spot.radius, 0.45 * all.radius, Math.min(all.radius, 0.07));
  // a cube whose corners lie on the sphere of that radius, since the camera fits the corners
  const half = r / Math.sqrt(3);
  return { box: new THREE.Box3().setFromCenterAndSize(spot.center, new THREE.Vector3(2 * half, 2 * half, 2 * half)), look: small };
}

/** The side of the body part that a place lies on, with a little of the front in view. */
function sideOf(engine: Engine, q: Question, place: THREE.Box3): THREE.Vector3 {
  const frame = new THREE.Box3();
  for (const id of skeletonOf(engine, q)) {
    const o = engine.objects.get(id);
    if (o && o.root.visible) frame.union(o.box);
  }
  if (frame.isEmpty()) return FRONT.clone();
  const d = place.getCenter(new THREE.Vector3()).sub(frame.getCenter(new THREE.Vector3()));
  d.y *= 0.25;
  return d.lengthSq() > 1e-5 ? d.normalize().multiplyScalar(0.8).add(new THREE.Vector3(0, 0.1, 0.35)).normalize() : FRONT.clone();
}

/** Show the answer on the model: colour the target, mark a wrong pick, bring hidden targets into view. */
export function revealAnswer(engine: Engine, db: DB, q: Question, ok: boolean, pickedId: string | null) {
  const tints = new Map<string, Tint>();
  if (q.clip) {
    // the muscles light up in the colours of their roles, and those that have no part in it make way
    const clip = clipOf(db, q);
    if (!clip) return;
    engine.setIsolate(movementIds(engine, clip, { ...q, type: 'mover' }, false));
    engine.motion.setQuiet(false);
    const v = engine.motion.view(clip);
    if (v) {
      seeThrough(engine, v.fade);
      // the panel has grown and left less room
      engine.frameBox(v.box, { dir: v.dir, pad: 1.06 });
    }
    return;
  }
  if (q.type === 'case') {
    const ids = (q.reveal ?? []).filter((id) => engine.objects.has(id));
    if (!ids.length) return;
    engine.setIsolate(new Set([...skeletonOf(engine, q), ...ids]));
    ids.forEach((id) => tints.set(id, ok ? 'right' : 'target'));
    engine.setTint(tints);
    // fade the bones so that what lies behind them (the heart, a nerve under the clavicle) can be seen
    engine.setXray(true, new Set(ids));
    const { box, look } = casePlace(engine, ids, q.lead ?? ids.length);
    // a limb is turned to the side the place lies on; the chest keeps the view the student had
    const dir = q.side ? sideOf(engine, q, box) : engine.camera.position.clone().sub(engine.controls.target).normalize();
    const shown = new Set(ids);
    engine.frameBox(box, { dir: clearestSide(engine, look, dir, (id) => shown.has(id)), pad: 1.25 });
    return;
  }
  if (q.type !== 'landmark') q.ids.forEach((id) => tints.set(id, ok ? 'right' : 'target'));
  if (q.type === 'find' && !ok && pickedId) tints.set(pickedId, 'wrong');
  engine.setTint(tints);
  if (q.type === 'find' && !ok) {
    const focus = new Set(q.ids);
    for (const o of engine.objects.values()) if (o.layer === 'skeleton') focus.add(o.rec.id);
    engine.setXray(true, focus);
    engine.frameIds(q.ids, { pad: 1.8 });
  }
  if (q.type === 'lmBone' || q.type === 'lobe') {
    // a joint surface faces the next bone, which would stand in front of the answer: fade the rest
    const focus = new Set(q.ids);
    if (q.landmark) focus.add(q.landmark.on);
    engine.setXray(true, focus);
    pinLandmark(engine, q, false);
  }
}

/** Lights up the answer once its packs are there. The structure that was asked about stays pink, the answer is green. */
export async function showOnModel(engine: Engine, db: DB, q: Question, m: OnModel, clip: MotionClip | null, alive: () => boolean) {
  const skeleton = [...engine.objects.values()].filter((o) => o.layer === 'skeleton').map((o) => o.rec.id);
  if (clip) {
    await engine.motion.prepare(clip);
    if (!alive()) return;
    engine.batch(() => {
      engine.setTint(new Map());
      engine.setXray(false, null);
      engine.setIsolate(new Set([...bonesOf(clip, skeleton), ...clip.muscles, ...clip.assist, ...clip.stretch]));
    });
    engine.motion.play(clip, { loop: true, speed: 1 });
    const v = engine.motion.view(clip);
    if (v) {
      seeThrough(engine, v.fade);
      engine.frameBox(v.box, { dir: v.dir, pad: 1.06 });
    }
    return;
  }
  const ids = m.ids.filter((id) => engine.objects.has(id));
  if (!ids.length) return;
  const areas = q.type === 'origin' || q.type === 'insertion', bone = new Set(skeleton);
  // a muscle would lie over its own origin and over its nerve: it is only hinted at
  const hint = areas || q.type === 'nerve';
  // an origin outside the body part (the latissimus dorsi comes from the spine and the pelvis) needs all the bones
  const part = q.region ? skeletonOf(engine, q) : skeleton;
  const carriers = areas ? db.attachments.filter((a) => a.bone && ids.includes(a.id)).map((a) => a.bone!) : [];
  const near = carriers.every((b) => part.includes(b)) ? part : skeleton;
  const around = areas ? bonesFor(db, ids, near) : near;
  const focus = new Set([...ids, ...(hint ? [] : q.ids), ...(q.type === 'articulates' ? [] : around)]);
  engine.batch(() => {
    for (const id of ids) {
      const layer = layerOf(db.byId.get(id)!);
      if (layer !== 'attachments') engine.setLayer(layer, true);
    }
    if (areas) engine.setAttachments(ids);
    if (hint || q.region) engine.setIsolate(new Set([...around, ...q.ids, ...ids]));
    const tints = new Map<string, Tint>();
    if (!hint) q.ids.forEach((id) => tints.set(id, 'target'));
    if (!areas) ids.forEach((id) => tints.set(id, 'right'));
    engine.setTint(tints);
    engine.setXray(true, focus);
  });
  const boxOf = (list: string[]) => {
    const b = new THREE.Box3();
    for (const id of list) {
      const o = engine.objects.get(id);
      if (o) b.union(o.box);
    }
    return b;
  };
  const size = (b: THREE.Box3) => b.getBoundingSphere(new THREE.Sphere()).radius;
  const asked = boxOf(q.ids);
  let box = areas ? boxOf(ids) : boxOf([...q.ids, ...ids]);
  // a nerve that runs through the whole limb would push the muscle far away
  if (!areas && size(box) > 2.4 * size(asked)) box = asked;
  const least = 0.075 / Math.max(size(box), 0.01);
  const solid = (id: string) => (areas || q.type === 'nerve' ? bone.has(id) : focus.has(id));
  // a painted area is looked at face on, anything else from where the student is
  const view = (areas && engine.faceOn(ids, solid)) || clearestSide(engine, ids, engine.camera.position.clone().sub(engine.controls.target).normalize(), solid, true);
  // on the inner side of a cartilage, or under the transverse processes: the bones are faded too
  if (engine.visibleShare(ids, view, solid, 60) < 0.3) engine.setXray(true, new Set(ids));
  engine.frameBox(box, { dir: view, pad: Math.max(1.2, least) });
}
