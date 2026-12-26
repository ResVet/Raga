import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Engine, type Tint } from './engine/Engine';
import { DB, type SearchItem } from './data/db';
import { STRINGS, fmt } from './i18n';
import { Ctx, loadSettings, saveSettings, setNotice, takeNotice, TIER_EFFECTS, type AppCtx, type AtlasState, type Effects, type Selection, type Settings } from './ui/ctx';
import { COMPANION, LAYERS, REGIONS, layerOf, type LayerId, type RegionId } from './engine/layers';
import type { LandmarkRec, PackId, StructureRec } from './data/types';
import { JOINT_SITES } from './data/joints';
import { Header, tierName, type Mode } from './ui/Header';
import { lowerTier } from './ui/tier';
import { Search } from './ui/Search';
import { DepthGauge } from './ui/DepthGauge';
import { BodyMap } from './ui/BodyMap';
import { SpecimenTag, type Anchor } from './ui/SpecimenTag';
import { InstrumentTray, type ViewName } from './ui/InstrumentTray';
import { MotionBar, MotionPanel } from './ui/Motion';
import { Sheet, type SheetH } from './ui/Sheet';
import { Quiz } from './ui/Quiz';
import { AboutPage, ProgressPage } from './ui/Pages';
import { SettingsDialog } from './ui/Settings';
import { Mark } from './ui/icons';
import { regionBoxes, inRegion } from './ui/regions';
import { applyBackdrop, backdropCanvas, micrographSize } from './ui/micrograph';
import { applyEffects, bonesFor, jointRoom, onContextLost, setLandmarkAreas, supportsEffects, tierEffects } from './ui/engineExtras';
import { bonesOf, clipsForKey, jointClips as clipsOfJoints, type MotionClip } from './engine/motion';
import type { JointId } from './engine/motionTable';
import { COMPACT_QUERY, LOW_QUERY, useMedia } from './ui/hooks';

type EngineQuality = ConstructorParameters<typeof Engine>[1]['quality'];

const initialAtlas = (): AtlasState => ({
  layers: Object.fromEntries(LAYERS.map((l) => [l.id, l.id === 'skeleton'])) as Record<LayerId, boolean>,
  opacity: Object.fromEntries(LAYERS.map((l) => [l.id, 1])) as Record<LayerId, number>,
  region: null,
  explode: 0,
  clip: null,
  side: 'both',
  xray: false,
  colorMode: 'real',
});

const PACK_LAYERS: Partial<Record<PackId, LayerId[]>> = {
  skeleton: ['skeleton'], joints: ['joints'], muscles: ['muscles'], vessels: ['arteries', 'veins'], nerves: ['nerves'],
  viscera: ['respiratory', 'organs'], lymphoid: ['lymphoid'], skin: ['skin'],
};

/** The pack of a structure and that of the layer it is shown with (the eyes come with the organs). */
const packsOf = (rec: StructureRec): PackId[] => {
  const own = LAYERS.find((l) => l.id === layerOf(rec))?.pack;
  return own && own !== rec.pack ? [rec.pack, own] : [rec.pack];
};

// layout constants shared with styles.css
const GUTTER = 16;
const GAUGE_W = 176;
const TRAY_H = 70;
const HEADER_H = 12 + 52 + 8;
const BAR_H = 76;
const BAR_H_COMPACT = 110;
// held sideways: gutter, header, one line of tools at the foot, panel at the side
const LOW = { gutter: 12, header: 8 + 44 + 8, foot: 54, side: 300 };

function webglOK() {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

interface Toast {
  id: number;
  msg: string;
  action?: { label: string; run: () => void };
}

export default function App() {
  const base = import.meta.env.BASE_URL;
  const [settings, setSettingsState] = useState<Settings>(loadSettings);
  const t = STRINGS[settings.lang];
  const compact = useMedia(COMPACT_QUERY);
  const low = useMedia(LOW_QUERY);
  const holder = useRef<HTMLDivElement>(null);
  const probe = useRef<HTMLDivElement>(null);
  const [engine, setEngine] = useState<Engine | null>(null);
  const [db, setDb] = useState<DB | null>(null);
  const [boot, setBoot] = useState<{ p: number; err: string | null; done: boolean }>({ p: 0, err: null, done: false });
  const [bootGone, setBootGone] = useState(false);
  const [intro, setIntro] = useState(false);
  const [microUrl, setMicroUrl] = useState<string | null>(null);
  const [packProgress, setPackProgress] = useState<Partial<Record<PackId, number>>>({});
  const [mode, setModeState] = useState<Mode>('atlas');
  const modeRef = useRef<Mode>('atlas');
  modeRef.current = mode;
  const [atlas, setAtlas] = useState<AtlasState>(initialAtlas);
  const [sel, setSel] = useState<Selection>(null);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const pickPoint = useRef<{ id: string; p: THREE.Vector3 } | null>(null);
  const lmShown = useRef<{ list: LandmarkRec[]; hl: string | null }>({ list: [], hl: null });
  const [hidden, setHidden] = useState<string[]>([]);
  const [isolate, setIsolate] = useState<string[] | null>(null);
  const [undo, setUndo] = useState<{ hidden: string[]; isolate: string[] | null; region: RegionId | null }[]>([]);
  const [attachOn, setAttachOn] = useState(false);
  const [glass, setGlass] = useState<string[]>([]); // what lies over the muscles of the running movement
  const [sheet, setSheet] = useState<SheetH>('peek');
  const [regionsOpen, setRegionsOpen] = useState(false);
  const [hover, setHover] = useState<{ x: number; y: number; label: string; sub?: string } | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [quizFocus, setQuizFocus] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [fxDefaults, setFxDefaults] = useState<Effects>(TIER_EFFECTS[settings.quality]);
  const [fxSupported, setFxSupported] = useState(false);
  // motion
  const [motionSide, setMotionSide] = useState<'l' | 'r'>('r');
  const [loadedClip, setLoadedClip] = useState<MotionClip | null>(null);
  const [loadingClip, setLoadingClip] = useState<string | null>(null);
  const [motionJoint, setMotionJoint] = useState<JointId>('shoulder');
  const [onlyWorking, setOnlyWorking] = useState(true);
  const clipRun = useRef(0);
  /** movement named in the address the page was opened with */
  const [linkClip, setLinkClip] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('m'));
  /** group or landmark named there, with the bone the landmark is on */
  const [linkKey, setLinkKey] = useState(() => {
    const h = new URLSearchParams(window.location.hash.slice(1));
    return h.get('k') ? { key: h.get('k')!, on: h.get('on') } : null;
  });
  const player = engine?.motion ?? null;

  const setSettings = useCallback((p: Partial<Settings>) => {
    setSettingsState((s) => {
      const n = { ...s, ...p };
      saveSettings(n);
      return n;
    });
  }, []);
  useEffect(() => {
    document.documentElement.lang = settings.lang;
  }, [settings.lang]);

  const toastId = useRef(0);
  const toast = useCallback((msg: string, action?: Toast['action']) => {
    const id = ++toastId.current;
    setToasts((cur) => [...cur.filter((x) => x.msg !== msg).slice(-2), { id, msg, action }]);
    window.setTimeout(() => setToasts((cur) => cur.filter((x) => x.id !== id)), action ? 9000 : 4800);
  }, []);

  const setMode = useCallback((m: Mode) => {
    setModeState(m);
    setSearchOpen(false);
    setRegionsOpen(false);
  }, []);

  // ------------------------------------------------------------------ boot
  useEffect(() => {
    if (!holder.current) return;
    const size = micrographSize();
    const micro = backdropCanvas(size.w, size.h);
    try {
      setMicroUrl(micro.toDataURL('image/jpeg', 0.86));
    } catch {
      /* the plain colour stays behind the loader */
    }
    if (!webglOK()) {
      setBoot({ p: 0, err: STRINGS[loadSettings().lang].noWebgl, done: false });
      return;
    }
    const s0 = loadSettings();
    const e = new Engine(holder.current, { quality: s0.quality as unknown as EngineQuality, base });
    applyBackdrop(e, micro);
    const defaults = tierEffects(e, s0.quality, TIER_EFFECTS);
    setFxDefaults(defaults);
    setFxSupported(supportsEffects(e));
    applyEffects(e, { ...defaults, ...s0.effects });
    setEngine(e);
    // A lost WebGL context usually means the GPU ran out of memory. The browser sometimes hands it back
    // by itself (after a tab switch on a phone, say), so wait a moment. If it stays lost, step the
    // graphics tier down and reload; a quiz session in progress is kept and offered again afterwards.
    let lostTimer = 0;
    const offLost = onContextLost(e, () => {
      window.clearTimeout(lostTimer);
      lostTimer = window.setTimeout(() => {
        if (!e.contextLost) return;
        const s = loadSettings();
        const tt = STRINGS[s.lang];
        const lower = lowerTier(s.quality);
        if (lower) {
          saveSettings({ ...s, quality: lower, autoQuality: false, effects: {} });
          setNotice(`ctxLost:${lower}`);
          window.location.reload();
        } else toast(tt.ctxLost, { label: tt.reload, run: () => window.location.reload() });
      }, 2500);
    });
    const offBack = e.onContextRestored(() => {
      window.clearTimeout(lostTimer);
      toast(STRINGS[loadSettings().lang].ctxBack);
    });
    const d = new DB(base);
    d.load()
      .then(() => {
        setDb(d);
        // handle for debugging and automated visual tests
        (window as unknown as { __raga: unknown }).__raga = { engine: e, db: d };
      })
      .catch((err) => setBoot({ p: 0, err: String(err), done: false }));
    return () => {
      window.clearTimeout(lostTimer);
      offLost();
      offBack();
      e.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // effect switches follow the settings
  useEffect(() => {
    if (engine) applyEffects(engine, { ...fxDefaults, ...settings.effects });
  }, [engine, fxDefaults, settings.effects]);

  const ensurePacks = useCallback(
    async (packs: PackId[]) => {
      if (!engine || !db) return;
      const need = [...new Set([...packs, ...packs.flatMap((p) => COMPANION[p] ?? [])])].filter((p) => !engine.isLoaded(p));
      await Promise.all(
        need.map((p) =>
          engine
            .loadPack(p, db.byId, (f) => setPackProgress((cur) => ({ ...cur, [p]: f })))
            .then(() => {
              setPackProgress((cur) => ({ ...cur, [p]: 1 }));
              if (p === 'attachments') for (const a of db.attachments) if (a.bone) engine.registerAttachmentBone(a.id, a.bone);
            })
            .catch((e) => {
              if (packs.includes(p)) throw e; // the muscles are of use without the eyes
            }),
        ),
      );
    },
    [engine, db],
  );

  const ensureLayers = useCallback(async (layers: LayerId[]) => ensurePacks(layers.map((l) => LAYERS.find((x) => x.id === l)!.pack)), [ensurePacks]);

  useEffect(() => {
    if (!engine || !db) return;
    let alive = true;
    engine
      .loadPack('skeleton', db.byId, (f) => alive && setBoot((b) => ({ ...b, p: f })))
      .then(() => {
        if (!alive) return;
        setPackProgress((c) => ({ ...c, skeleton: 1 }));
        engine.batch(() => {
          engine.setLayer('skeleton', true);
          engine.setLayer('attachments', true);
        });
        engine.frameVisible({ dir: new THREE.Vector3(0.0, 0.08, 1), instant: true });
        setBoot({ p: 1, err: null, done: true });
        setIntro(true);
        window.setTimeout(() => setIntro(false), 1800);
        window.setTimeout(() => setBootGone(true), 1100);
        const notice = takeNotice();
        if (notice?.startsWith('ctxLost:')) {
          const s = loadSettings();
          toast(fmt(STRINGS[s.lang].ctxLostStep, { x: tierName(STRINGS[s.lang], s.quality) }));
        }
        // open a deep link if there is one
        const h = new URLSearchParams(window.location.hash.slice(1));
        const s = h.get('s');
        if (s && db.byId.has(s)) {
          const rec = db.byId.get(s)!;
          ensurePacks(packsOf(rec)).then(() => {
            const l = layerOf(rec);
            if (l !== 'attachments') setAtlas((a) => ({ ...a, layers: { ...a.layers, [l]: true } }));
            setSel({ type: 'structure', id: s });
            setSheet('half');
            window.setTimeout(() => engine.frameIds([s], { pad: 2, dir: engine.bestSide([s]) }), 60);
          });
        }
        // warm the most used packs while the user looks around (fine pointers only)
        const coarse = window.matchMedia?.('(pointer: coarse)').matches;
        if (loadSettings().quality !== 'lite' && !coarse) {
          const idle = (cb: () => void) => {
            const w = window as unknown as { requestIdleCallback?: (f: () => void, o: { timeout: number }) => void };
            if (w.requestIdleCallback) w.requestIdleCallback(cb, { timeout: 4000 });
            else window.setTimeout(cb, 1500);
          };
          idle(() => ensurePacks(['joints', 'attachments']).then(() => idle(() => ensurePacks(['muscles']))));
        }
      })
      .catch((err) => setBoot({ p: 0, err: String(err), done: false }));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, db]);

  // ------------------------------------------------------------------ selection helpers
  const siblingsOf = useCallback(
    (rec: StructureRec): string[] => {
      if (!db) return [rec.id];
      const parent = db.parentConcept(rec);
      if (!parent || db.content.get(parent)?.kind !== 'muscle') return [rec.id];
      return db.structures.filter((s) => s.pack !== 'attachments' && s.side === rec.side && db.parentConcept(s) === parent).map((s) => s.id);
    },
    [db],
  );

  const selIds = useMemo((): string[] => {
    if (!db || !sel) return [];
    if (sel.type === 'structure') {
      const rec = db.byId.get(sel.id);
      return rec ? siblingsOf(rec) : [];
    }
    if (sel.type === 'landmark') return [sel.lm.on];
    return sel.ids;
  }, [sel, db, siblingsOf]);

  const muscleKeyOf = useCallback(
    (rec: StructureRec) => {
      if (!db) return rec.k;
      const p = db.parentConcept(rec);
      return p && db.content.get(p)?.kind === 'muscle' ? p : rec.k;
    },
    [db],
  );

  // the point the specimen tag points at: the picked surface point, or the centre of the structure
  useEffect(() => {
    if (!engine || !sel) {
      setAnchor(null);
      return;
    }
    const make = (id: string, world: THREE.Vector3 | null): Anchor | null => {
      const o = engine.objects.get(id);
      if (!o) return null;
      o.root.updateMatrixWorld(true);
      const bent = engine.motion.isSoft(o);
      const w = world ?? (bent ? engine.motion.boxNow(o)!.getCenter(new THREE.Vector3()) : engine.worldPointOn(id, o.center));
      // a nerve or a rib does not pass through the middle of its own box: the line ends on the nearest spot of its surface
      const near = engine.motion.hold(id, w);
      // anything but a bone can bend, so the spot is remembered as a point of the surface as well
      return { id, local: near && (bent || !world) ? near.local : o.root.worldToLocal(w.clone()), surface: !!world, hold: o.rec.pack === 'skeleton' ? null : near };
    };
    const pp = pickPoint.current;
    pickPoint.current = null;
    if (sel.type === 'structure') setAnchor(make(sel.id, pp && pp.id === sel.id ? pp.p : null));
    else if (sel.type === 'landmark') setAnchor(make(sel.lm.on, engine.worldPointOn(sel.lm.on, new THREE.Vector3(...sel.lm.p))));
    else {
      const at = sel.ids.length ? db?.siteOf(sel.key) : undefined;
      if (at) setAnchor(make(at.on, engine.worldPointOn(at.on, new THREE.Vector3(...at.p))));
      else setAnchor(sel.ids[0] ? make(sel.ids[0], null) : null);
    }
  }, [sel, engine, db]);

  // clips the selected muscle or joint can play
  const selClips = useMemo((): MotionClip[] => {
    if (!db || !sel || sel.type === 'landmark') return [];
    // a muscle with several heads or a joint of several bones is picked as a whole
    const rec = db.byId.get(sel.type === 'structure' ? sel.id : sel.ids[0]);
    if (sel.type === 'concept') return clipsForKey(db, sel.key, rec?.side ?? 'r').slice(0, 4);
    if (!rec || (rec.pack !== 'muscles' && rec.pack !== 'joints')) return [];
    const key = rec.pack === 'muscles' ? muscleKeyOf(rec) : db.parentConcept(rec) ?? rec.k;
    let list = clipsForKey(db, key, rec.side ?? 'r');
    // the movement table lists some muscles under the key of each head only
    if (!list.length && key !== rec.k) list = clipsForKey(db, rec.k, rec.side ?? 'r');
    return list.slice(0, 4);
  }, [db, sel, muscleKeyOf]);

  const jointClips = useMemo(() => (db ? clipsOfJoints(db, motionSide) : []), [db, motionSide]);

  // while a movement plays: the bones and the muscles that take part in it, unless the whole body is wanted
  const working = useMemo(() => {
    if (!loadedClip || !onlyWorking || !db) return null;
    const ids = new Set([...loadedClip.muscles, ...loadedClip.assist, ...loadedClip.stretch]);
    for (const id of bonesOf(loadedClip, db.structures.filter((r) => r.pack === 'skeleton' || r.pack === 'joints').map((r) => r.id))) ids.add(id);
    return ids;
  }, [loadedClip, onlyWorking, db]);

  // ------------------------------------------------------------------ push atlas state into the engine
  const inAtlas = mode === 'atlas' || mode === 'motion';
  /** The painted origins and insertions to show: those of the selected muscle, or all on the selected bone. */
  const areas = useMemo(() => {
    if (!db || !attachOn) return [];
    if (sel?.type === 'structure') {
      const rec = db.byId.get(sel.id);
      if (rec?.pack === 'skeleton') return (db.attByBone.get(rec.id) ?? []).map((a) => a.id);
      if (rec?.pack !== 'muscles') return [];
      const keys = new Set([muscleKeyOf(rec), rec.k, ...siblingsOf(rec).map((id) => db.byId.get(id)!.k)]);
      return db.attachmentsOf(keys, rec.side ?? 'r').map((a) => a.id);
    }
    if (sel?.type === 'concept') {
      // a whole muscle picked through the search: all its heads
      const recs = sel.ids.map((id) => db.byId.get(id)!).filter((r) => r?.pack === 'muscles');
      if (recs.length) return db.attachmentsOf([sel.key, ...recs.map((r) => r.k)], recs[0].side ?? 'r').map((a) => a.id);
      return sel.ids.flatMap((id) => (db.byId.get(id)?.pack === 'skeleton' ? (db.attByBone.get(id) ?? []).map((a) => a.id) : []));
    }
    return [];
  }, [db, attachOn, sel, muscleKeyOf, siblingsOf]);

  useEffect(() => {
    if (!engine || !db || !boot.done || !inAtlas) return;
    engine.batch(() => {
      for (const l of LAYERS) {
        engine.setLayer(l.id, atlas.layers[l.id]);
        engine.setLayerOpacity(l.id, atlas.opacity[l.id]);
      }
      engine.setLayer('attachments', true);
      engine.setSide(atlas.side);
      engine.setColorMode(atlas.colorMode);
      engine.setClip(atlas.clip);
      engine.setHidden(hidden);
      // a muscle lies over its own origin and insertion: while these are shown it is only an outline on the bones
      const bare = areas.length > 0 && !loadedClip;
      const ground = bare ? [...areas, ...bonesFor(db, areas, [...engine.objects.values()].filter((o) => o.layer === 'skeleton').map((o) => o.rec.id))] : [];
      if (bare) engine.setLayer('skeleton', true);
      engine.setIsolate(bare ? new Set([...ground, ...selIds]) : (working ?? isolate));
      if (atlas.region && atlas.region !== 'body') {
        const def = REGIONS.find((r) => r.id === atlas.region)!;
        engine.setRegion(regionBoxes(engine, atlas.region), def.path ?? null);
      } else engine.setRegion(null);
      const tints = new Map<string, Tint>();
      if (sel?.type === 'structure') {
        for (const id of selIds) tints.set(id, id === sel.id ? 'select' : 'related');
      } else if (sel?.type === 'concept') {
        const tint: Tint = db.showing(sel.key).as === 'place' ? 'related' : 'select';
        for (const id of sel.ids) tints.set(id, tint);
      }
      if (bare) for (const id of selIds) if (db.byId.get(id)?.pack === 'muscles') tints.set(id, 'outline');
      engine.setTint(tints);
      // the muscles that work are seen through what lies over them
      const veil = !!loadedClip && onlyWorking && glass.length > 0 && !atlas.xray;
      const focus = new Set<string>(bare ? [...ground, ...selIds] : selIds);
      if (veil) {
        for (const id of engine.objects.keys()) focus.add(id);
        for (const id of glass) focus.delete(id);
      }
      engine.setXray((veil || atlas.xray) && focus.size > 0, focus, veil ? 0.3 : 0.1);
      let lms: LandmarkRec[] = [];
      let hl: string | null = null;
      if (sel?.type === 'structure' && db.byId.get(sel.id)?.pack === 'skeleton') lms = (db.lmByBone.get(sel.id) ?? []).filter((l) => !l.variant && l.k !== db.byId.get(sel.id)!.k);
      if (sel?.type === 'landmark') {
        lms = (db.lmByBone.get(sel.lm.on) ?? []).filter((l) => !l.variant);
        hl = sel.lm.k;
      }
      engine.setLandmarks(lms, hl);
      setLandmarkAreas(engine, lms, hl);
      lmShown.current = { list: lms, hl };
      engine.setAttachments(areas);
    });
    engine.setExplode(loadedClip ? 0 : atlas.explode);
  }, [engine, db, boot.done, inAtlas, atlas, hidden, isolate, working, sel, selIds, areas, loadedClip, onlyWorking, glass]);

  useEffect(() => {
    if (!attachOn) return;
    ensurePacks(['attachments']).catch(() => {
      setAttachOn(false);
      toast(t.layerFailed);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attachOn, ensurePacks]);

  // the engine centres the specimen in the area the glass leaves free
  const rightPanel = inAtlas && (!!sel || mode === 'motion' || (low && regionsOpen));
  useEffect(() => {
    // a quiz station measures its own panels and sets the insets itself (ui/QuizStation.tsx)
    if (!engine || mode === 'quiz') return;
    const apply = () => {
      const w = window.innerWidth, h = window.innerHeight;
      const safe = probe.current ? getComputedStyle(probe.current) : null;
      const safeB = parseFloat(safe?.paddingBottom ?? '') || 0, safeT = parseFloat(safe?.paddingTop ?? '') || 0;
      let left = 0, right = 0, bottom = 0;
      if (inAtlas && low) {
        left = LOW.gutter + 44;
        right = rightPanel ? LOW.gutter + LOW.side : 0;
        bottom = LOW.gutter + safeB + LOW.foot;
      } else if (inAtlas) {
        const bar = loadedClip ? (compact ? BAR_H_COMPACT : BAR_H) + 10 : 0;
        if (!compact) {
          left = GUTTER * 2 + GAUGE_W;
          right = rightPanel ? GUTTER * 2 + (w >= 1200 ? 372 : 336) : 0;
          bottom = GUTTER + TRAY_H + 8 + bar;
        } else {
          left = GUTTER + 44;
          const sheetH = rightPanel ? (sheet === 'peek' ? (sel ? 112 : 78) : Math.round(h * 0.5)) : 0;
          bottom = GUTTER + 64 + safeB + 8 + sheetH + bar;
        }
      }
      engine.setInsets(left, right, bottom, (low ? LOW.header : HEADER_H) + safeT);
    };
    apply();
    window.addEventListener('resize', apply);
    return () => window.removeEventListener('resize', apply);
  }, [engine, mode, inAtlas, rightPanel, sheet, compact, low, loadedClip, sel]);

  // keep the URL pointing at the selection and the movement, so that it can be shared
  useEffect(() => {
    if (!inAtlas || linkClip || linkKey || !boot.done) return;
    const at = !sel ? '' : sel.type === 'structure' ? `s=${sel.id}` : sel.type === 'landmark' ? `k=${sel.lm.k}&on=${sel.lm.on}` : `k=${sel.key}`;
    const parts = [at, loadedClip ? `m=${loadedClip.id}` : ''].filter(Boolean);
    const h = parts.length ? `#${parts.join('&')}` : '';
    if (window.location.hash !== h) history.replaceState(null, '', h || window.location.pathname + window.location.search);
  }, [sel, inAtlas, loadedClip, linkClip, linkKey, boot.done]);

  // ------------------------------------------------------------------ picking and hover
  useEffect(() => {
    if (!engine || !db) return;
    const active = () => modeRef.current === 'atlas' || modeRef.current === 'motion';
    const offPick = engine.onPick((hit) => {
      if (!active()) return;
      if (!hit) {
        setSel(null);
        return;
      }
      if (hit.landmark) {
        setSel({ type: 'landmark', lm: hit.landmark });
        return;
      }
      const rec = db.byId.get(hit.id);
      if (!rec) return;
      if (rec.pack === 'attachments') {
        const a = db.attachments.find((x) => x.id === rec.id);
        const of = a ? new Set([a.m, ...(a.with ?? [])]) : null;
        const own = of && db.structures.find((s) => s.pack === 'muscles' && s.side === a!.side && (of.has(s.k) || of.has(db.parentConcept(s) ?? '')));
        if (own) setSel({ type: 'structure', id: own.id });
        return;
      }
      pickPoint.current = { id: rec.id, p: hit.point.clone() };
      setSel({ type: 'structure', id: rec.id });
      setSheet('peek');
    });
    const offDbl = engine.onDoublePick((hit) => {
      if (!active()) return;
      const rec = db.byId.get(hit.id);
      if (rec) engine.frameIds(siblingsOf(rec), { pad: compact ? 1.25 : 1.6 });
    });
    const offHover = engine.onHover(({ id, x, y, landmark }) => {
      if (!active() || !id) {
        setHover(null);
        return;
      }
      if (landmark) {
        setHover({ x, y, label: db.latin(landmark.k), sub: landmark.en });
        return;
      }
      const rec = db.byId.get(id);
      if (!rec) return setHover(null);
      if (rec.pack === 'attachments') {
        const a = db.attachments.find((z) => z.id === id);
        if (a) setHover({ x, y, label: db.attachmentName(a), sub: a.kind === 'origin' ? t.originLegend : t.insertionLegend });
        return;
      }
      const mk = muscleKeyOf(rec);
      setHover({ x, y, label: db.latin(mk), sub: mk !== rec.k ? db.latin(rec.k) : rec.en });
    });
    return () => {
      offPick();
      offDbl();
      offHover();
    };
  }, [engine, db, t, muscleKeyOf, siblingsOf, compact]);

  // ------------------------------------------------------------------ actions
  const pushUndo = () => setUndo((u) => [...u.slice(-30), { hidden, isolate, region: atlas.region }]);

  const setLayers = async (patch: Partial<Record<LayerId, boolean>>) => {
    setAtlas((a) => ({ ...a, layers: { ...a.layers, ...patch } }));
    const on = (Object.keys(patch) as LayerId[]).filter((l) => patch[l]);
    if (!on.length) return;
    try {
      await ensureLayers(on);
    } catch {
      toast(t.layerFailed);
      setAtlas((a) => ({ ...a, layers: { ...a.layers, ...Object.fromEntries(on.map((l) => [l, false])) } }));
    }
  };

  const showLayerFor = async (rec: StructureRec) => {
    const layer = layerOf(rec);
    if (layer === 'attachments') return;
    await ensurePacks(packsOf(rec));
    setAtlas((a) => (a.layers[layer] ? a : { ...a, layers: { ...a.layers, [layer]: true } }));
  };

  const revealIds = (ids: string[]) => {
    if (isolate && ids.some((id) => !isolate.includes(id))) setIsolate(null);
    if (hidden.some((h) => ids.includes(h))) setHidden(hidden.filter((h) => !ids.includes(h)));
    if (atlas.region && engine && ids.some((id) => engine.objects.get(id) && !inRegion(engine, id, atlas.region!))) setAtlas((a) => ({ ...a, region: null }));
  };

  // a bone that is shown alone because others hide the landmark that was asked for; it ends with that landmark
  const alone = useRef<string | null>(null);
  useEffect(() => {
    if (!alone.current || (sel?.type === 'landmark' && sel.lm.on === alone.current) || (sel?.type === 'structure' && sel.id === alone.current)) return;
    const id = alone.current;
    alone.current = null;
    setIsolate((v) => (v?.length === 1 && v[0] === id ? null : v));
  }, [sel]);

  // an X-ray view that came on by itself ends with the structure it was for
  const through = useRef(false);
  useEffect(() => {
    if (!through.current) return;
    through.current = false;
    setAtlas((a) => ({ ...a, xray: false }));
  }, [sel]);

  /** Goes on once some of the structures are on the stage; a layer that was just switched on takes a moment. */
  const whenShown = (ids: string[], then: () => void) => {
    let tries = 0;
    const look = () => {
      if (++tries > 80 || ids.some((id) => engine?.objects.get(id)?.root.visible)) then();
      else window.setTimeout(look, 30);
    };
    window.setTimeout(look, 60);
  };

  // origins and insertions were asked for: the camera turns to the side on which they are seen best
  const toAreas = useRef(false);
  useEffect(() => {
    if (!engine || !areas.length || !toAreas.current) return;
    toAreas.current = false;
    if (sel?.type === 'structure' && db?.byId.get(sel.id)?.pack === 'skeleton') return;
    whenShown(areas, () => {
      const box = new THREE.Box3();
      for (const id of [...areas, ...selIds]) {
        const o = engine.objects.get(id);
        if (o) box.union(o.box);
      }
      const dir = engine.faceOn(areas, (id) => engine.objects.get(id)?.layer === 'skeleton');
      if (!box.isEmpty()) engine.frameBox(box, { dir: dir ?? undefined, pad: compact ? 1.12 : 1.25 });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [areas]);

  /** Flies to a landmark. Where other bones stand in the way its own bone is shown alone. */
  const goLandmark = (lm: LandmarkRec, dist: number, outwards = false) => {
    if (!engine) return;
    const p = engine.worldPointOn(lm.on, new THREE.Vector3(...lm.p));
    const n = new THREE.Vector3(...lm.n), o = engine.objects.get(lm.on);
    if (outwards && o) n.multiplyScalar(0.6).add(p.clone().sub(o.center).normalize().multiplyScalar(0.4));
    if (engine.covered(p, engine.framePoint(p, n, dist), lm.on) && !isolate) {
      alone.current = lm.on;
      setIsolate([lm.on]);
    }
  };

  /** Frames structures from their clearest side; a small joint of long bones is looked at from close by. */
  const flyToIds = (ids: string[], pad: number, key?: string) => {
    if (!engine) return;
    const site = key ? JOINT_SITES[key] : undefined, at = site && db?.siteOf(key!);
    const dir = site ? new THREE.Vector3(...site.from) : engine.bestSide(ids);
    // a deep nerve or vessel under the muscles: what lies over it is faded until something else is chosen
    const view = dir ?? engine.camera.position.clone().sub(engine.controls.target);
    if (!loadedClip && !isolate && ids.some((id) => engine.objects.get(id)?.root.visible) && engine.visibleShare(ids, view) < 0.2)
      setAtlas((a) => {
        if (a.xray) return a;
        through.current = true;
        return { ...a, xray: true };
      });
    if (at) return engine.frameBox(jointRoom(engine, at), { pad, dir });
    // a short piece of a vessel or nerve means little without what is around it
    const o = ids.length === 1 ? engine.objects.get(ids[0]) : undefined;
    const least = o && (o.layer === 'arteries' || o.layer === 'veins' || o.layer === 'nerves') ? 0.055 / Math.max(o.radius, 0.004) : 0;
    engine.frameIds(ids, { pad: Math.max(pad, least), dir });
  };

  const pickSearch = async (it: SearchItem) => {
    if (!engine || !db) return;
    if (modeRef.current !== 'atlas' && modeRef.current !== 'motion') setMode('atlas');
    if (it.type === 'landmark') {
      const list = db.lmByKey.get(it.key) ?? [];
      const lm = list.find((l) => l.side === 'r') ?? list[0];
      if (!lm) return;
      const bone = db.byId.get(lm.on);
      if (bone) await showLayerFor(bone);
      revealIds([lm.on]);
      setSel({ type: 'landmark', lm });
      setSheet('half');
      window.setTimeout(() => goLandmark(lm, Math.max(0.2, (engine.objects.get(lm.on)?.radius ?? 0.1) * 1.5), true), 60);
      return;
    }
    if (!it.ids.length) {
      setSel({ type: 'concept', key: it.key, ids: [] });
      setSheet('half');
      return;
    }
    const recs = it.ids.map((id) => db.byId.get(id)!).filter(Boolean);
    // one side of what is paired; the skull or the mediastinum stays whole
    const right = recs.filter((r) => r.side === 'r');
    const chosen = right.length && recs.every((r) => r.side) ? right : recs;
    for (const r of chosen.slice(0, 1)) await showLayerFor(r);
    await ensurePacks([...new Set(chosen.map((r) => r.pack))]);
    const layers = new Set(chosen.map((r) => layerOf(r)).filter((l) => l !== 'attachments') as LayerId[]);
    setAtlas((a) => ({ ...a, layers: { ...a.layers, ...Object.fromEntries([...layers].map((l) => [l, true])) } }));
    const ids = chosen.map((r) => r.id);
    revealIds(ids);
    if (it.type === 'structure' && ids.length === 1) setSel({ type: 'structure', id: ids[0] });
    else setSel({ type: 'concept', key: it.key, ids });
    setSheet('half');
    whenShown(ids, () => flyToIds(ids, compact ? 1.25 : 1.7, it.key));
  };

  const onKey = (key: string) => {
    if (!db) return;
    if (key.startsWith('motion:')) {
      // a movement from the quiz
      const clip = clipsOfJoints(db, 'r').find((c) => c.id === key.slice(7));
      setSel(null);
      setMode('motion');
      setMotionSide('r');
      if (clip) void playClip(clip);
      return;
    }
    const it = db.search.find((s) => s.key === key && s.type !== 'landmark') ?? db.search.find((s) => s.key === key);
    if (it) pickSearch(it);
    else setSel({ type: 'concept', key, ids: [] });
  };

  /** Opens one mesh: its layer is shown and the camera goes there. */
  const openStructure = (id: string) => {
    const rec = db?.byId.get(id);
    if (!rec) return;
    if (modeRef.current !== 'atlas' && modeRef.current !== 'motion') setMode('atlas');
    revealIds([id]);
    void showLayerFor(rec)
      .then(() => {
        setSel({ type: 'structure', id });
        setSheet('half');
        whenShown([id], () => flyToIds([id], compact ? 1.25 : 1.7));
      })
      .catch(() => toast(t.layerFailed));
  };

  // an address that is typed or followed while the page is open
  const openHash = useRef(() => {});
  openHash.current = () => {
    const h = new URLSearchParams(window.location.hash.slice(1));
    const s = h.get('s'), k = h.get('k'), m = h.get('m');
    if (s) openStructure(s);
    else if (k) setLinkKey({ key: k, on: h.get('on') });
    if (m) setLinkClip(m);
  };
  useEffect(() => {
    const on = () => openHash.current();
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  // the entries a reader came from while following links in the tag; picking something elsewhere starts anew
  const [trail, setTrail] = useState<NonNullable<Selection>[]>([]);
  const linked = useRef(false);
  useEffect(() => {
    if (!linked.current) setTrail((v) => (v.length ? [] : v));
    linked.current = false;
  }, [sel]);
  const follow = (go: () => void) => {
    if (!sel) return go();
    linked.current = true;
    setTrail((v) => [...v.slice(-30), sel]);
    go();
  };
  const goBack = () => {
    const last = trail[trail.length - 1];
    if (!last || !db) return;
    linked.current = true;
    setTrail(trail.slice(0, -1));
    if (last.type === 'landmark') onLandmark(last.lm.k, last.lm.on);
    else if (last.type === 'concept') onKey(last.key);
    else openStructure(last.id);
  };
  const cameFrom = (s: NonNullable<Selection> | undefined) =>
    !s || !db ? null : s.type === 'landmark' ? db.latin(s.lm.k) : s.type === 'concept' ? db.latin(s.key) : db.latin(db.byId.get(s.id)?.k ?? s.id);

  const onLandmark = (key: string, boneId: string) => {
    if (!db || !engine) return;
    const lm = (db.lmByKey.get(key) ?? []).find((l) => l.on === boneId) ?? db.lmByKey.get(key)?.[0];
    if (!lm) return onKey(key);
    setSel({ type: 'landmark', lm });
    goLandmark(lm, 0.18);
  };

  // hovering a landmark in the tag lights up its area; after a short pause the camera flies to it
  const onLandmarkHover = (lm: LandmarkRec | null, fly: boolean) => {
    if (!engine) return;
    const { list, hl } = lmShown.current;
    const key = lm?.k ?? hl;
    engine.highlightLandmark(key);
    setLandmarkAreas(engine, list, key);
    if (lm && fly) goLandmark(lm, 0.2);
  };

  const onRegion = async (r: RegionId) => {
    if (!engine) return;
    const def = REGIONS.find((x) => x.id === r)!;
    setRegionsOpen(false);
    try {
      await ensureLayers(def.layers);
    } catch {
      toast(t.layerFailed);
      return;
    }
    pushUndo();
    setIsolate(null);
    setHidden([]);
    setAtlas((a) => ({ ...a, region: r === 'body' ? null : r, layers: { ...a.layers, ...Object.fromEntries(def.layers.map((l) => [l, true])) } }));
    window.setTimeout(() => {
      engine.frameVisible({ dir: def.side === 'r' ? new THREE.Vector3(-0.45, 0.12, 1) : new THREE.Vector3(0, 0.1, 1) });
    }, 60);
  };

  const focusSel = () => {
    if (!engine || !sel) return;
    if (sel.type === 'landmark') {
      const p = engine.worldPointOn(sel.lm.on, new THREE.Vector3(...sel.lm.p));
      engine.framePoint(p, new THREE.Vector3(...sel.lm.n), 0.16);
    } else flyToIds(selIds, compact ? 1.25 : 1.6, sel.type === 'concept' ? sel.key : undefined);
  };

  const isolateSel = () => {
    if (!selIds.length) return;
    pushUndo();
    setIsolate(selIds);
    window.setTimeout(() => engine?.frameIds(selIds, { pad: compact ? 1.2 : 1.5 }), 30);
  };

  const toggleIsolate = () => {
    if (isolate) {
      pushUndo();
      setIsolate(null);
    } else isolateSel();
  };

  const hideSel = () => {
    if (!selIds.length) return;
    pushUndo();
    setHidden([...new Set([...hidden, ...selIds])]);
    setSel(null);
  };

  const showAll = () => {
    pushUndo();
    setHidden([]);
    setIsolate(null);
    setAtlas((a) => ({ ...a, region: null, explode: 0, clip: null }));
  };

  const doUndo = () => {
    const last = undo[undo.length - 1];
    if (!last) return;
    setUndo(undo.slice(0, -1));
    setHidden(last.hidden);
    setIsolate(last.isolate);
    setAtlas((a) => ({ ...a, region: last.region }));
  };

  const resetView = () => engine?.frameVisible({ dir: new THREE.Vector3(0, 0.08, 1) });
  const view = (v: ViewName) => engine?.view(v);

  const shot = () => {
    if (!engine) return;
    const url = engine.screenshot();
    const a = document.createElement('a');
    a.href = url;
    a.download = `raga-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`;
    a.click();
  };

  const share = async () => {
    const url = window.location.href;
    try {
      // a phone has its own sheet for this; on a computer the clipboard is quicker
      if (compact && navigator.share) await navigator.share({ title: 'Raga', url });
      else {
        await navigator.clipboard.writeText(url);
        toast(t.linkCopied);
      }
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') toast(t.linkFailed);
    }
  };

  // ------------------------------------------------------------------ motion
  const playClip = async (clip: MotionClip) => {
    if (!player || !engine) return;
    const run = ++clipRun.current;
    setLoadingClip(clip.id);
    try {
      await Promise.all([ensurePacks(clip.packs), player.prepare(clip)]);
      // the muscles may have arrived only now: tie them up before the first frame
      await player.prepare(clip);
      if (run !== clipRun.current) return;
      const layers = clip.packs.flatMap((pk) => PACK_LAYERS[pk] ?? []);
      setAtlas((a) => ({ ...a, explode: 0, layers: { ...a.layers, ...Object.fromEntries(layers.map((l) => [l, true])) } }));
      player.play(clip);
      setLoadedClip(clip);
      setMotionJoint(clip.joint);
      if (compact) setSheet('peek');
      whenShown(clip.muscles, () => {
        const v = run === clipRun.current ? player.view(clip) : null;
        if (!v) return;
        setGlass(v.fade);
        engine.frameBox(v.box, { dir: v.dir, pad: 1.02 });
      });
    } catch {
      if (run === clipRun.current) toast(t.layerFailed);
    } finally {
      if (run === clipRun.current) setLoadingClip(null);
    }
  };

  // open the movement a link points at
  useEffect(() => {
    if (!linkClip || !boot.done || !player || !db) return;
    const s = linkClip.endsWith('-l') ? 'l' : 'r';
    const solo = /^m:([^:]+?)(-[lr]|:.+)$/.exec(linkClip);
    const clip = (solo ? clipsForKey(db, solo[1], s) : clipsOfJoints(db, s)).find((c) => c.id === linkClip);
    setLinkClip(null);
    if (!clip) return;
    if (!solo) setMode('motion');
    setMotionSide(s);
    void playClip(clip);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkClip, boot.done, player, db]);

  // open the group or landmark a link points at
  useEffect(() => {
    if (!linkKey || !boot.done || !db || !engine) return;
    const { key, on } = linkKey;
    setLinkKey(null);
    const bone = on ? db.byId.get(on) : undefined;
    if (bone) void showLayerFor(bone).then(() => onLandmark(key, bone.id));
    else if (db.search.some((x) => x.key === key)) onKey(key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkKey, boot.done, db, engine]);

  const stopClip = useCallback(() => {
    clipRun.current++;
    player?.stop();
    setLoadingClip(null);
    setLoadedClip(null);
  }, [player]);

  useEffect(() => {
    if (mode !== 'atlas' && mode !== 'motion' && loadedClip) stopClip();
  }, [mode, loadedClip, stopClip]);

  // keyboard shortcuts in the atlas
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!inAtlas || settingsOpen) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || e.defaultPrevented) return;
      if (e.key === 'Escape') setSel(null);
      else if (e.key === 'f') focusSel();
      else if (e.key === 'i') isolateSel();
      else if (e.key === 'h') hideSel();
      else if (e.key === 'x') setAtlas((a) => ({ ...a, xray: !a.xray }));
      else if ((e.ctrlKey || e.metaKey) && e.key === 'z') doUndo();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  // leaving the atlas: clear atlas-only decorations
  useEffect(() => {
    if (!engine) return;
    if (!inAtlas) {
      setHover(null);
      engine.batch(() => {
        engine.setLandmarks([]);
        engine.setAttachments([]);
        engine.setRegion(null);
        if (mode !== 'quiz') for (const l of LAYERS) engine.setLayer(l.id, false);
      });
    }
  }, [inAtlas, mode, engine]);

  const ctx: AppCtx | null = useMemo(
    () => (engine && db ? { engine, db, t, settings, setSettings, ensureLayers, ensurePacks, packProgress, toast, base, compact, low, fxDefaults, fxSupported } : null),
    [engine, db, t, settings, setSettings, ensureLayers, ensurePacks, packProgress, toast, base, compact, low, fxDefaults, fxSupported],
  );

  const ready = !!ctx && boot.done;
  const tag = (
    <SpecimenTag
      sel={sel}
      anchor={anchor}
      sheet={sheet}
      onSheet={setSheet}
      onClose={() => setSel(null)}
      onFocus={focusSel}
      onIsolate={isolateSel}
      onHide={hideSel}
      onKey={(k) => follow(() => onKey(k))}
      onLandmark={(k, on) => follow(() => onLandmark(k, on))}
      onLandmarkHover={onLandmarkHover}
      from={cameFrom(trail[trail.length - 1])}
      onBack={goBack}
      attachOn={attachOn}
      onToggleAttach={() => {
        toAreas.current = !attachOn;
        setAttachOn(!attachOn);
      }}
      onQuiz={(k) => {
        setQuizFocus(k);
        setMode('quiz');
      }}
      clips={selClips}
      onPlayClip={playClip}
      playingId={loadedClip?.id ?? null}
    />
  );
  const motionPanel = (
    <MotionPanel
      clips={jointClips}
      side={motionSide}
      onSide={(s) => {
        setMotionSide(s);
        // the movement that is playing changes sides with the switch
        const same = loadedClip && !loadedClip.solo && !(loadedClip.def.both && !loadedClip.def.sided) && db ? clipsOfJoints(db, s).find((c) => c.def === loadedClip.def) : null;
        if (same) void playClip(same);
      }}
      joint={motionJoint}
      onJoint={setMotionJoint}
      onPlay={playClip}
      onMuscle={onKey}
      current={loadedClip}
      loadingId={loadingClip}
      player={player}
    />
  );

  return (
    <div className="app" data-quality={settings.quality} data-mode={mode} data-intro={intro || undefined} data-compact={compact || undefined} data-clip={(inAtlas && !!loadedClip) || undefined} onPointerDownCapture={() => boot.done && !touched && setTouched(true)}>
      <div className="stage">
        <div className="viewport" ref={holder} onPointerDown={() => setTouched(true)} />
        {ready && (
          <Ctx.Provider value={ctx!}>
            {inAtlas && (
              <>
                {!compact ? (
                  <div className="leftcol">
                    <DepthGauge
                      layers={atlas.layers}
                      opacity={atlas.opacity}
                      colorMode={atlas.colorMode}
                      onLayers={setLayers}
                      onOpacity={(l, v) => setAtlas((a) => ({ ...a, opacity: { ...a.opacity, [l]: v } }))}
                      onColorMode={(m) => setAtlas((a) => ({ ...a, colorMode: m }))}
                    />
                    {mode === 'atlas' && <BodyMap region={atlas.region} onRegion={onRegion} className="glass settle" />}
                  </div>
                ) : (
                  <DepthGauge
                    layers={atlas.layers}
                    opacity={atlas.opacity}
                    colorMode={atlas.colorMode}
                    onLayers={setLayers}
                    onOpacity={(l, v) => setAtlas((a) => ({ ...a, opacity: { ...a.opacity, [l]: v } }))}
                    onColorMode={(m) => setAtlas((a) => ({ ...a, colorMode: m }))}
                  />
                )}
                {sel ? (
                  tag
                ) : mode === 'motion' ? (
                  compact ? (
                    <Sheet h={sheet} onH={setSheet} label={t.sheetHandle} className="motion-sheet">
                      {motionPanel}
                    </Sheet>
                  ) : (
                    <aside className="side-panel glass settle">{motionPanel}</aside>
                  )
                ) : null}
                {compact && regionsOpen && (
                  <Sheet h="half" onH={(h) => h === 'peek' && setRegionsOpen(false)} label={t.sheetHandle} className="regions-sheet">
                    <div className="sheet-scroll">
                      <BodyMap region={atlas.region} onRegion={onRegion} />
                    </div>
                  </Sheet>
                )}
                <div className={`tray-dock ${rightPanel ? 'with-right' : ''}`}>
                  {loadedClip && player && <MotionBar player={player} clip={loadedClip} only={onlyWorking} onOnly={setOnlyWorking} onStop={stopClip} />}
                  <InstrumentTray
                    atlas={atlas}
                    onChange={(patch) => setAtlas((a) => ({ ...a, ...patch }))}
                    hasSel={selIds.length > 0}
                    isolated={!!isolate}
                    onIsolate={toggleIsolate}
                    canUndo={undo.length > 0}
                    onUndo={doUndo}
                    onShowAll={showAll}
                    onReset={resetView}
                    onView={view}
                    onShot={shot}
                    onShare={share}
                    motionLoaded={!!loadedClip}
                    onRegions={compact ? () => setRegionsOpen((v) => !v) : undefined}
                    regionsOpen={regionsOpen}
                  />
                </div>
                {!sel && !touched && !compact && mode === 'atlas' && <p className="hint-line glass">{t.hint}</p>}
                {hover && !compact && (
                  <div className="tip glass" style={{ transform: `translate(${hover.x}px, ${hover.y}px)` }}>
                    <span className="latin">{hover.label}</span>
                    {hover.sub && hover.sub !== hover.label && <small>{hover.sub}</small>}
                  </div>
                )}
              </>
            )}
            {mode === 'quiz' && <Quiz focusKey={quizFocus} onFocusDone={() => setQuizFocus(null)} onAtlas={onKey} />}
            {mode === 'progress' && <ProgressPage />}
            {mode === 'about' && <AboutPage />}
            <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} onAbout={() => setMode('about')} />
          </Ctx.Provider>
        )}
        {boot.done && (
          <Header
            t={t}
            settings={settings}
            setSettings={setSettings}
            mode={mode}
            onMode={setMode}
            compact={compact}
            search={ctx && !compact ? (
              <Ctx.Provider value={ctx}>
                <Search onPick={pickSearch} />
              </Ctx.Provider>
            ) : ctx ? <span /> : null}
            onSearchOpen={() => setSearchOpen(true)}
            onSettings={() => setSettingsOpen(true)}
          />
        )}
        {searchOpen && ctx && compact && (
          <div className="search-layer glass">
            <Ctx.Provider value={ctx}>
              <Search overlay onPick={pickSearch} onClose={() => setSearchOpen(false)} />
            </Ctx.Provider>
          </div>
        )}
        {!bootGone && (
          <div className={`boot ${boot.done ? 'leaving' : ''}`} role="status" aria-live="polite">
            <div className="boot-micro" style={microUrl ? { backgroundImage: `url(${microUrl})` } : undefined} aria-hidden="true" />
            <div className="boot-inner">
              <p className="boot-mark">
                <Mark />
                <span>Raga</span>
              </p>
              {boot.err ? (
                <p className="boot-err">{boot.err}</p>
              ) : (
                <>
                  <p className="boot-msg">{t.loadingModel}</p>
                  <span className="boot-bar" aria-hidden="true">
                    <i style={{ transform: `scaleX(${Math.max(0.04, boot.p)})` }} />
                  </span>
                </>
              )}
            </div>
          </div>
        )}
        <div className="toasts" role="status" aria-live="polite">
          {toasts.map((x) => (
            <div key={x.id} className="toast glass">
              <span>{x.msg}</span>
              {x.action && (
                <button className="btn small" onClick={x.action.run}>
                  {x.action.label}
                </button>
              )}
            </div>
          ))}
        </div>
        <div className="safe-probe" ref={probe} aria-hidden="true" />
      </div>
    </div>
  );
}
