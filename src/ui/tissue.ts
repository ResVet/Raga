// The section under the cover slip of every practical: a small drawing of the tissue the practical is about, stained
// with hematoxylin and eosin. Each one is drawn once, on a square canvas, in units of a hundredth of its side.

type G = CanvasRenderingContext2D;
type RGB = [number, number, number];
type Rnd = () => number;

/** What lies on the slide of each practical, by its name in the Terminologia Histologica. */
export const TISSUE_NAMES: Record<string, string> = {
  pa1: 'Os compactum',
  pa2: 'Cartilago hyalina',
  pa3: 'Os spongiosum',
  pa4: 'Musculus skeletalis, longitudinalis',
  pa5: 'Musculus skeletalis, transversus',
  pa6: 'Epithelium respiratorium',
  pa7: 'Myocardium',
  pa8: 'Arteria, vena, nervus',
  mv: 'Junctio neuromuscularis',
  dx: 'Sanguis',
};

const PALE: RGB = [255, 214, 228], PINK: RGB = [255, 146, 184], ROSE: RGB = [234, 96, 148], WINE: RGB = [146, 36, 92];
const LILAC: RGB = [190, 176, 255], VIOLET: RGB = [116, 96, 238], INK: RGB = [56, 38, 150], NIGHT: RGB = [22, 16, 50];

const css = (c: RGB, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const mix = (a: RGB, b: RGB, t: number): RGB => [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t)) as RGB;
const TAU = Math.PI * 2;

function rng(seed: number): Rnd {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ------------------------------------------------------------------ marks used by all of them
function ground(g: G, a: RGB, b: RGB, dx = 60, dy = 100) {
  const f = g.createLinearGradient(0, 0, dx, dy);
  f.addColorStop(0, css(a));
  f.addColorStop(1, css(b));
  g.fillStyle = f;
  g.fillRect(-60, -60, 220, 220);
}

function oval(g: G, x: number, y: number, rx: number, ry: number, rot: number, fill: string) {
  g.fillStyle = fill;
  g.beginPath();
  g.ellipse(x, y, rx, ry, rot, 0, TAU);
  g.fill();
}

/** A nucleus: violet, darker at its rim, with a few grains of chromatin. */
function nucleus(g: G, R: Rnd, x: number, y: number, rx: number, ry: number, rot = 0, tone = 0) {
  oval(g, x, y, rx, ry, rot, css(mix(INK, NIGHT, 0.15 + tone * 0.4)));
  oval(g, x, y, rx * 0.8, ry * 0.74, rot, css(mix(VIOLET, INK, 0.35 + tone * 0.4)));
  const c = Math.cos(rot), s = Math.sin(rot);
  for (let i = 0; i < 3; i++) {
    const u = (R() - 0.5) * rx, v = (R() - 0.5) * ry * 0.8;
    oval(g, x + u * c - v * s, y + u * s + v * c, Math.min(rx, ry) * 0.2, Math.min(rx, ry) * 0.2, 0, css(NIGHT, 0.55));
  }
}

function line(g: G, pts: [number, number][], w: number, style: string) {
  g.strokeStyle = style;
  g.lineWidth = w;
  g.beginPath();
  pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.stroke();
}

/** A strand that runs from left to right and waves a little. */
function wave(x0: number, x1: number, y: number, amp: number, len: number, ph: number, tilt = 0): [number, number][] {
  const out: [number, number][] = [];
  for (let x = x0; x <= x1; x += 1.5) out.push([x, y + tilt * (x - x0) + amp * Math.sin((x / len) * TAU + ph) + amp * 0.4 * Math.sin((x / len) * 2.3 * TAU + ph * 2)]);
  return out;
}

/** Closed outline through points, with round corners. */
function round(g: G, p: [number, number][]) {
  const n = p.length, m = (i: number): [number, number] => [(p[i % n][0] + p[(i + 1) % n][0]) / 2, (p[i % n][1] + p[(i + 1) % n][1]) / 2];
  g.beginPath();
  g.moveTo(...m(n - 1));
  for (let i = 0; i < n; i++) g.quadraticCurveTo(p[i][0], p[i][1], ...m(i));
  g.closePath();
}

/** Outline of a cell that is never quite an ellipse. */
function cell(g: G, R: Rnd, x: number, y: number, rx: number, ry: number, rot = 0, uneven = 0.12) {
  const p: [number, number][] = [];
  const c = Math.cos(rot), s = Math.sin(rot);
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * TAU, k = 1.04 + (R() - 0.5) * 2 * uneven, u = Math.cos(a) * rx * k, v = Math.sin(a) * ry * k;
    p.push([x + u * c - v * s, y + u * s + v * c]);
  }
  round(g, p);
}

// ------------------------------------------------------------------ the tissues
/** Osteons cut across: lamellae round a central canal, osteocytes in their lacunae. */
function compactBone(g: G, R: Rnd) {
  ground(g, [240, 138, 172], [206, 86, 136]);
  for (let r = 34; r < 130; r += 2.3) {
    g.strokeStyle = css(r % 4.6 < 2.3 ? WINE : PALE, 0.2);
    g.lineWidth = 0.8;
    g.beginPath();
    g.arc(118, -22, r, 0, TAU);
    g.stroke();
  }
  const osteons = [[20, 22, 20], [64, 14, 17], [47, 50, 19], [88, 42, 18], [13, 70, 17], [54, 89, 19], [90, 84, 17]];
  for (const [ox, oy, rad] of osteons) {
    const x = ox + (R() - 0.5) * 4, y = oy + (R() - 0.5) * 4, q = 0.86 + R() * 0.16, rot = R() * Math.PI;
    const f = g.createRadialGradient(x, y, 2, x, y, rad);
    f.addColorStop(0, css([255, 176, 202]));
    f.addColorStop(0.75, css(PINK));
    f.addColorStop(1, css(ROSE));
    g.fillStyle = f;
    g.beginPath();
    g.ellipse(x, y, rad, rad * q, rot, 0, TAU);
    g.fill();
    for (let r = 4.6, i = 0; r < rad - 0.6; r += 1.15, i++) {
      g.strokeStyle = i % 2 ? css(WINE, 0.3) : css([255, 226, 238], 0.42);
      g.lineWidth = 0.55;
      g.beginPath();
      g.ellipse(x, y, r, r * q, rot, 0, TAU);
      g.stroke();
    }
    for (let r = 6.4; r < rad - 1.2; r += 3) {
      const n = Math.round(r * 0.85), a0 = R() * TAU;
      for (let k = 0; k < n; k++) {
        if (R() < 0.18) continue;
        const a = a0 + (k / n) * TAU + (R() - 0.5) * 0.25, u = Math.cos(a) * r, v = Math.sin(a) * r * q;
        const px = x + u * Math.cos(rot) - v * Math.sin(rot), py = y + u * Math.sin(rot) + v * Math.cos(rot), out = Math.atan2(py - y, px - x);
        for (let h = -2; h <= 2; h++) line(g, [[px + Math.cos(out + h * 0.42) * 1.9, py + Math.sin(out + h * 0.42) * 1.9], [px - Math.cos(out - h * 0.42) * 1.9, py - Math.sin(out - h * 0.42) * 1.9]], 0.16, css(WINE, 0.55));
        oval(g, px, py, 1.25, 0.52, out + Math.PI / 2, css(NIGHT, 0.95));
      }
    }
    g.strokeStyle = css(WINE, 0.75);
    g.lineWidth = 0.75;
    g.beginPath();
    g.ellipse(x, y, rad, rad * q, rot, 0, TAU);
    g.stroke();
    oval(g, x, y, 3.7, 3.2, rot, css([255, 226, 238], 0.95));
    oval(g, x, y, 3.2, 2.7, rot, css(NIGHT, 0.96));
    g.strokeStyle = css(ROSE, 0.95);
    g.lineWidth = 0.55;
    g.beginPath();
    g.arc(x + 0.5, y + 0.3, 1.35, 0, TAU);
    g.stroke();
    nucleus(g, R, x + 1.8, y + 0.8, 0.62, 0.35, 1.2);
  }
}

/** Glassy matrix with chondrocytes in nests, under a perichondrium. */
function hyalineCartilage(g: G, R: Rnd) {
  ground(g, [206, 194, 255], [118, 98, 226], 20, 100);
  const nest = (x: number, y: number, n: number, k: number, flat = 1) => {
    const halo = g.createRadialGradient(x, y, 2, x, y, (n > 1 ? 11 : 7) * k);
    halo.addColorStop(0, css([92, 70, 208], 0.9));
    halo.addColorStop(0.55, css([104, 82, 220], 0.5));
    halo.addColorStop(1, css([120, 100, 230], 0));
    g.fillStyle = halo;
    g.beginPath();
    g.arc(x, y, 12 * k, 0, TAU);
    g.fill();
    const a0 = R() * TAU;
    for (let i = 0; i < n; i++) {
      const a = a0 + (i / n) * TAU, d = n === 1 ? 0 : (n === 2 ? 3.1 : 4) * k, px = x + Math.cos(a) * d, py = y + Math.sin(a) * d * 0.9, rx = 3.5 * k, ry = 3 * k * flat, rot = n === 1 ? 0 : a + Math.PI / 2;
      cell(g, R, px, py, rx, ry, rot, 0.08);
      g.fillStyle = css([248, 244, 255], 0.95);
      g.fill();
      cell(g, R, px, py, rx * 0.78, ry * 0.76, rot, 0.18);
      g.fillStyle = css([170, 150, 250]);
      g.fill();
      nucleus(g, R, px + (R() - 0.5) * k, py + (R() - 0.5) * k * flat, 1.15 * k, 1.05 * k * Math.sqrt(flat));
    }
  };
  for (let i = 0; i < 11; i++) line(g, wave(-4, 104, 0.4 + i * 1.45, 0.8, 46, 1 + i * 0.35, 0.02), 1.25, css(i % 2 ? PINK : ROSE, 0.95));
  for (let i = 0; i < 13; i++) nucleus(g, R, R() * 100, 1 + R() * 14, 2.3, 0.5, (R() - 0.5) * 0.2, 0.3);
  for (let x = 4; x < 104; x += 9.5) nest(x + (R() - 0.5) * 5, 22.5 + R() * 3, 1, 0.62, 0.5);
  for (let x = 7; x < 104; x += 14) nest(x + (R() - 0.5) * 5, 33 + R() * 3, 1, 0.85, 0.8);
  const rows = [[11, 49, 2], [35, 51, 3], [60, 48, 2], [85, 52, 4], [22, 69, 4], [48, 70, 2], [72, 71, 3], [96, 73, 2], [8, 88, 2], [35, 90, 3], [61, 91, 4], [86, 92, 2]];
  for (const [x, y, n] of rows) nest(x + (R() - 0.5) * 4, y + (R() - 0.5) * 3, n, 1.05);
}

/** Trabeculae with marrow and fat cells between them. */
function spongyBone(g: G, R: Rnd) {
  ground(g, [96, 34, 92], [58, 24, 84]);
  for (let i = 0; i < 620; i++) {
    const c = [VIOLET, INK, ROSE, [200, 64, 120] as RGB, LILAC][Math.floor(R() * 5)], r = 0.5 + R() * 0.75;
    oval(g, R() * 100, R() * 100, r, r, 0, css(c, 0.9));
  }
  const beams: [number, number][][] = [
    [[-8, 22], [18, 12], [34, 34], [58, 28], [82, 8], [108, 18]],
    [[33, 32], [24, 52], [34, 72], [22, 108]],
    [[60, 27], [70, 50], [62, 70], [80, 84], [108, 78]],
    [[-8, 66], [12, 62], [26, 56]],
    [[63, 70], [46, 82], [33, 76]],
  ];
  const curve = (p: [number, number][]): [number, number][] => {
    const out: [number, number][] = [];
    for (let i = 0; i + 1 < p.length; i++) {
      const a = p[Math.max(0, i - 1)], b = p[i], c = p[i + 1], d = p[Math.min(p.length - 1, i + 2)];
      for (let k = 0; k < 14; k++) {
        const t = k / 14, u = t * t, w = u * t;
        out.push([0, 1].map((e) => 0.5 * (2 * b[e] + (c[e] - a[e]) * t + (2 * a[e] - 5 * b[e] + 4 * c[e] - d[e]) * u + (3 * b[e] - a[e] - 3 * c[e] + d[e]) * w)) as [number, number]);
      }
    }
    out.push(p[p.length - 1]);
    return out;
  };
  const paths = beams.map(curve), near = (x: number, y: number) => Math.min(...paths.flat().map(([a, b]) => Math.hypot(a - x, b - y)));
  for (let i = 0, made = 0; i < 400 && made < 17; i++) {
    const x = R() * 100, y = R() * 100, r = 3.6 + R() * 2.6;
    if (near(x, y) < r + 6.4) continue;
    made++;
    oval(g, x, y, r + 0.5, r * 0.94 + 0.5, 0, css(ROSE));
    oval(g, x, y, r, r * 0.94, 0, css([255, 240, 247]));
    const a = R() * TAU;
    nucleus(g, R, x + Math.cos(a) * r, y + Math.sin(a) * r * 0.94, 1.1, 0.45, a + Math.PI / 2);
  }
  g.lineCap = g.lineJoin = 'round';
  for (const p of paths) line(g, p, 12.4, css(WINE));
  for (const p of paths) line(g, p, 11, css(ROSE));
  for (const p of paths) line(g, p, 8.6, css(PINK));
  for (const p of paths) line(g, p, 4.4, css([255, 176, 202]));
  for (const p of paths)
    for (let i = 1; i < p.length - 1; i++) {
      const [dx, dy] = [p[i + 1][0] - p[i - 1][0], p[i + 1][1] - p[i - 1][1]], l = Math.hypot(dx, dy) || 1, nx = -dy / l, ny = dx / l, rot = Math.atan2(dy, dx);
      if (i % 4 === 0) oval(g, p[i][0] + nx * (R() - 0.5) * 6, p[i][1] + ny * (R() - 0.5) * 6, 1.05, 0.45, rot, css(NIGHT, 0.95));
      if (i % 2 === 0 && near(p[i][0] + nx * 8, p[i][1] + ny * 8) > 6.6) nucleus(g, R, p[i][0] + nx * 6.5, p[i][1] + ny * 6.5, 0.95, 0.72, rot);
    }
  g.lineCap = g.lineJoin = 'miter' as CanvasLineCap & CanvasLineJoin;
}

/** Long fibres with cross striations and nuclei at their edges. */
function longFibres(g: G, R: Rnd, o: { tilt: number; h: [number, number]; pale?: boolean }) {
  g.save();
  g.translate(50, 50);
  g.rotate(o.tilt);
  g.translate(-50, -50);
  ground(g, NIGHT, NIGHT);
  const edges: number[] = [];
  for (let y = -34; y < 134; ) {
    const h = o.h[0] + R() * (o.h[1] - o.h[0]), f = g.createLinearGradient(0, y, 0, y + h), t = R() * 0.3;
    const mid = o.pale ? mix(PALE, LILAC, 0.45 + t) : mix(PINK, PALE, t), rim = o.pale ? mix(LILAC, VIOLET, 0.35) : ROSE;
    f.addColorStop(0, css(mix(rim, WINE, o.pale ? 0.1 : 0.4)));
    f.addColorStop(0.22, css(mix(rim, mid, 0.5)));
    f.addColorStop(0.5, css(mid));
    f.addColorStop(0.8, css(mix(rim, mid, 0.35)));
    f.addColorStop(1, css(mix(rim, WINE, o.pale ? 0.15 : 0.5)));
    g.fillStyle = f;
    g.fillRect(-60, y, 220, h - 0.75);
    const ph = R() * 1.5, bow = (R() - 0.5) * 1.6;
    g.strokeStyle = o.pale ? css(INK, 0.24) : css(WINE, 0.5);
    g.lineWidth = 0.55;
    g.beginPath();
    for (let x = -60; x < 160; x += 1.42) {
      g.moveTo(x + ph, y + 0.35);
      g.quadraticCurveTo(x + ph + bow, y + h / 2, x + ph, y + h - 1.1);
    }
    g.stroke();
    edges.push(y + h - 0.6);
    y += h;
  }
  for (const y of edges) for (let x = -40 + R() * 24; x < 140; x += 17 + R() * 22) nucleus(g, R, x, y + (R() < 0.5 ? -0.9 : 0.7), 2.9, 0.78, (R() - 0.5) * 0.08, o.pale ? 0 : 0.2);
  g.restore();
}

/** The same fibres cut across: polygons with stippled myofibrils and nuclei at the rim. */
function crossFibres(g: G, R: Rnd) {
  ground(g, [255, 226, 238], [240, 196, 226]);
  const pts: [number, number][] = [];
  for (let j = -1, y = -8; y < 116; y += 15.5, j++) for (let x = -10 + (j % 2 ? 9 : 0); x < 118; x += 18) pts.push([x + (R() - 0.5) * 7, y + (R() - 0.5) * 6]);
  for (const [i, p] of pts.entries()) {
    let poly: [number, number][] = [[p[0] - 40, p[1] - 40], [p[0] + 40, p[1] - 40], [p[0] + 40, p[1] + 40], [p[0] - 40, p[1] + 40]];
    for (const [j, q] of pts.entries()) {
      if (i === j || Math.hypot(q[0] - p[0], q[1] - p[1]) > 44) continue;
      const nx = q[0] - p[0], ny = q[1] - p[1], l = Math.hypot(nx, ny), d = l / 2 - 0.75, side = (a: [number, number]) => ((a[0] - p[0]) * nx + (a[1] - p[1]) * ny) / l - d, next: [number, number][] = [];
      for (let k = 0; k < poly.length; k++) {
        const a = poly[k], b = poly[(k + 1) % poly.length], sa = side(a), sb = side(b);
        if (sa <= 0) next.push(a);
        if (sa * sb < 0) next.push([a[0] + ((b[0] - a[0]) * sa) / (sa - sb), a[1] + ((b[1] - a[1]) * sa) / (sa - sb)]);
      }
      poly = next;
    }
    if (poly.length < 3) continue;
    const dense = poly.flatMap((a, k) => { const b = poly[(k + 1) % poly.length]; return [a, [a[0] * 0.8 + b[0] * 0.2, a[1] * 0.8 + b[1] * 0.2], [a[0] * 0.2 + b[0] * 0.8, a[1] * 0.2 + b[1] * 0.8]] as [number, number][]; });
    const f = g.createRadialGradient(p[0] - 2, p[1] - 2, 1, p[0], p[1], 12), t = R() * 0.35;
    f.addColorStop(0, css(mix(PINK, PALE, 0.25 + t)));
    f.addColorStop(1, css(mix(ROSE, PINK, t)));
    round(g, dense);
    g.fillStyle = f;
    g.fill();
    g.save();
    g.clip();
    for (let k = 0; k < 130; k++) oval(g, p[0] + (R() - 0.5) * 24, p[1] + (R() - 0.5) * 22, 0.42, 0.42, 0, css(WINE, 0.34));
    g.restore();
    g.strokeStyle = css(WINE, 0.55);
    g.lineWidth = 0.45;
    round(g, dense);
    g.stroke();
    const n = 1 + Math.floor(R() * 3);
    for (let k = 0; k < n; k++) {
      const e = Math.floor(R() * poly.length), a = poly[e], b = poly[(e + 1) % poly.length], u = 0.3 + R() * 0.4;
      if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 5) continue;
      const x = a[0] + (b[0] - a[0]) * u, y = a[1] + (b[1] - a[1]) * u, c = Math.hypot(p[0] - x, p[1] - y) || 1;
      nucleus(g, R, x + ((p[0] - x) / c) * 0.95, y + ((p[1] - y) / c) * 0.95, 1.75, 0.8, Math.atan2(b[1] - a[1], b[0] - a[0]), 0.1);
    }
  }
}

/** Pseudostratified columnar epithelium with cilia and goblet cells. */
function airway(g: G, R: Rnd) {
  ground(g, [46, 28, 82], [30, 20, 62], 0, 34);
  const top = (x: number) => 30 + 2.2 * Math.sin(x / 21), base = (x: number) => 66 + 1.8 * Math.sin(x / 17 + 1);
  const f = g.createLinearGradient(0, 62, 0, 100);
  f.addColorStop(0, css([255, 178, 206]));
  f.addColorStop(1, css([226, 112, 160]));
  g.fillStyle = f;
  g.beginPath();
  g.moveTo(-2, base(-2));
  for (let x = -2; x <= 102; x += 2) g.lineTo(x, base(x));
  g.lineTo(102, 102);
  g.lineTo(-2, 102);
  g.fill();
  for (let i = 0; i < 26; i++) line(g, wave(-6, 106, 69 + i * 1.35, 1 + R(), 24 + R() * 20, R() * 6), 0.5 + R() * 0.5, css(R() < 0.5 ? PALE : WINE, 0.4));
  for (let i = 0; i < 17; i++) nucleus(g, R, R() * 100, 71 + R() * 28, 1.9, 0.6, (R() - 0.5) * 0.9, 0.2);
  for (let i = 0; i < 6; i++) nucleus(g, R, R() * 100, 71 + R() * 22, 1.15, 1.1, 0, 0.5);
  const goblets = new Set([3, 10, 17]);
  const W = 4.75;
  for (let k = 0, x = -2; x < 104; x += W, k++) {
    const y0 = top(x + W / 2), y1 = base(x + W / 2), c = g.createLinearGradient(0, y0, 0, y1), narrow = 0.75 + R() * 0.7;
    c.addColorStop(0, css([255, 192, 216]));
    c.addColorStop(0.5, css(PINK));
    c.addColorStop(1, css(ROSE));
    g.fillStyle = c;
    g.beginPath();
    g.moveTo(x, y0);
    g.lineTo(x + W, y0);
    g.quadraticCurveTo(x + W - narrow * 0.2, (y0 + y1) / 2, x + W, y1);
    g.lineTo(x, y1);
    g.quadraticCurveTo(x + narrow * 0.2, (y0 + y1) / 2, x, y0);
    g.fill();
    g.strokeStyle = css(WINE, 0.5);
    g.lineWidth = 0.32;
    g.stroke();
    const mucus = goblets.has(k);
    if (mucus) {
      cell(g, R, x + W / 2, y0 + 8.4, 3.1, 8.2, 0, 0.05);
      g.fillStyle = css([222, 226, 255]);
      g.fill();
      for (let i = 0; i < 16; i++) oval(g, x + W / 2 + (R() - 0.5) * 4, y0 + 2 + R() * 13, 0.7, 0.7, 0, css([170, 178, 255], 0.55));
      nucleus(g, R, x + W / 2, y0 + 19, 1.35, 1.7, 0, 0.4);
    } else nucleus(g, R, x + W / 2 + (R() - 0.5) * 0.7, [y0 + 14, y0 + 20, y0 + 25][k % 3] + (R() - 0.5) * 2, 1.5, 2.9, (R() - 0.5) * 0.14);
    if (k % 2) nucleus(g, R, x + W, y1 - 3, 1.15, 1.2, 0, 0.35);
    if (mucus) continue;
    g.strokeStyle = css([255, 232, 242], 0.92);
    g.lineWidth = 0.27;
    g.beginPath();
    for (let u = 0.3; u < W; u += 0.62) {
      const l = 4.4 + R() * 0.9;
      g.moveTo(x + u, y0);
      g.quadraticCurveTo(x + u + 0.2, y0 - l * 0.6, x + u + 0.9, y0 - l);
    }
    g.stroke();
    line(g, [[x, y0], [x + W, y0]], 0.8, css(WINE, 0.85));
  }
  line(g, Array.from({ length: 53 }, (_, i) => [i * 2 - 2, base(i * 2 - 2)] as [number, number]), 1.5, css([255, 226, 238]));
}

/** Branching fibres with one central nucleus each, joined end to end by intercalated discs. */
function myocardium(g: G, R: Rnd) {
  g.save();
  g.translate(50, 50);
  g.rotate(-0.22);
  g.translate(-50, -50);
  const mid = (i: number, x: number) => -16 + i * 13.4 + 1.7 * Math.sin(x / 15 + i * 1.7);
  const strands: [number, number][][] = [];
  for (let i = 0; i < 11; i++) strands.push(Array.from({ length: 52 }, (_, k) => [k * 3 - 26, mid(i, k * 3 - 26)] as [number, number]));
  const links: [number, number][][] = [];
  for (let i = 0; i < 10; i++) for (let x = -18 + ((i * 29) % 40); x < 120; x += 40 + R() * 12) links.push(Array.from({ length: 9 }, (_, k) => { const u = k / 8, s = u * u * (3 - 2 * u); return [x + u * 17, mid(i, x) * (1 - s) + mid(i + 1, x + 17) * s] as [number, number]; }));
  g.lineCap = g.lineJoin = 'round';
  for (const p of links) line(g, p, 7.4, css(WINE));
  for (const p of strands) line(g, p, 11.6, css(WINE));
  for (const p of links) line(g, p, 6.4, css(ROSE));
  for (const p of strands) line(g, p, 10.6, css(ROSE));
  for (const p of links) line(g, p, 3.8, css(PINK));
  for (const p of strands) line(g, p, 7.4, css(PINK));
  for (const p of strands) line(g, p, 3, css([255, 184, 208]));
  // what follows is drawn on the fibres only
  g.globalCompositeOperation = 'source-atop';
  g.strokeStyle = css(WINE, 0.33);
  g.lineWidth = 0.5;
  g.beginPath();
  for (let x = -30; x < 132; x += 1.5) { g.moveTo(x, -30); g.lineTo(x + 0.8, 134); }
  g.stroke();
  g.lineCap = g.lineJoin = 'miter' as CanvasLineCap & CanvasLineJoin;
  for (let i = 0; i < 11; i++)
    for (let x = -20 + R() * 22; x < 122; x += 27 + R() * 7) {
      const y = mid(i, x), steps: [number, number][] = [[x, y - 6], [x, y - 2.4], [x + 2.1, y - 2.4], [x + 2.1, y + 1.4], [x - 0.6, y + 1.4], [x - 0.6, y + 6]];
      line(g, steps, 1.05, css(mix(WINE, NIGHT, 0.55), 0.95));
      const nx = x + 14, ny = mid(i, nx);
      oval(g, nx, ny, 5, 2.4, 0, css([255, 214, 228], 0.6));
      nucleus(g, R, nx, ny, 2.75, 1.65, (R() - 0.5) * 0.3);
    }
  g.globalCompositeOperation = 'destination-over';
  ground(g, [54, 26, 78], NIGHT);
  g.restore();
}

/** A muscular artery with its vein and a small nerve beside it. */
function vessels(g: G, R: Rnd) {
  ground(g, [150, 62, 116], [92, 36, 92]);
  for (let i = 0; i < 46; i++) line(g, wave(-6, 106, R() * 104, 1.4 + R() * 1.4, 18 + R() * 22, R() * 6, (R() - 0.5) * 0.3), 0.6 + R() * 0.7, css(R() < 0.6 ? PALE : ROSE, 0.32));
  const cx = 40, cy = 52, ring = (r: number, amp: number, n: number, ph = 0): [number, number][] => Array.from({ length: 181 }, (_, i) => { const a = (i / 180) * TAU, q = r + amp * Math.sin(a * n + ph); return [cx + Math.cos(a) * q, cy + Math.sin(a) * q * 0.94]; });
  const disc = (p: [number, number][], fill: string) => { g.fillStyle = fill; g.beginPath(); p.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.fill(); };
  for (let r = 40; r > 34.6; r -= 1.2) line(g, ring(r, 0.5, 11, r), 0.9, css(PALE, 0.7));
  disc(ring(34.4, 0.25, 18), css(ROSE));
  disc(ring(31, 0.25, 18), css(PINK));
  for (let r = 18.5; r < 34; r += 1.05) line(g, ring(r, 0.22, 13 + Math.round(r), r * 2), 0.42, css(r % 2.1 < 1.05 ? WINE : PALE, 0.4));
  for (let i = 0; i < 96; i++) { const a = R() * TAU, r = 19.5 + R() * 13.5; nucleus(g, R, cx + Math.cos(a) * r, cy + Math.sin(a) * r * 0.94, 1.95, 0.5, a + Math.PI / 2, 0.05); }
  line(g, ring(34.4, 0.3, 40), 0.8, css(PALE, 0.95));
  disc(ring(16.8, 0.95, 26), css(NIGHT));
  line(g, ring(16.9, 0.95, 26), 1.35, css([255, 232, 242]));
  for (let i = 0; i < 24; i++) { const a = (i / 24) * TAU + R() * 0.1; nucleus(g, R, cx + Math.cos(a) * 15.2, cy + Math.sin(a) * 14.3, 0.95, 0.5, a + Math.PI / 2); }
  for (let i = 0; i < 34; i++) { const a = R() * TAU, r = Math.sqrt(R()) * 12; oval(g, cx + Math.cos(a) * r, cy + Math.sin(a) * r, 1.35, 1.35, 0, css([244, 122, 142])); oval(g, cx + Math.cos(a) * r, cy + Math.sin(a) * r, 0.6, 0.6, 0, css([255, 196, 204])); }
  // the vein: a wide lumen and a thin wall
  cell(g, R, 87, 74, 12.6, 19, 0.35, 0.09);
  g.fillStyle = css(ROSE);
  g.fill();
  cell(g, R, 87, 74, 10.4, 16.6, 0.35, 0.08);
  g.fillStyle = css(NIGHT);
  g.fill();
  for (let i = 0; i < 30; i++) { const a = R() * TAU, r = Math.sqrt(R()); const x = 87 + Math.cos(a) * r * 7, y = 74 + Math.sin(a) * r * 12.5; oval(g, x, y, 1.35, 1.35, 0, css([232, 108, 134])); oval(g, x, y, 0.6, 0.6, 0, css([255, 190, 200])); }
  // the nerve: myelinated fibres in a perineurium
  oval(g, 85, 20, 14.4, 13.2, 0.3, css(WINE));
  oval(g, 85, 20, 13.6, 12.4, 0.3, css(LILAC));
  oval(g, 85, 20, 12.6, 11.4, 0.3, css([236, 160, 200]));
  for (let j = 0, y = 9.5; y < 31; y += 2.6, j++) for (let x = 72 + (j % 2) * 1.4; x < 99; x += 2.8) {
    const px = x + (R() - 0.5) * 0.7, py = y + (R() - 0.5) * 0.7;
    if (((px - 85) / 11.6) ** 2 + ((py - 20) / 10.4) ** 2 > 1) continue;
    oval(g, px, py, 1.2, 1.2, 0, css([255, 240, 247]));
    oval(g, px, py, 0.5, 0.5, 0, css(INK));
  }
  for (let i = 0; i < 9; i++) { const a = R() * TAU, r = R() * 9; nucleus(g, R, 85 + Math.cos(a) * r, 20 + Math.sin(a) * r, 1, 0.5, R() * 3); }
}

/** Gold-stained motor axon ending on muscle fibres. */
function motorEndPlates(g: G, R: Rnd) {
  longFibres(g, R, { tilt: 0.16, h: [15, 19], pale: true });
  g.lineCap = g.lineJoin = 'round';
  const dark = css([34, 20, 74]);
  const plate = (x: number, y: number, a: number) => {
    oval(g, x, y, 6, 3.9, a, css([124, 84, 200], 0.36));
    for (let i = 0; i < 15; i++) {
      const u = (R() - 0.5) * 9.4, v = (R() - 0.5) * 5.6;
      if ((u / 4.9) ** 2 + (v / 3) ** 2 > 1) continue;
      const px = x + u * Math.cos(a) - v * Math.sin(a), py = y + u * Math.sin(a) + v * Math.cos(a), r = 0.75 + R() * 0.65;
      line(g, [[x, y], [px, py]], 0.55, dark);
      oval(g, px, py, r, r, 0, dark);
    }
  };
  const axon = (x: number, y: number, tx: number, ty: number, w: number, bend: number) => {
    const p: [number, number][] = [], nx = -(ty - y), ny = tx - x;
    for (let k = 0; k <= 22; k++) { const u = k / 22, s = Math.sin(u * Math.PI) * bend; p.push([x + (tx - x) * u + nx * s, y + (ty - y) * u + ny * s]); }
    line(g, p, w, dark);
    return p;
  };
  const main = axon(-6, 6, 60, 40, 3.4, 0.12);
  line(g, main, 0.8, css([150, 120, 230], 0.75));
  const from = (i: number) => main[i];
  const ends: [number, number, number, number, number][] = [[8, 22, 50, 1.5, -0.14], [12, 78, 16, 1.6, 0.16], [22, 84, 56, 1.7, 0.1], [22, 50, 76, 1.8, -0.16]];
  for (const [i, tx, ty, w, bend] of ends) { axon(from(i)[0], from(i)[1], tx, ty, w, bend); plate(tx, ty, 0.16 + (R() - 0.5) * 0.5); }
  axon(50, 76, 20, 88, 1.1, 0.12);
  plate(20, 88, 0.2);
  g.lineCap = g.lineJoin = 'miter' as CanvasLineCap & CanvasLineJoin;
}

/** A smear: red cells, a neutrophil, a lymphocyte and platelets. */
function bloodSmear(g: G, R: Rnd) {
  ground(g, [58, 40, 96], [34, 24, 70]);
  const big: [number, number, number][] = [[62, 40, 13], [21, 77, 9.4]], cells: [number, number, number][] = [];
  for (let i = 0; i < 1500 && cells.length < 46; i++) {
    const x = R() * 112 - 6, y = R() * 112 - 6, r = 6 + R() * 0.8;
    if (big.some(([a, b, q]) => Math.hypot(a - x, b - y) < q + r * 0.86) || cells.some(([a, b, q]) => Math.hypot(a - x, b - y) < (q + r) * 0.93)) continue;
    cells.push([x, y, r]);
  }
  for (const [x, y, r] of cells) {
    const f = g.createRadialGradient(x, y, 0, x, y, r);
    f.addColorStop(0, css([255, 226, 222]));
    f.addColorStop(0.3, css([255, 198, 200]));
    f.addColorStop(0.68, css([246, 134, 150]));
    f.addColorStop(0.93, css([232, 104, 130]));
    f.addColorStop(1, css([190, 62, 102]));
    cell(g, R, x, y, r, r * (0.94 + R() * 0.06), R() * 3, 0.035);
    g.fillStyle = f;
    g.fill();
  }
  const [nx, ny] = big[0];
  cell(g, R, nx, ny, 11, 10.4, 0, 0.05);
  g.fillStyle = css([236, 216, 252]);
  g.fill();
  for (let i = 0; i < 190; i++) { const a = R() * TAU, q = Math.sqrt(R()) * 9.8; oval(g, nx + Math.cos(a) * q, ny + Math.sin(a) * q, 0.38, 0.38, 0, css(R() < 0.6 ? [198, 120, 200] : [150, 110, 220], 0.75)); }
  const lobes: [number, number, number, number, number][] = [[-4.6, -3.2, 3.5, 2.7, 0.6], [-3.4, 3.4, 3.3, 2.7, -0.5], [2.6, 4.6, 3.3, 2.6, 0.4], [5, -1.6, 3, 3.5, 0.2]];
  g.lineCap = 'round';
  line(g, lobes.map(([x, y]) => [nx + x, ny + y] as [number, number]), 1.1, css(INK));
  g.lineCap = 'butt';
  for (const [x, y, a, b, rot] of lobes) nucleus(g, R, nx + x, ny + y, a, b, rot);
  const [lx, ly] = big[1];
  cell(g, R, lx, ly, 7.8, 7.5, 0, 0.05);
  g.fillStyle = css([170, 168, 255]);
  g.fill();
  nucleus(g, R, lx - 0.4, ly + 0.2, 6.4, 6, 0);
  for (let i = 0; i < 11; i++) { const x = R() * 100, y = R() * 100; if (big.some(([a, b, q]) => Math.hypot(a - x, b - y) < q)) continue; cell(g, R, x, y, 1.2, 0.95, R() * 3, 0.25); g.fillStyle = css([164, 132, 246]); g.fill(); }
}

const PAINT: Record<string, (g: G, R: Rnd) => void> = {
  pa1: compactBone,
  pa2: hyalineCartilage,
  pa3: spongyBone,
  pa4: (g, R) => longFibres(g, R, { tilt: -0.3, h: [10, 14] }),
  pa5: crossFibres,
  pa6: airway,
  pa7: myocardium,
  pa8: vessels,
  mv: motorEndPlates,
  dx: bloodSmear,
};

const SIDE = 236;
const made = new Map<string, HTMLCanvasElement>();

/** The section of a practical, drawn once and kept. */
export function tissue(deck: string): HTMLCanvasElement {
  const kept = made.get(deck);
  if (kept) return kept;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIDE;
  const g = canvas.getContext('2d'), paint = PAINT[deck];
  if (g && paint) {
    const s = SIDE / 100;
    g.setTransform(s, 0, 0, s, 0, 0);
    paint(g, rng(1918 + deck.charCodeAt(0) * 31 + (deck.charCodeAt(2) || 7)));
    g.setTransform(s, 0, 0, s, 0, 0);
    g.globalCompositeOperation = 'source-over';
    // light falls off towards the edge of the field
    const v = g.createRadialGradient(46, 42, 30, 50, 50, 78);
    v.addColorStop(0, css(NIGHT, 0));
    v.addColorStop(1, css(NIGHT, 0.5));
    g.fillStyle = v;
    g.fillRect(0, 0, 100, 100);
  }
  made.set(deck, canvas);
  return canvas;
}
