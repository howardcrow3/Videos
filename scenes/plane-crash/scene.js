// A small plane flies into a mountainside and explodes. 5 seconds.
//
// Every frame is a pure function of time: window.renderFrame(t) poses the whole
// scene for time t (seconds) and draws it, so the render script can step through
// frames at any rate and always get the same video. Open this page in a browser
// without the script and it plays in real time on a loop.
import * as THREE from 'three';

const WIDTH = 1280;
const HEIGHT = 720;
const DURATION = 5;
const IMPACT_T = 3.4;

// ---------- deterministic randomness and noise ----------
function mulberry32(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(1337);
const range = (a, b) => a + (b - a) * rand();

function hash2(x, z) {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function valueNoise(x, z) {
  const xi = Math.floor(x), zi = Math.floor(z);
  const xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
  const a = hash2(xi, zi), b = hash2(xi + 1, zi);
  const c = hash2(xi, zi + 1), d = hash2(xi + 1, zi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, z) {
  let sum = 0, amp = 1, freq = 1, norm = 0;
  for (let i = 0; i < 5; i++) {
    sum += amp * valueNoise(x * freq, z * freq);
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

// Terrain height: one big peak, a smaller shoulder, rolling foothills.
function terrainHeight(x, z) {
  const peak = 62 * Math.exp(-(x * x + z * z) / (2 * 26 * 26));
  const sx = x - 30, sz = z + 22;
  const shoulder = 34 * Math.exp(-(sx * sx + sz * sz) / (2 * 20 * 20));
  const rough = (fbm(x * 0.045 + 10, z * 0.045 - 4) - 0.5) * 26;
  const ridges = (1 - Math.abs(fbm(x * 0.09, z * 0.09) * 2 - 1)) * 7;
  const mountain = Math.max(peak, shoulder);
  const weight = Math.min(1, mountain / 25 + 0.25);
  return mountain + (rough + ridges) * weight;
}

// ---------- renderer, scene, camera ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(WIDTH, HEIGHT);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const skyColor = new THREE.Color(0x9cc8ec);
scene.background = skyColor;
scene.fog = new THREE.Fog(0xb9d6ee, 120, 420);

const camera = new THREE.PerspectiveCamera(45, WIDTH / HEIGHT, 0.5, 1000);

// Sky dome with a vertical gradient.
{
  const geo = new THREE.SphereGeometry(600, 32, 16);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      top: { value: new THREE.Color(0x3d7fd1) },
      bottom: { value: new THREE.Color(0xcfe4f5) },
    },
    vertexShader: `varying vec3 vPos; void main(){ vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform vec3 top; uniform vec3 bottom; varying vec3 vPos;
      void main(){ float h = clamp(normalize(vPos).y * 1.6 + 0.1, 0.0, 1.0); gl_FragColor = vec4(mix(bottom, top, h), 1.0); }`,
  });
  scene.add(new THREE.Mesh(geo, mat));
}

// Lights.
scene.add(new THREE.HemisphereLight(0xcfe6ff, 0x5a4a3a, 0.9));
const sun = new THREE.DirectionalLight(0xfff1dc, 2.4);
sun.position.set(-80, 120, 90);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -110, right: 110, top: 110, bottom: -110, near: 1, far: 400 });
sun.shadow.bias = -0.0008;
scene.add(sun);

// ---------- terrain ----------
{
  const size = 420, seg = 220;
  const geo = new THREE.PlaneGeometry(size, size, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const grass = new THREE.Color(0x5d7a3a), dirt = new THREE.Color(0x7a6a52);
  const rock = new THREE.Color(0x6e6862), darkRock = new THREE.Color(0x4f4a46);
  const snow = new THREE.Color(0xf4f7fb);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const y = terrainHeight(x, z);
    pos.setY(i, y);
    const n = fbm(x * 0.2, z * 0.2);
    if (y > 46 + n * 8) c.copy(snow);
    else if (y > 22 + n * 6) c.copy(rock).lerp(darkRock, n);
    else if (y > 9 + n * 5) c.copy(dirt).lerp(rock, n);
    else c.copy(grass).lerp(dirt, n * 0.6);
    colors.set([c.r, c.g, c.b], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.95 }),
  );
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  scene.add(mesh);
}

// A few low-poly clouds.
{
  const cloudMat = new THREE.MeshStandardMaterial({ color: 0xffffff, flatShading: true, roughness: 1 });
  const puff = new THREE.IcosahedronGeometry(1, 1);
  const spots = [[-90, 78, -120], [40, 92, -170], [130, 70, -90], [-170, 85, -40], [-20, 100, -230]];
  for (const [x, y, z] of spots) {
    const g = new THREE.Group();
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(puff, cloudMat);
      m.position.set(range(-12, 12), range(-2, 3), range(-5, 5));
      m.scale.setScalar(range(5, 10));
      g.add(m);
    }
    g.position.set(x, y, z);
    scene.add(g);
  }
}

// ---------- the plane ----------
const plane = new THREE.Group();
let propeller;
{
  const white = new THREE.MeshStandardMaterial({ color: 0xf2f2f0, roughness: 0.5, metalness: 0.1, flatShading: true });
  const red = new THREE.MeshStandardMaterial({ color: 0xc8202a, roughness: 0.5, flatShading: true });
  const glass = new THREE.MeshStandardMaterial({ color: 0x223344, roughness: 0.2, metalness: 0.6 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.6 });
  const add = (geo, mat, x, y, z) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    plane.add(m);
    return m;
  };
  // Nose points along +Z, so Object3D.lookAt aims it.
  const body = add(new THREE.CylinderGeometry(0.55, 0.3, 6, 10), white, 0, 0, 0);
  body.rotation.x = Math.PI / 2;
  const nose = add(new THREE.ConeGeometry(0.55, 1.1, 10), red, 0, 0, 3.55);
  nose.rotation.x = Math.PI / 2;
  add(new THREE.BoxGeometry(0.62, 0.12, 4.2), red, 0, 0, 0).scale.set(1.8, 1, 1); // stripe
  add(new THREE.SphereGeometry(0.42, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2), glass, 0, 0.35, 1.3).scale.set(1, 0.8, 1.8);
  add(new THREE.BoxGeometry(8.5, 0.14, 1.3), white, 0, 0.05, 0.6);
  add(new THREE.BoxGeometry(1.0, 0.16, 1.32), red, 3.9, 0.05, 0.6);
  add(new THREE.BoxGeometry(1.0, 0.16, 1.32), red, -3.9, 0.05, 0.6);
  add(new THREE.BoxGeometry(3, 0.1, 0.8), white, 0, 0.1, -2.7);
  add(new THREE.BoxGeometry(0.12, 1.3, 0.9), red, 0, 0.75, -2.75);
  propeller = new THREE.Group();
  propeller.position.set(0, 0, 4.15);
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.4, 0.06), dark);
  propeller.add(blade);
  const blade2 = blade.clone();
  blade2.rotation.z = Math.PI / 2;
  propeller.add(blade2);
  plane.add(propeller);
}
scene.add(plane);

// Flight path: a straight, slightly descending line that meets the slope at IMPACT_T.
const impact = new THREE.Vector3(-27, 0, 15);
impact.y = terrainHeight(impact.x, impact.z) + 0.6;
const start = new THREE.Vector3(-160, impact.y + 16, 72);
const flightDir = impact.clone().sub(start).normalize();

function planePosition(t) {
  const k = Math.min(t, IMPACT_T) / IMPACT_T;
  return start.clone().lerp(impact, k);
}

// Outward direction from the slope at the impact point (away from the peak, plus up).
const slopeOut = new THREE.Vector3(impact.x, 0, impact.z).normalize().multiplyScalar(0.8).add(new THREE.Vector3(0, 1, 0)).normalize();

// ---------- explosion ----------
const flash = new THREE.PointLight(0xffa040, 0, 160, 1.6);
flash.position.copy(impact).addScaledVector(slopeOut, 3);
scene.add(flash);

const fireGeo = new THREE.IcosahedronGeometry(1, 1);
const fireballs = [];
for (let i = 0; i < 70; i++) {
  const dir = new THREE.Vector3(range(-1, 1), range(-0.2, 1), range(-1, 1)).normalize();
  dir.addScaledVector(slopeOut, 1.3).normalize();
  const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false, fog: false });
  const mesh = new THREE.Mesh(fireGeo, mat);
  mesh.visible = false;
  scene.add(mesh);
  fireballs.push({
    mesh, mat, dir,
    delay: range(0, 0.3),
    dist: range(4, 15),
    rise: range(1.5, 5),
    size: range(1.6, 4.2),
    life: range(0.7, 1.5),
    spin: range(-2, 2),
  });
}

const smokeGeo = new THREE.IcosahedronGeometry(1, 1);
const smokes = [];
for (let i = 0; i < 70; i++) {
  const mat = new THREE.MeshStandardMaterial({ color: 0x2a2725, transparent: true, depthWrite: false, flatShading: true, roughness: 1 });
  const mesh = new THREE.Mesh(smokeGeo, mat);
  mesh.visible = false;
  scene.add(mesh);
  const offset = new THREE.Vector3(range(-1, 1), range(0, 1), range(-1, 1)).normalize().addScaledVector(slopeOut, 1).normalize();
  smokes.push({
    mesh, mat, offset,
    delay: range(0.1, 1.1),
    spread: range(3, 10),
    rise: range(4, 9),
    size: range(3, 6.5),
    shade: range(0.6, 1.3),
  });
}

// Debris: pieces of the plane thrown out, falling under gravity until they hit the ground.
const GRAVITY = -22;
const debrisColors = [0xf2f2f0, 0xf2f2f0, 0xc8202a, 0x333333];
const debris = [];
for (let i = 0; i < 55; i++) {
  const mat = new THREE.MeshStandardMaterial({ color: debrisColors[i % debrisColors.length], flatShading: true, roughness: 0.6 });
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(range(0.2, 1.1), range(0.08, 0.3), range(0.2, 0.9)), mat);
  mesh.castShadow = true;
  mesh.visible = false;
  scene.add(mesh);
  const v = new THREE.Vector3(range(-1, 1), range(0.1, 1.2), range(-1, 1)).normalize();
  v.addScaledVector(slopeOut, 0.9).addScaledVector(flightDir, -0.3).normalize().multiplyScalar(range(10, 30));
  // Find when it lands, so it stops there instead of sinking into the hill.
  let landT = 3, p = impact.clone(), vel = v.clone();
  for (let s = 0.02; s < 3; s += 0.01) {
    vel.y += GRAVITY * 0.01;
    p.addScaledVector(vel, 0.01);
    if (s > 0.1 && p.y < terrainHeight(p.x, p.z) + 0.15) { landT = s; break; }
  }
  debris.push({ mesh, v, landT, spin: new THREE.Vector3(range(-9, 9), range(-9, 9), range(-9, 9)) });
}

// ---------- posing ----------
const fireColor = new THREE.Color();
const C_WHITE = new THREE.Color(0xfff8e0), C_YELLOW = new THREE.Color(0xffc23a);
const C_ORANGE = new THREE.Color(0xff6a10), C_RED = new THREE.Color(0xc0300c), C_SMOKE = new THREE.Color(0x2b2622);
function fireRamp(f, out) {
  if (f < 0.12) return out.copy(C_WHITE).lerp(C_YELLOW, f / 0.12);
  if (f < 0.35) return out.copy(C_YELLOW).lerp(C_ORANGE, (f - 0.12) / 0.23);
  if (f < 0.6) return out.copy(C_ORANGE).lerp(C_RED, (f - 0.35) / 0.25);
  return out.copy(C_RED).lerp(C_SMOKE, Math.min(1, (f - 0.6) / 0.25));
}

const camTarget = new THREE.Vector3();
const smooth = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
const camSide = new THREE.Vector3().crossVectors(flightDir, new THREE.Vector3(0, 1, 0)).normalize();
const camOffset = flightDir.clone().multiplyScalar(-13).addScaledVector(camSide, 11).add(new THREE.Vector3(0, 3.5, 0));
const impactView = impact.clone().add(new THREE.Vector3(0, 6, 0));
function pose(t) {
  const te = t - IMPACT_T; // time since impact (negative before)

  // Plane: flies in with a slight wobble, then disappears in the fireball.
  plane.visible = te < 0;
  if (plane.visible) {
    const p = planePosition(t);
    plane.position.copy(p);
    plane.lookAt(p.clone().add(flightDir));
    plane.rotateZ(Math.sin(t * 2.3) * 0.12 + 0.18);
    plane.rotateX(Math.sin(t * 1.7) * 0.03);
    propeller.rotation.z = t * 60;
  }

  // Camera: chases the plane from behind and to the side, eases off and lets it go
  // on alone, then holds on the impact and shakes.
  const camS = t < 1.4 ? t : 1.4 + 0.9 * (1 - Math.exp(-(t - 1.4) / 0.9));
  camera.position.copy(planePosition(camS)).add(camOffset);
  const look = 0.12 + 0.5 * smooth(t / IMPACT_T);
  camTarget.copy(planePosition(t)).lerp(impactView, look);
  if (te > 0) {
    camTarget.lerp(impactView, Math.min(1, te * 1.5) * 0.6);
    const amp = 1.4 * Math.exp(-2.6 * te);
    camera.position.x += Math.sin(te * 71) * amp;
    camera.position.y += Math.sin(te * 53 + 1) * amp;
    camTarget.x += Math.sin(te * 61 + 2) * amp * 0.4;
  }
  camera.lookAt(camTarget);

  // Flash light.
  flash.intensity = te > 0 ? 3500 * Math.exp(-3.5 * te) * (0.85 + 0.15 * Math.sin(te * 40)) : 0;

  for (const f of fireballs) {
    const age = te - f.delay;
    const alive = age > 0 && age < f.life;
    f.mesh.visible = alive;
    if (!alive) continue;
    const k = age / f.life;
    const out = 1 - Math.exp(-4.5 * age);
    f.mesh.position.copy(impact).addScaledVector(f.dir, f.dist * out);
    f.mesh.position.y += f.rise * age * age;
    f.mesh.scale.setScalar(f.size * (0.35 + 1.4 * (1 - Math.exp(-3.5 * age))));
    f.mesh.rotation.set(f.spin * age, f.spin * age * 0.7, 0);
    f.mat.color.copy(fireRamp(k, fireColor));
    f.mat.opacity = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
  }

  for (const s of smokes) {
    const age = te - s.delay;
    s.mesh.visible = age > 0;
    if (age <= 0) continue;
    const grow = 1 - Math.exp(-1.6 * age);
    s.mesh.position.copy(impact).addScaledVector(s.offset, s.spread * grow);
    s.mesh.position.y += s.rise * age;
    s.mesh.scale.setScalar(s.size * (0.4 + 1.2 * grow));
    s.mesh.rotation.y = age * 0.4;
    s.mat.color.setRGB(0.2 * s.shade, 0.19 * s.shade, 0.18 * s.shade);
    s.mat.opacity = Math.min(1, age * 4);
  }

  for (const d of debris) {
    d.mesh.visible = te > 0;
    if (te <= 0) continue;
    const s = Math.min(te, d.landT);
    d.mesh.position.copy(impact).addScaledVector(d.v, s);
    d.mesh.position.y += 0.5 * GRAVITY * s * s;
    d.mesh.rotation.set(d.spin.x * s, d.spin.y * s, d.spin.z * s);
  }
}

window.renderFrame = (t) => {
  pose(t);
  renderer.render(scene, camera);
  return renderer.domElement.toDataURL('image/png');
};
window.sceneInfo = { width: WIDTH, height: HEIGHT, duration: DURATION };

if (!navigator.webdriver) {
  const t0 = performance.now();
  const loop = () => {
    pose(((performance.now() - t0) / 1000) % DURATION);
    renderer.render(scene, camera);
    requestAnimationFrame(loop);
  };
  loop();
}
window.sceneReady = true;
