// The neighborhood + the player's house: geometry, furniture, interactables, collision.
import * as THREE from 'three';
import { mergeGeometries } from '../vendor/BufferGeometryUtils.js';
import { NavGrid } from './nav.js';
import { compactHierarchy } from './merge.js';
import { circleRect, circleOverlapsRect, segRectT, pointInRect, clamp } from './util.js';

export const HOUSE = { x0: -8, x1: 8, z0: -24, z1: -12, wallH: 2.8 };
export const PLAYER_SPAWN = { x: 0, z: -4.6, yaw: Math.PI };
export const EXIT_POINTS = [{ x: 0, z: -13.2 }, { x: 0, z: -9.5 }, { x: 0, z: -5.0 }];

const WALL_T = 0.15;

// ---------- procedural textures
function canvasTex(w, h, draw, repeat = [1, 1]) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  draw(g, w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat[0], repeat[1]);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
function noise(g, w, h, base, amt, n = 4000, size = 2) {
  g.fillStyle = base; g.fillRect(0, 0, w, h);
  for (let i = 0; i < n; i++) {
    const v = Math.random() * amt;
    g.fillStyle = Math.random() < 0.5 ? `rgba(255,255,255,${v})` : `rgba(0,0,0,${v})`;
    g.fillRect(Math.random() * w, Math.random() * h, size, size);
  }
}
const TEX = {};
function makeTextures() {
  TEX.wood = canvasTex(256, 256, (g, w, h) => {
    const rows = 8;
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * 90 + r * 37;
      for (let x = -256; x < w; x += 180) {
        const shade = 0.85 + Math.random() * 0.3;
        g.fillStyle = `rgb(${150 * shade | 0},${100 * shade | 0},${62 * shade | 0})`;
        g.fillRect(x + off, r * (h / rows), 180, h / rows);
        g.fillStyle = 'rgba(40,20,10,0.5)';
        g.fillRect(x + off, r * (h / rows), 2, h / rows);
      }
      g.fillStyle = 'rgba(40,20,10,0.6)';
      g.fillRect(0, r * (h / rows), w, 1.5);
    }
    for (let i = 0; i < 300; i++) {
      g.strokeStyle = `rgba(60,30,10,${Math.random() * 0.15})`;
      g.beginPath();
      const y = Math.random() * h;
      g.moveTo(0, y); g.lineTo(w, y + (Math.random() - 0.5) * 6); g.stroke();
    }
  }, [3, 3]);
  TEX.tile = canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = '#9aa3a8'; g.fillRect(0, 0, w, h);
    const n = 4, s = w / n;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const v = 215 + Math.random() * 25;
      g.fillStyle = (i + j) % 2 ? `rgb(${v},${v},${v - 5})` : `rgb(${v - 30},${v - 25},${v - 20})`;
      g.fillRect(i * s + 1.5, j * s + 1.5, s - 3, s - 3);
    }
  }, [6, 6]);
  TEX.bathTile = canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = '#8aa0a8'; g.fillRect(0, 0, w, h);
    const n = 8, s = w / n;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const v = 200 + Math.random() * 30;
      g.fillStyle = `rgb(${v - 20},${v},${v + 10})`;
      g.fillRect(i * s + 1, j * s + 1, s - 2, s - 2);
    }
  }, [4, 4]);
  TEX.carpet = canvasTex(128, 128, (g, w, h) => noise(g, w, h, '#7d8a9c', 0.12, 3000, 2), [5, 5]);
  TEX.carpet2 = canvasTex(128, 128, (g, w, h) => noise(g, w, h, '#a58f7a', 0.12, 3000, 2), [5, 5]);
  TEX.concrete = canvasTex(128, 128, (g, w, h) => {
    noise(g, w, h, '#a4a19b', 0.1, 2500, 2);
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, 0, w, 2); g.fillRect(0, 0, 2, h);
  }, [1, 1]);
  TEX.grass = canvasTex(256, 256, (g, w, h) => {
    noise(g, w, h, '#4d6b34', 0.18, 9000, 2);
    for (let i = 0; i < 1500; i++) {
      g.fillStyle = `rgba(${90 + Math.random() * 40},${120 + Math.random() * 40},50,0.35)`;
      g.fillRect(Math.random() * w, Math.random() * h, 1, 3);
    }
  }, [60, 60]);
  TEX.asphalt = canvasTex(256, 256, (g, w, h) => noise(g, w, h, '#3a3b3e', 0.12, 9000, 2), [40, 2]);
  TEX.siding = canvasTex(64, 128, (g, w, h) => {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 16) {
      g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(0, y + 13, w, 3);
      g.fillStyle = 'rgba(255,255,255,0.4)'; g.fillRect(0, y, w, 2);
    }
  }, [6, 2]);
  TEX.shingle = canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h);
    for (let r = 0; r < 8; r++) {
      const off = (r % 2) * 8;
      for (let x = -16; x < w; x += 16) {
        const v = 180 + Math.random() * 75;
        g.fillStyle = `rgb(${v},${v},${v})`;
        g.fillRect(x + off, r * 16, 15, 15);
      }
      g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(0, r * 16 + 14, w, 2);
    }
  }, [8, 4]);
  TEX.brick = canvasTex(128, 64, (g, w, h) => {
    g.fillStyle = '#d8d8d8'; g.fillRect(0, 0, w, h);
    for (let r = 0; r < 8; r++) {
      const off = (r % 2) * 16;
      for (let x = -32; x < w; x += 32) {
        const v = 170 + Math.random() * 80;
        g.fillStyle = `rgb(${v},${v * 0.9 | 0},${v * 0.85 | 0})`;
        g.fillRect(x + off + 1, r * 8 + 1, 30, 6);
      }
    }
  }, [4, 4]);
}

// ---------- material cache
const MATS = new Map();
function M(color, opts = {}) {
  const key = color + '|' + JSON.stringify(opts, (k, v) => (v && v.isTexture ? v.uuid : v));
  let m = MATS.get(key);
  if (!m) {
    const { rough = 0.85, metal = 0, map, emissive, ei, transparent, opacity, side, repeat } = opts;
    m = new THREE.MeshStandardMaterial({
      color, roughness: rough, metalness: metal, map: map || null,
      emissive: emissive || '#000000', emissiveIntensity: ei ?? 1,
      transparent: !!transparent, opacity: opacity ?? 1, side: side ?? THREE.FrontSide,
    });
    if (transparent) m.depthWrite = false;
    MATS.set(key, m);
  }
  return m;
}

const BOXG = new Map();
function boxGeo(w, h, d) {
  const k = `${w}|${h}|${d}`;
  let g = BOXG.get(k);
  if (!g) { g = new THREE.BoxGeometry(w, h, d); BOXG.set(k, g); }
  return g;
}

export class World {
  constructor(scene, quality = 'med') {
    this.scene = scene;
    this.quality = quality;
    this.rects = [];
    this.rooms = [];
    this.inter = new Map();
    this.furniture = [];
    this.itemSpots = [];
    this.outsideItems = [];
    this.root = new THREE.Group();
    scene.add(this.root);
    this.dyn = new THREE.Group();
    scene.add(this.dyn);
    makeTextures();
    this.buildEnvironment();
    this.buildGround();
    this.buildNeighborhood();
    this.buildHouse();
    this.mergeStatic();
    // nav grid for the house + yard
    const navRects = this.rects.filter((r) => !r.door && r.h > 0.3 && r.x1 > -14 && r.x0 < 14 && r.z1 > -34 && r.z0 < -3);
    this.nav = new NavGrid({ x0: -13, x1: 13, z0: -32.5, z1: -3.5 }, 0.25, navRects, 0.28);
    this.flashT = 0;
  }

  // ---------------- helpers
  box(w, h, d, mat, x, y, z, parent = this.root, isStatic = true) {
    const m = new THREE.Mesh(boxGeo(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    m.userData.static = isStatic;
    parent.add(m);
    return m;
  }
  mesh(geo, mat, x, y, z, parent = this.root, isStatic = true) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    m.userData.static = isStatic;
    parent.add(m);
    return m;
  }
  addRect(x0, z0, x1, z1, h = 99, extra = {}) {
    const r = { x0: Math.min(x0, x1), x1: Math.max(x0, x1), z0: Math.min(z0, z1), z1: Math.max(z0, z1), h, active: true, ...extra };
    this.rects.push(r);
    return r;
  }
  solid(obj, pad = 0, extra = {}) {
    obj.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(obj);
    return this.addRect(b.min.x - pad, b.min.z - pad, b.max.x + pad, b.max.z + pad, b.max.y, extra);
  }
  group(x, z, rotY = 0, parent = this.root, y = 0) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = rotY;
    parent.add(g);
    return g;
  }

  // ---------------- sky, fog, light
  buildEnvironment() {
    const scene = this.scene;
    const skyGeo = new THREE.SphereGeometry(320, 32, 16);
    const cols = [];
    const top = new THREE.Color('#1c2350'), mid = new THREE.Color('#b0607a'), hor = new THREE.Color('#f39a5c'), bot = new THREE.Color('#3a2a35');
    const pos = skyGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i) / 320;
      const c = new THREE.Color();
      if (y > 0.35) c.copy(mid).lerp(top, Math.min(1, (y - 0.35) / 0.5));
      else if (y > 0.02) c.copy(hor).lerp(mid, (y - 0.02) / 0.33);
      else c.copy(hor).lerp(bot, Math.min(1, -y * 6));
      cols.push(c.r, c.g, c.b);
    }
    skyGeo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    const sky = new THREE.Mesh(skyGeo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
    sky.renderOrder = -10;
    scene.add(sky);
    this.sky = sky;
    // sun disc
    const sun = new THREE.Mesh(new THREE.CircleGeometry(9, 24), new THREE.MeshBasicMaterial({ color: '#ffd9a0', fog: false }));
    const sunDir = new THREE.Vector3(-0.55, 0.32, 0.78).normalize();
    sun.position.copy(sunDir).multiplyScalar(300);
    sun.lookAt(0, 0, 0);
    scene.add(sun);
    this.sunMesh = sun;

    scene.fog = new THREE.Fog('#7b5a6a', 35, 190);
    const hemi = new THREE.HemisphereLight('#8a90c8', '#4a3a30', 0.55);
    scene.add(hemi);
    this.hemi = hemi;
    const dl = new THREE.DirectionalLight('#ffb27a', 2.6);
    dl.position.set(0 + sunDir.x * 40, sunDir.y * 40, -18 + sunDir.z * 40);
    dl.target.position.set(0, 0, -18);
    scene.add(dl, dl.target);
    dl.castShadow = this.quality !== 'low';
    const ms = this.quality === 'high' ? 2048 : 1024;
    dl.shadow.mapSize.set(ms, ms);
    const sc = dl.shadow.camera;
    sc.left = -20; sc.right = 20; sc.top = 20; sc.bottom = -20; sc.near = 1; sc.far = 100;
    dl.shadow.bias = -0.0006;
    dl.shadow.normalBias = 0.03;
    this.sun = dl;
  }

  setQuality(q) {
    this.quality = q;
    this.sun.castShadow = q !== 'low';
    const ms = q === 'high' ? 2048 : 1024;
    if (this.sun.shadow.mapSize.x !== ms) {
      this.sun.shadow.mapSize.set(ms, ms);
      if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }
    }
  }

  // ---------------- ground + street
  buildGround() {
    const grass = this.mesh(new THREE.PlaneGeometry(240, 240), M('#ffffff', { map: TEX.grass, rough: 1 }), 0, 0, 0);
    grass.rotation.x = -Math.PI / 2;
    grass.castShadow = false;
    const road = this.mesh(new THREE.PlaneGeometry(240, 8), M('#ffffff', { map: TEX.asphalt, rough: 0.95 }), 0, 0.012, 0);
    road.rotation.x = -Math.PI / 2;
    road.castShadow = false;
    const yellow = M('#e8c23a', { rough: 0.8 });
    for (let x = -118; x < 118; x += 6) {
      const d = this.mesh(new THREE.PlaneGeometry(3, 0.15), yellow, x, 0.016, 0);
      d.rotation.x = -Math.PI / 2; d.castShadow = false;
    }
    const sideMat = M('#ffffff', { map: TEX.concrete, rough: 0.9 });
    for (const z of [-5, 5]) {
      const s = this.mesh(new THREE.PlaneGeometry(240, 2), sideMat, 0, 0.02, z);
      s.rotation.x = -Math.PI / 2; s.castShadow = false;
      s.material = M('#ffffff', { map: (() => { const t = TEX.concrete.clone(); t.needsUpdate = true; t.repeat.set(120, 1); return t; })(), rough: 0.9 });
      const curb = this.box(240, 0.08, 0.15, M('#9c9a95'), 0, 0.04, z > 0 ? 4.0 : -4.0);
      curb.castShadow = false;
    }
    // invisible world bounds
    this.addRect(-80, -40, 80, -37, 99);
    this.addRect(-80, 33, 80, 36, 99);
    this.addRect(-80, -40, -77, 36, 99);
    this.addRect(77, -40, 80, 36, 99);
    // street lamps
    const pole = M('#2d2f33', { rough: 0.5, metal: 0.6 });
    const bulb = M('#fff2c8', { emissive: '#ffd890', ei: 1.4 });
    for (let x = -60; x <= 60; x += 24) {
      for (const z of [-4.4, 4.4]) {
        const xx = x + (z > 0 ? 12 : 0);
        this.mesh(new THREE.CylinderGeometry(0.07, 0.1, 5, 8), pole, xx, 2.5, z);
        const arm = this.box(0.08, 0.08, 1.0, pole, xx, 4.95, z + (z > 0 ? -0.45 : 0.45));
        arm.castShadow = false;
        this.box(0.35, 0.12, 0.25, pole, xx, 4.9, z + (z > 0 ? -0.9 : 0.9));
        this.box(0.28, 0.04, 0.18, bulb, xx, 4.83, z + (z > 0 ? -0.9 : 0.9)).castShadow = false;
        this.addRect(xx - 0.12, z - 0.12, xx + 0.12, z + 0.12, 5);
      }
    }
  }

  tree(x, z, s = 1) {
    const trunk = this.mesh(new THREE.CylinderGeometry(0.16 * s, 0.24 * s, 2.4 * s, 8), M('#5a3d25', { rough: 1 }), x, 1.2 * s, z);
    trunk.castShadow = true;
    const leaf = M(['#3f6a2c', '#4b7a33', '#36602a'][Math.floor(Math.random() * 3)], { rough: 1 });
    const geo = new THREE.IcosahedronGeometry(1.4 * s, 1);
    this.mesh(geo, leaf, x, 3.1 * s, z);
    this.mesh(geo, leaf, x + 0.7 * s, 2.7 * s, z + 0.3 * s).scale.setScalar(0.75);
    this.mesh(geo, leaf, x - 0.6 * s, 2.8 * s, z - 0.4 * s).scale.setScalar(0.7);
    this.mesh(geo, leaf, x, 4.0 * s, z).scale.setScalar(0.65);
    this.addRect(x - 0.25 * s, z - 0.25 * s, x + 0.25 * s, z + 0.25 * s, 99);
  }

  bush(x, z, s = 1) {
    const g = new THREE.IcosahedronGeometry(0.55 * s, 1);
    const m = M('#3d6b2e', { rough: 1 });
    this.mesh(g, m, x, 0.4 * s, z).scale.set(1.2, 0.8, 1);
    this.mesh(g, m, x + 0.5 * s, 0.35 * s, z + 0.1).scale.set(0.9, 0.7, 0.9);
    this.addRect(x - 0.6 * s, z - 0.5 * s, x + 1.0 * s, z + 0.5 * s, 0.8 * s);
  }

  car(x, z, rotY, color) {
    const g = this.group(x, z, rotY);
    const paint = M(color, { rough: 0.35, metal: 0.4 });
    const glass = M('#1a2230', { rough: 0.1, metal: 0.5 });
    const tire = M('#151515', { rough: 0.9 });
    this.box(1.8, 0.6, 4.2, paint, 0, 0.6, 0, g);
    this.box(1.6, 0.55, 2.2, paint, 0, 1.17, -0.2, g);
    this.box(1.62, 0.42, 2.0, glass, 0, 1.18, -0.2, g);
    this.box(1.5, 0.45, 0.05, glass, 0, 1.17, 0.92, g);
    this.box(1.5, 0.12, 0.05, M('#fff3c0', { emissive: '#000000' }), 0, 0.68, 2.11, g);
    this.box(1.5, 0.1, 0.05, M('#a01010', { rough: 0.4 }), 0, 0.72, -2.11, g);
    const wg = new THREE.CylinderGeometry(0.34, 0.34, 0.25, 14);
    for (const [wx, wz] of [[-0.85, 1.35], [0.85, 1.35], [-0.85, -1.35], [0.85, -1.35]]) {
      const w = this.mesh(wg, tire, wx, 0.34, wz, g);
      w.rotation.z = Math.PI / 2;
    }
    this.solid(g);
  }

  neighborHouse(x, z, facing, color, roofColor, trim = '#f2f0ea') {
    // facing: +1 => front faces +z (north side of street), -1 => front faces -z
    const W = 12, D = 10, H = 3.0;
    const g = this.group(x, z, facing > 0 ? 0 : Math.PI);
    const siding = M(color, { map: TEX.siding, rough: 0.9 });
    const trimM = M(trim, { rough: 0.7 });
    const darkGlass = M('#151a24', { rough: 0.15, metal: 0.3 });
    this.box(W, H, D, siding, 0, H / 2, 0, g);
    this.box(W + 0.1, 0.2, D + 0.1, trimM, 0, 0.1, 0, g);
    // roof
    const roofM = M(roofColor, { map: TEX.shingle, rough: 0.9 });
    const rise = 2.6, half = D / 2 + 0.5;
    const slopeLen = Math.hypot(half, rise);
    const ang = Math.atan2(rise, half);
    const f = this.box(W + 0.8, 0.14, slopeLen, roofM, 0, H + rise / 2, half / 2, g);
    f.rotation.x = ang;
    const b = this.box(W + 0.8, 0.14, slopeLen, roofM, 0, H + rise / 2, -half / 2, g);
    b.rotation.x = -ang;
    const shape = new THREE.Shape([new THREE.Vector2(-D / 2, 0), new THREE.Vector2(D / 2, 0), new THREE.Vector2(0, rise - 0.1)]);
    const sg = new THREE.ShapeGeometry(shape);
    const e1 = this.mesh(sg, siding, W / 2, H, 0, g); e1.rotation.y = Math.PI / 2;
    const e2 = this.mesh(sg, siding, -W / 2, H, 0, g); e2.rotation.y = -Math.PI / 2;
    // chimney
    this.box(0.8, 2.2, 0.8, M('#8a4f3d', { map: TEX.brick }), W / 2 - 1.6, H + 1.8, -1.5, g);
    // front windows + door (all dark: the houses are empty)
    const fz = D / 2 + 0.03;
    for (const wx of [-4, -1.8, 2.6]) {
      this.box(1.4, 1.2, 0.05, darkGlass, wx, 1.65, fz, g);
      this.box(1.6, 0.1, 0.1, trimM, wx, 2.3, fz, g);
      this.box(1.6, 0.1, 0.14, trimM, wx, 1.0, fz, g);
      this.box(0.08, 1.2, 0.08, trimM, wx, 1.65, fz + 0.01, g);
      // shutters
      this.box(0.35, 1.3, 0.05, M(roofColor), wx - 0.95, 1.65, fz, g);
      this.box(0.35, 1.3, 0.05, M(roofColor), wx + 0.95, 1.65, fz, g);
    }
    this.box(1.0, 2.1, 0.06, M('#5a3a2a', { rough: 0.6 }), 0.5, 1.05, fz, g);
    this.box(1.2, 0.1, 0.1, trimM, 0.5, 2.15, fz, g);
    this.box(1.8, 0.15, 1.2, M('#9b9893', { map: TEX.concrete }), 0.5, 0.075, fz + 0.6, g);
    // a "for sale" sign on some houses
    if (Math.abs(x) % 3 < 1.5) {
      const sg2 = this.group(3.5, D / 2 + 4, 0, g);
      this.box(0.06, 1.2, 0.06, M('#ffffff'), -0.4, 0.6, 0, sg2);
      this.box(0.06, 1.2, 0.06, M('#ffffff'), 0.4, 0.6, 0, sg2);
      this.box(1.0, 0.6, 0.04, M('#c0392b'), 0, 1.0, 0, sg2);
      this.box(0.8, 0.12, 0.045, M('#ffffff'), 0, 1.05, 0, sg2);
    }
    // driveway
    const dw = this.mesh(new THREE.PlaneGeometry(3, 4.5), M('#ffffff', { map: TEX.concrete }), -W / 2 + 1.8, 0.015, D / 2 + 2.25, g);
    dw.rotation.x = -Math.PI / 2; dw.castShadow = false;
    const walk = this.mesh(new THREE.PlaneGeometry(1.2, 4.5), M('#ffffff', { map: TEX.concrete }), 0.5, 0.014, D / 2 + 2.25, g);
    walk.rotation.x = -Math.PI / 2; walk.castShadow = false;
    g.updateMatrixWorld(true);
    this.addRect(x - W / 2, z - D / 2, x + W / 2, z + D / 2, 99);
  }

  buildNeighborhood() {
    const palette = [
      ['#c9b48a', '#4a3b33'], ['#8fa6b5', '#2f3740'], ['#b98d7a', '#3a2f2a'], ['#a6b38f', '#3b3b34'],
      ['#d1c6b4', '#5a2e2a'], ['#9aa0a6', '#2a2d33'], ['#c4a46b', '#3f3a35'], ['#b7a6c4', '#353040'],
    ];
    let i = 0;
    for (const x of [-66, -44, -22, 22, 44, 66]) {
      const [c, r] = palette[i++ % palette.length];
      this.neighborHouse(x, -18, 1, c, r);
      this.tree(x + 8.5, -9, 0.9 + Math.random() * 0.3);
      this.bush(x - 4, -12.3, 0.8);
      this.mailbox(x + 3, -6.3);
    }
    for (const x of [-55, -33, -11, 11, 33, 55]) {
      const [c, r] = palette[i++ % palette.length];
      this.neighborHouse(x, 17, -1, c, r);
      this.tree(x - 8.5, 9, 0.9 + Math.random() * 0.3);
      this.bush(x + 4, 12.3, 0.8);
      this.mailbox(x - 3, 6.3);
    }
    this.tree(-15, -26, 1.2);
    this.tree(15.5, -27, 1.1);
    this.tree(-16, -9, 1.0);
    this.tree(16, -10, 0.95);
    this.car(22 - 6 + 1.8, -9.5, 0, '#7a8a99');
    this.car(-11 + 6 - 1.8, 9.5, Math.PI, '#9a2f2f');
    this.car(-10.2, -9.6, 0, '#2f4f6a'); // your car in your driveway
  }

  mailbox(x, z) {
    this.box(0.08, 1.0, 0.08, M('#4a3a2a'), x, 0.5, z);
    this.box(0.25, 0.25, 0.45, M('#2c3e50', { metal: 0.4, rough: 0.5 }), x, 1.1, z);
    this.addRect(x - 0.1, z - 0.1, x + 0.1, z + 0.1, 1.2);
  }

  fence(x0, z0, x1, z1) {
    const m = M('#c9b79a', { rough: 0.9 });
    const len = Math.hypot(x1 - x0, z1 - z0);
    const alongX = Math.abs(z1 - z0) < 0.01;
    const n = Math.floor(len / 0.18);
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
      const p = this.box(alongX ? 0.14 : 0.03, 1.5, alongX ? 0.03 : 0.14, m, x, 0.75, z);
      p.castShadow = i % 2 === 0;
    }
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    this.box(alongX ? len : 0.06, 0.08, alongX ? 0.06 : len, M('#a8977c'), cx, 0.4, cz + (alongX ? -0.04 : 0));
    this.box(alongX ? len : 0.06, 0.08, alongX ? 0.06 : len, M('#a8977c'), cx, 1.2, cz + (alongX ? -0.04 : 0));
    this.addRect(x0 - 0.05, z0 - 0.05, x1 + 0.05, z1 + 0.05, 99);
  }

  // ---------------- the player's house
  buildHouse() {
    const paint = M('#ddd3c1', { rough: 0.95 });
    const sidingM = M('#e4dccd', { map: TEX.siding, rough: 0.9 });
    const trim = M('#f7f5ef', { rough: 0.6 });
    this.mats = { paint, sidingM, trim };

    // rooms
    const R = (id, name, x0, x1, z0, z1, floor, sw, hide, windows) => {
      const room = { id, name, rect: { x0, x1, z0, z1 }, floor, switchPos: sw, hide, windows, on: false };
      this.rooms.push(room);
      return room;
    };
    R('living', 'Living Room', -8, -1.5, -18, -12, 'wood', { x: -1.59, z: -14.05, nx: -1, nz: 0 }, [{ x: -7.3, z: -17.4 }, { x: -2.2, z: -17.3 }], 1);
    R('kitchen', 'Kitchen', -8, -1.5, -24, -18, 'tile', { x: -1.59, z: -20.05, nx: -1, nz: 0 }, [{ x: -7.4, z: -18.6 }, { x: -2.2, z: -18.6 }], 2);
    R('hall', 'Hallway', -1.5, 1.5, -24, -12, 'wood', { x: -1.41, z: -13.0, nx: 1, nz: 0 }, [{ x: 1.0, z: -23.3 }, { x: -1.0, z: -16.5 }], 0);
    R('bed1', 'Master Bedroom', 1.5, 8, -17, -12, 'carpet', { x: 1.59, z: -13.55, nx: 1, nz: 0 }, [{ x: 7.4, z: -14.2 }, { x: 6.3, z: -16.4 }], 2);
    R('bath', 'Bathroom', 1.5, 5, -20.5, -17, 'bathTile', { x: 1.59, z: -17.8, nx: 1, nz: 0 }, [{ x: 3.7, z: -19.35 }, { x: 4.5, z: -19.3 }], 0);
    R('storage', 'Storage Room', 5, 8, -20.5, -17, 'concrete', { x: 5.75, z: -17.09, nx: 0, nz: -1 }, [{ x: 6.4, z: -20.0 }, { x: 7.1, z: -18.2 }], 0);
    R('bed2', 'Kids Bedroom', 1.5, 8, -24, -20.5, 'carpet2', { x: 1.59, z: -21.35, nx: 1, nz: 0 }, [{ x: 7.4, z: -23.4 }, { x: 2.2, z: -23.5 }], 2);

    // floors
    const floorMats = {
      wood: M('#ffffff', { map: TEX.wood, rough: 0.6 }),
      tile: M('#ffffff', { map: TEX.tile, rough: 0.4 }),
      bathTile: M('#ffffff', { map: TEX.bathTile, rough: 0.35 }),
      carpet: M('#ffffff', { map: TEX.carpet, rough: 1 }),
      carpet2: M('#ffffff', { map: TEX.carpet2, rough: 1 }),
      concrete: M('#ffffff', { map: TEX.concrete, rough: 0.95 }),
    };
    for (const room of this.rooms) {
      const { x0, x1, z0, z1 } = room.rect;
      const f = this.mesh(new THREE.PlaneGeometry(x1 - x0, z1 - z0), floorMats[room.floor], (x0 + x1) / 2, 0.02, (z0 + z1) / 2);
      f.rotation.x = -Math.PI / 2;
      f.castShadow = false;
      // scale uvs to world size
      const uv = f.geometry.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (x1 - x0) / 4, uv.getY(i) * (z1 - z0) / 4);
    }
    // foundation strip
    this.box(16.4, 0.12, 12.4, M('#8f8a82', { map: TEX.concrete }), 0, -0.04, -18).castShadow = false;

    // ---- walls
    const W = (o) => this.wall(o);
    const win = (a0, a1, y0 = 0.9, y1 = 2.1) => ({ a0, a1, y0, y1, type: 'window' });
    const door = (a0, a1) => ({ a0, a1, y0: 0, y1: 2.1, type: 'door' });
    const arch = (a0, a1) => ({ a0, a1, y0: 0, y1: 2.3, type: 'arch' });
    W({ axis: 'x', c: -12, a0: -8.1, a1: 8.1, ext: 1, open: [win(-6.5, -3.5), door(-0.5, 0.5), win(3.5, 6.5)] });
    W({ axis: 'x', c: -24, a0: -8.1, a1: 8.1, ext: -1, open: [win(-6, -4, 1.1, 2.1), door(-0.5, 0.5), win(4, 6)] });
    W({ axis: 'z', c: -8, a0: -24.1, a1: -11.9, ext: -1, open: [win(-22.6, -20.4)] });
    W({ axis: 'z', c: 8, a0: -24.1, a1: -11.9, ext: 1, open: [win(-23.2, -21.4), win(-15.5, -13.5)] });
    W({ axis: 'z', c: -1.5, a0: -24, a1: -12, open: [door(-15.5, -14.5), door(-21.5, -20.5)] });
    W({ axis: 'z', c: 1.5, a0: -24, a1: -12, open: [door(-15, -14), door(-19.25, -18.25), door(-22.75, -21.75)] });
    W({ axis: 'x', c: -18, a0: -8, a1: -1.5, open: [arch(-3.6, -2.2)] });
    W({ axis: 'x', c: -17, a0: 1.5, a1: 8, open: [door(6.2, 7.2)] });
    W({ axis: 'x', c: -20.5, a0: 1.5, a1: 8, open: [] });
    W({ axis: 'z', c: 5, a0: -20.5, a1: -17, open: [] });

    // ceiling + roof
    const ceil = this.box(16.3, 0.1, 12.3, M('#efece6', { rough: 1 }), 0, HOUSE.wallH + 0.05, -18);
    ceil.castShadow = true;
    const roofM = M('#5c4a42', { map: TEX.shingle, rough: 0.9 });
    const rise = 2.4, run = 6.7;
    const slopeLen = Math.hypot(run, rise);
    const ang = Math.atan2(rise, run);
    const rf = this.box(17.0, 0.14, slopeLen, roofM, 0, HOUSE.wallH + 0.05 + rise / 2, -18 + run / 2, this.root);
    rf.rotation.x = ang;
    const rb = this.box(17.0, 0.14, slopeLen, roofM, 0, HOUSE.wallH + 0.05 + rise / 2, -18 - run / 2, this.root);
    rb.rotation.x = -ang;
    const shape = new THREE.Shape([new THREE.Vector2(-6.15, 0), new THREE.Vector2(6.15, 0), new THREE.Vector2(0, rise - 0.12)]);
    const sg = new THREE.ShapeGeometry(shape);
    const g1 = this.mesh(sg, sidingM, 8.13, HOUSE.wallH + 0.1, -18); g1.rotation.y = Math.PI / 2;
    const g2 = this.mesh(sg, sidingM, -8.13, HOUSE.wallH + 0.1, -18); g2.rotation.y = -Math.PI / 2;
    // fascia
    this.box(17.0, 0.18, 0.12, trim, 0, HOUSE.wallH, -11.33);
    this.box(17.0, 0.18, 0.12, trim, 0, HOUSE.wallH, -24.67);
    // chimney
    this.box(0.9, 2.6, 0.9, M('#8a4f3d', { map: TEX.brick }), -5.5, 4.6, -20);

    // porch
    const porch = this.box(4.2, 0.16, 1.8, M('#ffffff', { map: TEX.concrete }), 0, 0.08, -11.08);
    this.solid(porch);
    this.box(4.4, 0.12, 2.0, trim, 0, 2.75, -11.05);
    for (const px of [-2.0, 2.0]) {
      this.box(0.14, 2.6, 0.14, trim, px, 1.45, -10.3);
      this.addRect(px - 0.09, -10.39, px + 0.09, -10.21, 99);
    }
    this.box(1.1, 0.02, 0.6, M('#6b4a2b', { rough: 1 }), 0, 0.17, -11.6).castShadow = false;
    this.porchLightMat = new THREE.MeshStandardMaterial({ color: '#fff4d6', emissive: '#ffd890', emissiveIntensity: 0 });
    this.box(0.15, 0.25, 0.12, this.porchLightMat, 0.85, 1.9, -11.87, this.root, false);
    // walkway + driveway
    const walk = this.mesh(new THREE.PlaneGeometry(1.4, 4.2), M('#ffffff', { map: TEX.concrete }), 0, 0.015, -8.1);
    walk.rotation.x = -Math.PI / 2; walk.castShadow = false;
    const dw = this.mesh(new THREE.PlaneGeometry(3.4, 9), M('#ffffff', { map: TEX.concrete }), -10.2, 0.014, -10.5);
    dw.rotation.x = -Math.PI / 2; dw.castShadow = false;
    // flower beds + bushes
    for (const bx of [-6.5, -4.0, 4.0, 6.5]) this.bush(bx, -11.3, 0.7);
    this.mailbox(1.6, -6.3);
    // back yard fence
    this.fence(-12.5, -31.5, 12.5, -31.5);
    this.fence(-12.5, -31.5, -12.5, -13.5);
    this.fence(12.5, -31.5, 12.5, -13.5);
    // back patio
    const patio = this.mesh(new THREE.PlaneGeometry(5, 3), M('#ffffff', { map: TEX.concrete }), 0, 0.015, -25.6);
    patio.rotation.x = -Math.PI / 2; patio.castShadow = false;
    this.buildFurniture();
    this.buildDoors();
    this.buildLights();
    this.buildOutsideItems();
  }

  /** Build a wall with door/window/arch openings. Collision skips door + arch openings. */
  wall({ axis, c, a0, a1, open = [], ext = 0 }) {
    const H = HOUSE.wallH;
    const paint = this.mats.paint, siding = this.mats.sidingM, trim = this.mats.trim;
    const ops = [...open].sort((a, b) => a.a0 - b.a0);
    const piece = (s0, s1, y0, y1) => {
      if (s1 - s0 < 0.001 || y1 - y0 < 0.001) return;
      const len = s1 - s0, mid = (s0 + s1) / 2, h = y1 - y0, ym = (y0 + y1) / 2;
      if (axis === 'x') {
        this.box(len, h, WALL_T, paint, mid, ym, c);
        if (ext) this.box(len, h, 0.05, siding, mid, ym, c + ext * (WALL_T / 2 + 0.025));
      } else {
        this.box(WALL_T, h, len, paint, c, ym, mid);
        if (ext) this.box(0.05, h, len, siding, c + ext * (WALL_T / 2 + 0.025), ym, mid);
      }
    };
    const rect = (s0, s1) => {
      const t = WALL_T / 2 + (ext ? 0.05 : 0);
      if (axis === 'x') this.addRect(s0, c - t, s1, c + t, 99, { wall: true });
      else this.addRect(c - t, s0, c + t, s1, 99, { wall: true });
    };
    let cur = a0, runStart = a0;
    for (const o of ops) {
      piece(cur, o.a0, 0, H);
      piece(o.a0, o.a1, 0, o.y0);
      piece(o.a0, o.a1, o.y1, H);
      if (o.type !== 'window') { rect(runStart, o.a0); runStart = o.a1; }
      this.openingTrim(axis, c, o, ext);
      cur = o.a1;
    }
    piece(cur, a1, 0, H);
    rect(runStart, a1);
  }

  openingTrim(axis, c, o, ext) {
    const trim = this.mats.trim;
    const T = WALL_T + (ext ? 0.12 : 0.04);
    const off = ext ? ext * 0.025 : 0;
    const len = o.a1 - o.a0, mid = (o.a0 + o.a1) / 2;
    const B = (along, h, y, a) => (axis === 'x'
      ? this.box(along, h, T, trim, a, y, c + off)
      : this.box(T, h, along, trim, c + off, y, a));
    // top
    B(len + 0.16, 0.08, o.y1 + 0.04, mid);
    // sides
    B(0.08, o.y1 - o.y0, (o.y0 + o.y1) / 2, o.a0 - 0.04);
    B(0.08, o.y1 - o.y0, (o.y0 + o.y1) / 2, o.a1 + 0.04);
    if (o.type === 'window') {
      B(len + 0.2, 0.05, o.y0 - 0.025, mid); // sill
      const glass = M('#a8c4d8', { transparent: true, opacity: 0.18, rough: 0.05, metal: 0.1 });
      const gm = axis === 'x'
        ? this.box(len, o.y1 - o.y0, 0.02, glass, mid, (o.y0 + o.y1) / 2, c)
        : this.box(0.02, o.y1 - o.y0, len, glass, c, (o.y0 + o.y1) / 2, mid);
      gm.castShadow = false;
      // muntins
      const mu = axis === 'x'
        ? this.box(0.04, o.y1 - o.y0, 0.04, trim, mid, (o.y0 + o.y1) / 2, c)
        : this.box(0.04, o.y1 - o.y0, 0.04, trim, c, (o.y0 + o.y1) / 2, mid);
      mu.castShadow = false;
      const mh = axis === 'x'
        ? this.box(len, 0.04, 0.04, trim, mid, (o.y0 + o.y1) / 2, c)
        : this.box(0.04, 0.04, len, trim, c, (o.y0 + o.y1) / 2, mid);
      mh.castShadow = false;
    }
  }

  // ---------------- furniture
  buildFurniture() {
    const wood = M('#8b5a33', { rough: 0.7 });
    const darkWood = M('#5a3a22', { rough: 0.7 });
    const white = M('#f2efe8', { rough: 0.6 });
    const metal = M('#c8ccd0', { rough: 0.3, metal: 0.8 });
    const black = M('#1d1d1f', { rough: 0.4 });

    // ===== LIVING ROOM
    // TV stand + TV on west wall, facing +x
    {
      const g = this.group(-7.68, -15, Math.PI / 2);
      this.box(1.6, 0.5, 0.45, darkWood, 0, 0.25, 0, g);
      this.box(1.5, 0.02, 0.4, M('#3a2616'), 0, 0.3, 0.03, g);
      this.box(1.35, 0.78, 0.06, black, 0, 0.5 + 0.42, -0.05, g);
      this.box(1.27, 0.7, 0.01, M('#0b0d12', { rough: 0.15, metal: 0.3 }), 0, 0.92, -0.015, g);
      this.box(0.3, 0.04, 0.2, black, 0, 0.52, -0.05, g);
      this.solid(g);
    }
    this.sofa(-3.6, -15, -Math.PI / 2, '#5d6f8a');
    // coffee table
    {
      const g = this.group(-5.5, -15, Math.PI / 2);
      this.box(1.1, 0.05, 0.6, wood, 0, 0.42, 0, g);
      this.box(1.0, 0.02, 0.5, darkWood, 0, 0.15, 0, g);
      for (const [x, z] of [[-0.5, -0.25], [0.5, -0.25], [-0.5, 0.25], [0.5, 0.25]]) this.box(0.05, 0.42, 0.05, darkWood, x, 0.21, z, g);
      this.box(0.2, 0.06, 0.14, M('#c0392b'), 0.25, 0.48, 0.05, g);
      this.solid(g);
    }
    this.armchair(-5.0, -17.35, 0, '#7a4f3a');
    this.bookshelf(-7.73, -12.75, Math.PI / 2);
    this.rug(-5.5, -15, 2.6, 1.9, '#8a3b3b', '#d9b779');
    this.throwable('lamp', -2.0, -12.5, 0);
    this.throwable('plant', -7.45, -17.45, 0);
    this.throwable('chair', -2.3, -13.3, -Math.PI / 2 - 0.4, '#a0703f');
    // pictures
    this.picture(-6.6, -17.925, 0, 1.65, '#3a6ea5');
    this.picture(-1.575, -16.7, -Math.PI / 2, 1.65, '#c08a3a');

    // ===== KITCHEN
    this.kitchen();
    {
      const g = this.group(-5.0, -20.6, 0);
      this.box(1.6, 0.05, 0.9, M('#a87b4f', { rough: 0.6 }), 0, 0.74, 0, g);
      for (const [x, z] of [[-0.72, -0.38], [0.72, -0.38], [-0.72, 0.38], [0.72, 0.38]]) this.box(0.06, 0.74, 0.06, darkWood, x, 0.37, z, g);
      this.box(0.3, 0.02, 0.3, white, 0.3, 0.775, 0.1, g);
      this.mesh(new THREE.CylinderGeometry(0.08, 0.06, 0.14, 12), M('#3a7ca5'), -0.3, 0.84, 0, g);
      this.solid(g);
    }
    this.throwable('chair', -5.4, -19.85, Math.PI, '#a0703f');
    this.throwable('chair', -4.6, -19.85, Math.PI, '#a0703f');
    this.throwable('chair', -5.4, -21.35, 0, '#a0703f');
    this.throwable('chair', -4.6, -21.35, 0, '#a0703f');
    this.throwable('stool', -7.4, -19.0, 0);
    this.throwable('stool', -2.4, -19.3, 0);
    this.throwable('trash', -7.5, -22.7, 0);

    // ===== HALL
    this.rug(0, -15.5, 1.2, 4.5, '#3b5a7a', '#c9b48a');
    this.rug(0, -21.5, 1.2, 3.0, '#3b5a7a', '#c9b48a');
    this.throwable('sidetable', 1.1, -12.55, 0);
    this.throwable('coatrack', -1.15, -13.55, 0);
    this.picture(1.425, -16.6, -Math.PI / 2, 1.6, '#4a7a4a');
    this.picture(-1.425, -18.0, Math.PI / 2, 1.6, '#7a4a6a');

    // ===== MASTER BEDROOM
    this.bed(4.2, -15.87, 0, 1.6, 2.1, '#7a8fb0', '#e8e4da');
    this.throwable('nightstand', 2.98, -16.62, 0);
    this.throwable('nightstand', 5.42, -16.62, 0);
    this.wardrobe(7.62, -12.85, -Math.PI / 2);
    this.desk(2.45, -12.38, Math.PI);
    this.throwable('chair', 2.45, -13.05, 0, '#3a3a3a');
    this.throwable('lamp', 7.55, -16.55, 0);
    this.rug(4.2, -14.2, 2.4, 1.4, '#c9b48a', '#8a6a4a');

    // ===== BATHROOM
    this.bathroom();

    // ===== STORAGE
    {
      const g = this.group(7.74, -19.4, -Math.PI / 2);
      for (const y of [0.05, 0.45, 0.85, 1.25, 1.65]) this.box(1.8, 0.03, 0.36, metal, 0, y, 0, g);
      for (const x of [-0.88, 0.88]) for (const z of [-0.16, 0.16]) this.box(0.03, 1.7, 0.03, metal, x, 0.85, z, g);
      const cols = ['#c0392b', '#2e86de', '#e1b12c', '#8e44ad', '#27ae60', '#7f8c8d'];
      for (let i = 0; i < 8; i++) this.box(0.25 + Math.random() * 0.2, 0.25, 0.28, M(cols[i % cols.length], { rough: 0.8 }), -0.7 + i * 0.2, i % 2 ? 1.39 : 0.6, 0, g);
      this.solid(g);
    }
    {
      const g = this.group(5.42, -17.42, Math.PI);
      this.box(0.62, 0.85, 0.62, white, 0, 0.425, 0, g);
      const door = this.mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.03, 20), M('#2b3440', { rough: 0.2, metal: 0.5 }), 0, 0.45, 0.31, g);
      door.rotation.x = Math.PI / 2;
      this.box(0.5, 0.06, 0.02, M('#aab2bb'), 0, 0.77, 0.31, g);
      this.solid(g);
    }
    this.throwable('box', 5.55, -18.9, 0.2);
    this.throwable('box', 5.6, -19.75, -0.3);
    this.throwable('box', 7.25, -20.1, 0.1);

    // ===== KIDS BEDROOM
    this.bed(4.0, -21.07, Math.PI / 2, 1.0, 2.0, '#d46a6a', '#f1e7d0');
    this.desk(6.9, -23.62, 0);
    this.throwable('chair', 6.9, -22.95, Math.PI, '#2e86de');
    {
      const g = this.group(7.66, -21.05, -Math.PI / 2);
      this.box(0.9, 0.9, 0.5, M('#e6d5b8'), 0, 0.45, 0, g);
      for (const y of [0.25, 0.55, 0.8]) this.box(0.8, 0.02, 0.02, darkWood, 0, y, 0.255, g);
      this.solid(g);
    }
    this.throwable('toybox', 2.35, -23.4, 0);
    this.rug(4.3, -22.6, 1.8, 1.2, '#4aa3df', '#f4d35e');

    // ---- item spots: [x, y, z, room, container?]
    const S = (x, y, z, room, container = null) => this.itemSpots.push({ x, y, z, room, container });
    S(-7.25, 0.94, -23.6, 'kitchen'); S(-3.4, 0.94, -23.6, 'kitchen'); S(-5.0, 0.775, -20.45, 'kitchen'); S(-3.0, 0.03, -19.8, 'kitchen');
    S(-5.4, 0.475, -15.25, 'living'); S(-2.6, 0.03, -16.6, 'living'); S(-7.7, 0.535, -14.25, 'living'); S(-6.4, 0.03, -13.0, 'living');
    S(0.6, 0.03, -17.2, 'hall'); S(-0.6, 0.03, -22.6, 'hall');
    S(4.7, 0.58, -15.4, 'bed1'); S(2.75, 0.79, -12.35, 'bed1'); S(6.6, 0.03, -15.3, 'bed1');
    S(3.6, 0.03, -18.4, 'bath'); S(3.9, 0.17, -20.05, 'bath');
    S(7.74, 0.88, -19.9, 'storage'); S(6.5, 0.03, -18.8, 'storage');
    S(4.4, 0.6, -21.1, 'bed2'); S(3.1, 0.03, -22.8, 'bed2'); S(6.6, 0.79, -23.62, 'bed2');
  }

  picture(x, z, rotY, y, color) {
    const g = this.group(x, z, rotY);
    this.box(0.7, 0.5, 0.03, M('#3a2a1a'), 0, y, 0.015, g).castShadow = false;
    this.box(0.6, 0.4, 0.035, M(color, { rough: 0.6 }), 0, y, 0.02, g).castShadow = false;
  }

  rug(x, z, w, d, color, border) {
    const r = this.box(w, 0.012, d, M(border, { rough: 1 }), x, 0.026, z);
    r.castShadow = false;
    const r2 = this.box(w - 0.2, 0.013, d - 0.2, M(color, { rough: 1 }), x, 0.027, z);
    r2.castShadow = false;
  }

  sofa(x, z, rot, color) {
    const g = this.group(x, z, rot);
    const fab = M(color, { rough: 1 });
    const dark = M(new THREE.Color(color).multiplyScalar(0.8).getStyle(), { rough: 1 });
    this.box(2.2, 0.25, 0.9, dark, 0, 0.2, 0, g);
    for (const cx of [-0.68, 0, 0.68]) this.box(0.66, 0.16, 0.68, fab, cx, 0.4, 0.08, g);
    this.box(2.2, 0.55, 0.22, fab, 0, 0.55, -0.34, g);
    for (const ax of [-1.0, 1.0]) this.box(0.2, 0.55, 0.9, fab, ax, 0.38, 0, g);
    this.box(0.4, 0.3, 0.12, M('#e2c290', { rough: 1 }), -0.75, 0.6, -0.15, g).rotation.z = 0.15;
    this.solid(g);
  }
  armchair(x, z, rot, color) {
    const g = this.group(x, z, rot);
    const fab = M(color, { rough: 1 });
    this.box(0.9, 0.38, 0.85, fab, 0, 0.25, 0, g);
    this.box(0.9, 0.5, 0.2, fab, 0, 0.65, -0.32, g);
    for (const ax of [-0.4, 0.4]) this.box(0.14, 0.3, 0.85, fab, ax, 0.55, 0, g);
    this.solid(g);
  }
  bookshelf(x, z, rot) {
    const g = this.group(x, z, rot);
    const w = M('#6b4426', { rough: 0.7 });
    this.box(1.0, 1.9, 0.04, w, 0, 0.95, -0.15, g);
    for (const sx of [-0.48, 0.48]) this.box(0.04, 1.9, 0.34, w, sx, 0.95, 0, g);
    const cols = ['#a33', '#36a', '#3a6', '#c93', '#639', '#eee', '#333'];
    for (let s = 0; s < 5; s++) {
      const y = 0.05 + s * 0.42;
      this.box(0.96, 0.03, 0.32, w, 0, y, 0, g);
      if (s < 4) {
        let bx = -0.42;
        while (bx < 0.4) {
          const bw = 0.04 + Math.random() * 0.05, bh = 0.22 + Math.random() * 0.12;
          this.box(bw, bh, 0.22, M(cols[Math.floor(Math.random() * cols.length)], { rough: 0.8 }), bx + bw / 2, y + 0.015 + bh / 2, 0.02, g).castShadow = false;
          bx += bw + 0.01;
        }
      }
    }
    this.solid(g);
  }
  bed(x, z, rot, w, l, blanket, sheet) {
    const g = this.group(x, z, rot);
    const frame = M('#6b4426', { rough: 0.7 });
    this.box(w + 0.08, 0.3, l, frame, 0, 0.18, 0, g);
    this.box(w, 0.2, l - 0.06, M(sheet, { rough: 1 }), 0, 0.42, 0.02, g);
    this.box(w + 0.04, 0.08, l * 0.62, M(blanket, { rough: 1 }), 0, 0.53, l * 0.18, g);
    this.box(w + 0.1, 1.0, 0.08, frame, 0, 0.5, -l / 2, g);
    const pw = w > 1.2 ? [-w / 4, w / 4] : [0];
    for (const px of pw) this.box(w > 1.2 ? w / 2 - 0.12 : w - 0.2, 0.12, 0.38, M('#fbfaf6', { rough: 1 }), px, 0.58, -l / 2 + 0.3, g);
    this.solid(g);
  }
  wardrobe(x, z, rot) {
    const g = this.group(x, z, rot);
    const w = M('#7a5232', { rough: 0.7 });
    this.box(1.0, 2.0, 0.58, w, 0, 1.0, 0, g);
    this.box(0.01, 1.85, 0.01, M('#3a2616'), 0, 1.0, 0.295, g);
    for (const hx of [-0.06, 0.06]) this.box(0.02, 0.15, 0.03, M('#c9a64a', { metal: 0.7, rough: 0.3 }), hx, 1.05, 0.3, g);
    this.solid(g);
  }
  desk(x, z, rot) {
    const g = this.group(x, z, rot);
    const w = M('#a87b4f', { rough: 0.6 });
    this.box(1.2, 0.04, 0.55, w, 0, 0.74, 0, g);
    this.box(0.4, 0.7, 0.5, w, 0.38, 0.36, 0, g);
    for (const y of [0.2, 0.5]) this.box(0.36, 0.01, 0.01, M('#3a2616'), 0.38, y, 0.255, g);
    this.box(0.04, 0.72, 0.5, w, -0.56, 0.36, 0, g);
    // desk lamp + laptop
    this.box(0.36, 0.02, 0.25, M('#2b2b2e', { rough: 0.3, metal: 0.4 }), -0.2, 0.77, 0.02, g);
    this.solid(g);
  }

  kitchen() {
    const cab = M('#e9e4d8', { rough: 0.6 });
    const top = M('#3a3633', { rough: 0.25, metal: 0.1 });
    const handle = M('#b8bcc2', { rough: 0.3, metal: 0.8 });
    const z = -23.62;
    // counter row along back wall
    const xStart = -7.625;
    for (let i = 0; i < 9; i++) {
      const x = xStart + i * 0.6;
      if (i === 4) {
        // sink unit (static)
        const g = this.group(x, z, 0);
        this.box(0.6, 0.86, 0.6, cab, 0, 0.45, 0, g);
        this.box(0.44, 0.15, 0.4, M('#c8ccd0', { rough: 0.2, metal: 0.8 }), 0, 0.85, 0.0, g);
        this.box(0.03, 0.3, 0.03, handle, 0, 1.07, -0.24, g);
        this.box(0.03, 0.03, 0.2, handle, 0, 1.21, -0.15, g);
      } else if (i === 6) {
        // stove
        const g = this.group(x, z, 0);
        this.box(0.6, 0.88, 0.6, M('#d9d9d9', { rough: 0.4, metal: 0.4 }), 0, 0.44, 0, g);
        this.box(0.5, 0.35, 0.01, M('#1a1a1a', { rough: 0.1 }), 0, 0.45, 0.305, g);
        this.box(0.4, 0.03, 0.03, handle, 0, 0.7, 0.32, g);
        for (const [bx, bz] of [[-0.14, -0.14], [0.14, -0.14], [-0.14, 0.14], [0.14, 0.14]]) {
          const b = this.mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.012, 14), M('#151515'), bx, 0.925, bz, g);
          b.castShadow = false;
        }
        this.box(0.6, 0.12, 0.04, M('#cfcfcf', { metal: 0.4 }), 0, 1.0, -0.28, g);
      } else {
        this.cabinet(`cab_k${i}`, 'Cabinet', x, z, 0, 0.6, 0.86, 0.6, cab, handle);
      }
    }
    // countertop slab (skip stove)
    this.box(3.6, 0.04, 0.62, top, -7.925 + 1.8, 0.9, z);
    this.box(0.6, 0.04, 0.62, top, xStart + 5 * 0.6, 0.9, z);
    this.box(1.2, 0.04, 0.62, top, xStart + 7.5 * 0.6, 0.9, z);
    this.addRect(-7.93, -23.93, -2.52, -23.3, 0.92);
    // backsplash
    this.box(5.4, 0.5, 0.02, M('#ffffff', { map: TEX.bathTile, rough: 0.3 }), -5.225, 1.17, -23.915).castShadow = false;
    // upper cabinets (static decoration) avoiding window
    for (const ux of [-7.325, -6.725, -3.725, -3.125]) {
      this.box(0.58, 0.7, 0.35, cab, ux, 1.85, -23.75);
      this.box(0.02, 0.12, 0.02, handle, ux + 0.2, 1.62, -23.565);
    }
    // fridge
    this.fridge(-2.12, -23.55);
  }

  /** Hollow cabinet with an opening door. Front faces local +z. */
  cabinet(id, name, x, z, rot, w, h, d, mat, handleMat, container = true) {
    const g = this.group(x, z, rot);
    const t = 0.02;
    this.box(t, h, d, mat, -w / 2 + t / 2, h / 2 + 0.02, 0, g);
    this.box(t, h, d, mat, w / 2 - t / 2, h / 2 + 0.02, 0, g);
    this.box(w, h, t, mat, 0, h / 2 + 0.02, -d / 2 + t / 2, g);
    this.box(w, t, d, mat, 0, 0.1, 0, g);
    this.box(w, t, d, mat, 0, h + 0.01, 0, g);
    this.box(w - 0.04, 0.06, d - 0.04, M('#3b3631'), 0, 0.05, -0.02, g).castShadow = false;
    this.box(w - 0.04, t, d - 0.06, mat, 0, h * 0.55, -0.02, g);
    // door
    const pivot = new THREE.Group();
    pivot.position.set(-w / 2 + 0.01, 0, d / 2 + 0.012);
    g.add(pivot);
    const panel = this.box(w - 0.025, h - 0.06, 0.022, mat, (w - 0.025) / 2, h / 2 + 0.03, 0, pivot, false);
    this.box(0.02, 0.14, 0.025, handleMat, w - 0.09, h * 0.62, 0.02, pivot, false);
    panel.castShadow = true;
    g.updateMatrixWorld(true);
    const inside = new THREE.Vector3(0, 0.14, 0).applyMatrix4(g.matrixWorld);
    const front = new THREE.Vector3(0, h * 0.55, d / 2 + 0.05).applyMatrix4(g.matrixWorld);
    const it = {
      id, kind: 'cab', name, pos: front, size: 's', open: false, pivot, angle: 0, openAngle: -1.95,
      insidePos: [inside.clone(), new THREE.Vector3(0, h * 0.55 + 0.03, 0).applyMatrix4(g.matrixWorld)],
    };
    this.inter.set(id, it);
    if (container) {
      for (const p of it.insidePos) this.itemSpots.push({ x: p.x, y: p.y, z: p.z, room: this.roomAt(p.x, p.z)?.id || 'kitchen', container: id });
    }
    return it;
  }

  fridge(x, z) {
    const g = this.group(x, z, 0);
    const body = M('#e6e8ea', { rough: 0.35, metal: 0.3 });
    const inner = M('#f6f8fa', { rough: 0.6 });
    const w = 0.8, h = 1.85, d = 0.72, t = 0.04;
    this.box(t, h, d, body, -w / 2 + t / 2, h / 2, 0, g);
    this.box(t, h, d, body, w / 2 - t / 2, h / 2, 0, g);
    this.box(w, h, t, body, 0, h / 2, -d / 2 + t / 2, g);
    this.box(w, t, d, body, 0, t / 2 + 0.02, 0, g);
    this.box(w, t, d, body, 0, h - t / 2, 0, g);
    this.box(w - 0.08, 0.02, d - 0.08, M('#d8e8f0', { transparent: true, opacity: 0.6 }), 0, 0.6, 0, g).castShadow = false;
    this.box(w - 0.08, 0.02, d - 0.08, M('#d8e8f0', { transparent: true, opacity: 0.6 }), 0, 1.1, 0, g).castShadow = false;
    this.box(w - 0.08, 0.02, d - 0.08, body, 0, 1.38, 0, g);
    this.fridgeInner = new THREE.MeshStandardMaterial({ color: '#f6f8fa', emissive: '#e8f4ff', emissiveIntensity: 0, roughness: 0.6 });
    this.box(w - 0.09, h - 0.1, 0.01, this.fridgeInner, 0, h / 2, -d / 2 + 0.05, g, false);
    void inner;
    const pivot = new THREE.Group();
    pivot.position.set(w / 2 - 0.01, 0, d / 2 + 0.02);
    g.add(pivot);
    this.box(w - 0.01, h - 0.04, 0.05, body, -(w - 0.01) / 2, h / 2, 0, pivot, false);
    this.box(0.03, 0.5, 0.04, M('#9aa0a6', { metal: 0.8, rough: 0.3 }), -w + 0.08, 1.15, 0.045, pivot, false);
    this.box(w - 0.02, 0.01, 0.052, M('#b8bcc2'), -(w - 0.01) / 2, 1.38, 0, pivot, false);
    g.updateMatrixWorld(true);
    this.addRect(x - w / 2, z - d / 2, x + w / 2, z + d / 2 + 0.05, h);
    const front = new THREE.Vector3(0, 1.1, d / 2 + 0.06).applyMatrix4(g.matrixWorld);
    const it = { id: 'fridge', kind: 'cab', name: 'Fridge', pos: front, size: 'm', open: false, pivot, angle: 0, openAngle: 1.95, light: this.fridgeInner };
    this.inter.set('fridge', it);
    for (const [px, py] of [[-0.15, 0.62], [0.15, 0.62], [0, 1.12]]) {
      const p = new THREE.Vector3(px, py, 0.05).applyMatrix4(g.matrixWorld);
      this.itemSpots.push({ x: p.x, y: p.y, z: p.z, room: 'kitchen', container: 'fridge' });
    }
  }

  bathroom() {
    const white = M('#f4f4f2', { rough: 0.25 });
    const chrome = M('#c8ccd0', { rough: 0.2, metal: 0.9 });
    // tub
    {
      const g = this.group(3.9, -20.06, 0);
      const t = 0.08;
      this.box(2.0, 0.55, t, white, 0, 0.275, -0.36, g);
      this.box(2.0, 0.55, t, white, 0, 0.275, 0.36, g);
      this.box(t, 0.55, 0.8, white, -0.96, 0.275, 0, g);
      this.box(t, 0.55, 0.8, white, 0.96, 0.275, 0, g);
      this.box(1.9, 0.1, 0.7, white, 0, 0.08, 0, g);
      this.box(0.05, 0.05, 0.18, chrome, 0.85, 0.7, -0.3, g);
      this.solid(g);
      // shower curtain rod
      this.box(2.0, 0.03, 0.03, chrome, 3.9, 2.0, -19.64);
      this.box(0.5, 1.4, 0.02, M('#7ec8c8', { rough: 0.9 }), 3.0, 1.3, -19.64).castShadow = false;
    }
    // toilet facing -x against east wall x=5
    {
      const g = this.group(4.66, -18.05, -Math.PI / 2);
      this.box(0.4, 0.4, 0.5, white, 0, 0.2, 0.05, g);
      this.box(0.42, 0.05, 0.52, white, 0, 0.42, 0.06, g);
      this.box(0.44, 0.4, 0.18, white, 0, 0.62, -0.2, g);
      this.solid(g);
    }
    // vanity (openable) against z=-17 wall, facing -z
    const it = this.cabinet('vanity', 'Vanity', 2.55, -17.33, Math.PI, 0.8, 0.8, 0.48, M('#e1ddd2', { rough: 0.6 }), chrome);
    void it;
    this.box(0.8, 0.04, 0.5, M('#ffffff', { rough: 0.2 }), 2.55, 0.84, -17.33);
    this.box(0.4, 0.06, 0.3, M('#dfe7ec', { rough: 0.1 }), 2.55, 0.87, -17.35).castShadow = false;
    this.box(0.03, 0.2, 0.03, chrome, 2.55, 0.98, -17.15);
    this.addRect(2.15, -17.57, 2.95, -17.08, 0.86);
    // mirror
    this.box(0.7, 0.9, 0.02, M('#c9d6e0', { rough: 0.05, metal: 0.9 }), 2.55, 1.55, -17.09).castShadow = false;
    this.box(0.78, 0.98, 0.015, M('#d9d3c6'), 2.55, 1.55, -17.085).castShadow = false;
    // towel
    this.box(0.4, 0.6, 0.04, M('#4a8fbf', { rough: 1 }), 4.0, 1.25, -17.1).castShadow = false;
  }

  // ---------------- throwable furniture
  throwable(type, x, z, rot, color) {
    const g = new THREE.Group();
    const add = (w, h, d, m, px, py, pz) => {
      const o = new THREE.Mesh(boxGeo(w, h, d), m);
      o.position.set(px, py, pz);
      o.castShadow = true; o.receiveShadow = true;
      g.add(o);
      return o;
    };
    const wood = M(color || '#8b5a33', { rough: 0.7 });
    let mass = 5, rad = 0.3, h = 1;
    switch (type) {
      case 'chair': {
        add(0.44, 0.05, 0.44, wood, 0, 0.46, 0);
        for (const [lx, lz] of [[-0.19, -0.19], [0.19, -0.19], [-0.19, 0.19], [0.19, 0.19]]) add(0.04, 0.46, 0.04, wood, lx, 0.23, lz);
        add(0.44, 0.48, 0.04, wood, 0, 0.72, -0.2);
        add(0.4, 0.06, 0.4, M('#c9b48a', { rough: 1 }), 0, 0.5, 0.01);
        mass = 6; rad = 0.28; h = 0.96;
        break;
      }
      case 'stool': {
        const m = M('#b5442a', { rough: 0.6 });
        const seat = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.06, 14), m);
        seat.position.y = 0.68; seat.castShadow = true; g.add(seat);
        for (const [lx, lz] of [[-0.12, -0.12], [0.12, -0.12], [-0.12, 0.12], [0.12, 0.12]]) add(0.03, 0.66, 0.03, M('#2d2f33', { metal: 0.6, rough: 0.4 }), lx, 0.33, lz);
        mass = 4; rad = 0.22; h = 0.72;
        break;
      }
      case 'lamp': {
        const base = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.04, 16), M('#2d2f33', { metal: 0.5, rough: 0.4 }));
        base.position.y = 0.02; g.add(base);
        add(0.03, 1.4, 0.03, M('#2d2f33', { metal: 0.5, rough: 0.4 }), 0, 0.72, 0);
        const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.24, 0.3, 16, 1, true), M('#f1e3c4', { rough: 1, side: THREE.DoubleSide }));
        shade.position.y = 1.45; shade.castShadow = true; g.add(shade);
        mass = 3; rad = 0.2; h = 1.6;
        break;
      }
      case 'plant': {
        const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.15, 0.35, 14), M('#b3643a', { rough: 0.9 }));
        pot.position.y = 0.175; pot.castShadow = true; g.add(pot);
        const leaf = M('#3f7a35', { rough: 1 });
        for (const [lx, ly, lz, s] of [[0, 0.65, 0, 0.3], [0.12, 0.5, 0.05, 0.22], [-0.1, 0.55, -0.08, 0.24], [0.02, 0.85, 0.02, 0.2]]) {
          const l = new THREE.Mesh(new THREE.IcosahedronGeometry(s, 0), leaf);
          l.position.set(lx, ly, lz); l.castShadow = true; g.add(l);
        }
        mass = 4; rad = 0.22; h = 1.0;
        break;
      }
      case 'box': {
        add(0.5, 0.42, 0.42, M('#b08a5a', { rough: 1 }), 0, 0.21, 0);
        add(0.51, 0.06, 0.08, M('#d4c49a', { rough: 0.8 }), 0, 0.42, 0);
        mass = 5; rad = 0.3; h = 0.43;
        break;
      }
      case 'sidetable': {
        add(0.5, 0.04, 0.4, M('#6b4426'), 0, 0.58, 0);
        for (const [lx, lz] of [[-0.21, -0.16], [0.21, -0.16], [-0.21, 0.16], [0.21, 0.16]]) add(0.04, 0.58, 0.04, M('#6b4426'), lx, 0.29, lz);
        add(0.12, 0.2, 0.12, M('#3a7ca5', { rough: 0.3 }), 0.1, 0.7, 0);
        mass = 8; rad = 0.3; h = 0.8;
        break;
      }
      case 'nightstand': {
        add(0.5, 0.55, 0.42, M('#6b4426'), 0, 0.3, 0);
        add(0.42, 0.01, 0.01, M('#2a1a0a'), 0, 0.42, 0.211);
        add(0.06, 0.03, 0.03, M('#c9a64a', { metal: 0.7, rough: 0.3 }), 0, 0.42, 0.225);
        const lb = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.2, 12), M('#e2c290'));
        lb.position.set(0.1, 0.68, -0.05); lb.castShadow = true; g.add(lb);
        mass = 9; rad = 0.32; h = 0.8;
        break;
      }
      case 'coatrack': {
        add(0.04, 1.75, 0.04, M('#4a2e1a'), 0, 0.875, 0);
        add(0.4, 0.03, 0.03, M('#4a2e1a'), 0, 0.03, 0);
        add(0.03, 0.03, 0.4, M('#4a2e1a'), 0, 0.03, 0);
        add(0.32, 0.6, 0.12, M('#7a2e2e', { rough: 1 }), 0.08, 1.35, 0.05);
        mass = 4; rad = 0.2; h = 1.8;
        break;
      }
      case 'trash': {
        const c = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.15, 0.55, 14), M('#9aa0a6', { metal: 0.6, rough: 0.35 }));
        c.position.y = 0.275; c.castShadow = true; g.add(c);
        mass = 3; rad = 0.2; h = 0.56;
        break;
      }
      case 'toybox': {
        add(0.7, 0.45, 0.45, M('#2e86de', { rough: 0.6 }), 0, 0.225, 0);
        add(0.72, 0.06, 0.47, M('#f1c40f', { rough: 0.6 }), 0, 0.47, 0);
        mass = 7; rad = 0.36; h = 0.5;
        break;
      }
      default: break;
    }
    compactHierarchy(g);
    g.position.set(x, 0, z);
    g.rotation.y = rot;
    this.dyn.add(g);
    const f = {
      id: 'f' + this.furniture.length, type, mass, rad, h, mesh: g,
      x, y: 0, z, ry: rot, rx: 0, rz: 0, vx: 0, vy: 0, vz: 0, spin: 0,
      state: 'rest', carrier: null, hit: false, home: { x, z, ry: rot },
      tx: x, ty: 0, tz: z, // network targets
    };
    this.furniture.push(f);
    return f;
  }

  // ---------------- doors
  buildDoors() {
    const D = (id, name, axis, c, a0, a1, sign, color) => {
      const pivot = new THREE.Group();
      const w = a1 - a0 - 0.02;
      if (axis === 'x') { pivot.position.set(a0 + 0.01, 0, c); pivot.rotation.y = 0; }
      else { pivot.position.set(c, 0, a0 + 0.01); pivot.rotation.y = -Math.PI / 2; }
      this.dyn.add(pivot);
      const m = M(color, { rough: 0.55 });
      this.box(w, 2.06, 0.045, m, w / 2, 1.04, 0, pivot, false);
      // panels
      for (const py of [0.55, 1.5]) {
        this.box(w * 0.7, 0.6, 0.055, M(new THREE.Color(color).multiplyScalar(0.92).getStyle(), { rough: 0.6 }), w / 2, py, 0, pivot, false).castShadow = false;
      }
      const knob = M('#c9a64a', { rough: 0.25, metal: 0.85 });
      for (const s of [1, -1]) {
        const k = this.mesh(new THREE.SphereGeometry(0.035, 10, 8), knob, w - 0.09, 1.0, s * 0.045, pivot, false);
        k.castShadow = false;
      }
      const t = 0.07;
      const rect = axis === 'x'
        ? this.addRect(a0, c - t, a1, c + t, 99, { door: id })
        : this.addRect(c - t, a0, c + t, a1, 99, { door: id });
      const mid = (a0 + a1) / 2;
      const pos = axis === 'x' ? new THREE.Vector3(mid, 1.15, c) : new THREE.Vector3(c, 1.15, mid);
      const it = { id, kind: 'door', name, pos, size: 'l', open: false, pivot, base: pivot.rotation.y, angle: 0, openAngle: sign * (Math.PI / 2 - 0.08), rect, axis, c, mid };
      this.inter.set(id, it);
    };
    D('door_front', 'Front Door', 'x', -12, -0.5, 0.5, 1, '#8e2a2a');
    D('door_back', 'Back Door', 'x', -24, -0.5, 0.5, -1, '#f1efe9');
    D('door_living', 'Living Room Door', 'z', -1.5, -15.5, -14.5, -1, '#f1efe9');
    D('door_kitchen', 'Kitchen Door', 'z', -1.5, -21.5, -20.5, -1, '#f1efe9');
    D('door_bed1', 'Bedroom Door', 'z', 1.5, -15, -14, 1, '#f1efe9');
    D('door_bath', 'Bathroom Door', 'z', 1.5, -19.25, -18.25, 1, '#f1efe9');
    D('door_bed2', 'Bedroom Door', 'z', 1.5, -22.75, -21.75, 1, '#f1efe9');
    D('door_storage', 'Storage Door', 'x', -17, 6.2, 7.2, 1, '#f1efe9');
  }

  // ---------------- lights
  buildLights() {
    for (const room of this.rooms) {
      const { x0, x1, z0, z1 } = room.rect;
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      const size = Math.max(x1 - x0, z1 - z0);
      const light = new THREE.PointLight('#ffdcae', 0, size * 1.25 + 2, 1.6);
      light.position.set(cx, HOUSE.wallH - 0.35, cz);
      light.userData.on = room.id === 'hall' ? 9 : 15;
      this.scene.add(light);
      room.light = light;
      room.bulbMat = new THREE.MeshStandardMaterial({ color: '#fff7e6', emissive: '#ffe2b0', emissiveIntensity: 0, roughness: 0.4 });
      const fx = this.mesh(new THREE.CylinderGeometry(0.22, 0.28, 0.08, 18), room.bulbMat, cx, HOUSE.wallH - 0.04, cz, this.root, false);
      fx.castShadow = false;
      this.mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.02, 10), M('#c9a64a', { metal: 0.7, rough: 0.3 }), cx, HOUSE.wallH - 0.005, cz).castShadow = false;
      // switch plate on wall
      const sp = room.switchPos;
      const g = this.group(sp.x, sp.z, Math.atan2(sp.nx, sp.nz));
      g.position.y = 1.2;
      this.box(0.08, 0.12, 0.015, M('#f4f2ec', { rough: 0.5 }), 0, 0, 0, g).castShadow = false;
      const toggle = this.box(0.022, 0.04, 0.02, M('#ffffff', { rough: 0.4 }), 0, 0, 0.012, g, false);
      toggle.castShadow = false;
      const it = { id: 'sw_' + room.id, kind: 'switch', name: room.name + ' Light', pos: new THREE.Vector3(sp.x + sp.nx * 0.05, 1.2, sp.z + sp.nz * 0.05), size: 's', open: false, toggle, room };
      this.inter.set(it.id, it);
    }
    // explosion flash light (reused)
    this.flash = new THREE.PointLight('#ffb060', 0, 14, 1.5);
    this.scene.add(this.flash);
    // flashlight spotlight for local player
    this.spot = new THREE.SpotLight('#fff3d6', 0, 22, 0.42, 0.45, 1.4);
    this.scene.add(this.spot, this.spot.target);
  }

  buildOutsideItems() {
    const O = (type, x, y, z, ry = 0) => this.outsideItems.push({ type, x, y, z, ry });
    O('broom', 1.6, 0.17, -10.6, 0.3);
    O('rake', -4.2, 0.0, -8.6, 1.1);
    O('shovel', 10.0, 0.0, -19.5, -0.6);
    O('golf', 3.8, 0.0, -27.2, 0.4);
    O('bat', -3.2, 0.0, -26.6, -1.2);
  }

  // ---------------- static merge (draw call reduction)
  mergeStatic() {
    this.scene.updateMatrixWorld(true);
    const buckets = new Map();
    const remove = [];
    this.root.traverse((o) => {
      if (!o.isMesh || !o.userData.static) return;
      let g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      g.applyMatrix4(o.matrixWorld);
      for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      if (!g.attributes.normal) g.computeVertexNormals();
      const key = o.material.uuid + (o.castShadow ? '|c' : '|n');
      let b = buckets.get(key);
      if (!b) { b = { mat: o.material, cast: o.castShadow, geos: [] }; buckets.set(key, b); }
      b.geos.push(g);
      remove.push(o);
    });
    for (const o of remove) o.parent.remove(o);
    for (const b of buckets.values()) {
      const merged = mergeGeometries(b.geos, false);
      for (const g of b.geos) g.dispose();
      if (!merged) continue;
      const m = new THREE.Mesh(merged, b.mat);
      m.castShadow = b.cast && !b.mat.transparent;
      m.receiveShadow = !b.mat.transparent;
      this.root.add(m);
    }
  }

  // ---------------- queries
  roomAt(x, z) {
    for (const r of this.rooms) if (pointInRect(x, z, r.rect)) return r;
    return null;
  }
  isInside(x, z) { return x > HOUSE.x0 && x < HOUSE.x1 && z > HOUSE.z0 && z < HOUSE.z1; }
  /** Is this point dark? (inside room with light off) */
  isDark(x, z) {
    const r = this.roomAt(x, z);
    return !!r && !r.on;
  }

  resolveCircle(p, rad, feetY) {
    for (let it = 0; it < 2; it++) {
      for (const r of this.rects) {
        if (!r.active) continue;
        if (r.h <= feetY + 0.36) continue;
        const push = circleRect(p.x, p.z, rad, r);
        if (push) { p.x += push[0]; p.z += push[1]; }
      }
    }
  }
  moveCircle(p, rad, feetY, dx, dz) {
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dz)) / (rad * 0.5)));
    for (let i = 0; i < steps; i++) {
      p.x += dx / steps; p.z += dz / steps;
      this.resolveCircle(p, rad, feetY);
    }
  }
  groundAt(x, z, rad, feetY) {
    let g = 0;
    for (const r of this.rects) {
      if (!r.active || r.h > feetY + 0.36 || r.h <= g || r.h > 3) continue;
      if (circleOverlapsRect(x, z, rad * 0.6, r)) g = r.h;
    }
    return g;
  }
  /** Line of sight blocked by walls / closed doors / tall furniture. */
  losBlocked(x1, z1, x2, z2, y = 1.3) {
    for (const r of this.rects) {
      if (!r.active || r.h < y) continue;
      if (segRectT(x1, z1, x2, z2, r) >= 0) return true;
    }
    return false;
  }
  /** Camera collision: fraction (0..1) of the segment that is clear. */
  cameraClip(x1, y1, z1, x2, y2, z2) {
    let t = 1;
    for (const r of this.rects) {
      if (!r.active || r.h < 1.6) continue;
      const tt = segRectT(x1, z1, x2, z2, r, 0.18);
      if (tt >= 0 && tt < t) t = tt;
    }
    // ceiling clip when camera would end up inside the house
    const cx = x1 + (x2 - x1) * t, cz = z1 + (z2 - z1) * t;
    const cy = y1 + (y2 - y1) * t;
    let maxY = Infinity;
    if (this.isInside(cx, cz) || this.isInside(x1, z1)) maxY = HOUSE.wallH - 0.2;
    return { t: Math.max(0, t), maxY: cy > maxY ? maxY : Infinity };
  }

  // ---------------- interactables state
  setInter(id, open) {
    const it = this.inter.get(id);
    if (!it) return;
    it.open = !!open;
    if (it.kind === 'switch') {
      it.room.on = it.open;
      it.room.light.intensity = it.open ? it.room.light.userData.on : 0;
      it.room.bulbMat.emissiveIntensity = it.open ? 2.2 : 0;
      it.toggle.rotation.x = it.open ? -0.5 : 0.5;
    }
    if (it.kind === 'door') {
      // collision updated in update() based on angle
    }
  }
  interStates() {
    const o = {};
    for (const [id, it] of this.inter) o[id] = it.open ? 1 : 0;
    return o;
  }
  applyInterStates(states) {
    for (const id of Object.keys(states)) this.setInter(id, states[id]);
  }
  interLabel(it) {
    if (it.kind === 'switch') return it.open ? 'Turn Off' : 'Turn On';
    return it.open ? 'Close' : 'Open';
  }
  isContainerOpen(id) {
    const it = this.inter.get(id);
    return !it || it.open;
  }

  update(dt) {
    for (const it of this.inter.values()) {
      if (it.kind === 'door' || it.kind === 'cab') {
        const target = it.open ? it.openAngle : 0;
        it.angle += (target - it.angle) * (1 - Math.exp(-9 * dt));
        it.pivot.rotation.y = (it.base || 0) + it.angle;
        if (it.rect) it.rect.active = Math.abs(it.angle) < 0.45;
        if (it.light) it.light.emissiveIntensity = Math.abs(it.angle) > 0.2 ? 1.0 : 0;
      }
    }
    if (this.flashT > 0) {
      this.flashT -= dt;
      this.flash.intensity = Math.max(0, this.flashT / 0.5) * 140;
    }
  }

  explosionFlash(x, y, z) {
    this.flash.position.set(x, y + 0.6, z);
    this.flashT = 0.5;
    this.flash.intensity = 140;
  }

  /** Reset doors/lights/furniture for a fresh game. */
  resetState() {
    for (const it of this.inter.values()) this.setInter(it.id, false);
    for (const it of this.inter.values()) { if (it.pivot) { it.angle = 0; it.pivot.rotation.y = it.base || 0; } if (it.rect) it.rect.active = true; }
    for (const f of this.furniture) {
      f.x = f.tx = f.home.x; f.z = f.tz = f.home.z; f.y = f.ty = 0; f.ry = f.home.ry; f.rx = f.rz = 0;
      f.vx = f.vy = f.vz = 0; f.state = 'rest'; f.carrier = null; f.hit = false;
      f.mesh.position.set(f.x, 0, f.z); f.mesh.rotation.set(0, f.ry, 0);
    }
  }
}

export { clamp };
