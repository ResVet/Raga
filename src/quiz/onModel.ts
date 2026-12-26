// Where the answer of a question is on the model, so that it can be shown as well as written down.
import type { DB } from '../data/db';
import type { PackId } from '../data/types';
import { clipsForKey, type MotionClip } from '../engine/motion';
import { meshesFor, type Question } from './decks';

/** What stands for the answer on the model, beside the structure that was asked about. */
export interface OnModel {
  /** Meshes to light up: the areas of an origin, a nerve, the bones a bone meets. */
  ids: string[];
  /** The movements of a muscle, for a question about its action. */
  clips: MotionClip[];
  packs: PackId[];
}

/** Finds the answer of a question on the model, or null when it is not a thing that can be shown (a type of joint, a root). */
export function answerOnModel(db: DB, q: Question): OnModel | null {
  const side = q.side === 'l' ? 'l' : 'r';
  // the ligaments of a joint are the joint on the model; everywhere else the answer is another structure
  const own = new Set(q.type === 'ligament' ? [] : q.ids);
  const named = (names: string[]) => {
    const ids = names.flatMap((n) => {
      const k = db.keyOf(n.replace(/\s*\(.*$/, ''));
      return k ? meshesFor(db, k, side) : [];
    });
    return [...new Set(ids)].filter((id) => !own.has(id));
  };
  let ids: string[] = [];
  let clips: MotionClip[] = [];
  if (q.type === 'origin' || q.type === 'insertion') {
    ids = db.attachmentsOf([q.key, ...q.ids.map((id) => db.byId.get(id)?.k ?? '')], side, q.type).map((a) => a.id);
  } else if (q.type === 'action') clips = clipsForKey(db, q.key, side).slice(0, 3);
  else if (q.type === 'nerve') {
    const f = db.content.get(q.key)?.facts?.nerve as { la?: string } | string | string[] | undefined;
    const list = Array.isArray(f) ? f : [typeof f === 'string' ? f : (f?.la ?? '')];
    ids = named(list.flatMap((x) => x.split(/\s+(?:et|vel)\s+/)));
  }
  if (['nerve', 'from', 'continues', 'drains'].includes(q.type)) {
    for (const a of q.answers) if (!ids.length) ids = named([a]);
  } else if (q.type === 'articulates' || q.type === 'ligament') ids = named(q.oneOf ?? []);
  if (!ids.length && !clips.length) return null;
  return { ids, clips, packs: clips.length ? clips[0].packs : [...new Set(ids.map((id) => db.byId.get(id)!.pack))] };
}
