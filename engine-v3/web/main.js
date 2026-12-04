// Cartoon engine v3: glTF models, painted backdrops, image textures, instanced forests, ink + glow post.
// A story (story.js) supplies camera, light and actors per frame. Deterministic: a frame depends only on its number.
import * as THREE from './lib/three.module.js';
import { GLTFLoader } from './lib/loaders/GLTFLoader.js';
import { mergeGeometries, toCreasedNormals } from './lib/utils/BufferGeometryUtils.js';
import * as T from './toon.js';
import * as S from './story.js';

const W = 1080, H = 1920;
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true });
renderer.setPixelRatio(1); renderer.setSize(W, H, false);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(48, W / H, 0.1, 3000);
const L = S.LOOK;
scene.fog = new THREE.Fog(L.fog, L.fogNear, L.fogFar);

// ---------- deterministic noise ----------
const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const vnoise = (x, y) => { const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1); return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v; };
const fbm = (x, y, o = 4) => { let s = 0, a = 0.5, f = 1, n = 0; for (let i = 0; i < o; i++) { s += a * vnoise(x * f, y * f); n += a; a *= 0.5; f *= 2.03; } return s / n; };
let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

// ---------- materials ----------
const grad = (() => { const d = new Uint8Array([74, 74, 74, 255, 170, 170, 170, 255, 255, 255, 255, 255]); const t = new THREE.DataTexture(d, 3, 1); t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true; return t; })();
const toon = (o) => new THREE.MeshToonMaterial({ gradientMap: grad, ...o });
const texLoader = new THREE.TextureLoader();
const loadTex = (u, rep = 1, srgb = true) => new Promise((res) => texLoader.load(u, (t) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep, rep); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; res(t); }));

// normal+depth pass (instancing aware); cards write black normals so world ink skips them
const ndMat = new THREE.ShaderMaterial({ side: THREE.DoubleSide,
  vertexShader: `varying vec3 vN; varying float vD; void main(){ vec3 p = position; vec3 n = normal;
  #ifdef USE_INSTANCING
    p = (instanceMatrix * vec4(p, 1.)).xyz; n = mat3(instanceMatrix) * n;
  #endif
    vN = normalize(normalMatrix * n); vec4 mv = modelViewMatrix * vec4(p, 1.); vD = -mv.z; gl_Position = projectionMatrix * mv; }`,
  fragmentShader: `varying vec3 vN; varying float vD; void main(){ vec3 n = normalize(vN); if(!gl_FrontFacing) n = -n; gl_FragColor = vec4(n * .5 + .5, vD); }` });
const cardNd = (map) => new THREE.ShaderMaterial({ uniforms: { map: { value: map } }, side: THREE.DoubleSide,
  vertexShader: `varying vec2 vUv; varying float vD; void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.); vD = -mv.z; gl_Position = projectionMatrix * mv; }`,
  fragmentShader: `uniform sampler2D map; varying vec2 vUv; varying float vD; void main(){ if(texture2D(map, vUv).a < .5) discard; gl_FragColor = vec4(0., 0., 0., vD); }` });

const add = (geo, mat, x = 0, y = 0, z = 0, parent = scene, cast = true) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = cast; m.receiveShadow = true; parent.add(m); return m; };

// ---------- sky dome + painted backdrop ----------
const skyU = { top: { value: new THREE.Color(L.skyTop) }, mid: { value: new THREE.Color(L.skyMid) }, hor: { value: new THREE.Color(L.skyHor) }, sunDir: { value: new THREE.Vector3() }, sunCol: { value: new THREE.Color(L.sunDisc) } };
const sky = new THREE.Mesh(new THREE.SphereGeometry(2000, 48, 24), new THREE.ShaderMaterial({ uniforms: skyU, side: THREE.BackSide, depthWrite: false, fog: false,
  vertexShader: `varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
  fragmentShader: `uniform vec3 top, mid, hor, sunDir, sunCol; varying vec3 vP; void main(){ vec3 d = normalize(vP); float h = max(d.y, 0.);
    float s = max(dot(d, sunDir), 0.); vec3 c = mix(hor, mid, smoothstep(0., .18, h)); c = mix(c, top, smoothstep(.15, .7, h));
    c = mix(c, mix(hor, sunCol, .55), pow(s, 6.) * (1. - smoothstep(0., .4, h)) * .7);
    if (d.y < 0.) c = hor; gl_FragColor = vec4(c, 1.); }` }));
sky.renderOrder = -10; sky.userData.sky = true; scene.add(sky);

const backdrop = new THREE.Group(); scene.add(backdrop);
let backMat;
const buildBackdrop = (tex) => {
  // band of the painting (sky, clouds, mountains) on a cylinder far away, centred on +X, edges fade into the sky dome
  const R = 1500, span = THREE.MathUtils.degToRad(S.BACKDROP.span), crop = S.BACKDROP.crop; // crop: fraction of image height used (top part)
  tex.repeat.set(1, crop); tex.offset.set(0, 1 - crop); tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  const aspect = (tex.image.width / (tex.image.height * crop)), h = R * span / aspect;
  const g = new THREE.CylinderGeometry(R, R, h, 96, 1, true, Math.PI / 2 - span / 2, span); // theta 0 = +z; centre on +x
  backMat = new THREE.ShaderMaterial({ uniforms: { map: { value: tex }, haze: { value: new THREE.Color(L.skyHor) }, hazeK: { value: S.BACKDROP.haze } }, side: THREE.BackSide, transparent: true, depthWrite: false, fog: false,
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
    fragmentShader: `uniform sampler2D map; uniform vec3 haze; uniform float hazeK; varying vec2 vUv; void main(){
      vec2 uv = vec2(1. - vUv.x, vUv.y); vec4 c = texture2D(map, vec2(uv.x, ${(1 - crop).toFixed(4)} + uv.y * ${crop.toFixed(4)}));
      float a = smoothstep(0., .14, uv.x) * smoothstep(1., .86, uv.x) * smoothstep(1., .72, uv.y);
      vec3 col = mix(c.rgb, haze, hazeK * (1. - uv.y));
      gl_FragColor = vec4(col, a); }` });
  const m = new THREE.Mesh(g, backMat); m.position.y = h / 2 + S.BACKDROP.y; m.renderOrder = -9; m.userData.sky = true; backdrop.add(m);
};

// ---------- lights ----------
const hemi = new THREE.HemisphereLight(L.hemiSky, L.hemiGround, L.hemiI); scene.add(hemi);
const sun = new THREE.DirectionalLight(L.sun, L.sunI); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.04;
scene.add(sun); scene.add(sun.target);
const fill = new THREE.DirectionalLight(L.fill, L.fillI); scene.add(fill); scene.add(fill.target);
const sunDir = (() => { const az = THREE.MathUtils.degToRad(L.lightAz), el = THREE.MathUtils.degToRad(L.lightEl); return new THREE.Vector3(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)); })();
const discDir = (() => { const az = THREE.MathUtils.degToRad(L.sunAz), el = THREE.MathUtils.degToRad(L.discEl); return new THREE.Vector3(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)); })();
skyU.sunDir.value.copy(discDir);
// sun disc: a flat bright disc + soft halo on the sky (no ink)
const sunDisc = new THREE.Mesh(new THREE.CircleGeometry(1, 64), new THREE.MeshBasicMaterial({ color: L.sunDisc, fog: false, depthWrite: false, transparent: true }));
sunDisc.renderOrder = -8; sunDisc.userData.sky = true; scene.add(sunDisc);

// ---------- terrain ----------
export const hgt = (x, z) => {
  const az = Math.abs(z), r = sstep(S.WORLD.corridor, S.WORLD.corridor + 55, az);
  let h = 34 * fbm(x * 0.006 + 3, z * 0.006 - 2) + 14 * fbm(x * 0.018, z * 0.018 + 9, 3);
  h = h * r - 9 * r * sstep(0.55, 0.2, fbm(x * 0.004, z * 0.004 + 4, 2)); // some valleys stay low (fields)
  h += sstep(160, 300, az) * 40 * fbm(x * 0.003 + 8, z * 0.003); // ridges far away
  return Math.max(h, 0);
};
const forestK = (x, z) => { const az = Math.abs(z); if (az < S.WORLD.corridor - 2) return 0; return sstep(0.42, 0.56, fbm(x * 0.011 + 21, z * 0.011 - 7, 3)); };
const buildTerrain = (detail) => {
  const X0 = S.WORLD.x0, X1 = S.WORLD.x1, Z = S.WORLD.z, nx = 260, nz = 150;
  const g = new THREE.PlaneGeometry(X1 - X0, Z * 2, nx, nz); g.rotateX(-Math.PI / 2); g.translate((X0 + X1) / 2, 0, 0);
  const p = g.attributes.position, col = new Float32Array(p.count * 3), uv = g.attributes.uv, c = new THREE.Color(), cG = new THREE.Color(L.grass), cF = new THREE.Color(L.field), cF2 = new THREE.Color(L.field2), cD = new THREE.Color(L.forestFloor), cB = new THREE.Color(L.ballast);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), az = Math.abs(z), h = hgt(x, z); p.setY(i, h - (az < 4.5 ? 0 : 0.05));
    const fieldN = fbm(x * 0.02 + 40, z * 0.02, 2), stripes = 0.5 + 0.5 * Math.sin((x * 0.7 + z * 0.35) * 0.35);
    c.copy(cG).lerp(cF, sstep(0.38, 0.55, fieldN)).lerp(cF2, sstep(0.6, 0.72, fieldN) * 0.8);
    c.multiplyScalar(0.93 + 0.07 * stripes);
    c.lerp(cD, forestK(x, z) * 0.85);
    if (az < 4.8) c.copy(cB);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    uv.setXY(i, x / 26, z / 26);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals();
  const m = add(g, toon({ vertexColors: true, map: detail }), 0, 0, 0, scene, false); return m;
};

// ---------- trees (instanced) ----------
const colorGeo = (geo, hex) => { const c = new THREE.Color(hex), n = geo.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; } geo.setAttribute('color', new THREE.BufferAttribute(a, 3)); return geo; };
const nonIdx = (g) => { g = g.index ? g.toNonIndexed() : g; if (g.attributes.uv) g.deleteAttribute('uv'); return g; };
const treeGeo = (kind, lod) => {
  const parts = [];
  const trunk = nonIdx(new THREE.CylinderGeometry(0.16, 0.24, kind === 'cyp' ? 1.4 : 2.2, 6)); trunk.translate(0, kind === 'cyp' ? 0.7 : 1.1, 0); parts.push(colorGeo(trunk, L.trunk));
  const det = lod ? 0 : 1;
  if (kind === 'oak') {
    for (const [x, y, z, r, k] of [[0, 3.0, 0, 1.7, 0], [0.9, 2.6, 0.3, 1.2, 1], [-0.8, 2.7, -0.2, 1.25, 1], [0.1, 3.9, -0.1, 1.15, 2]]) {
      if (lod && k === 1) continue;
      const s = nonIdx(new THREE.IcosahedronGeometry(r, det)); s.translate(x, y, z); parts.push(colorGeo(s, [L.leaf, L.leaf2, L.leafTop][k]));
    }
  } else if (kind === 'olive') {
    for (const [x, y, z, r, k] of [[0, 2.5, 0, 1.25, 0], [0.7, 2.3, 0.2, 0.9, 1], [-0.6, 2.4, -0.2, 0.95, 2]]) {
      if (lod && k === 1) continue; const s = nonIdx(new THREE.IcosahedronGeometry(r, det)); s.scale(1, 0.8, 1); s.translate(x, y, z); parts.push(colorGeo(s, [L.olive, L.olive2, L.olive][k]));
    }
  } else { // cypress
    const s = nonIdx(new THREE.SphereGeometry(1, lod ? 6 : 10, lod ? 5 : 9)); s.scale(0.85, 3.4, 0.85); s.translate(0, 4.2, 0); parts.push(colorGeo(s, L.cypress));
  }
  const g = mergeGeometries(parts); g.computeVertexNormals(); return g;
};
const forest = [];
const buildForest = () => {
  const lists = { oak: [[], []], olive: [[], []], cyp: [[], []] }, X0 = S.WORLD.treeX0, X1 = S.WORLD.treeX1;
  seed = 99;
  for (let x = X0; x < X1; x += 3.2) for (let z = -S.WORLD.z + 6; z < S.WORLD.z - 6; z += 3.2) {
    const jx = x + (rnd() - 0.5) * 3, jz = z + (rnd() - 0.5) * 3, az = Math.abs(jz);
    if (az < S.WORLD.corridor - 1) { rnd(); rnd(); continue; }
    const far = az > 90 || jx > 380, k = forestK(jx, jz), roll = rnd(), keep = far ? (roll < k * 0.5) : (roll < k * 0.95 + 0.012);
    const r2 = rnd(); if (!keep) continue;
    if (far && (Math.floor(jx / 3.2) + Math.floor(jz / 3.2)) % 2) continue;
    const kind = r2 < 0.14 ? 'cyp' : (az < 40 && r2 > 0.8 ? 'olive' : 'oak');
    const s = (far ? 1.9 : 1.15) * (0.75 + 0.5 * hash(jx, jz)), y = hgt(jx, jz) - 0.2;
    lists[kind][far ? 1 : 0].push([jx, y, jz, s, hash(jz, jx) * 6.28]);
  }
  // cypress rows along the track and the station road (like the painting)
  for (let x = S.WORLD.cypRow[0]; x < S.WORLD.cypRow[1]; x += 7) for (const zz of [-S.WORLD.corridor + 3, S.WORLD.corridor + 4]) if (hash(x, zz) > 0.35) lists.cyp[0].push([x, hgt(x, zz), zz + (hash(zz, x) - 0.5) * 2, 1.0 + 0.3 * hash(x + 1, zz), 0]);
  const mat = toon({ vertexColors: true }), M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), V = new THREE.Vector3(), SC = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  let total = 0;
  for (const kind of ['oak', 'olive', 'cyp']) for (const lod of [0, 1]) {
    const arr = lists[kind][lod]; if (!arr.length) continue; total += arr.length;
    const im = new THREE.InstancedMesh(treeGeo(kind, lod), mat, arr.length);
    arr.forEach(([x, y, z, s, r], i) => { Q.setFromAxisAngle(up, r); V.set(x, y, z); SC.set(s, s * (0.9 + 0.2 * hash(x, s)), s); M4.compose(V, Q, SC); im.setMatrixAt(i, M4); });
    im.castShadow = !lod; im.receiveShadow = true; im.frustumCulled = false; scene.add(im); forest.push(im);
  }
  return total;
};

// ---------- track ----------
const buildTrack = (S3) => {
  const X0 = S.WORLD.x0 + 20, X1 = S.WORLD.x1 - 50, len = X1 - X0, cx = (X0 + X1) / 2;
  const bal = new THREE.Shape(); bal.moveTo(-3.6, 0); bal.lineTo(3.6, 0); bal.lineTo(2.6, 0.22); bal.lineTo(-2.6, 0.22); bal.closePath();
  const bg = new THREE.ExtrudeGeometry(bal, { depth: len, bevelEnabled: false }); bg.rotateY(Math.PI / 2); bg.translate(X0, 0, 0);
  add(bg, toon({ color: L.ballast }), 0, 0, 0, scene, false);
  const railMat = toon({ color: '#6d6672' }), railTop = toon({ color: '#c9c2c8' });
  for (const z of [-0.72 * S3, 0.72 * S3]) {
    add(new THREE.BoxGeometry(len, 0.3, 0.26), railMat, cx, 0.75, z);
    add(new THREE.BoxGeometry(len, 0.05, 0.27), railTop, cx, 0.92, z, scene, false);
  }
  const n = Math.floor(len / 1.8), sl = new THREE.InstancedMesh(new THREE.BoxGeometry(0.7, 0.32, 6.0), toon({ color: '#6b4a34' }), n), M4 = new THREE.Matrix4();
  for (let i = 0; i < n; i++) { M4.makeTranslation(X0 + i * 1.8, 0.38, 0); sl.setMatrixAt(i, M4); }
  sl.receiveShadow = true; sl.castShadow = false; sl.frustumCulled = false; scene.add(sl);
  // telegraph poles along the near side
  const poleM = toon({ color: '#5a3c2c' });
  for (let x = X0; x < X1; x += 38) { const g = new THREE.Group(); g.position.set(x, 0, 8.6); scene.add(g); add(new THREE.CylinderGeometry(0.13, 0.17, 8, 6), poleM, 0, 4, 0, g); add(new THREE.BoxGeometry(0.14, 0.14, 1.6), poleM, 0, 7.4, 0, g); }
};

// ---------- station (stone tiles) ----------
const buildStation = (tiles) => {
  const st = S.STATION; if (!st) return;
  const g = new THREE.Group(); g.position.set(st.x, 0, st.z); scene.add(g);
  const len = st.len, topM = toon({ map: tiles }), sideM = toon({ color: '#b07a52' });
  tiles.repeat.set(len / 4, 2);
  const plat = add(new THREE.BoxGeometry(len, 1.1, 6), [sideM, sideM, topM, sideM, sideM, sideM], 0, 0.55, 0, g);
  const wallM = toon({ color: '#efd9b4' }), roofM = toon({ color: '#c0563a' }), doorM = toon({ color: '#6b3a2a' }), winM = toon({ color: '#3b2a3a' });
  const house = new THREE.Group(); house.position.set(st.house, 1.1, st.side * 1.2); g.add(house);
  add(new THREE.BoxGeometry(9, 4.6, 4.2), wallM, 0, 2.3, 0, house);
  const roof = add(new THREE.ConeGeometry(6.6, 2.4, 4), roofM, 0, 5.8, 0, house); roof.rotation.y = Math.PI / 4; roof.scale.set(1, 1, 0.55);
  add(new THREE.BoxGeometry(1.4, 2.6, 0.1), doorM, 0, 1.3, -st.side * 2.12, house);
  for (const x of [-3, 3]) add(new THREE.BoxGeometry(1.3, 1.3, 0.1), winM, x, 2.6, -st.side * 2.12, house);
  add(new THREE.BoxGeometry(0.9, 1.6, 0.9), wallM, 2.6, 6.2, 0, house);
  const lampM = toon({ color: '#2f2a35' }), glass = new THREE.MeshBasicMaterial({ color: '#ffe3a0' });
  for (const x of st.lamps) { add(new THREE.CylinderGeometry(0.08, 0.1, 4, 6), lampM, x, 3.1, -st.side * 2.2, g); add(new THREE.BoxGeometry(0.45, 0.6, 0.45), glass, x, 5.3, -st.side * 2.2, g); }
  for (const x of st.benches) { add(new THREE.BoxGeometry(2.2, 0.14, 0.6), toon({ color: '#8a5a36' }), x, 1.6, st.side * 0.4, g); add(new THREE.BoxGeometry(2.2, 0.6, 0.12), toon({ color: '#8a5a36' }), x, 2.0, st.side * 0.7, g); }
};

// ---------- rock cutting (rock texture) ----------
const buildRocks = (rock) => {
  const mat = toon({ map: rock });
  for (const R of S.ROCKS) {
    const g = new THREE.BoxGeometry(R.len, R.h, R.w, Math.ceil(R.len / 3), 6, 4), p = g.attributes.position, uv = g.attributes.uv, n = g.attributes.normal;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), top = (y + R.h / 2) / R.h;
      const bump = (fbm(x * 0.15 + R.x, z * 0.15) - 0.5) * 2.2 * top;
      p.setY(i, y + (y > 0 ? (fbm(x * 0.05 + R.x, 1.3) - 0.5) * R.h * 0.5 : 0));
      p.setZ(i, z + bump * Math.sign(z || 1) * 0.6);
      const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i));
      uv.setXY(i, ay > 0.5 ? x / 10 : (ax > 0.5 ? z / 10 : x / 10), ay > 0.5 ? z / 10 : y / 6);
    }
    g.computeVertexNormals();
    add(g, mat, R.x, R.h / 2 - 0.4, R.z, scene, true);
  }
};

// ---------- clouds (toon puffs, lit by the sunset) ----------
const buildClouds = () => {
  const mat = toon({ color: L.cloud, fog: false, emissive: L.cloudGlow, emissiveIntensity: 0.35 });
  for (const C of S.CLOUDS) {
    const g = new THREE.Group(); g.position.set(...C.p); g.scale.setScalar(C.s); scene.add(g);
    for (let i = 0; i < 6; i++) { const m = add(new THREE.IcosahedronGeometry(1, 2), mat, (i - 2.5) * 1.5, (i % 2) * 0.6 + (i === 2 || i === 3 ? 0.9 : 0), (hash(i, C.s) - 0.5) * 1.2, g, false); m.scale.set(1.5 + hash(C.s, i), 1 + 0.6 * hash(i, i), 1.2); }
    const base = add(new THREE.CylinderGeometry(5.5, 5.5, 0.8, 24), mat, 0, -0.6, 0, g, false); base.scale.set(1.3, 1, 0.5);
  }
};

// ---------- train (glTF) ----------
const train = { root: new THREE.Group(), wheels: [], cranks: [], chimney: new THREE.Vector3(), len: 0, front: 0 };
scene.add(train.root);
const loadTrain = async () => {
  const gl = await new GLTFLoader().loadAsync('assets/train/train.gltf');
  const S3 = S.TRAIN.scale, model = new THREE.Group(); model.rotation.x = -Math.PI / 2; model.scale.setScalar(S3); train.root.add(model);
  const mat = toon({ vertexColors: true }), glassM = toon({ color: '#3a2638' });
  const meshes = []; gl.scene.traverse((o) => { if (o.isMesh) meshes.push(o); });
  const byName = {}; meshes.forEach((m) => { byName[m.name] = m; });
  const centre = (m) => { m.geometry.computeBoundingBox(); return m.geometry.boundingBox.getCenter(new THREE.Vector3()); };
  const radius = (m) => { const b = m.geometry.boundingBox; return (b.max.z - b.min.z) / 2; };
  const prep = (m) => {
    let g = m.geometry; g.deleteAttribute('normal'); g = toCreasedNormals(g, THREE.MathUtils.degToRad(35)); m.geometry = g;
    m.material = /Glass/.test(m.name) ? glassM : mat; m.castShadow = m.receiveShadow = true;
  };
  for (const m of meshes) {
    if (/^Rail|Track_Sleeper/.test(m.name)) continue;
    prep(m); model.add(m);
  }
  // extra coaches: clone the passenger coach and its coupler
  const coachParts = meshes.filter((m) => /^Coach_|^Passenger_Coach|^Tender_Coach_Coupler/.test(m.name));
  for (let k = 1; k <= S.TRAIN.extraCoaches; k++) for (const m of coachParts) {
    const c = m.clone(); c.name = m.name + '#' + k; c.position.x -= S.TRAIN.coachPitch * k; model.add(c);
  }
  // wheel pivots: every wheel-like part rotates around the centre of its wheel (axle along model y)
  const all = []; model.traverse((o) => { if (o.isMesh) all.push(o); });
  const groups = {};
  for (const m of all) {
    const base = m.name.split('#')[0], k = m.name.includes('#') ? +m.name.split('#')[1] : 0;
    let mm = base.match(/^(Driving_Wheel|Wheel_Rim|Wheel_Hub|Wheel_Spoke)_(-?1)_(\d)/);
    let key = mm ? `D${mm[2]}_${mm[3]}` : null;
    if (!key) { mm = base.match(/^(Front_Bogie_Wheel|Front_Bogie_Rim)_(-?1)_(\d)/); if (mm) key = `F${mm[2]}_${mm[3]}`; }
    if (!key) { mm = base.match(/^(Tender_Wheel|Tender_Wheel_Rim)_(-?1)_(\d)/); if (mm) key = `T${mm[2]}_${mm[3]}`; }
    if (!key) { mm = base.match(/^(Coach_Wheel|Coach_Wheel_Rim)_(-?1)_(\d)/); if (mm) key = `C${mm[2]}_${mm[3]}_${k}`; }
    if (key) (groups[key] = groups[key] || []).push(m);
  }
  for (const key in groups) {
    const ms = groups[key], main = ms.find((m) => /Driving_Wheel|Front_Bogie_Wheel|Tender_Wheel_-?1|Coach_Wheel_-?1/.test(m.name)) || ms[0];
    const c = centre(main).add(main.position), r = radius(main);
    const piv = new THREE.Group(); piv.position.set(c.x, 0, c.z); model.add(piv);
    for (const m of ms) { m.position.x -= c.x; m.position.z -= c.z; piv.add(m); }
    train.wheels.push({ piv, r: r * S3 });
  }
  // connecting rods + pins: move on a crank circle, phase 90 deg between sides
  for (const side of [-1, 1]) {
    const parts = all.filter((m) => new RegExp(`^(Connecting_Rod|Rod_Pin)_${side}_`).test(m.name));
    const g = new THREE.Group(); model.add(g); parts.forEach((m) => g.add(m));
    train.cranks.push({ g, phase: side > 0 ? Math.PI / 2 : 0, r: 0.17 });
  }
  const lip = byName['Chimney_Lip']; const cl = centre(lip); train.chimney.set(cl.x * S3, cl.z * S3 + 0.2, -cl.y * S3);
  train.front = 2.96 * S3; train.drive = (0.48) * S3;
  // passenger window slots (world-space offsets in the train group), near side = model y<0 = world +z
  train.windows = [];
  for (const m of all) { const mm = m.name.match(/^(Coach_Window_Glass|Cabin_Window_Glass)_(-?1)_(\d)(#\d)?$/); if (!mm) continue;
    const b = centre(m).add(m.position); train.windows.push({ name: m.name, side: +mm[2], x: b.x * S3, y: b.z * S3, z: -b.y * S3, bottom: (b.z - 0.185) * S3 }); }
  train.windows.sort((a, b) => b.x - a.x);
};

// ---------- character cards ----------
const CW = 900, CH = 1500, CM = 2.25;
const cardGeo = new THREE.PlaneGeometry(CM * 0.6, CM); cardGeo.translate(0, CM / 2 - CM * 0.025, 0);
class Card {
  constructor() {
    const c = document.createElement('canvas'); c.width = CW; c.height = CH; this.c = c; this.g = c.getContext('2d');
    this.t = new THREE.CanvasTexture(c); this.t.colorSpace = THREE.SRGBColorSpace; this.t.anisotropy = 4;
    this.mat = new THREE.MeshBasicMaterial({ map: this.t, transparent: true, alphaTest: 0.02, side: THREE.DoubleSide, fog: true });
    this.mesh = new THREE.Mesh(cardGeo, this.mat); this.mesh.userData.nd = cardNd(this.t); this.mesh.castShadow = false;
    scene.add(this.mesh); this.key = ''; this.mesh.visible = false;
  }
  draw(key, fn, clipY) {
    if (key === this.key) return; this.key = key;
    const g = this.g; g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, CW, CH); g.setTransform(CW / 600, 0, 0, CH / 1000, 0, 0);
    fn(new T.Pen(g));
    if (clipY != null) { g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, clipY * CH / 1000, CW, CH); }
    this.t.needsUpdate = true;
  }
}
const cards = []; const getCard = (i) => cards[i] || (cards[i] = new Card());
const drawActors = (list) => {
  cards.forEach((c) => { c.mesh.visible = false; });
  list.forEach((a, i) => {
    const c = getCard(i); c.draw(a.key, a.draw, a.clip); c.mesh.visible = true;
    c.mesh.position.set(a.x, a.y, a.z); const s = a.s || 1; c.mesh.scale.set(s * (a.flip ? -1 : 1), s, s);
    c.mesh.rotation.set(0, Math.atan2(camera.position.x - a.x, camera.position.z - a.z), 0); c.mesh.renderOrder = 2;
  });
};

// ---------- smoke puffs ----------
const puffMat = toon({ color: L.smoke, emissive: L.smokeGlow, emissiveIntensity: 0.25 }), puffGeo = new THREE.IcosahedronGeometry(1, 2), puffs = [];
const puffNd = new THREE.ShaderMaterial({ vertexShader: `varying float vD; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.); vD = -mv.z; gl_Position = projectionMatrix * mv; }`, fragmentShader: `varying float vD; void main(){ gl_FragColor = vec4(0., 0., 0., vD); }` });
for (let i = 0; i < 70; i++) { const m = add(puffGeo, puffMat, 0, -100, 0, scene, true); m.visible = false; m.userData.nd = puffNd; puffs.push(m); }

// ---------- post: ink + grade + sun glow ----------
const rtColor = new THREE.WebGLRenderTarget(W, H, { samples: 4, type: THREE.HalfFloatType });
const rtNd = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
const fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const inkU = { col: { value: rtColor.texture }, nd: { value: rtNd.texture }, res: { value: new THREE.Vector2(W, H) }, px: { value: 1.7 }, sat: { value: L.sat }, vig: { value: 0.28 },
  sunUv: { value: new THREE.Vector2() }, sunOn: { value: 0 }, glow: { value: new THREE.Color(L.glow) }, glowK: { value: L.glowK }, lift: { value: new THREE.Color(L.lift) }, fade: { value: 0 } };
const inkScene = new THREE.Scene(); inkScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms: inkU, depthTest: false,
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`,
  fragmentShader: `uniform sampler2D col, nd; uniform vec2 res, sunUv; uniform float px, sat, vig, sunOn, glowK, fade; uniform vec3 glow, lift; varying vec2 vUv;
  float edgeAt(vec2 uv, float r){
    vec4 c = texture2D(nd, uv); if (dot(c.rgb, c.rgb) < .01) return 0.; float d = c.a; vec3 n = c.rgb * 2. - 1.;
    float e = 0.; float rr = r * clamp(9. / d, .6, 1.3);
    for (int i = 0; i < 16; i++){ float a = float(i) * .785398 + (i > 7 ? .39 : 0.); float k = i > 7 ? .5 : 1.;
      vec2 o = vec2(cos(a), sin(a)) * rr * k / res; vec4 s = texture2D(nd, uv + o); float ds = s.a; bool card = dot(s.rgb, s.rgb) < .01;
      if (card && ds > 0.) continue; if (card) ds = 1e5; vec3 ns = s.rgb * 2. - 1.;
      e = max(e, smoothstep(.008, .025, (ds - d) / d));
      if (!card && abs(ds - d) / d < .05) e = max(e, smoothstep(.86, .7, dot(n, ns)) * .85); }
    return e * (1. - smoothstep(120., 700., d) * .85);
  }
  void main(){
    vec3 c = texture2D(col, vUv).rgb; float e = edgeAt(vUv, px);
    c = mix(c, vec3(.05, .02, .07), e);
    vec2 q = (vUv - sunUv) * vec2(res.x / res.y, 1.); float d = length(q);
    c += glow * sunOn * glowK * (exp(-d * 9.) * .9 + exp(-d * 2.6) * .35);
    float l = dot(c, vec3(.299, .587, .114)); c = mix(vec3(l), c, sat); c += lift;
    vec2 v = vUv - .5; c *= 1. - vig * dot(v * vec2(1., .7), v * vec2(1., .7)) * 2.2;
    c *= 1. - fade;
    gl_FragColor = linearToOutputTexel(vec4(c, 1.)); }` })));

const swapForNd = (on) => {
  scene.traverse((o) => { if (!o.isMesh) return;
    if (on) { o.userData.mat0 = o.material; if (o.userData.sky) { o.userData.vis0 = o.visible; o.visible = false; return; } o.material = o.userData.nd || ndMat; }
    else { o.material = o.userData.mat0; if (o.userData.vis0 !== undefined) { o.visible = o.userData.vis0; delete o.userData.vis0; } } });
};

// ---------- per frame ----------
const tmp = new THREE.Vector3();
window.renderFrame = (f) => {
  const t = f / S.FPS, st = S.trainAt(t);
  train.root.position.set(st.x, st.bob, 0); train.root.rotation.z = st.pitch;
  for (const w of train.wheels) w.piv.rotation.y = st.dist / w.r;
  const th = st.dist / train.drive;
  for (const c of train.cranks) c.g.position.set(c.r * Math.cos(th + c.phase) - c.r, 0, c.r * Math.sin(th + c.phase));
  const camPos = new THREE.Vector3(...S.camAt(t, st).pos);
  // smoke: puff i was emitted at time te from the chimney position of that time
  const P = S.SMOKE; let used = 0;
  for (let i = 0; i < puffs.length; i++) {
    const te = Math.floor(t / P.every) * P.every - i * P.every, age = t - te; const m = puffs[i];
    if (te < -P.life || age > P.life) { m.visible = false; continue; }
    const s0 = S.trainAt(te), k = age / P.life, h1 = hash(te * 13.1, 2.7), h2 = hash(te * 7.3, 9.1);
    const burst = S.burstAt ? S.burstAt(te) : 1;
    m.position.set(s0.x + train.chimney.x - P.wind * age + (h1 - 0.5) * 1.5 * k, train.chimney.y + P.rise * age * (1 - 0.35 * k) + 0.4, (h2 - 0.5) * 3 * k + P.drift * age);
    const r = (P.r0 + (P.r1 - P.r0) * Math.sqrt(k)) * burst * (1 - sstep(0.75, 1, k)) * (0.8 + 0.4 * h1);
    m.scale.set(r, r * 0.85, r); m.rotation.set(h1 * 6, h2 * 6, 0); m.visible = r > 0.05 && m.position.distanceTo(camPos) > r + 3.5; used++;
  }
  // camera
  const C = S.camAt(t, st);
  camera.position.set(...C.pos); camera.lookAt(...C.look); camera.rotateZ(THREE.MathUtils.degToRad(C.roll || 0)); camera.fov = C.fov; camera.updateProjectionMatrix(); camera.updateMatrixWorld();
  sky.position.copy(camera.position); backdrop.position.set(camera.position.x, 0, camera.position.z);
  sunDisc.position.copy(camera.position).addScaledVector(discDir, 1400); sunDisc.lookAt(camera.position); sunDisc.scale.setScalar(L.discR);
  // light follows the action
  const focus = new THREE.Vector3(...C.look);
  sun.position.copy(focus).addScaledVector(sunDir, 150); sun.target.position.copy(focus);
  const sc = sun.shadow.camera, ext = C.shadowExt || 45; sc.left = -ext; sc.right = ext; sc.top = ext; sc.bottom = -ext; sc.near = 1; sc.far = 400; sc.updateProjectionMatrix();
  fill.position.copy(camera.position); fill.target.position.copy(focus);
  // actors
  drawActors(S.actorsAt(t, st, train, T));
  // sun on screen
  tmp.copy(camera.position).addScaledVector(discDir, 1400).project(camera);
  const vis = tmp.z < 1 && Math.abs(tmp.x) < 1.6 && Math.abs(tmp.y) < 1.6 ? 1 : 0; inkU.sunUv.value.set(tmp.x * 0.5 + 0.5, tmp.y * 0.5 + 0.5); inkU.sunOn.value = vis;
  inkU.fade.value = C.fade || 0;
  // passes
  renderer.setRenderTarget(rtColor); renderer.setClearColor(0x000000, 1); renderer.clear(); renderer.render(scene, camera);
  const fog = scene.fog; scene.fog = null; renderer.shadowMap.autoUpdate = false;
  swapForNd(true); renderer.setRenderTarget(rtNd); renderer.setClearColor(0x000000, 0); renderer.clear(); renderer.render(scene, camera); swapForNd(false);
  scene.fog = fog; renderer.shadowMap.autoUpdate = true;
  renderer.setRenderTarget(null); renderer.render(inkScene, fsCam);
  return true;
};

// ---------- boot ----------
(async () => {
  try {
    const [detail, back, tiles, rock] = await Promise.all([loadTex('assets/field_detail.jpg', 1), loadTex('assets/backdrop.jpg', 1), loadTex('assets/tiles.jpg', 1), loadTex('assets/rock.jpg', 1)]);
    buildBackdrop(back); buildTerrain(detail); const n = buildForest(); buildTrack(S.TRAIN.scale); buildStation(tiles); buildRocks(rock); buildClouds();
    await loadTrain();
    console.log('trees', n, 'wheels', train.wheels.length, 'windows', train.windows.length);
    window.ready = true;
  } catch (e) { window.err = String(e && e.stack || e); console.log('ERR', window.err); }
})();
