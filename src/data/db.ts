import { STAMP } from '../stamp';
import type { AttachmentRec, ClinicalCase, ContentEntry, Definition, GroupRec, LandmarkRec, StructureRec } from './types';
import { JOINT_SITES } from './joints';
import { CLASSES, PLACES } from './places';
import { editDistance, norm, slug } from './text';

/** What is lit up for an entry: the thing itself, examples of it, or, if the model has no shape for it, the place where it lies. */
export interface Showing {
  ids: string[];
  as: 'self' | 'examples' | 'place' | 'none';
}

export interface SearchItem {
  type: 'structure' | 'group' | 'landmark' | 'concept';
  key: string;
  ids: string[];
  la: string;
  en: string;
  alt: string[];
  kind: string;
  hay: { s: string; w: number }[];
}

const json = async <T,>(url: string): Promise<T> => {
  const r = await fetch(url + STAMP);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json() as Promise<T>;
};

// paired bones that the texts name in the plural
const PLURALS = [
  ['Ossa palatina', 'Os palatinum'], ['Ossa parietalia', 'Os parietale'], ['Ossa temporalia', 'Os temporale'], ['Ossa lacrimalia', 'Os lacrimale'],
  ['Ossa zygomatica', 'Os zygomaticum'], ['Ossa nasalia', 'Os nasale'], ['Conchae nasales inferiores', 'Concha nasalis inferior'], ['Maxillae', 'Maxilla'],
];

export class DB {
  base: string;
  structures: StructureRec[] = [];
  byId = new Map<string, StructureRec>();
  byKey = new Map<string, StructureRec[]>();
  groups = new Map<string, GroupRec>();
  groupByKey = new Map<string, string>(); // key -> group name
  groupMembers = new Map<string, string[]>(); // group name -> structure ids
  landmarks: LandmarkRec[] = [];
  lmByBone = new Map<string, LandmarkRec[]>();
  lmByKey = new Map<string, LandmarkRec[]>();
  attachments: AttachmentRec[] = [];
  attByMuscle = new Map<string, AttachmentRec[]>();
  attByBone = new Map<string, AttachmentRec[]>();
  content = new Map<string, ContentEntry>();
  cases: ClinicalCase[] = [];
  search: SearchItem[] = [];
  private defs: Record<string, Definition> | null = null;
  private i18n: Record<string, Record<string, string>> | null = null;
  private parents = new Map<string, string | null>();
  private parts: Map<string, StructureRec[]> | null = null;
  private names: Map<string, string> | null = null;

  constructor(base: string) {
    this.base = base;
  }

  async load() {
    // the atlas still works without the written content or the clinical cases, so neither may stop the start-up
    const [cat, lms, atts, content, cases] = await Promise.all([
      json<{ structures: StructureRec[]; groups: Record<string, GroupRec> }>(`${this.base}data/catalog.json`),
      json<LandmarkRec[]>(`${this.base}data/landmarks.json`),
      json<AttachmentRec[]>(`${this.base}data/attachments.json`),
      json<ContentEntry[]>(`${this.base}data/content.json`).catch(() => [] as ContentEntry[]),
      json<ClinicalCase[]>(`${this.base}data/cases.json`).catch(() => [] as ClinicalCase[]),
    ]);
    this.ingest(cat, lms, atts, content, cases);
  }

  /** Fill the tables from the parsed data files. The tests call this with files read from disk. */
  ingest(
    cat: { structures: StructureRec[]; groups: Record<string, GroupRec> },
    lms: LandmarkRec[],
    atts: AttachmentRec[],
    content: ContentEntry[],
    cases: ClinicalCase[] = [],
  ) {
    this.structures = cat.structures.map((s) => ({ ...s, en: fixParen(s.en) }));
    for (const s of this.structures) {
      this.byId.set(s.id, s);
      const arr = this.byKey.get(s.k) ?? [];
      arr.push(s);
      this.byKey.set(s.k, arr);
      for (const g of s.path) {
        const m = this.groupMembers.get(g) ?? [];
        m.push(s.id);
        this.groupMembers.set(g, m);
      }
    }
    for (const [name, g] of Object.entries(cat.groups)) {
      this.groups.set(name, g);
      this.groupByKey.set(g.k, name);
    }
    this.landmarks = lms.map((l) => ({ ...l, en: fixParen(l.en) }));
    for (const l of this.landmarks) {
      push(this.lmByBone, l.on, l);
      push(this.lmByKey, l.k, l);
    }
    this.attachments = atts;
    for (const a of atts) {
      for (const m of new Set([a.m, ...(a.with ?? [])])) push(this.attByMuscle, m, a);
      if (a.bone) push(this.attByBone, a.bone, a);
    }
    for (const c of content) this.content.set(c.key, c);
    this.cases = Array.isArray(cases) ? cases : [];
    this.buildSearch();
  }

  // ------------------------------------------------------------------ names
  /** Best Latin name for a concept key. */
  latin(key: string): string {
    const c = this.content.get(key);
    if (c?.la) return c.la;
    const s = this.byKey.get(key)?.[0];
    if (s?.la) return cleanLatin(s.la);
    const g = this.groupByKey.get(key);
    if (g && this.groups.get(g)?.la) return cleanLatin(this.groups.get(g)!.la!);
    const l = this.lmByKey.get(key)?.[0];
    if (l?.la) return cleanLatin(l.la);
    return s?.en ?? l?.en ?? g ?? key;
  }

  english(key: string): string {
    const c = this.content.get(key);
    if (c?.en) return c.en;
    return this.byKey.get(key)?.[0]?.en ?? this.lmByKey.get(key)?.[0]?.en ?? this.groupByKey.get(key) ?? key;
  }

  /** The "whole" concept a mesh belongs to: a muscle for a muscle head, a joint for a ligament. */
  parentConcept(s: StructureRec): string | null {
    const known = this.parents.get(s.id);
    if (known !== undefined) return known;
    let found: string | null = null;
    // the written entry of a muscle head names its muscle; the model hierarchy groups only some of them
    const whole = this.content.get(s.k)?.kind === 'muscle-part' ? this.content.get(s.k)!.facts?.muscle : undefined;
    if (typeof whole === 'string' && this.content.get(whole)?.kind === 'muscle') found = whole;
    for (let i = s.path.length - 1; !found && i >= Math.max(0, s.path.length - 2); i--) {
      const k = slug(s.path[i]);
      const c = this.content.get(k);
      if ((c && (c.kind === 'muscle' || c.kind === 'joint' || c.kind === 'bone' || c.kind === 'organ')) || (i === s.path.length - 1 && /muscle$|^Gastrocnemius|^Quadriceps|^Triceps|joint$/i.test(s.path[i]))) found = k;
    }
    this.parents.set(s.id, found);
    return found;
  }

  /** Meshes that are parts of a whole (the heads of a muscle, the ligaments of a joint). */
  partsOf(key: string): StructureRec[] {
    if (!this.parts) {
      const m = new Map<string, StructureRec[]>();
      for (const s of this.structures) {
        if (s.pack === 'attachments') continue;
        const p = this.parentConcept(s);
        if (p) push(m, p, s);
      }
      this.parts = m;
    }
    return this.parts.get(key) ?? [];
  }

  /** Name shown for a clicked mesh: the whole muscle for a muscle head, otherwise the mesh's own structure. */
  clickedName(s: StructureRec): string {
    const p = this.parentConcept(s);
    return this.latin(p && this.content.get(p)?.kind === 'muscle' ? p : s.k);
  }

  idsForKey(key: string): string[] {
    const direct = this.byKey.get(key);
    if (direct?.length) return direct.map((s) => s.id);
    const members = (this.groupMembers.get(this.groupByKey.get(key) ?? '') ?? []).filter((id) => this.byId.get(id)?.pack !== 'attachments');
    if (members.length) return members;
    return (JOINT_SITES[key]?.bones ?? []).flatMap((b) => this.byKey.get(b)?.map((s) => s.id) ?? []);
  }

  /** The meshes to light up when an entry is opened. Never empty for an entry of content.json; the tests see to that. */
  showing(key: string): Showing {
    const own = this.idsForKey(key);
    if (own.length) return { ids: own, as: 'self' };
    // a muscle that the model has as separate heads
    const parts = this.partsOf(key).map((s) => s.id);
    if (parts.length) return { ids: parts, as: 'self' };
    const kind = CLASSES[key];
    if (kind) return { ids: this.structures.filter((s) => s.pack === 'skeleton' && kind.test(s.k)).map((s) => s.id), as: 'self' };
    const all = (keys: string[]) => [...new Set(keys.flatMap((k) => (k === key ? [] : this.idsForKey(k))))];
    const place = PLACES.get(key);
    if (place) return { ids: all(place.keys), as: place.self ? 'self' : 'place' };
    const f = this.content.get(key)?.facts ?? {};
    const named = (v: unknown) => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []).map((n) => (this.content.has(n) || this.byKey.has(n) || this.groupByKey.has(n) ? n : this.keyOf(n))).filter((k): k is string => !!k);
    const examples = all(named(f.examples));
    if (examples.length) return { ids: examples, as: 'examples' };
    // the bone of a landmark, the joint of a ligament, the vessel or nerve that a branch leaves
    for (const v of [f.bone, f.joint, f.from, f.continues]) {
      const ids = all(named(v));
      if (ids.length) return { ids, as: 'place' };
    }
    const group = [...this.groups].find(([, g]) => g.la && norm(cleanLatin(g.la)) === norm(this.latin(key)));
    const ids = group ? all([group[1].k]) : [];
    return { ids, as: ids.length ? 'self' : 'none' };
  }

  /** For a small joint shown by its long bones: the landmark on the joint surface, on the side that is asked for. */
  siteOf(key: string, side: 'l' | 'r' = 'r'): LandmarkRec | undefined {
    const at = JOINT_SITES[key]?.at;
    return at ? this.lmByKey.get(at)?.find((l) => l.side === side) : undefined;
  }

  /** The painted areas of a muscle, given by all its keys (the whole and its heads). */
  attachmentsOf(keys: Iterable<string>, side: 'l' | 'r', kind?: AttachmentRec['kind']): AttachmentRec[] {
    const out = new Set<AttachmentRec>();
    for (const k of keys) for (const a of this.attByMuscle.get(k) ?? []) if (a.side === side && (!kind || a.kind === kind)) out.add(a);
    return [...out];
  }

  /** Whose area it is; a shared one names all its muscles. */
  attachmentName(a: AttachmentRec): string {
    const known = this.content.has(a.m) || this.byKey.has(a.m) || this.groupByKey.has(a.m);
    return known || !a.with ? this.latin(a.m) : [...new Set(a.with.map((m) => this.latin(m)))].join(', ');
  }

  /** The entry with exactly this Latin name, for links from one entry to another. */
  keyOf(name: string): string | undefined {
    if (!this.names) {
      const m = new Map<string, string>();
      const add = (s: string, key: string) => {
        const n = norm(s);
        if (n && !m.has(n)) m.set(n, key);
      };
      // the search lists structures first, then groups, landmarks and what is only written about
      for (const it of this.search) add(it.la, it.key);
      for (const it of this.search) for (const a of it.alt) add(a, it.key);
      for (const [many, one] of PLURALS) if (m.has(norm(one))) add(many, m.get(norm(one))!);
      this.names = m;
    }
    return this.names.get(norm(name).replace(/ contralateral(e|is)$/, ''));
  }

  /** Accepted Latin answers for a concept key (and its parent, when asked about a part). */
  answersFor(key: string, opts: { includeParent?: string | null; english?: boolean } = {}): string[] {
    const out = new Set<string>();
    const add = (k: string) => {
      const c = this.content.get(k);
      if (c) {
        out.add(c.la);
        c.alt?.forEach((a) => out.add(a));
        if (opts.english && c.en) out.add(c.en);
      }
      const s = this.byKey.get(k)?.[0];
      if (s?.la) out.add(cleanLatin(s.la));
      const l = this.lmByKey.get(k)?.[0];
      if (l?.la) out.add(cleanLatin(l.la));
      const g = this.groupByKey.get(k);
      if (g && this.groups.get(g)?.la) out.add(cleanLatin(this.groups.get(g)!.la!));
      if (opts.english) {
        if (s?.en) out.add(s.en);
        if (l?.en) out.add(l.en);
      }
    };
    add(key);
    if (opts.includeParent) add(opts.includeParent);
    return [...out].filter(Boolean);
  }

  // ------------------------------------------------------------------ lazy extras
  async definitions() {
    if (!this.defs) this.defs = await json<Record<string, Definition>>(`${this.base}data/definitions.json`).catch(() => ({}));
    return this.defs;
  }

  async otherLanguages() {
    if (!this.i18n) this.i18n = await json<Record<string, Record<string, string>>>(`${this.base}data/names-i18n.json`).catch(() => ({}));
    return this.i18n;
  }

  // ------------------------------------------------------------------ search
  private buildSearch() {
    const items: SearchItem[] = [];
    const seen = new Set<string>();
    const mk = (type: SearchItem['type'], key: string, ids: string[], kind: string) => {
      if (seen.has(type + ':' + key)) return;
      seen.add(type + ':' + key);
      const c = this.content.get(key);
      const la = this.latin(key);
      const en = this.english(key);
      const alt = c?.alt ?? [];
      const hay = [
        { s: norm(la), w: 3 },
        { s: norm(en), w: 2.2 },
        ...alt.map((a) => ({ s: norm(a), w: 2.6 })),
      ];
      const s0 = this.byKey.get(key)?.[0];
      if (s0?.la && norm(cleanLatin(s0.la)) !== hay[0].s) hay.push({ s: norm(cleanLatin(s0.la)), w: 2.8 });
      items.push({ type, key, ids, la, en, alt, kind: c?.kind ?? kind, hay });
    };
    for (const [k, list] of this.byKey) {
      const s = list[0];
      if (s.pack === 'attachments') continue;
      mk('structure', k, list.map((x) => x.id), s.pack);
    }
    for (const [name, g] of this.groups) {
      const members = (this.groupMembers.get(name) ?? []).filter((id) => this.byId.get(id)?.pack !== 'attachments');
      if (!members.length || members.length > 400) continue;
      if (this.byKey.has(g.k)) continue;
      mk('group', g.k, members, 'group');
    }
    for (const [k, list] of this.lmByKey) mk('landmark', k, [...new Set(list.map((l) => l.on))], 'landmark');
    // what is only written about, and joints that stand for the bones that meet there
    for (const [k, c] of this.content) if (!seen.has('group:' + k) && !this.byKey.has(k) && !this.lmByKey.has(k)) mk('concept', k, [], c.kind);
    this.search = items;
    // now that every name can be looked up
    for (const it of items) if (it.type === 'concept') it.ids = this.showing(it.key).ids;
  }

  find(query: string, limit = 24): SearchItem[] {
    const q = norm(query);
    if (!q) return [];
    const qt = q.split(' ');
    const scored: { it: SearchItem; sc: number }[] = [];
    for (const it of this.search) {
      let best = 0;
      for (const h of it.hay) {
        if (!h.s) continue;
        let sc = 0;
        if (h.s === q) sc = 100;
        else if (h.s.startsWith(q)) sc = 80;
        else {
          const ft = h.s.split(' ');
          const allPrefix = qt.every((t) => ft.some((f) => f.startsWith(t)));
          if (allPrefix) sc = 62;
          else if (h.s.includes(q)) sc = 45;
          else if (q.length >= 4) {
            const fuzzy = qt.every((t) => t.length < 4 ? ft.some((f) => f.startsWith(t)) : ft.some((f) => editDistance(f.slice(0, t.length), t, 1) <= 1));
            if (fuzzy) sc = 28;
          }
        }
        if (sc) best = Math.max(best, sc * h.w - h.s.length * 0.05);
      }
      if (best > 0) {
        if (it.type === 'structure' || it.type === 'group') best += 4;
        if (this.content.has(it.key)) best += 6;
        scored.push({ it, sc: best });
      }
    }
    scored.sort((a, b) => b.sc - a.sc);
    return scored.slice(0, limit).map((x) => x.it);
  }
}

function push<K, V>(m: Map<K, V[]>, k: K, v: V) {
  const a = m.get(k);
  if (a) a.push(v);
  else m.set(k, [v]);
}

function fixParen(n: string) {
  return n.split('(').length > n.split(')').length ? n + ')' : n;
}

/** Z-Anatomy/TA2 Latin sometimes carries parentheses for inconstant structures. */
export function cleanLatin(s: string) {
  return s.replace(/^\(|\)$/g, '').replace(/\s+/g, ' ').trim();
}
