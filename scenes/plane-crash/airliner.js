// A twin-engine narrow-body airliner in the shape of a 737-800, at real size
// (39.5 m long, 35.8 m span), with a made-up livery: no real airline's branding.
// The nose points along +Z. Returns { group, update(t) } where update flashes the lights.
import * as THREE from 'three';

const LENGTH = 39.5;
const HALF = LENGTH / 2;
const R = 1.88; // fuselage radius

// Fuselage radius along its length, tail (z = -HALF) to nose (z = +HALF).
const PROFILE = [
  [-HALF, 0.22], [-18.9, 0.55], [-17.0, 1.0], [-14.5, 1.5], [-11.5, 1.82], [-9.5, R],
  [13.6, R], [15.2, 1.82], [16.6, 1.62], [17.8, 1.32], [18.7, 0.98], [19.3, 0.6], [HALF, 0.05],
];
function radiusAt(z) {
  for (let i = 1; i < PROFILE.length; i++) {
    const [z1, r1] = PROFILE[i];
    if (z <= z1) {
      const [z0, r0] = PROFILE[i - 1];
      const k = (z - z0) / (z1 - z0);
      return r0 + (r1 - r0) * (k * k * (3 - 2 * k) * 0.5 + k * 0.5);
    }
  }
  return 0.05;
}
// The tail cone sweeps up: its centre rises so the top stays nearly level.
const upsweep = (z) => (z < -9.5 ? (R - radiusAt(z)) * 0.82 : 0);
// The nose droops a little.
const droop = (z) => (z > 15 ? -(((z - 15) / 4.75) ** 2) * 0.35 : 0);

function liveryTexture() {
  // u runs along the fuselage (tail 0 -> nose 1); v runs around it, 0 = belly, 0.5 = crown.
  const W = 4096, H = 1024;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  const X = (u) => u * W;
  const Y = (v) => (1 - v) * H;
  g.fillStyle = '#f3f4f2';
  g.fillRect(0, 0, W, H);
  // Belly.
  g.fillStyle = '#c9ccd0';
  g.fillRect(0, Y(0.16), W, Y(0) - Y(0.16));
  g.fillRect(0, Y(1), W, Y(0.84) - Y(1));
  // Window line height on each side.
  const vR = Math.acos(-0.32 / R) / (2 * Math.PI); // right side (x > 0)
  const sides = [vR, 1 - vR];
  // Cheatlines: navy with a thin teal stripe, sweeping up at the nose.
  for (const v0 of sides) {
    const dir = v0 < 0.5 ? -1 : 1; // toward the belly
    g.fillStyle = '#13294b';
    g.beginPath();
    g.moveTo(X(0.06), Y(v0 + dir * 0.045));
    g.lineTo(X(0.9), Y(v0 + dir * 0.045));
    g.lineTo(X(0.975), Y(v0 + dir * 0.012));
    g.lineTo(X(0.975), Y(v0 + dir * 0.03));
    g.lineTo(X(0.9), Y(v0 + dir * 0.075));
    g.lineTo(X(0.06), Y(v0 + dir * 0.075));
    g.fill();
    g.fillStyle = '#1aa3a8';
    g.fillRect(X(0.06), Y(v0 + dir * 0.088) - 5, X(0.86) - X(0.06), 10);
  }
  // Passenger windows and doors.
  g.fillStyle = '#1b2530';
  for (const v0 of sides) {
    for (let z = -12.8; z < 13.2; z += 0.508) {
      if (Math.abs(z - 0.9) < 0.55 || Math.abs(z - 1.9) < 0.3) continue; // overwing exits
      const u = (z + HALF) / LENGTH;
      g.beginPath();
      g.roundRect(X(u) - 7, Y(v0) - 15, 14, 24, 6);
      g.fill();
    }
    g.strokeStyle = '#8d939a';
    g.lineWidth = 3;
    for (const z of [14.1, -14.8]) {
      const u = (z + HALF) / LENGTH;
      g.beginPath();
      g.roundRect(X(u) - 38, Y(v0) - 34, 76, 120 * (v0 < 0.5 ? 1 : 1), 14);
      g.stroke();
    }
  }
  // Cockpit windows.
  g.fillStyle = '#10161d';
  const uc = (17.55 + HALF) / LENGTH;
  for (const [va, vb] of [[0.335, 0.385], [0.39, 0.45], [0.455, 0.545], [0.55, 0.61], [0.615, 0.665]]) {
    g.beginPath();
    g.moveTo(X(uc - 0.006), Y(va));
    g.lineTo(X(uc + 0.01), Y(va + 0.006));
    g.lineTo(X(uc + 0.01), Y(vb - 0.006));
    g.lineTo(X(uc - 0.006), Y(vb));
    g.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function tailTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#13294b';
  g.fillRect(0, 0, 512, 512);
  // An abstract mark: a teal swoosh and a white arc.
  g.strokeStyle = '#1aa3a8';
  g.lineWidth = 46;
  g.beginPath();
  g.arc(300, 330, 150, Math.PI * 1.05, Math.PI * 1.75);
  g.stroke();
  g.strokeStyle = '#f3f4f2';
  g.lineWidth = 22;
  g.beginPath();
  g.arc(300, 330, 95, Math.PI * 1.05, Math.PI * 1.75);
  g.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// A lifting surface from a planform (x = span, y = chord, +y forward), with rounded edges
// and thickness tapering toward the tip.
function surface(points, thickRoot, thickTip, span) {
  const shape = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: thickRoot, bevelEnabled: true, bevelThickness: thickRoot * 0.45, bevelSize: thickRoot * 0.5,
    bevelSegments: 5, curveSegments: 12, steps: 1,
  });
  g.translate(0, 0, -thickRoot / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const k = Math.min(1, Math.max(0, p.getX(i) / span));
    p.setZ(i, p.getZ(i) * (1 - k * (1 - thickTip / thickRoot)));
  }
  g.rotateX(-Math.PI / 2); // chord -> -Z ... then flip so +y forward becomes +Z
  g.scale(1, 1, -1);
  g.computeVertexNormals();
  return g;
}

export function buildAirliner() {
  const group = new THREE.Group();
  const paint = new THREE.MeshPhysicalMaterial({ color: 0xffffff, map: liveryTexture(), roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.08 });
  const white = new THREE.MeshPhysicalMaterial({ color: 0xf1f2f0, roughness: 0.32, clearcoat: 0.8, clearcoatRoughness: 0.1 });
  const wingGrey = new THREE.MeshPhysicalMaterial({ color: 0xcfd3d6, roughness: 0.35, metalness: 0.25, clearcoat: 0.5 });
  const navyTail = new THREE.MeshPhysicalMaterial({ color: 0xffffff, map: tailTexture(), roughness: 0.3, clearcoat: 1 });
  const navy = new THREE.MeshPhysicalMaterial({ color: 0x13294b, roughness: 0.3, clearcoat: 1 });
  const metal = new THREE.MeshStandardMaterial({ color: 0xb8bcc0, roughness: 0.25, metalness: 1 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x0c0d0f, roughness: 0.5, metalness: 0.4 });
  const add = (geo, mat, parent = group) => {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  // Fuselage.
  {
    const pts = [];
    for (let i = 0; i <= 120; i++) {
      const z = -HALF + (LENGTH * i) / 120;
      pts.push(new THREE.Vector2(Math.max(0.001, radiusAt(z)), z));
    }
    const g = new THREE.LatheGeometry(pts, 64);
    g.rotateX(Math.PI / 2); // lathe axis -> Z; angle 0 at the belly
    const p = g.attributes.position, uv = g.attributes.uv;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      // UVs: u along the length, v around from the belly.
      const ang = Math.atan2(x, -y);
      uv.setXY(i, (z + HALF) / LENGTH, (ang < 0 ? ang + Math.PI * 2 : ang) / (Math.PI * 2));
      p.setY(i, y * 1.06 + upsweep(z) + droop(z));
    }
    g.computeVertexNormals();
    add(g, paint);
  }

  // Wings: 25° sweep, 6° dihedral, low on the fuselage, with blended winglets.
  const WING_Y = -1.05, WING_Z = 3.4, DIHEDRAL = 0.105;
  const span = 16.2;
  const wingPts = [[0, 4.0], [span, 4.0 - span * 0.5], [span, 4.0 - span * 0.5 - 1.35], [6.2, -3.6], [0, -4.6]];
  const winglet = surface([[0, 1.1], [2.3, -0.4], [2.3, -1.2], [0, -0.4]], 0.18, 0.08, 2.3);
  const tipZ = WING_Z + 4.0 - span * 0.5 - 0.7;
  for (const s of [1, -1]) {
    const wing = add(surface(wingPts, 0.75, 0.16, span), wingGrey);
    wing.scale.x = s;
    wing.position.set(s * 1.5, WING_Y, WING_Z);
    wing.rotation.z = s * DIHEDRAL;
    // Wing-to-body fairing.
    const fair = add(new THREE.SphereGeometry(1, 24, 12), white);
    fair.scale.set(1.45, 0.75, 6.8);
    fair.position.set(s * 0.65, WING_Y + 0.2, WING_Z - 0.8);
    // Winglet, canted out a little.
    const wl = add(winglet.clone(), white);
    wl.position.set(s * (1.5 + span * Math.cos(DIHEDRAL)), WING_Y + span * Math.sin(DIHEDRAL) + 0.1, tipZ + 0.4);
    wl.rotation.z = s > 0 ? Math.PI / 2 - 0.25 : Math.PI / 2 + 0.25;

    // Engine (CFM56 style: short, flattened-bottom nacelle) on a pylon ahead of the wing.
    const ex = s * 4.95, ey = WING_Y - 1.55 + 4.95 * Math.sin(DIHEDRAL), ez = WING_Z + 4.0 - 3.45 * 0.5 - 0.2;
    // Points run tail to front so the lathe's faces point outward.
    const nacelle = [[0.5, -1.5], [0.62, -1.4], [0.86, -0.6], [1.0, 0.6], [1.02, 2.2], [0.95, 2.9], [0.78, 3.1]];
    const ng = new THREE.LatheGeometry(nacelle.map(([r, z]) => new THREE.Vector2(r, z)), 48);
    ng.rotateX(Math.PI / 2);
    const np = ng.attributes.position;
    for (let i = 0; i < np.count; i++) if (np.getY(i) < -0.45) np.setY(i, -0.45 + (np.getY(i) + 0.45) * 0.55);
    ng.computeVertexNormals();
    const nac = add(ng, white);
    nac.position.set(ex, ey, ez);
    const lip = add(new THREE.TorusGeometry(0.84, 0.07, 12, 48), metal);
    lip.position.set(ex, ey, ez + 3.1);
    lip.scale.set(1, 0.82, 1);
    const intake = add(new THREE.CircleGeometry(0.82, 48), dark);
    intake.position.set(ex, ey - 0.02, ez + 2.85);
    intake.scale.set(1, 0.82, 1);
    const spin = add(new THREE.ConeGeometry(0.28, 0.6, 24).rotateX(Math.PI / 2), metal);
    spin.position.set(ex, ey, ez + 3.0);
    const exhaust = add(new THREE.ConeGeometry(0.42, 1.2, 24).rotateX(-Math.PI / 2), dark);
    exhaust.position.set(ex, ey, ez - 1.9);
    const pylon = add(new THREE.BoxGeometry(0.32, 1.0, 4.6), white);
    pylon.position.set(ex, ey + 0.9, ez - 0.2);
    pylon.rotation.x = -0.08;
  }

  // Horizontal stabiliser: swept, with dihedral.
  const stab = [[0, 2.2], [6.3, -1.6], [6.3, -2.9], [0, -2.1]];
  for (const s of [1, -1]) {
    const h = add(surface(stab, 0.4, 0.12, 6.3), wingGrey);
    h.scale.x = s;
    h.position.set(s * 0.55, 0.9 + upsweep(-16.5), -16.2);
    h.rotation.z = s * 0.12;
  }

  // Fin, with a dorsal fillet, and the rudder hinge line.
  {
    const fin = surface([[0, 0.5], [6.9, -4.6], [6.9, -6.4], [0, -6.6]], 0.42, 0.14, 6.9);
    fin.rotateZ(Math.PI / 2);
    const f = add(fin, navyTail);
    f.position.set(0, 1.55 + upsweep(-15), -11.8);
    // Planar UVs for the tail logo.
    const p = fin.attributes.position, uv = fin.attributes.uv;
    for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getZ(i) + 6.8) / 7.4, p.getY(i) / 6.9);
    const dorsal = surface([[0, 4.4], [1.0, -1.2], [1.0, -2.2], [0, -2.4]], 0.3, 0.2, 1.0);
    dorsal.rotateZ(Math.PI / 2);
    add(dorsal, navy).position.set(0, 1.6, -8.2);
  }

  // Lights: red and green navigation lights, white strobes, red beacons.
  const lights = [];
  const light = (color, x, y, z, r = 0.18) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 8), new THREE.MeshBasicMaterial({ color }));
    m.position.set(x, y, z);
    group.add(m);
    return m;
  };
  const tipY = WING_Y + span * Math.sin(DIHEDRAL);
  const tipX = 1.5 + span * Math.cos(DIHEDRAL);
  // +X is the aircraft's left (nose +Z, up +Y): red on the left, green on the right.
  light(new THREE.Color(6, 0.2, 0.1), tipX, tipY, tipZ + 0.6);
  light(new THREE.Color(0.2, 6, 0.6), -tipX, tipY, tipZ + 0.6);
  const strobes = [light(0xffffff, -tipX, tipY, tipZ - 0.4, 0.12), light(0xffffff, tipX, tipY, tipZ - 0.4, 0.12), light(0xffffff, 0, 0.3, -HALF + 0.1, 0.12)];
  const beacons = [light(0xff2010, 0, R * 1.06 + 0.12, 2.0, 0.22), light(0xff2010, 0, -R * 1.06 - 0.12, -1.0, 0.22)];
  lights.push(...strobes, ...beacons);

  function update(t) {
    // Strobes: a double flash every second. Beacons: a slower pulse.
    const sp = t % 1.0;
    const strobe = (sp > 0.5 && sp < 0.54) || (sp > 0.62 && sp < 0.66) ? 22 : 0.0;
    for (const s of strobes) s.material.color.setScalar(strobe), (s.visible = strobe > 0);
    const bp = (t + 0.3) % 1.2;
    const beacon = bp < 0.12 ? 12 : 0.6;
    for (const b of beacons) b.material.color.setRGB(beacon, beacon * 0.08, beacon * 0.04);
  }
  return { group, update, length: LENGTH };
}
