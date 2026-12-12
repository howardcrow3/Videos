// A small plane flies into a mountainside and explodes. 5 seconds, 1080p.
//
// Every frame is a pure function of time: window.renderFrame(t) poses the whole
// scene for time t (seconds), draws it, and returns the image. The render script
// steps through time (several sub-frames per frame, for motion blur), so every
// render comes out the same. Open the page in a browser to watch it loop live.
//
// Units are metres. The mountain is about 450 m tall; the plane is about 8 m long.
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const params = new URLSearchParams(location.search);
const WIDTH = 1920;
const HEIGHT = 1080;
const PIXEL_RATIO = Number(params.get('pr') ?? 1.5); // supersampling, downscaled by the render script
const DURATION = 5;
const IMPACT_T = 3.4;

// ---------------------------------------------------------------- randomness, noise
function mulberry32(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261212);
const range = (a, b) => a + (b - a) * rand();
const smooth = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
const smoothstep = (a, b, x) => smooth((x - a) / (b - a));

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
function fbm(x, z, oct = 5) {
  let sum = 0, amp = 1, freq = 1, norm = 0;
  for (let i = 0; i < oct; i++) {
    sum += amp * valueNoise(x * freq, z * freq);
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}
const ridged = (x, z, oct) => 1 - Math.abs(fbm(x, z, oct) * 2 - 1);

// ---------------------------------------------------------------- terrain shape
function terrainHeight(x, z) {
  const r2 = x * x + z * z;
  const peak = 420 * Math.exp(-r2 / (2 * 150 * 150));
  const sx = x - 190, sz = z + 140;
  const shoulder = 240 * Math.exp(-(sx * sx + sz * sz) / (2 * 115 * 115));
  const mountain = Math.max(peak, shoulder);
  const rough = (fbm(x * 0.0075 + 10, z * 0.0075 - 4) - 0.5) * 140;
  const ridges = ridged(x * 0.014, z * 0.014, 5) * 48;
  const detail = (fbm(x * 0.07 + 3, z * 0.07 + 9, 3) - 0.5) * 7;
  const weight = Math.min(1, mountain / 140 + 0.2);
  let h = mountain + (rough + ridges) * weight + detail * (0.4 + weight);
  // Distant ranges all around, rising out of the haze.
  const r = Math.sqrt(r2);
  const far = smoothstep(500, 1700, r);
  if (far > 0) h += far * (ridged(x * 0.0009 + 5, z * 0.0009 - 2, 4) ** 2.2 * 650 + 40);
  return h;
}
function terrainNormal(x, z) {
  const e = 0.5;
  return new THREE.Vector3(
    terrainHeight(x - e, z) - terrainHeight(x + e, z),
    2 * e,
    terrainHeight(x, z - e) - terrainHeight(x, z + e),
  ).normalize();
}

// ---------------------------------------------------------------- renderer, scene, camera
const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(PIXEL_RATIO);
renderer.setSize(WIDTH, HEIGHT);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.55;
document.body.appendChild(renderer.domElement);
renderer.domElement.style.width = '100vw';
renderer.domElement.style.height = 'auto';

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(38, WIDTH / HEIGHT, 0.5, 20000);

// ---------------------------------------------------------------- flight path (needed for lighting choices)
const impact = (() => {
  const bearing = new THREE.Vector3(-0.88, 0, 0.47).normalize();
  for (let r = 500; r > 0; r -= 0.5) {
    const x = bearing.x * r, z = bearing.z * r;
    const y = terrainHeight(x, z);
    if (y >= 215) return new THREE.Vector3(x, y, z);
  }
  throw new Error('no impact point');
})();
const slopeN = terrainNormal(impact.x, impact.z);
// Fly in toward the mountain, a little off-axis, descending gently.
const flightDir = new THREE.Vector3(-impact.x, 0, -impact.z).normalize()
  .applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.35);
flightDir.y = -0.06;
flightDir.normalize();
const SPEED = 92; // m/s
const start = impact.clone().addScaledVector(flightDir, -SPEED * IMPACT_T);
const planePosition = (t) => start.clone().addScaledVector(flightDir, SPEED * Math.min(t, IMPACT_T));

// ---------------------------------------------------------------- sky, sun, environment
const sunDir = new THREE.Vector3(-flightDir.x, 0, -flightDir.z).normalize()
  .applyAxisAngle(new THREE.Vector3(0, 1, 0), -1.05);
sunDir.multiplyScalar(Math.cos(0.5)).setY(Math.sin(0.5)).normalize();

const sky = new Sky();
sky.scale.setScalar(15000);
sky.material.uniforms.turbidity.value = 4.5;
sky.material.uniforms.rayleigh.value = 1.4;
sky.material.uniforms.mieCoefficient.value = 0.004;
sky.material.uniforms.mieDirectionalG.value = 0.82;
sky.material.uniforms.sunPosition.value.copy(sunDir);
scene.add(sky);
{
  // Image-based light from a soft sky gradient (the Sky shader's sun disk would light everything twice).
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying vec3 vP; void main(){
      float y = normalize(vP).y;
      vec3 zenith = vec3(0.16, 0.30, 0.62), horizon = vec3(0.62, 0.72, 0.86), ground = vec3(0.09, 0.085, 0.07);
      vec3 c = y > 0.0 ? mix(horizon, zenith, pow(y, 0.6)) : mix(horizon * 0.5, ground, smoothstep(0.0, 0.25, -y));
      gl_FragColor = vec4(c, 1.0); }`,
  })));
  scene.environment = pmrem.fromScene(envScene, 0, 0.1, 1000).texture;
  scene.environmentIntensity = 1.0;
}
scene.fog = new THREE.FogExp2(new THREE.Color(0.5, 0.6, 0.76), 0.0005);

const sun = new THREE.DirectionalLight(0xfff0dc, 4.2);
sun.position.copy(impact).addScaledVector(sunDir, 900);
sun.target.position.copy(impact).addScaledVector(flightDir, -80);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
Object.assign(sun.shadow.camera, { left: -320, right: 320, top: 320, bottom: -320, near: 200, far: 1800 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.6;
scene.add(sun, sun.target);

// ---------------------------------------------------------------- terrain
const GLSL_NOISE = /* glsl */ `
float h13(vec3 p){ p = fract(p*0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x+p.y)*p.z); }
float vnoise(vec3 p){
  vec3 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(mix(h13(i), h13(i+vec3(1,0,0)), f.x), mix(h13(i+vec3(0,1,0)), h13(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(h13(i+vec3(0,0,1)), h13(i+vec3(1,0,1)), f.x), mix(h13(i+vec3(0,1,1)), h13(i+vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm3(vec3 p){ float s=0.0, a=0.5; for(int i=0;i<5;i++){ s+=a*vnoise(p); p=p*2.03+vec3(1.7,9.2,3.1); a*=0.5; } return s; }
float fbm3lo(vec3 p){ float s=0.0, a=0.5; for(int i=0;i<3;i++){ s+=a*vnoise(p); p=p*2.03+vec3(1.7,9.2,3.1); a*=0.5; } return s; }
`;

function terrainMaterial() {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.92, metalness: 0 });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNrm;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWNrm = normalize(mat3(modelMatrix) * objectNormal);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNrm;\nfloat gSnow;\n' + GLSL_NOISE)
      .replace('#include <color_fragment>', /* glsl */ `
        vec3 wp = vWPos;
        float slope = 1.0 - normalize(vWNrm).y;
        float n1 = fbm3(wp * 0.035);
        float n2 = fbm3lo(wp * 0.35);
        float n3 = vnoise(wp * 0.7);
        vec3 grass = vec3(0.060, 0.080, 0.030);
        vec3 grass2 = vec3(0.110, 0.105, 0.045);
        vec3 dirt  = vec3(0.150, 0.115, 0.075);
        vec3 rockA = vec3(0.150, 0.128, 0.105);
        vec3 rockB = vec3(0.055, 0.050, 0.046);
        vec3 snow  = vec3(0.86, 0.89, 0.94);
        float strata = 0.5 + 0.5 * sin(wp.y * 0.55 + n1 * 9.0);
        vec3 rock = mix(rockB, rockA, clamp(n2 * 1.3 - 0.15 + strata * 0.25, 0.0, 1.0)) * (0.85 + 0.3 * n3);
        vec3 ground = mix(grass, grass2, smoothstep(0.35, 0.65, n1)) * (0.75 + 0.5 * n2);
        ground = mix(ground, dirt, smoothstep(0.45, 0.75, n2) * 0.5);
        float rockAmt = smoothstep(0.18, 0.34, slope + (n2 - 0.5) * 0.25) ;
        rockAmt = max(rockAmt, smoothstep(110.0, 180.0, wp.y + (n1 - 0.5) * 70.0));
        vec3 col = mix(ground, rock, rockAmt);
        float snowLine = 285.0 + (n1 - 0.5) * 80.0;
        float snowAmt = smoothstep(snowLine, snowLine + 18.0, wp.y) * (1.0 - smoothstep(0.42, 0.62, slope + (n2 - 0.5) * 0.3));
        snowAmt = max(snowAmt, smoothstep(snowLine + 30.0, snowLine + 70.0, wp.y) * (1.0 - smoothstep(0.62, 0.8, slope)));
        col = mix(col, snow * (0.92 + 0.08 * n3), snowAmt);
        gSnow = snowAmt;
        diffuseColor.rgb = col;`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(0.95, 0.55, gSnow);')
      .replace('#include <normal_fragment_maps>', /* glsl */ `#include <normal_fragment_maps>
        {
          float bh = fbm3lo(vWPos * 0.6) * 1.3 + fbm3lo(vWPos * 0.08) * 6.0;
          bh *= (1.0 - gSnow * 0.6) * (1.0 - smoothstep(250.0, 900.0, length(vViewPosition)) * 0.85);
          vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
          vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
          float det = dot(sx, r1);
          vec2 dh = vec2(dFdx(bh), dFdy(bh)) * 1.6;
          vec3 grad = sign(det) * (dh.x * r1 + dh.y * r2);
          normal = normalize(abs(det) * normal - grad);
        }`);
  };
  return mat;
}

function buildTerrain(size, seg, holeHalf) {
  const geo = new THREE.PlaneGeometry(size, size, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    let y = terrainHeight(x, z);
    // The far mesh tucks under the detailed near mesh.
    if (holeHalf && Math.abs(x) < holeHalf && Math.abs(z) < holeHalf) y -= 12;
    pos.setY(i, y);
  }
  geo.computeVertexNormals();
  return geo;
}
const terrainMat = terrainMaterial();
const NEAR_HALF = 480;
{
  const near = new THREE.Mesh(buildTerrain(NEAR_HALF * 2, 640, 0), terrainMat);
  near.receiveShadow = true;
  near.castShadow = true;
  scene.add(near);
  const far = new THREE.Mesh(buildTerrain(9000, 360, NEAR_HALF - 15), terrainMat);
  far.receiveShadow = true;
  scene.add(far);
}

// ---------------------------------------------------------------- forest
{
  const parts = [];
  const trunk = new THREE.CylinderGeometry(0.06, 0.09, 0.35, 6);
  trunk.translate(0, 0.17, 0);
  parts.push(trunk);
  const tiers = [[0.42, 0.5, 0.25], [0.33, 0.42, 0.48], [0.22, 0.36, 0.7]];
  for (const [r, h, y] of tiers) {
    const c = new THREE.ConeGeometry(r, h, 8, 1);
    c.translate(0, y + h / 2 - 0.08, 0);
    parts.push(c);
  }
  const geo = mergeGeometries(parts.map((g) => g.toNonIndexed()));
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 });
  const MAX = 14000;
  const trees = new THREE.InstancedMesh(geo, mat, MAX);
  trees.castShadow = true;
  trees.receiveShadow = true;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  const col = new THREE.Color();
  let n = 0;
  for (let tries = 0; tries < 200000 && n < MAX; tries++) {
    const x = range(-NEAR_HALF + 10, NEAR_HALF - 10), z = range(-NEAR_HALF + 10, NEAR_HALF - 10);
    const y = terrainHeight(x, z);
    if (y > 165 + fbm(x * 0.02, z * 0.02) * 50 || y < 2) continue;
    const ny = terrainNormal(x, z).y;
    if (ny < 0.8) continue;
    const density = fbm(x * 0.012 + 40, z * 0.012 + 7, 4);
    if (density < 0.47 + rand() * 0.12) continue;
    const h = range(11, 24) * (1 - smoothstep(90, 175, y) * 0.5);
    p.set(x, y - 0.6, z);
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rand() * 6.28);
    s.set(h * range(0.85, 1.15), h, h * range(0.85, 1.15));
    trees.setMatrixAt(n, m.compose(p, q, s));
    col.setRGB(range(0.035, 0.06), range(0.06, 0.09), range(0.03, 0.045));
    trees.setColorAt(n, col);
    n++;
  }
  trees.count = n;
  scene.add(trees);
}

// ---------------------------------------------------------------- the plane
const plane = new THREE.Group();
const planeBody = new THREE.Group(); // banking and pitch happen inside
plane.add(planeBody);
let propDisc, spinner;
{
  const paint = new THREE.MeshPhysicalMaterial({ color: 0xf4f4f2, roughness: 0.28, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.08 });
  const red = new THREE.MeshPhysicalMaterial({ color: 0xa3121c, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.1 });
  const navy = new THREE.MeshPhysicalMaterial({ color: 0x14213d, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.1 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x0b1118, roughness: 0.04, metalness: 0.2, clearcoat: 1 });
  const metal = new THREE.MeshStandardMaterial({ color: 0x8a8d90, roughness: 0.35, metalness: 1 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.85 });
  const add = (geo, mat, parent = planeBody) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  // Fuselage: a lathe along +Z (the nose), radius profile from tail to nose.
  const profile = [
    [0.04, -4.3], [0.18, -4.1], [0.32, -3.2], [0.5, -1.8], [0.62, -0.6], [0.66, 0.4],
    [0.64, 1.4], [0.56, 2.3], [0.46, 2.95], [0.36, 3.25],
  ];
  const lathe = (pts, mat) => {
    const g = new THREE.LatheGeometry(pts.map(([r, z]) => new THREE.Vector2(r, z)), 40);
    g.rotateX(Math.PI / 2); // lathe axis Y -> Z
    g.scale(1, 1.12, 1);   // a little taller than wide
    return add(g, mat);
  };
  lathe(profile, paint);
  lathe([[0.37, 3.2], [0.38, 3.35], [0.33, 3.6], [0.0, 3.62]], red); // cowl
  // Cheat line along the side.
  {
    const g = new THREE.LatheGeometry([[0.665, -2.0], [0.675, -0.6], [0.678, 0.4], [0.66, 1.4], [0.58, 2.3], [0.48, 2.95]].map(([r, z]) => new THREE.Vector2(r, z)), 40, 0, Math.PI * 2);
    g.rotateX(Math.PI / 2);
    g.scale(1, 0.14, 1);
    const stripe = add(g, red);
    stripe.position.y = -0.05;
  }
  // Canopy.
  {
    const g = new THREE.SphereGeometry(0.62, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2);
    g.scale(0.92, 0.55, 2.0);
    const c = add(g, glass);
    c.position.set(0, 0.42, 0.75);
  }
  // Wing with rounded edges: an extruded planform, then thinned to an airfoil-ish slab.
  const slab = (span, rootChord, tipChord, sweep, thick, mat) => {
    const shape = new THREE.Shape();
    shape.moveTo(0, rootChord / 2);
    shape.lineTo(span, tipChord / 2 - sweep);
    shape.quadraticCurveTo(span + 0.25, 0 - sweep, span, -tipChord / 2 - sweep);
    shape.lineTo(0, -rootChord / 2);
    shape.lineTo(0, rootChord / 2);
    const g = new THREE.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: true, bevelThickness: thick * 0.5, bevelSize: thick * 0.6, bevelSegments: 4, curveSegments: 8 });
    g.translate(0, 0, -thick / 2);
    g.rotateX(Math.PI / 2); // planform in XZ, thickness along Y
    const right = add(g, mat);
    const left = add(g.clone().scale(-1, 1, 1), mat);
    return [right, left];
  };
  for (const w of slab(5.4, 1.65, 1.1, 0.12, 0.09, paint)) { w.position.set(0, 0.62, 0.55); w.rotation.z = 0; }
  // Dihedral.
  planeBody.children.at(-2).rotation.z = 0.035;
  planeBody.children.at(-1).rotation.z = -0.035;
  for (const w of slab(0.7, 1.12, 1.05, 0.1, 0.1, red)) w.position.set(0, 0.62, 0.55);
  planeBody.children.at(-2).position.x = 4.75;
  planeBody.children.at(-1).position.x = -4.75;
  planeBody.children.at(-2).position.y = 0.62 + 4.75 * 0.035;
  planeBody.children.at(-1).position.y = 0.62 + 4.75 * 0.035;
  // Tailplane and fin.
  for (const w of slab(1.9, 0.95, 0.6, 0.25, 0.06, paint)) w.position.set(0, 0.12, -3.65);
  {
    const shape = new THREE.Shape();
    shape.moveTo(-0.7, 0);
    shape.lineTo(0.55, 0);
    shape.lineTo(-0.15, 1.55);
    shape.lineTo(-0.65, 1.55);
    shape.lineTo(-0.7, 0);
    const g = new THREE.ExtrudeGeometry(shape, { depth: 0.07, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.04, bevelSegments: 3 });
    g.translate(0, 0, -0.035);
    g.rotateY(-Math.PI / 2);
    const fin = add(g, navy);
    fin.position.set(0, 0.25, -3.6);
  }
  // Wing struts, landing gear.
  for (const sx of [-1, 1]) {
    const strut = add(new THREE.CylinderGeometry(0.035, 0.035, 2.75, 8), paint);
    strut.position.set(sx * 1.45, -0.05, 0.55);
    strut.rotation.z = sx * 1.2;
    const leg = add(new THREE.CylinderGeometry(0.04, 0.05, 1.1, 8), metal);
    leg.position.set(sx * 0.75, -0.95, 0.25);
    leg.rotation.z = sx * 0.5;
    const wheel = add(new THREE.TorusGeometry(0.2, 0.09, 10, 20), rubber);
    wheel.position.set(sx * 1.0, -1.4, 0.25);
    wheel.rotation.y = Math.PI / 2;
    const fairing = add(new THREE.SphereGeometry(0.26, 16, 10), paint);
    fairing.scale.set(0.6, 0.8, 1.6);
    fairing.position.set(sx * 1.0, -1.38, 0.25);
  }
  {
    const leg = add(new THREE.CylinderGeometry(0.035, 0.035, 0.9, 8), metal);
    leg.position.set(0, -0.85, 2.7);
    const wheel = add(new THREE.TorusGeometry(0.16, 0.07, 10, 20), rubber);
    wheel.position.set(0, -1.3, 2.7);
    wheel.rotation.y = Math.PI / 2;
  }
  // Spinner and the blur of the turning propeller.
  spinner = add(new THREE.ConeGeometry(0.2, 0.5, 24).rotateX(Math.PI / 2), red);
  spinner.position.set(0, 0, 3.82);
  {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(128, 128, 10, 128, 128, 128);
    grd.addColorStop(0, 'rgba(20,20,20,0.0)');
    grd.addColorStop(0.15, 'rgba(25,25,25,0.35)');
    grd.addColorStop(0.85, 'rgba(25,25,25,0.22)');
    grd.addColorStop(0.9, 'rgba(230,200,40,0.35)');
    grd.addColorStop(0.96, 'rgba(25,25,25,0.15)');
    grd.addColorStop(1, 'rgba(25,25,25,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 256, 256);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    propDisc = add(new THREE.CircleGeometry(1.0, 48), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    propDisc.position.set(0, 0, 3.7);
    propDisc.castShadow = false;
  }
  // Livery: tail number panel on the fin is the navy fin itself; add wing-root red band.
}
scene.add(plane);

// ---------------------------------------------------------------- explosion: GPU particles
// One shader for fire and smoke. Each particle is a camera-facing quad animated in the
// vertex shader from its start state and uTime, so the explosion is cheap and deterministic.
const PARTICLE_VERT = /* glsl */ `
attribute vec3 iStart;
attribute vec3 iVel;
attribute vec4 iA; // birth, life, size, seed
attribute vec4 iB; // drag, buoyancy, growth, spin
uniform float uTime;
varying vec2 vUv;
varying float vK;
varying float vSeed;
varying float vAge;
varying vec3 vWorld;
void main() {
  float age = uTime - iA.x;
  vUv = uv; vSeed = iA.w; vAge = age;
  if (age < 0.0 || age > iA.y) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float k = age / iA.y;
  vK = k;
  float drag = iB.x;
  vec3 p = iStart + iVel * (1.0 - exp(-drag * age)) / drag;
  p.y += 0.5 * iB.y * age * age;
  vWorld = p;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float size = iA.z * (0.35 + 0.65 * (1.0 - exp(-iB.z * age)) + 0.25 * iB.z * age * 0.15);
  float a = iB.w * age + iA.w * 6.2831;
  vec2 c = position.xy;
  c = vec2(c.x * cos(a) - c.y * sin(a), c.x * sin(a) + c.y * cos(a));
  mv.xy += c * size;
  gl_Position = projectionMatrix * mv;
}`;

const PARTICLE_FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uSunView;
uniform vec3 uSunColor;
uniform vec3 uAmbient;
uniform vec3 uGlowPos;
uniform float uGlow;
uniform float uMode; // 0 = fire, 1 = smoke, 2 = dust
varying vec2 vUv;
varying float vK;
varying float vSeed;
varying float vAge;
varying vec3 vWorld;
${GLSL_NOISE}
vec3 fireRamp(float t) {
  // t: 0 cold .. 1 white hot, in linear HDR
  vec3 c = mix(vec3(0.0), vec3(0.9, 0.08, 0.0), smoothstep(0.05, 0.3, t));
  c = mix(c, vec3(2.6, 0.55, 0.05), smoothstep(0.3, 0.6, t));
  c = mix(c, vec3(5.5, 2.6, 0.6), smoothstep(0.6, 0.85, t));
  c = mix(c, vec3(8.0, 6.0, 3.6), smoothstep(0.85, 1.0, t));
  return c;
}
void main() {
  vec2 q = vUv * 2.0 - 1.0;
  float d = length(q);
  if (d > 1.0) discard;
  vec3 np = vec3(q * 1.4 + vSeed * 17.0, vAge * 0.9 + vSeed * 5.0);
  float n = fbm3(np);
  float n2 = fbm3lo(np * 2.7 + 4.0);
  float edge = d + (n - 0.5) * 0.9 + (n2 - 0.5) * 0.35;
  float mask = 1.0 - smoothstep(0.45, 0.95, edge);
  if (mask <= 0.002) discard;
  // Fake sphere normal in view space, roughened by the noise.
  vec3 nrm = normalize(vec3(q * 0.9 + (vec2(n, n2) - 0.5) * 1.2, sqrt(max(0.0, 1.0 - d * d)) + 0.25));
  float lambert = clamp(dot(nrm, uSunView) * 0.6 + 0.4, 0.0, 1.0);
  float glowW = uGlow / (1.0 + 0.0025 * dot(vWorld - uGlowPos, vWorld - uGlowPos));
  vec3 glow = vec3(1.0, 0.42, 0.12) * glowW * clamp(0.5 - nrm.y * 0.5 + 0.3, 0.0, 1.0);

  vec3 rgb; float alpha;
  if (uMode < 0.5) {
    float heat = (1.0 - vK) * 1.25 - (1.0 - mask) * 0.6 + (n - 0.5) * 0.9 - d * 0.25;
    heat = clamp(heat, 0.0, 1.0);
    vec3 smokeCol = vec3(0.02, 0.018, 0.016) * (uSunColor * lambert + uAmbient) + glow * 0.25;
    float smokeAmt = smoothstep(0.55, 0.05, heat);
    alpha = mask * mix(0.85, 0.95, smokeAmt) * (1.0 - smoothstep(0.75, 1.0, vK));
    rgb = fireRamp(heat) * mask * (1.0 - smokeAmt * 0.9) + smokeCol * alpha * smokeAmt;
  } else if (uMode < 1.5) {
    float shade = 0.75 + 0.5 * n2;
    vec3 albedo = vec3(0.021, 0.02, 0.019) * shade;
    alpha = mask * 0.97 * smoothstep(0.0, 0.06, vK) * (1.0 - smoothstep(0.82, 1.0, vK));
    rgb = (albedo * (uSunColor * lambert + uAmbient) + glow * 0.35) * alpha;
  } else {
    vec3 albedo = vec3(0.15, 0.13, 0.11) * (0.8 + 0.4 * n2);
    alpha = mask * 0.5 * smoothstep(0.0, 0.1, vK) * (1.0 - smoothstep(0.55, 1.0, vK));
    rgb = (albedo * (uSunColor * lambert + uAmbient) + glow * 0.06) * alpha;
  }
  gl_FragColor = vec4(rgb, alpha);
}`;

const particleUniforms = {
  uTime: { value: -1 },
  uSunView: { value: new THREE.Vector3() },
  uSunColor: { value: new THREE.Color(4.2, 3.9, 3.5) },
  uAmbient: { value: new THREE.Color(0.9, 1.05, 1.3) },
  uGlowPos: { value: impact.clone() },
  uGlow: { value: 0 },
};

function particleSystem(list, mode, renderOrder) {
  const base = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = base.index;
  geo.setAttribute('position', base.attributes.position);
  geo.setAttribute('uv', base.attributes.uv);
  const n = list.length;
  const start = new Float32Array(n * 3), vel = new Float32Array(n * 3), a = new Float32Array(n * 4), b = new Float32Array(n * 4);
  // Draw the ones born last first, so older, bigger puffs sit behind younger ones.
  list.sort((p, q) => q.birth - p.birth);
  list.forEach((p, i) => {
    start.set([p.start.x, p.start.y, p.start.z], i * 3);
    vel.set([p.vel.x, p.vel.y, p.vel.z], i * 3);
    a.set([p.birth, p.life, p.size, p.seed ?? rand()], i * 4);
    b.set([p.drag ?? 2, p.buoy ?? 0, p.growth ?? 2, p.spin ?? range(-0.6, 0.6)], i * 4);
  });
  geo.setAttribute('iStart', new THREE.InstancedBufferAttribute(start, 3));
  geo.setAttribute('iVel', new THREE.InstancedBufferAttribute(vel, 3));
  geo.setAttribute('iA', new THREE.InstancedBufferAttribute(a, 4));
  geo.setAttribute('iB', new THREE.InstancedBufferAttribute(b, 4));
  geo.instanceCount = n;
  const mat = new THREE.ShaderMaterial({
    vertexShader: PARTICLE_VERT,
    fragmentShader: PARTICLE_FRAG,
    uniforms: { ...particleUniforms, uMode: { value: mode } },
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = renderOrder;
  scene.add(mesh);
  return mesh;
}

const up = new THREE.Vector3(0, 1, 0);
// The plane's momentum carries the blast up and along the slope, away from the rock.
const slopeAlong = flightDir.clone().projectOnPlane(slopeN).normalize();
const blastDir = slopeN.clone().multiplyScalar(1.0).addScaledVector(slopeAlong, 0.55).addScaledVector(up, 0.35).normalize();
const randDir = () => new THREE.Vector3(range(-1, 1), range(-1, 1), range(-1, 1)).normalize();
const outward = (bias, spread) => {
  const v = randDir().multiplyScalar(spread).addScaledVector(blastDir, bias);
  if (v.dot(slopeN) < 0.1) v.addScaledVector(slopeN, 0.1 - v.dot(slopeN) + 0.2);
  return v.normalize();
};
const center = impact.clone().addScaledVector(slopeN, 4);

const fire = [];
for (let i = 0; i < 260; i++) {
  const dir = outward(1.0, 1.0);
  fire.push({
    start: center.clone().addScaledVector(randDir(), range(0, 2)),
    vel: dir.multiplyScalar(range(14, 42)),
    birth: IMPACT_T + range(0, 0.32) ** 1.5,
    life: range(0.9, 1.9),
    size: range(12, 26),
    drag: range(2.2, 3.4),
    buoy: range(5, 11),
    growth: range(2.2, 3.5),
  });
}
// Fires left burning on the slope.
for (let i = 0; i < 160; i++) {
  const r = range(0, 26) * Math.sqrt(rand()), a = range(0, 6.283);
  const off = new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r).addScaledVector(slopeAlong, range(0, 14));
  const p = impact.clone().add(off);
  p.y = terrainHeight(p.x, p.z) + range(2.5, 4.5);
  fire.push({
    start: p,
    vel: new THREE.Vector3(range(-1, 1), range(3, 7), range(-1, 1)),
    birth: IMPACT_T + range(0.35, 1.6),
    life: range(0.45, 0.85),
    size: range(6, 13),
    drag: 1.2,
    buoy: range(4, 8),
    growth: 3,
  });
}

const smoke = [];
for (let i = 0; i < 380; i++) {
  const dir = outward(1.0, 1.1);
  smoke.push({
    start: center.clone().addScaledVector(slopeN, 6).addScaledVector(dir, range(2, 14)),
    vel: dir.multiplyScalar(range(10, 34)),
    birth: IMPACT_T + 0.18 + range(0, 1.3) ** 1.3,
    life: range(2.6, 4.2),
    size: range(16, 30),
    drag: range(1.4, 2.2),
    buoy: range(6, 12),
    growth: range(0.9, 1.6),
  });
}
// Rising column fed by the ground fires.
for (let i = 0; i < 160; i++) {
  const p = impact.clone().addScaledVector(slopeN, 9).addScaledVector(slopeAlong, range(0, 14)).add(new THREE.Vector3(range(-12, 12), range(2, 6), range(-12, 12)));
  smoke.push({
    start: p,
    vel: new THREE.Vector3(range(-2, 2), range(12, 22), range(-2, 2)),
    birth: IMPACT_T + range(0.6, 1.6),
    life: range(2, 3),
    size: range(10, 18),
    drag: 0.8,
    buoy: range(2, 4),
    growth: range(1, 1.6),
  });
}

const dust = [];
for (let i = 0; i < 90; i++) {
  const a = range(0, 6.283);
  const tangent = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)).projectOnPlane(slopeN).normalize();
  dust.push({
    start: impact.clone().addScaledVector(slopeN, range(4, 7)),
    vel: tangent.multiplyScalar(range(15, 38)).addScaledVector(slopeN, range(2, 8)),
    birth: IMPACT_T + range(0, 0.25),
    life: range(2.2, 3.4),
    size: range(10, 22),
    drag: range(2.4, 3.4),
    buoy: range(0.5, 2),
    growth: range(1.2, 2),
  });
}

// Debris: torn panels and parts, falling under gravity until they hit the ground.
// The bigger ones trail smoke.
const GRAVITY = -9.81;
const debris = [];
{
  const paint = new THREE.MeshPhysicalMaterial({ color: 0xe8e8e4, roughness: 0.35, clearcoat: 1, side: THREE.DoubleSide });
  const red = new THREE.MeshPhysicalMaterial({ color: 0x8d1018, roughness: 0.35, clearcoat: 1, side: THREE.DoubleSide });
  const scorched = new THREE.MeshStandardMaterial({ color: 0x1a1816, roughness: 0.8, metalness: 0.3, side: THREE.DoubleSide });
  const mats = [paint, paint, scorched, red, scorched];
  for (let i = 0; i < 90; i++) {
    const big = i < 14;
    const sz = big ? range(0.8, 2.2) : range(0.12, 0.6);
    const geo = new THREE.BoxGeometry(sz, sz * range(0.04, 0.15), sz * range(0.4, 1));
    const pos = geo.attributes.position;
    for (let j = 0; j < pos.count; j++) pos.setXYZ(j, pos.getX(j) * range(0.8, 1.2), pos.getY(j), pos.getZ(j) * range(0.7, 1.3));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, mats[i % mats.length]);
    mesh.castShadow = true;
    mesh.visible = false;
    scene.add(mesh);
    const v = outward(1.0, 0.9).multiplyScalar(big ? range(14, 30) : range(15, 48));
    const p0 = center.clone();
    let landT = 99;
    const p = p0.clone(), vel = v.clone();
    for (let s = 0.01; s < 3; s += 0.01) {
      vel.y += GRAVITY * 0.01;
      vel.multiplyScalar(1 - 0.12 * 0.01);
      p.addScaledVector(vel, 0.01);
      if (s > 0.15 && p.y < terrainHeight(p.x, p.z) + 0.1) { landT = s; break; }
    }
    const d = { mesh, p0, v, landT, spin: new THREE.Vector3(range(-12, 12), range(-12, 12), range(-12, 12)) };
    debris.push(d);
    if (big) {
      for (let s = 0.05; s < Math.min(landT, DURATION - IMPACT_T); s += 0.03) {
        smoke.push({
          start: debrisPos(d, s),
          vel: new THREE.Vector3(range(-0.5, 0.5), range(0.5, 2), range(-0.5, 0.5)),
          birth: IMPACT_T + s,
          life: range(1.0, 1.8),
          size: range(1.4, 2.6),
          drag: 1,
          buoy: 1,
          growth: 1.5,
        });
      }
      if (rand() < 0.6) {
        for (let s = 0.03; s < Math.min(landT, 0.9); s += 0.03) {
          fire.push({
            start: debrisPos(d, s),
            vel: new THREE.Vector3(0, 1, 0),
            birth: IMPACT_T + s,
            life: range(0.2, 0.35),
            size: range(0.9, 1.6),
            drag: 1,
            buoy: 2,
            growth: 3,
          });
        }
      }
    }
  }
}
function debrisPos(d, s) {
  s = Math.min(s, d.landT);
  // Same light drag as the landing search.
  const k = 0.12;
  const f = (1 - Math.exp(-k * s)) / k;
  return d.p0.clone().addScaledVector(d.v, f).add(new THREE.Vector3(0, 0.5 * GRAVITY * s * s, 0));
}

// Sparks: bright streaks thrown out fast, falling under gravity.
const SPARK_VERT = /* glsl */ `
attribute vec3 iStart;
attribute vec3 iVel;
attribute vec4 iA; // birth, life, width, seed
uniform float uTime;
uniform vec2 uRes;
varying float vFade;
varying vec2 vUv;
vec3 at(float t) { vec3 p = iStart + iVel * t; p.y -= 4.9 * t * t; return p; }
void main() {
  float age = uTime - iA.x;
  vUv = uv;
  if (age < 0.0 || age > iA.y) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vFade = 1.0 - age / iA.y;
  vec4 head = projectionMatrix * modelViewMatrix * vec4(at(age), 1.0);
  vec4 tail = projectionMatrix * modelViewMatrix * vec4(at(max(0.0, age - 0.08)), 1.0);
  vec2 hs = head.xy / head.w, ts = tail.xy / tail.w;
  vec2 dir = hs - ts;
  float len = length(dir * uRes);
  dir = len > 0.001 ? normalize(dir * uRes) : vec2(1.0, 0.0);
  vec2 side = vec2(-dir.y, dir.x) * iA.z / uRes * 2.0;
  vec4 p = mix(tail, head, uv.y);
  p.xy += side * (uv.x - 0.5) * p.w;
  gl_Position = p;
}`;
const SPARK_FRAG = /* glsl */ `
varying float vFade;
varying vec2 vUv;
void main() {
  float w = 1.0 - abs(vUv.x - 0.5) * 2.0;
  float a = w * w * vFade * mix(0.3, 1.0, vUv.y);
  gl_FragColor = vec4(vec3(5.0, 2.0, 0.5) * a, 0.0);
}`;
const sparkUniforms = { uTime: particleUniforms.uTime, uRes: { value: new THREE.Vector2(WIDTH * PIXEL_RATIO, HEIGHT * PIXEL_RATIO) } };
{
  const n = 420;
  const base = new THREE.PlaneGeometry(1, 1, 1, 1);
  base.translate(0.5, 0.5, 0);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = base.index;
  geo.setAttribute('position', base.attributes.position);
  geo.setAttribute('uv', base.attributes.uv);
  const start = new Float32Array(n * 3), vel = new Float32Array(n * 3), a = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const v = outward(0.8, 1.2).multiplyScalar(range(15, 70));
    start.set([center.x, center.y, center.z], i * 3);
    vel.set([v.x, v.y, v.z], i * 3);
    a.set([IMPACT_T + range(0, 0.2) ** 2, range(0.4, 1.4), range(0.8, 1.8) * PIXEL_RATIO, rand()], i * 4);
  }
  geo.setAttribute('iStart', new THREE.InstancedBufferAttribute(start, 3));
  geo.setAttribute('iVel', new THREE.InstancedBufferAttribute(vel, 3));
  geo.setAttribute('iA', new THREE.InstancedBufferAttribute(a, 4));
  geo.instanceCount = n;
  const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
    vertexShader: SPARK_VERT, fragmentShader: SPARK_FRAG, uniforms: sparkUniforms,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  scene.add(mesh);
}

particleSystem(dust, 2, 1);
particleSystem(smoke, 1, 2);
particleSystem(fire, 0, 3);

// Light from the blast and the fires.
const flash = new THREE.PointLight(0xff9a4a, 0, 0, 2);
flash.position.copy(impact).addScaledVector(slopeN, 8);
scene.add(flash);

// ---------------------------------------------------------------- post-processing
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(WIDTH * PIXEL_RATIO, HEIGHT * PIXEL_RATIO, { type: THREE.HalfFloatType, samples: 4 }));
composer.setPixelRatio(PIXEL_RATIO);
composer.setSize(WIDTH, HEIGHT);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(WIDTH, HEIGHT), 0.55, 0.65, 2.2);
composer.addPass(bloom);
composer.addPass(new OutputPass());
const finish = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uAspect: { value: WIDTH / HEIGHT } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse; uniform float uTime; uniform float uAspect; varying vec2 vUv;
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main(){
      vec2 c = vUv - 0.5;
      // A touch of lens chromatic aberration toward the edges.
      vec2 off = c * 0.0018;
      vec3 col = vec3(texture2D(tDiffuse, vUv + off).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - off).b);
      float vig = 1.0 - dot(c * vec2(uAspect, 1.0), c * vec2(uAspect, 1.0)) * 0.32;
      col *= vig;
      // Gentle filmic grade: lift shadows slightly warm, cool highlights a hair.
      col = col * vec3(1.02, 1.0, 0.97) + vec3(0.006, 0.004, 0.0);
      float g = h(vUv * 1000.0 + fract(uTime * 7.31) * 91.7) - 0.5;
      col += g * 0.028;
      gl_FragColor = vec4(col, 1.0);
    }`,
});
composer.addPass(finish);

// ---------------------------------------------------------------- posing
const camTarget = new THREE.Vector3();
const camSide = new THREE.Vector3().crossVectors(flightDir, up).normalize();
const impactView = impact.clone().addScaledVector(slopeN, 16).add(new THREE.Vector3(0, 26, 0));
const tmpV = new THREE.Vector3();

function pose(t) {
  const te = t - IMPACT_T;

  // Plane: steady approach with a little turbulence, a late pull-up that comes too late.
  plane.visible = te < 0;
  if (plane.visible) {
    const p = planePosition(t);
    plane.position.copy(p);
    plane.lookAt(tmpV.copy(p).add(flightDir));
    const pull = smoothstep(IMPACT_T - 0.9, IMPACT_T, t);
    const turb = Math.sin(t * 3.1) * 0.6 + Math.sin(t * 7.7 + 1) * 0.25;
    planeBody.rotation.set(-0.02 - pull * 0.22 + turb * 0.01, 0, 0.22 + turb * 0.05 - pull * 0.12);
    planeBody.position.y = Math.sin(t * 2.3) * 0.25 + pull * 2.0;
    spinner.rotation.z = t * 150;
    propDisc.rotation.z = t * 37;
  }

  // Camera: chases from behind and to the side, eases off so the plane pulls away
  // toward the mountain, then holds on the impact with a shake.
  const lag = t < 1.2 ? t : 1.2 + 1.15 * (1 - Math.exp(-(t - 1.2) / 1.1));
  camera.position.copy(planePosition(lag))
    .addScaledVector(flightDir, -24)
    .addScaledVector(camSide, 11)
    .add(tmpV.set(0, 2.2 + 3 * smooth(t / IMPACT_T), 0));
  camera.position.y += Math.sin(t * 1.7) * 0.3;
  const look = 0.05 + 0.38 * smooth((t - 0.3) / (IMPACT_T - 0.3));
  camTarget.copy(planePosition(t)).lerp(impactView, look);
  if (te > 0) {
    camTarget.lerp(impactView, smooth(te / 0.9) * 0.75);
    const amp = 0.9 * Math.exp(-2.4 * te);
    camera.position.x += (Math.sin(te * 67) + Math.sin(te * 41 + 2) * 0.6) * amp;
    camera.position.y += (Math.sin(te * 53 + 1) + Math.sin(te * 29) * 0.5) * amp;
    camTarget.y += Math.sin(te * 59 + 4) * amp * 0.8;
  }
  camera.lookAt(camTarget);
  camera.updateMatrixWorld();

  // Blast light: a sharp flash, then the flicker of the fire.
  let glow = 0;
  if (te > 0) {
    const flick = 0.75 + 0.15 * Math.sin(te * 31) + 0.1 * Math.sin(te * 73 + 1);
    glow = 3.0e4 * Math.exp(-7 * te) + 4.0e3 * smoothstep(0, 0.2, te) * Math.exp(-0.5 * te) * flick;
  }
  flash.intensity = glow;

  particleUniforms.uTime.value = t;
  particleUniforms.uGlow.value = glow / 3.0e3;
  particleUniforms.uSunView.value.copy(sunDir).transformDirection(camera.matrixWorldInverse);
  finish.uniforms.uTime.value = t;

  for (const d of debris) {
    d.mesh.visible = te > 0;
    if (te <= 0) continue;
    const s = Math.min(te, d.landT);
    d.mesh.position.copy(debrisPos(d, s));
    d.mesh.rotation.set(d.spin.x * s, d.spin.y * s, d.spin.z * s);
  }
}

window.renderFrame = (t, type = 'image/jpeg', quality = 0.96) => {
  pose(t);
  composer.render();
  return renderer.domElement.toDataURL(type, quality);
};
window.sceneInfo = { width: WIDTH, height: HEIGHT, pixelRatio: PIXEL_RATIO, duration: DURATION };

if (!navigator.webdriver) {
  const t0 = performance.now();
  const loop = () => {
    pose(((performance.now() - t0) / 1000) % DURATION);
    composer.render();
    requestAnimationFrame(loop);
  };
  loop();
}
window.sceneReady = true;
