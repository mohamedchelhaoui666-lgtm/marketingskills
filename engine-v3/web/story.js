// Story: "Toward the sunset" — a steam train full of waving passengers crosses wooded hills into the sunset. 20 s, 9:16.
export const FPS = 30, DUR = 20, TOTAL = FPS * DUR;

export const LOOK = {
  skyTop: '#4f43ad', skyMid: '#a76cb4', skyHor: '#f7a274', sunDisc: '#fff0c2', discR: 30,
  fog: '#e8a08a', fogNear: 140, fogFar: 1100,
  hemiSky: '#9a86e6', hemiGround: '#b5733f', hemiI: 1.05,
  sun: '#ffb46c', sunI: 2.5, lightAz: 30, lightEl: 17, sunAz: -7, discEl: 11,
  fill: '#8a8cff', fillI: 0.32,
  grass: '#87a238', field: '#eaa83c', field2: '#dc8b3c', forestFloor: '#56702c', ballast: '#8e6e5e',
  trunk: '#5e3f2e', leaf: '#4c7a2c', leaf2: '#6a9134', leafTop: '#8cab3f', olive: '#93a55e', olive2: '#adb873', cypress: '#2e5c33',
  cloud: '#ffc79a', cloudGlow: '#ff8f6a', smoke: '#f6eef4', smokeGlow: '#ffae8c',
  glow: '#ffae6a', glowK: 0.6, lift: '#06000a', sat: 1.1,
};
LOOK.sunAz = LOOK.sunAz; // disc azimuth (deg from +x toward +z)
export const WORLD = { x0: -260, x1: 1100, z: 320, corridor: 16, treeX0: -200, treeX1: 900, cypRow: [-120, 600] };
export const BACKDROP = { span: 120, crop: 0.4, y: -60, haze: 0.22 };
export const TRAIN = { scale: 3, extraCoaches: 2, coachPitch: 2.3, v: 9, x0: -30 };
export const STATION = { x: -6, z: -6.0, side: -1, len: 70, house: -6, lamps: [-28, -12, 14, 28], benches: [-20, 20] };
export const ROCKS = [];
export const CLOUDS = [
  { p: [-120, 230, -900], s: 22 }, { p: [260, 300, -1000], s: 28 }, { p: [80, 200, -700], s: 14 },
];
export const SMOKE = { every: 0.125, life: 3.2, rise: 4.2, wind: 2.0, drift: 0.5, r0: 0.6, r1: 2.5 };

// train motion: starts slowly leaving the station, then cruises
export const trainAt = (t) => {
  const v = TRAIN.v, ta = 2.2; // accel time
  const d = t <= 0 ? v * 0.35 * t : (t < ta ? v * (0.35 * t + 0.65 * t * t / (2 * ta)) : v * (0.35 * ta + 0.65 * ta / 2 + (t - ta)));
  return { x: TRAIN.x0 + d, dist: d, bob: 0.03 * Math.sin(d * 2.1) + 0.015 * Math.sin(d * 5.3), pitch: 0.002 * Math.sin(d * 1.3) };
};
export const burstAt = (t) => 1 + 0.35 * Math.max(0, Math.sin(trainAt(t).dist / (0.48 * 3) * 2)) + (t < 1.2 ? 0.25 * (1 - t / 1.2) : 0);

// camera keyframes relative to the train (x offset from train origin; the loco front is at +8.9)
const KEYS = [
  { t: 0, c: [24, 1.7, 7.0], l: [4, 3.3, 0], fov: 50 },
  { t: 2.5, c: [6, 3.6, 8.2], l: [-1, 4.6, 0], fov: 47 },
  { t: 5, c: [-8, 5.4, 8.0], l: [-12, 5.2, 0], fov: 45 },
  { t: 8, c: [-16, 5.6, 8.0], l: [-19.5, 5.3, 0], fov: 45 },
  { t: 11, c: [-25, 6.6, 8.6], l: [-24, 5.2, 0], fov: 46 },
  { t: 14.5, c: [-42, 13, 5], l: [-6, 5, 0], fov: 50 },
  { t: 20, c: [-64, 19, -1], l: [80, 15, -1], fov: 50 },
];
const cr = (p0, p1, p2, p3, u) => 0.5 * ((2 * p1) + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (-p0 + 3 * p1 - 3 * p2 + p3) * u * u * u);
const sample = (t, key) => {
  let i = 0; while (i < KEYS.length - 2 && t > KEYS[i + 1].t) i++;
  const a = KEYS[Math.max(0, i - 1)], b = KEYS[i], c = KEYS[i + 1], d = KEYS[Math.min(KEYS.length - 1, i + 2)];
  let u = (t - b.t) / (c.t - b.t); u = Math.min(1, Math.max(0, u)); u = u * u * (3 - 2 * u) * 0.5 + u * 0.5;
  const va = a[key], vb = b[key], vc = c[key], vd = d[key];
  return Array.isArray(vb) ? vb.map((_, k) => cr(va[k], vb[k], vc[k], vd[k], u)) : cr(va, vb, vc, vd, u);
};
export const camAt = (t, st) => {
  const c = sample(t, 'c'), l = sample(t, 'l'), fov = sample(t, 'fov');
  const sh = 0.05 * Math.sin(t * 7.1) + 0.03 * Math.sin(t * 13.7);
  return { pos: [st.x + c[0], c[1] + sh, c[2]], look: [st.x + l[0], l[1], l[2]], fov, roll: 0.6 * Math.sin(t * 0.9), shadowExt: t > 14 ? 70 : 45 };
};

// ---------- cast (white round heads, warm clothes) ----------
const WHITE = '#fbfaf6';
const CAST = [
  { tunic: '#c0413c', hair: '#3d2c24' }, { tunic: '#3f6fb0', cap: '#e0a23a' }, { tunic: '#d9a441', dress: '#c25a7a', hair: '#2b211c' },
  { tunic: '#5d8a3a', hair: '#1e1714', stout: true }, { tunic: '#7b5ac9', hair: '#5a3b2a' }, { tunic: '#e07a36', cap: '#3b5b9a' },
  { tunic: '#2f8a86', hair: '#6b3f2a' }, { tunic: '#b8465f', hair: '#2b211c', dress: '#e6b0a0' }, { tunic: '#4b7198', moustache: '#4a3020', hair: '#34251e' },
  { tunic: '#d4523e', cap: '#f2d27a' }, { tunic: '#6f9a3e', hair: '#3d2c24' }, { tunic: '#9b5ac0', hair: '#1e1714' },
].map((o) => ({ ...o, skin: WHITE }));
const DRIVER = { tunic: '#2d3f63', cap: '#1d2a44', moustache: '#3a2a22', skin: WHITE, stout: true };
const EXPR = ['grin', 'laugh', 'grin', 'relief_open', 'laugh', 'grin', 'whistle', 'laugh', 'grin', 'laugh', 'relief_open', 'grin'];
const CM = 2.25, clipPy = 505;
const yAtPy = (py, s) => s * (CM * (1 - py / 1000) - 0.025 * CM);

export const actorsAt = (t, st, train, T) => {
  const out = [];
  const win = train.windows.filter((w) => w.side === -1 && /Coach/.test(w.name));
  win.forEach((w, i) => {
    if (i === 5 || i === 10) return; // two empty windows
    const o = CAST[i % CAST.length], s = 1.05, ph = i * 1.7;
    const waving = Math.sin(t * 0.6 + i) > -0.55; // most of them wave most of the time
    const wv = Math.round((Math.sin(t * 9 + ph) * 1.4) * 6) / 6, blink = ((t * 30 + i * 37) % 97) < 4 ? 1 : 0;
    const opts = { expr: EXPR[i], R: waving ? 'wave' : 'hang', L: i % 3 === 0 && waving ? 'wave' : 'hang', wv, blink, seed: 3 + i * 5, facing: i % 2 ? 1 : -1, look: -0.4 };
    const y0 = st.bob + w.bottom + 0.12 - yAtPy(clipPy, s) + 0.04 * Math.sin(t * 5 + i);
    out.push({ key: 'p' + i + JSON.stringify(opts), draw: (p) => T.romanFront(p, o, opts), clip: clipPy, x: st.x + w.x + (i % 2 ? 0.08 : -0.08), y: y0, z: w.z + 0.35, s });
  });
  // the driver leans out of the cab
  const cab = train.windows.filter((w) => w.side === -1 && /Cabin/.test(w.name)).sort((a, b) => b.x - a.x)[0];
  if (cab) {
    const opts = { expr: t < 1.4 ? 'whistle' : 'grin', R: t > 1.4 && t < 4.5 ? 'wave' : 'hang', wv: Math.round(Math.sin(t * 8) * 8) / 6, seed: 11, facing: 1 };
    out.push({ key: 'drv' + JSON.stringify(opts), draw: (p) => T.romanFront(p, DRIVER, opts), clip: clipPy, x: st.x + cab.x, y: st.bob + cab.bottom + 0.1 - yAtPy(clipPy, 1.05), z: cab.z + 0.4, s: 1.05 });
  }
  // people on the platform wave goodbye
  const P = [[-20, 0], [-14, 3], [-9, 6], [6, 1], [12, 8]];
  P.forEach(([x, k], i) => {
    const o = CAST[(k + 4) % CAST.length], opts = { expr: i % 2 ? 'laugh' : 'grin', R: 'wave', L: i === 2 ? 'wave' : 'hang', wv: Math.round(Math.sin(t * 8 + i) * 8) / 6, seed: 40 + i * 3, facing: -1 };
    out.push({ key: 'st' + i + JSON.stringify(opts), draw: (p) => T.romanFront(p, o, opts), x: STATION.x + x, y: 1.1, z: STATION.z + 1.2, s: 1.0 });
  });
  return out;
};
