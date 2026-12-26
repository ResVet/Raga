import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { Motion, MotionClip } from '../engine/motion';
import { JOINT_GROUPS, JOINT_NAMES, reading, type JointId, type MovementDef } from '../engine/motionTable';
import { fmt } from '../i18n';
import { DETAIL, OUTLINE } from './BodyMap';
import { useApp } from './ctx';
import { IconIsolate, IconLoop, IconPause, IconPlay, IconStop } from './icons';

type Side = 'l' | 'r';

// ------------------------------------------------------------------ the figure
// Joints on the figure of the body map (120 x 240). The right side of the body is on the left of the drawing.
const NODES: Record<JointId, [number, number]> = {
  jaw: [60, 25.5], neck: [60, 34.5], larynx: [60, 43.5],
  scapula: [47.2, 49], shoulder: [36.4, 51.5], breathing: [60, 70], spine: [60, 97],
  elbow: [31.6, 91], radioulnar: [28.6, 107.5], wrist: [25.4, 128.5], thumb: [18.4, 139], fingers: [25.4, 151],
  body: [60, 117.5], hip: [47.6, 121.5], knee: [48.6, 174.5], ankle: [51.6, 211.5], subtalar: [53.4, 221], toes: [47.4, 230.5],
};
const LIMBS: JointId[][] = [
  ['neck', 'spine'], ['neck', 'scapula', 'shoulder', 'elbow', 'radioulnar', 'wrist', 'fingers'], ['wrist', 'thumb'],
  ['spine', 'hip', 'knee', 'ankle', 'subtalar', 'toes'],
];
const PAIRED = new Set<JointId>(['scapula', 'shoulder', 'elbow', 'radioulnar', 'wrist', 'thumb', 'fingers', 'hip', 'knee', 'ankle', 'subtalar', 'toes']);

function JointFigure({ joint, side, onJoint }: { joint: JointId; side: Side; onJoint: (j: JointId) => void }) {
  const { t, settings } = useApp();
  const at = (j: JointId, s: Side): [number, number] => [s === 'r' || !PAIRED.has(j) ? NODES[j][0] : 120 - NODES[j][0], NODES[j][1]];
  const line = (l: JointId[], s: Side) => 'M' + l.map((j) => at(j, s).join(' ')).join('L');
  const key = (j: JointId) => (e: KeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    onJoint(j);
  };
  return (
    <svg viewBox="10 4 100 232" className="joint-fig" role="radiogroup" aria-label={t.chooseJoint}>
      <ellipse cx="60" cy="19" rx="9.6" ry="12.2" className="fig-line" />
      <path d={OUTLINE} className="fig-line" />
      {DETAIL.map((d) => (
        <path key={d} d={d} className="fig-detail" />
      ))}
      {(['l', 'r'] as const).map((s) => LIMBS.map((l) => <path key={s + l.join()} d={line(l, s)} className={`rod ${s === side ? 'on' : ''}`} />))}
      {(Object.keys(NODES) as JointId[]).map((j) => {
        const [x, y] = at(j, side);
        const n = JOINT_NAMES[j];
        return (
          <g key={j} role="radio" aria-checked={j === joint} aria-label={`${n.la}, ${n[settings.lang]}`} tabIndex={j === joint ? 0 : -1} className="node" onClick={() => onJoint(j)} onKeyDown={key(j)}>
            <title>{n[settings.lang]}</title>
            <circle cx={x} cy={y} r="6.6" className="node-hit" />
            <circle cx={x} cy={y} r={j === joint ? 4.2 : 2.7} className="node-dot" />
          </g>
        );
      })}
    </svg>
  );
}

// ------------------------------------------------------------------ ranges
const rad = (a: number) => (a * Math.PI) / 180;
/** Point on a dial; zero hangs straight down like a resting limb, positive angles rise to the right. */
const dial = (c: number, r: number, a: number) => `${(c + r * Math.sin(rad(a))).toFixed(2)} ${(c + r * Math.cos(rad(a))).toFixed(2)}`;
function sector(c: number, r: number, a: number, b: number) {
  const wide = Math.abs(b - a) > 180 ? 1 : 0;
  return `M${c} ${c}L${dial(c, r, a)}A${r} ${r} 0 ${wide} ${b > a ? 0 : 1} ${dial(c, r, b)}Z`;
}
const angular = (d: MovementDef) => d.show[0].unit !== '%' && !d.loop;
const STANCE = 0.62; // share of the walking cycle in which the foot is on the floor
/** Arc on a clock face, from the top, clockwise; `a` and `b` in turns. */
const arc = (c: number, r: number, a: number, b: number) => {
  const at = (t: number) => `${(c + r * Math.sin(2 * Math.PI * t)).toFixed(2)} ${(c - r * Math.cos(2 * Math.PI * t)).toFixed(2)}`;
  return `M${at(a)}A${r} ${r} 0 ${b - a > 0.5 ? 1 : 0} 1 ${at(b)}`;
};
const ends = (d: MovementDef): [number, number] => [reading(d.show[0], d.from), reading(d.show[0], d.to)];

/** Small drawing of a range of movement. */
function Fan({ def, flip }: { def: MovementDef; flip: boolean }) {
  if (def.loop) {
    return (
      <svg viewBox="0 0 36 36" className="fan" aria-hidden="true">
        <path d={arc(18, 14, 0, STANCE)} className="fan-stance" />
        <path d={arc(18, 14, STANCE + 0.03, 0.97)} className="fan-swing" />
      </svg>
    );
  }
  if (!angular(def)) {
    return (
      <svg viewBox="0 0 36 36" className="fan" aria-hidden="true">
        <path d="M6 23C11 23 12 12 18 12S25 23 30 23" className="fan-wave" />
      </svg>
    );
  }
  const s = flip ? -1 : 1;
  const [a, b] = ends(def).map((v) => v * s);
  return (
    <svg viewBox="0 0 36 36" className="fan" aria-hidden="true">
      <circle cx="18" cy="18" r="15" className="fan-ring" />
      <path d={sector(18, 15, a, b)} className="fan-area" />
      <path d={`M18 18L${dial(18, 15, a)}`} className="fan-from" />
      <path d={`M18 18L${dial(18, 15, b)}`} className="fan-to" />
      <circle cx="18" cy="18" r="1.8" className="fan-pin" />
    </svg>
  );
}

function rangeText(def: MovementDef, pattern: string) {
  if (!angular(def)) return '';
  const [a, b] = ends(def).map((v) => Math.round(v));
  if (a === 0) return `${Math.abs(b)}°`;
  const same = a * b >= 0;
  return fmt(pattern, { a: same ? Math.abs(a) : a, b: same ? Math.abs(b) : b }).replace(/-(\d)/g, '\u2212$1');
}

// ------------------------------------------------------------------ panel
/** Motion mode: the joints on a figure, the movements of the chosen joint and the muscles at work. */
export function MotionPanel(p: {
  clips: MotionClip[];
  side: Side;
  onSide: (s: Side) => void;
  joint: JointId;
  onJoint: (j: JointId) => void;
  onPlay: (c: MotionClip) => void;
  onMuscle: (key: string) => void;
  current: MotionClip | null;
  loadingId: string | null;
  player: Motion | null;
}) {
  const { t, settings } = useApp();
  const lang = settings.lang;
  const n = JOINT_NAMES[p.joint];
  const list = p.clips.filter((c) => c.joint === p.joint);
  return (
    <div className="motion-panel">
      <header className="panel-head">
        <h2>{t.motionTitle}</h2>
        <div className="seg" role="radiogroup" aria-label={t.motionSide}>
          {(['r', 'l'] as const).map((s) => (
            <button key={s} role="radio" aria-checked={p.side === s} onClick={() => p.onSide(s)}>
              {s === 'r' ? t.sideRight : t.sideLeft}
            </button>
          ))}
        </div>
      </header>
      <div className="motion-scroll">
        <div className="motion-desk">
          <JointFigure joint={p.joint} side={p.side} onJoint={p.onJoint} />
          <div className="motion-moves">
            <label className="joint-pick">
              <span className="latin">{n.la}</span>
              <small>{n[lang]}</small>
              <select value={p.joint} aria-label={t.chooseJoint} onChange={(e) => p.onJoint(e.target.value as JointId)}>
                {JOINT_GROUPS.map((g) => (
                  <optgroup key={g.id} label={lang === 'id' ? g.idn : g.en}>
                    {g.joints.map((j) => (
                      <option key={j} value={j}>{JOINT_NAMES[j][lang]}</option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
            <ul>
              {list.map((c) => (
                <li key={c.id}>
                  <button className="move" aria-pressed={p.current?.id === c.id} aria-busy={p.loadingId === c.id} onClick={() => p.onPlay(c)}>
                    <Fan def={c.def} flip={p.side === 'l'} />
                    <span className="move-name">
                      <span className="latin">{c.def.name.la}</span>
                      <small>
                        {c.def.name[lang]}
                        <span className="num">{rangeText(c.def, t.rangeFromTo)}</span>
                      </small>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
        {p.current && (p.current.def.work && p.player ? <Timeline clip={p.current} side={p.side} player={p.player} onMuscle={p.onMuscle} /> : <Roles clip={p.current} onMuscle={p.onMuscle} />)}
      </div>
    </div>
  );
}

/** Who does what in the movement that is playing, in the colours of the model. */
export function Roles({ clip, onMuscle }: { clip: MotionClip; onMuscle: (key: string) => void }) {
  const { db, t } = useApp();
  const groups = [
    { id: 'prime', name: t.rolePrime, keys: clip.def.prime },
    { id: 'assist', name: t.roleAssist, keys: clip.def.assist },
    { id: 'give', name: t.roleAnta, keys: clip.def.anta },
  ].filter((g) => g.keys.length);
  return (
    <section className="roles" aria-label={t.atWork}>
      {groups.map((g) => (
        <div key={g.id} className="role">
          <h3>
            <i className={`role-dot ${g.id}`} aria-hidden="true" />
            {g.name}
          </h3>
          <ul>
            {g.keys.map((raw) => {
              const far = raw[0] === '~';
              const k = far ? raw.slice(1) : raw;
              return (
                <li key={raw}>
                  <button className="latin" onClick={() => onMuscle(k)}>
                    {db.latin(k)}
                  </button>
                  {far && <small>{t.otherSide}</small>}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}

/** Activity of every muscle over a closed cycle, with a line at the present moment. */
function Timeline({ clip, side, player, onMuscle }: { clip: MotionClip; side: Side; player: Motion; onMuscle: (key: string) => void }) {
  const { db, t } = useApp();
  const box = useRef<HTMLElement>(null);
  const work = clip.def.work!;
  // in the order in which they set in; a muscle that is at work across the end of the cycle begins before zero
  const begin = (w: [number, number][]) => { const last = w.find((x) => x[1] === 100); return last && w.some((x) => x[0] === 0) ? last[0] - 100 : Math.min(...w.map((x) => x[0])); };
  const rows = Object.entries(work).sort((a, b) => begin(a[1]) - begin(b[1]));
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const lanes = [...el.querySelectorAll<HTMLElement>('li')];
    const read = () => {
      const s = player.state();
      if (!s.clip) return;
      const at = ((s.t + (side === 'l' ? 0.5 : 0)) % 1) * 100;
      el.style.setProperty('--at', `${at.toFixed(1)}%`);
      lanes.forEach((li) => {
        const on = work[li.dataset.k!].some(([a, b]) => at >= a && at <= b);
        if (on !== li.classList.contains('on')) li.classList.toggle('on', on);
      });
    };
    read();
    return player.onTick(read);
  }, [player, side, work]);
  return (
    <section className="timeline" ref={box} aria-label={t.timeline}>
      <h3>{t.timeline}</h3>
      <div className="lane-head" aria-hidden="true">
        <span style={{ width: `${STANCE * 100}%` }}>{t.stance}</span>
        <span>{t.swing}</span>
      </div>
      <ul>
        {rows.map(([k, w]) => (
          <li key={k} data-k={k}>
            <button className="latin" onClick={() => onMuscle(k)}>
              {db.latin(k)}
            </button>
            <span className="lane" role="img" aria-label={w.map(([a, b]) => `${a}-${b}%`).join(', ')}>
              {w.map(([a, b]) => (
                <i key={a} style={{ left: `${a}%`, width: `${b - a}%` }} />
              ))}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ------------------------------------------------------------------ bar
const SPEEDS = [0.5, 1, 2];
const TICKS = Array.from({ length: 24 }, (_, i) => i * 15);

/** The controls of the running movement: a goniometer with the live joint angle, play and pause, a scrubber
 *  over one cycle, speed, focus on the muscles at work, loop and stop. The numbers come from the engine's
 *  tick and are written straight to the page, so React does not render every frame. */
export function MotionBar({ player, clip, only, onOnly, onStop }: { player: Motion; clip: MotionClip; only: boolean; onOnly: (v: boolean) => void; onStop: () => void }) {
  const { t, settings, compact } = useApp();
  const lang = settings.lang;
  const def = clip.def;
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [loop, setLoop] = useState(true);
  const range = useRef<HTMLInputElement>(null);
  const arm = useRef<SVGGElement>(null);
  const outs = useRef<(HTMLElement | null)[]>([]);
  const blade = useRef<HTMLElement>(null);
  const bone = useRef<HTMLElement>(null);
  const split = useRef<HTMLElement>(null);
  const phase = useRef<HTMLSpanElement>(null);
  const scrubbing = useRef(false);
  const flip = clip.side === 'l' ? -1 : 1;
  const deg = angular(def);
  const [a, b] = ends(def).map((v) => v * flip);
  const hasRhythm = /^sh-(abd|flex)$/.test(def.track);

  useEffect(() => {
    const read = () => {
      const s = player.state();
      if (!s.clip) return;
      if (!scrubbing.current && range.current) range.current.value = String(s.t);
      s.angles.forEach((v, i) => {
        const el = outs.current[i];
        if (el) el.textContent = def.show[i]?.unit === '%' ? `${Math.round(Math.abs(v) * 100)}%` : `${Math.round(Math.abs(v))}°`;
      });
      arm.current?.setAttribute('transform', `rotate(${(def.loop ? s.t * 360 : -flip * (s.angles[0] ?? 0)).toFixed(1)} 30 30)`);
      if (phase.current && def.phases) {
        const at = ((s.t + (clip.side === 'l' ? 0.5 : 0)) % 1) * 100;
        const name = [...def.phases].reverse().find((q) => at >= q.at)?.name[lang] ?? '';
        if (phase.current.textContent !== name) phase.current.textContent = name;
      }
      const r = hasRhythm ? player.rhythm() : null;
      if (r && blade.current && bone.current && split.current) {
        blade.current.textContent = `${Math.round(r.scapula)}°`;
        bone.current.textContent = `${Math.round(r.humerus)}°`;
        split.current.style.setProperty('--share', `${(100 * r.scapula) / Math.max(1, r.scapula + r.humerus)}%`);
      }
      setPlaying(s.playing);
    };
    read();
    return player.onTick(read);
  }, [player, clip, def, flip, hasRhythm, lang]);

  // the player outlives this bar: start from the settings that are shown
  useEffect(() => {
    player.setSpeed(1);
    player.setLoop(true);
  }, [player]);

  const toggle = () => {
    const on = player.state().playing;
    if (on) player.pause();
    else player.resume();
    setPlaying(!on);
  };
  // the space bar plays and pauses, unless it belongs to the control that has the focus
  useEffect(() => {
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key !== ' ' || e.defaultPrevented || e.repeat || (e.target as HTMLElement)?.closest?.('button, a, input, select, textarea, summary, [role="radio"], [role="dialog"]')) return;
      e.preventDefault();
      const on = player.state().playing;
      if (on) player.pause();
      else player.resume();
      setPlaying(!on);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [player]);
  const pace = (x: number) => {
    setSpeed(x);
    player.setSpeed(x);
  };

  return (
    <div className="motion-bar glass" role="group" aria-label={t.motionBar}>
      <button className="mb-play" onClick={toggle} aria-label={playing ? t.pause : t.play}>
        {playing ? <IconPause /> : <IconPlay />}
      </button>
      {def.loop && (
        <svg viewBox="0 0 60 60" className="gonio" aria-hidden="true">
          <path d={arc(30, 24, 0, STANCE)} className="gonio-stance" />
          <path d={arc(30, 24, STANCE + 0.02, 0.98)} className="gonio-swing" />
          <g ref={arm}>
            <path d="M30 27V10" className="gonio-arm" />
          </g>
          <circle cx="30" cy="30" r="3" className="gonio-pin" />
        </svg>
      )}
      {deg && (
        <svg viewBox="0 0 60 60" className="gonio" aria-hidden="true">
          {TICKS.map((k) => (
            <path key={k} d={`M${dial(30, 27, k)}L${dial(30, k % 45 ? 25 : 23, k)}`} className="gonio-tick" />
          ))}
          <path d={sector(30, 21, a, b)} className="gonio-area" />
          <path d="M30 30V53" className="gonio-fixed" />
          <g ref={arm}>
            <path d="M30 33V52" className="gonio-arm" />
          </g>
          <circle cx="30" cy="30" r="3" className="gonio-pin" />
        </svg>
      )}
      <div className="mb-title">
        <span className="latin">
          {clip.label.la}
          {def.phases && <span className="mb-phase" ref={phase} />}
        </span>
        <span className="mb-read">
          {def.show.map((s, i) => (
            <span key={i} className={i ? 'more' : 'main'}>
              {s.tag && <small>{s.tag}</small>}
              <output ref={(el) => { outs.current[i] = el; }} className="num" aria-label={s.tag ? `${t.angle} ${s.tag}` : t.angle} aria-live="off">
                0
              </output>
            </span>
          ))}
          {hasRhythm && (
            <span className="rhythm" ref={split} title={t.rhythm}>
              <small>{t.scapula}</small>
              <b ref={blade} className="num" />
              <i aria-hidden="true" />
              <b ref={bone} className="num" />
              <small>{t.humerus}</small>
            </span>
          )}
        </span>
      </div>
      <div className="mb-scrub">
        <input
          ref={range}
          type="range"
          className="range"
          min={0}
          max={1}
          step={0.001}
          defaultValue={0}
          aria-label={t.scrub}
          onPointerDown={() => (scrubbing.current = true)}
          onPointerUp={() => (scrubbing.current = false)}
          onPointerCancel={() => (scrubbing.current = false)}
          onChange={(e) => {
            player.scrub(parseFloat(e.target.value));
            setPlaying(false);
          }}
        />
        {!def.loop && <span className="mb-turn" style={{ left: `${(def.out ?? 0.5) * 100}%` }} aria-hidden="true" />}
      </div>
      {compact ? (
        <button className="icon-btn mb-pace num" aria-label={fmt(t.speedNow, { n: speed })} onClick={() => pace(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length])}>
          {speed}×
        </button>
      ) : (
        <div className="seg mb-speed" role="radiogroup" aria-label={t.speed}>
          {SPEEDS.map((x) => (
            <button key={x} role="radio" aria-checked={speed === x} onClick={() => pace(x)}>
              {x}×
            </button>
          ))}
        </div>
      )}
      <button className="icon-btn" aria-pressed={only} aria-label={t.onlyWorking} title={t.onlyWorking} onClick={() => onOnly(!only)}>
        <IconIsolate />
      </button>
      {!compact && (
        <button
          className="icon-btn mb-loop"
          aria-pressed={loop}
          aria-label={t.loop}
          title={t.loop}
          onClick={() => {
            setLoop(!loop);
            player.setLoop(!loop);
          }}
        >
          <IconLoop />
        </button>
      )}
      <button className="icon-btn" aria-label={t.stop} title={t.stop} onClick={onStop}>
        <IconStop />
      </button>
      <span className="sr-only">{lang === 'id' ? clip.label.id : clip.label.en}</span>
    </div>
  );
}
