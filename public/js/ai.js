// Intruders: Grandpa (throws furniture), Grandma (scared off / give teddy), the Hider (axe, dark rooms).
// The host runs hostUpdate(); every client renders via renderUpdate().
import * as THREE from 'three';
import { buildHumanoid, INTRUDER_LOOKS, animateRig, startAction, setHeld, flashRig, disposeRig } from './character.js';
import { makeItemMesh } from './items.js';
import { angDamp, damp, pick, rand, clamp, wrapAngle } from './util.js';
import { EXIT_POINTS } from './world.js';
import { sfx } from './audio.js';

export const TYPES = {
  grandpa: { name: 'Grandpa', walk: 1.3, run: 4.1 },
  grandma: { name: 'Grandma', walk: 1.7, run: 3.1 },
  hider: { name: 'The Hider', walk: 2.1, run: 4.6 },
};
export const TYPE_CODES = ['grandpa', 'grandma', 'hider'];
const ACTIONS = [null, 'swing', 'punch', 'throw', 'lift', 'axe', 'give', 'wave', 'use'];

const LINES = {
  grandpa: {
    alert: ['HEY! GET OUT OF MY HOUSE!', 'You young punk!', "I'll teach you some manners!", 'This is MY house now!', 'Back in my day...!'],
    throw: ['Catch!', 'HAH!', 'Take THAT!', 'Eat furniture!'],
    idle: ['Hmph.', 'Where are my pills...', 'Kids these days...'],
    hurt: ['OW! My back!', 'You little...!'],
  },
  grandma: {
    stand: ['Oh, hello dear.', 'I live here now, sweetie.', "I'm not leaving.", 'Have you seen my teddy?', 'I miss my teddy bear...'],
    flee: ['Put that down!', 'Oh my goodness!', 'Help! A hooligan!', 'Stay away from me!'],
    leaveScared: ["Fine! I'm leaving!", 'I never liked this house anyway!'],
    leaveHappy: ['Oh, my Teddy! Thank you, dear!', "Bless you! I'll be going now."],
    hurt: ['Ouch! How rude!', 'Have you no respect?!'],
  },
  hider: {
    chase: ['You shouldn\'t have come in here.', 'FOUND YOU.', 'Get out of my room!', 'Nobody sees me...'],
    hide: ['...', '*heavy breathing*'],
    hurt: ['Grrr...', 'ARGH!'],
  },
};

function makeHatchet() {
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: '#7a5230', roughness: 0.8 });
  const steel = new THREE.MeshStandardMaterial({ color: '#8f959c', roughness: 0.3, metalness: 0.85 });
  wood.userData.shared = steel.userData.shared = true;
  const h = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.55, 8), wood);
  h.position.y = 0.2; h.castShadow = true; g.add(h);
  const b = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.12, 0.018), steel);
  b.position.set(0.06, 0.44, 0); b.castShadow = true; g.add(b);
  const e = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.15, 0.012), new THREE.MeshStandardMaterial({ color: '#d8dde2', metalness: 0.9, roughness: 0.2 }));
  e.position.set(0.135, 0.44, 0); g.add(e);
  return g;
}

export class Intruder {
  constructor(game, id, type, x, z, rot = 0) {
    this.game = game;
    this.id = id;
    this.type = type;
    this.def = TYPES[type];
    this.x = x; this.z = z; this.y = 0; this.vy = 0; this.rot = rot;
    this.kx = 0; this.kz = 0;
    this.hp = 100;
    this.state = type === 'grandma' ? 'stand' : type === 'hider' ? 'seek' : 'idle';
    this.dead = false; this.deadT = 0; this.removed = false; this.gone = false;
    this.path = null; this.pi = 0; this.repathT = 0; this.goal = null;
    this.moveSpeed = 0; this.animSpeed = 0;
    this.target = null; this.lastSeenT = 99; this.lastKnown = { x, z };
    this.cd = 0; this.timer = 0; this.thinkT = 0; this.furn = null;
    this.scare = 0; this.threatT = 0; this.hideRoom = null; this.hideSpot = null;
    this.crouch = 0; this.carry = false; this.cower = false; this.teddy = false; this.happy = false;
    this.actionSeq = 0; this.actionName = null;
    this.bubbleT = rand(3, 8);
    this.stuckT = 0; this.lastPos = { x, z };
    this.pendingHit = null;
    this.exitIdx = 0;
    this.wander = null; this.wanderT = 0;
    // net interpolation targets
    this.tx = x; this.tz = z; this.ty = 0; this.trot = rot;
    this.rig = buildHumanoid(INTRUDER_LOOKS[type]);
    if (type === 'hider') {
      this.rig.held = makeHatchet();
      this.rig.held.rotation.x = Math.PI / 2;
      this.rig.held.position.set(0, -0.03, 0.02);
      this.rig.handR.add(this.rig.held);
      this.rig.heldType = 'hatchet';
      this.rig.anim.hold = true;
    }
    this.rig.root.position.set(x, 0, z);
    this.rig.root.rotation.y = rot;
    game.scene.add(this.rig.root);
  }

  get alive() { return !this.dead && !this.gone; }

  say(kind, chance = 1) {
    if (Math.random() > chance) return;
    const l = LINES[this.type]?.[kind];
    if (!l) return;
    this.game.hostSay(this.id, pick(l));
  }

  act(name) {
    this.actionSeq = (this.actionSeq + 1) % 1000;
    this.actionName = name;
    startAction(this.rig, name);
  }

  dispose() {
    this.game.scene.remove(this.rig.root);
    disposeRig(this.rig);
  }

  // ================= HOST SIMULATION =================
  visiblePlayers(range, darkRange = range, fov = Math.PI * 2) {
    const w = this.game.world;
    const out = [];
    for (const p of this.game.aiPlayers()) {
      const dx = p.x - this.x, dz = p.z - this.z;
      const d = Math.hypot(dx, dz);
      const r = w.isDark(p.x, p.z) && !p.flashlight ? darkRange : range;
      if (d > r) continue;
      if (fov < Math.PI * 2 && d > 3) {
        const fwdA = Math.atan2(dx, dz);
        if (Math.abs(wrapAngle(fwdA - this.rot)) > fov / 2) continue;
      }
      if (w.losBlocked(this.x, this.z, p.x, p.z, 1.3)) continue;
      out.push({ p, d });
    }
    out.sort((a, b) => a.d - b.d);
    return out;
  }
  targetPlayer() {
    if (!this.target) return null;
    return this.game.aiPlayers().find((p) => p.id === this.target) || null;
  }
  canSee(p) {
    return !this.game.world.losBlocked(this.x, this.z, p.x, p.z, 1.3);
  }

  /** Follow a navmesh path towards (gx, gz). Returns true when arrived. */
  navTo(gx, gz, speed, dt, repathEvery = 0.8, arriveDist = 0.35) {
    const w = this.game.world;
    this.repathT -= dt;
    const goalMoved = !this.goal || Math.hypot(this.goal.x - gx, this.goal.z - gz) > 0.6;
    if (!this.path || (goalMoved && this.repathT <= 0) || this.repathT < -4) {
      this.path = w.nav.findPath(this.x, this.z, gx, gz);
      this.pi = 0;
      this.goal = { x: gx, z: gz };
      this.repathT = repathEvery;
    }
    if (!this.path) {
      // no path: walk directly if close
      const d = Math.hypot(gx - this.x, gz - this.z);
      if (d < arriveDist) { this.moveSpeed = 0; return true; }
      this.steer(gx, gz, speed * 0.6, dt);
      return false;
    }
    while (this.pi < this.path.length) {
      const wp = this.path[this.pi];
      const d = Math.hypot(wp.x - this.x, wp.z - this.z);
      const last = this.pi === this.path.length - 1;
      if (d < (last ? arriveDist : 0.3)) { this.pi++; continue; }
      break;
    }
    if (this.pi >= this.path.length) { this.moveSpeed = 0; return true; }
    const wp = this.path[this.pi];
    this.steer(wp.x, wp.z, speed, dt);
    return false;
  }
  steer(tx, tz, speed, dt) {
    const dx = tx - this.x, dz = tz - this.z;
    const d = Math.hypot(dx, dz);
    if (d < 1e-4) { this.moveSpeed = 0; return; }
    const step = Math.min(d, speed * dt);
    this.mvx = (dx / d) * step; this.mvz = (dz / d) * step;
    this.moveSpeed = speed;
    this.rot = angDamp(this.rot, Math.atan2(dx, dz), 10, dt);
  }
  face(tx, tz, dt, k = 10) {
    this.rot = angDamp(this.rot, Math.atan2(tx - this.x, tz - this.z), k, dt);
  }
  stop() { this.moveSpeed = 0; this.mvx = 0; this.mvz = 0; }

  damage(amount, fromId, fx, fz) {
    if (!this.alive) return;
    this.hp -= amount;
    flashRig(this.rig);
    const d = Math.hypot(this.x - fx, this.z - fz) || 1;
    const kb = Math.min(4, amount / 8);
    this.kx += ((this.x - fx) / d) * kb;
    this.kz += ((this.z - fz) / d) * kb;
    this.game.hostFx('hit', this.x, this.z);
    if (this.hp <= 0) {
      this.hp = 0;
      this.die(fromId);
      return;
    }
    this.say('hurt', 0.5);
    if (fromId) { this.target = fromId; this.lastSeenT = 0; }
    if (this.type === 'grandpa' && (this.state === 'idle')) this.state = 'fetch';
    if (this.type === 'hider') { this.state = 'chase'; this.crouch = 0; }
    if (this.type === 'grandma') {
      this.scare += 40;
      if (this.state === 'stand') { this.state = 'flee'; this.fleeGoal = null; }
    }
  }

  die(byId) {
    this.dead = true;
    this.deadT = 0;
    this.dropFurniture();
    this.stop();
    this.game.hostIntruderDown(this, 'killed', byId);
  }

  dropFurniture() {
    if (this.furn) {
      const f = this.furn;
      f.state = 'flying';
      f.carrier = null;
      f.vx = rand(-1, 1); f.vz = rand(-1, 1); f.vy = 0;
      f.hit = true;
      this.furn = null;
    }
    this.carry = false;
  }

  hostUpdate(dt) {
    const g = this.game, w = g.world;
    this.mvx = 0; this.mvz = 0;
    if (this.dead) {
      this.deadT += dt;
      if (this.deadT > 7) this.removed = true;
      this.physics(dt);
      return;
    }
    if (this.gone) { this.removed = true; return; }
    this.cd -= dt; this.timer += dt; this.thinkT -= dt; this.lastSeenT += dt;
    this.bubbleT -= dt;
    if (this.pendingHit) {
      this.pendingHit.t -= dt;
      if (this.pendingHit.t <= 0) {
        const p = this.targetPlayer();
        if (p && !p.dead && Math.hypot(p.x - this.x, p.z - this.z) < this.pendingHit.range && this.canSee(p)) {
          g.hostDamagePlayer(p.id, this.pendingHit.dmg, this.x, this.z, this.type);
        }
        this.pendingHit = null;
      }
    }
    if (this.type === 'grandpa') this.updateGrandpa(dt);
    else if (this.type === 'grandma') this.updateGrandma(dt);
    else this.updateHider(dt);
    this.physics(dt);
    this.openDoors();
  }

  physics(dt) {
    const w = this.game.world;
    const p = { x: this.x, z: this.z };
    let dx = this.mvx || 0, dz = this.mvz || 0;
    dx += this.kx * dt; dz += this.kz * dt;
    this.kx = damp(this.kx, 0, 6, dt); this.kz = damp(this.kz, 0, 6, dt);
    // separation from others
    for (const o of this.game.intruders.values()) {
      if (o === this || !o.alive || !this.alive) continue;
      const ox = this.x - o.x, oz = this.z - o.z;
      const d = Math.hypot(ox, oz);
      if (d < 0.6 && d > 1e-4) { dx += (ox / d) * (0.6 - d) * 0.5; dz += (oz / d) * (0.6 - d) * 0.5; }
    }
    if (this.alive) {
      for (const pl of this.game.aiPlayers()) {
        const ox = this.x - pl.x, oz = this.z - pl.z;
        const d = Math.hypot(ox, oz);
        if (d < 0.62 && d > 1e-4) { dx += (ox / d) * (0.62 - d) * 0.5; dz += (oz / d) * (0.62 - d) * 0.5; }
      }
    }
    w.moveCircle(p, 0.3, this.y, dx, dz);
    this.x = p.x; this.z = p.z;
    const gy = w.groundAt(this.x, this.z, 0.3, this.y);
    this.vy -= 20 * dt;
    this.y += this.vy * dt;
    if (this.y <= gy) { this.y = gy; this.vy = 0; }
    // stuck detection
    if (this.moveSpeed > 0.5) {
      this.stuckT += dt;
      if (this.stuckT > 1.2) {
        const moved = Math.hypot(this.x - this.lastPos.x, this.z - this.lastPos.z);
        if (moved < 0.3) {
          this.path = null;
          this.kx += rand(-2, 2); this.kz += rand(-2, 2);
        }
        this.stuckT = 0; this.lastPos = { x: this.x, z: this.z };
      }
    } else { this.stuckT = 0; this.lastPos = { x: this.x, z: this.z }; }
    this.animSpeed = this.moveSpeed > 0.05 && (Math.abs(dx) + Math.abs(dz)) > 1e-4 ? this.moveSpeed : 0;
  }

  openDoors() {
    if (this.moveSpeed < 0.3) return;
    const w = this.game.world;
    for (const it of w.inter.values()) {
      if (it.kind !== 'door' || it.open) continue;
      const d = Math.hypot(it.pos.x - this.x, it.pos.z - this.z);
      if (d < 1.05) {
        // only if heading roughly toward the door
        const a = Math.atan2(it.pos.x - this.x, it.pos.z - this.z);
        if (Math.abs(wrapAngle(a - this.rot)) < 1.3) this.game.hostSetInter(it.id, true);
      }
    }
  }

  randomRoomPoint(excludeRooms = []) {
    const w = this.game.world;
    const rooms = w.rooms.filter((r) => !excludeRooms.includes(r.id));
    const r = pick(rooms.length ? rooms : w.rooms);
    return w.nav.randomPointIn(r.rect, 0.45);
  }

  // ---------------- GRANDPA
  updateGrandpa(dt) {
    const g = this.game;
    const tgt = this.targetPlayer();
    if (tgt && tgt.dead) { this.target = null; }
    if (this.target && (!tgt || tgt.dead)) { this.target = null; }
    // keep track of target
    let tVis = false, tDist = 99;
    if (this.target && tgt) {
      tDist = Math.hypot(tgt.x - this.x, tgt.z - this.z);
      tVis = tDist < 18 && this.canSee(tgt);
      if (tVis) { this.lastSeenT = 0; this.lastKnown = { x: tgt.x, z: tgt.z }; }
    }
    const lose = () => { this.target = null; this.dropFurniture(); this.state = 'idle'; this.say('idle', 0.6); };
    switch (this.state) {
      case 'idle': {
        this.carry = !!this.furn;
        this.wanderT -= dt;
        if (!this.wander || this.wanderT <= 0) { this.wander = this.randomRoomPoint(); this.wanderT = rand(5, 9); this.path = null; }
        if (this.navTo(this.wander.x, this.wander.z, this.def.walk, dt, 99)) { this.stop(); }
        if (this.bubbleT <= 0) { this.say('idle', 0.4); this.bubbleT = rand(8, 15); }
        if (this.thinkT <= 0) {
          this.thinkT = 0.25;
          const v = this.visiblePlayers(16, 7, Math.PI * 0.85);
          if (v.length) {
            this.target = v[0].p.id; this.lastSeenT = 0; this.lastKnown = { x: v[0].p.x, z: v[0].p.z };
            this.state = this.furn ? 'carry' : 'fetch';
            this.path = null;
            this.say('alert');
            g.hostFx('alert', this.x, this.z);
          }
        }
        break;
      }
      case 'fetch': {
        if (this.furn) { this.state = 'carry'; break; }
        if (this.lastSeenT > 10) { lose(); break; }
        if (!this.reserve || this.reserve.state !== 'rest') {
          this.reserve = this.findFurniture();
          this.path = null;
          if (!this.reserve) { this.state = 'chase'; this.timer = 0; break; }
        }
        const f = this.reserve;
        const d = Math.hypot(f.x - this.x, f.z - this.z);
        if (d < 0.85) {
          this.stop();
          this.face(f.x, f.z, dt);
          this.state = 'lift'; this.timer = 0; this.act('lift');
        } else {
          this.navTo(f.x, f.z, this.def.run, dt, 1.0, 0.6);
        }
        break;
      }
      case 'lift': {
        this.stop();
        const f = this.reserve;
        if (!f || f.state !== 'rest') { this.state = 'fetch'; this.reserve = null; break; }
        if (this.timer > 0.4) {
          f.state = 'carried'; f.carrier = this.id; this.furn = f; this.reserve = null;
          this.carry = true;
          this.state = 'carry';
          this.path = null;
        }
        break;
      }
      case 'carry': {
        this.carry = true;
        if (!this.furn) { this.state = 'fetch'; break; }
        if (!this.target || this.lastSeenT > 9) { lose(); break; }
        if (tVis && tDist < 10 && tDist > 1.2 && this.cd <= 0) {
          this.stop();
          this.state = 'windup'; this.timer = 0; this.act('throw');
          if (Math.random() < 0.5) this.say('throw');
        } else if (tVis && tDist <= 1.2) {
          // too close: back off a bit
          this.steer(this.x - (tgt.x - this.x), this.z - (tgt.z - this.z), this.def.run * 0.6, dt);
        } else {
          this.navTo(this.lastKnown.x, this.lastKnown.z, this.def.run * 0.92, dt, 0.6);
        }
        break;
      }
      case 'windup': {
        this.stop();
        if (tgt) this.face(tgt.x, tgt.z, dt, 16);
        if (this.timer > 0.27) {
          if (this.furn && tgt) this.throwFurniture(tgt);
          this.carry = false;
          this.state = 'recover'; this.timer = 0; this.cd = 0.4;
        }
        break;
      }
      case 'recover': {
        this.stop();
        if (this.timer > 0.5) { this.state = 'fetch'; this.path = null; }
        break;
      }
      case 'chase': {
        if (!this.target || this.lastSeenT > 10) { lose(); break; }
        if (tgt && tDist < 1.35) {
          this.stop();
          this.face(tgt.x, tgt.z, dt, 14);
          if (this.cd <= 0) {
            this.act('punch'); this.cd = 1.1;
            this.pendingHit = { t: 0.15, dmg: 10, range: 1.7 };
          }
        } else {
          this.navTo(this.lastKnown.x, this.lastKnown.z, this.def.run, dt, 0.5);
        }
        if (this.timer > 1.5) {
          this.timer = 0;
          const f = this.findFurniture();
          if (f) { this.reserve = f; this.state = 'fetch'; this.path = null; }
        }
        break;
      }
      default: this.state = 'idle';
    }
  }

  findFurniture() {
    let best = null, bd = 13;
    for (const f of this.game.world.furniture) {
      if (f.state !== 'rest') continue;
      let taken = false;
      for (const o of this.game.intruders.values()) if (o !== this && o.reserve === f) taken = true;
      if (taken) continue;
      const d = Math.hypot(f.x - this.x, f.z - this.z);
      if (d < bd) { bd = d; best = f; }
    }
    return best;
  }

  throwFurniture(tgt) {
    const f = this.furn;
    this.furn = null;
    const fwdx = Math.sin(this.rot), fwdz = Math.cos(this.rot);
    const sx = this.x + fwdx * 0.4, sz = this.z + fwdz * 0.4, sy = this.y + 2.0;
    // lead the target a little
    const lead = 0.25;
    const tx = tgt.x + (tgt.vx || 0) * lead, tz = tgt.z + (tgt.vz || 0) * lead;
    const dx = tx - sx, dz = tz - sz;
    const d = Math.max(0.5, Math.hypot(dx, dz));
    const vh = clamp(7 + d * 0.8, 8, 15);
    const t = d / vh;
    const ty = (tgt.y || 0) + 0.9;
    const vy = (ty - sy + 0.5 * 9.8 * t * t) / t;
    f.state = 'flying'; f.carrier = null; f.hit = false;
    f.x = sx; f.z = sz; f.y = sy - f.h / 2;
    f.vx = (dx / d) * vh; f.vz = (dz / d) * vh; f.vy = vy;
    f.spin = rand(-6, 6);
    f.thrower = this.id;
    this.game.hostFx('throw', this.x, this.z);
  }

  // ---------------- GRANDMA
  updateGrandma(dt) {
    const g = this.game;
    this.cower = false;
    // threat: visible player holding a weapon within 7.5m
    let threat = null;
    if (this.state !== 'leave') {
      for (const { p, d } of this.visiblePlayers(7.5, 5)) {
        if (p.weapon) { threat = { p, d }; break; }
      }
    }
    switch (this.state) {
      case 'stand': {
        this.stop();
        const v = this.visiblePlayers(6, 4);
        if (v.length) this.face(v[0].p.x, v[0].p.z, dt, 3);
        if (threat) {
          this.state = 'flee'; this.fleeGoal = null; this.threatT = 0;
          this.say('flee');
          g.hostFx('scream', this.x, this.z);
          break;
        }
        if (this.bubbleT <= 0 && v.length) { this.say('stand', 0.7); this.bubbleT = rand(7, 13); }
        break;
      }
      case 'flee': {
        if (threat) {
          this.scare += 24 * dt;
          this.threatT = 0;
          if (!this.fleeGoal || this.timer > 2.5 || Math.hypot(this.fleeGoal.x - threat.p.x, this.fleeGoal.z - threat.p.z) < 4) {
            this.fleeGoal = this.pickFleePoint(threat.p);
            this.timer = 0; this.path = null;
          }
          if (this.bubbleT <= 0) { this.say('flee', 0.8); this.bubbleT = rand(3, 6); }
        } else {
          this.threatT += dt;
        }
        if (this.scare >= 100) {
          this.state = 'leave'; this.happy = false; this.exitIdx = 0; this.path = null;
          this.say('leaveScared');
          break;
        }
        if (this.fleeGoal) {
          const arrived = this.navTo(this.fleeGoal.x, this.fleeGoal.z, this.def.run, dt, 99, 0.5);
          if (arrived) {
            this.stop();
            this.cower = !!threat;
            if (threat) this.face(threat.p.x, threat.p.z, dt, 4);
            if (this.threatT > 2.5) { this.state = 'stand'; this.fleeGoal = null; }
          }
        } else if (this.threatT > 2.5) this.state = 'stand';
        break;
      }
      case 'leave': {
        const pt = EXIT_POINTS[this.exitIdx];
        const sp = this.happy ? this.def.walk : this.def.run;
        if (this.navTo(pt.x, pt.z, sp, dt, 99, 0.45)) {
          this.exitIdx++;
          this.path = null;
          if (this.exitIdx >= EXIT_POINTS.length) {
            this.gone = true;
            g.hostIntruderDown(this, this.happy ? 'teddy' : 'scared');
          }
        }
        break;
      }
      default: this.state = 'stand';
    }
  }

  pickFleePoint(threatP) {
    const w = this.game.world;
    let best = null, bd = -1;
    for (let i = 0; i < 10; i++) {
      const p = this.randomRoomPoint();
      const d = Math.hypot(p.x - threatP.x, p.z - threatP.z);
      if (d > bd) { bd = d; best = p; }
    }
    return best;
  }

  giveTeddy() {
    this.teddy = true;
    this.happy = true;
    this.state = 'leave';
    this.exitIdx = 0;
    this.path = null;
    this.act('give');
    this.say('leaveHappy');
  }

  // ---------------- HIDER
  chooseHideRoom() {
    const w = this.game.world;
    const players = this.game.aiPlayers();
    const occupied = new Set(players.map((p) => w.roomAt(p.x, p.z)?.id).filter(Boolean));
    let rooms = w.rooms.filter((r) => !occupied.has(r.id) && r.id !== 'hall');
    if (!rooms.length) rooms = w.rooms.filter((r) => r.id !== 'hall');
    // darkest first: lights off, few windows
    rooms.sort((a, b) => ((a.on ? 10 : 0) + a.windows + Math.random() * 1.5) - ((b.on ? 10 : 0) + b.windows + Math.random() * 1.5));
    const room = rooms[0];
    this.hideRoom = room;
    const spots = room.hide.filter((s) => w.nav.isFreeWorld(s.x, s.z));
    this.hideSpot = spots.length ? pick(spots) : w.nav.randomPointIn(room.rect, 0.5);
  }

  playerInHideRoom() {
    if (!this.hideRoom) return null;
    const r = this.hideRoom.rect;
    for (const p of this.game.aiPlayers()) {
      if (p.x > r.x0 + 0.12 && p.x < r.x1 - 0.12 && p.z > r.z0 + 0.12 && p.z < r.z1 - 0.12) return p;
    }
    return null;
  }

  updateHider(dt) {
    const g = this.game, w = g.world;
    const tgt = this.targetPlayer();
    if (this.target && (!tgt || tgt.dead)) { this.target = null; if (this.state === 'chase') { this.state = 'seek'; this.hideRoom = null; } }
    switch (this.state) {
      case 'seek': {
        this.crouch = 0;
        if (!this.hideRoom) { this.chooseHideRoom(); this.path = null; }
        const s = this.hideSpot;
        if (this.navTo(s.x, s.z, this.def.walk, dt, 99, 0.35)) {
          this.stop();
          if (this.hideRoom.on) {
            this.state = 'lightsOff'; this.path = null;
          } else {
            this.state = 'hide'; this.timer = 0;
          }
        }
        // someone barged in while walking there
        const intruderP = this.playerInHideRoom();
        if (intruderP && w.roomAt(this.x, this.z) === this.hideRoom) this.startChase(intruderP);
        break;
      }
      case 'lightsOff': {
        const sp = this.hideRoom.switchPos;
        const tx = sp.x + sp.nx * 0.55, tz = sp.z + sp.nz * 0.55;
        if (this.navTo(tx, tz, this.def.walk, dt, 99, 0.4)) {
          this.stop();
          g.hostSetInter('sw_' + this.hideRoom.id, false);
          this.state = 'seek'; this.path = null;
        }
        const p2 = this.playerInHideRoom();
        if (p2) this.startChase(p2);
        break;
      }
      case 'hide': {
        this.stop();
        this.crouch = 1;
        if (this.bubbleT <= 0) { this.say('hide', 0.3); this.bubbleT = rand(10, 20); }
        if (this.thinkT <= 0) {
          this.thinkT = 0.15;
          const p = this.playerInHideRoom();
          if (p) { this.startChase(p); break; }
          const v = this.visiblePlayers(2.4, 2.4);
          if (v.length) { this.startChase(v[0].p); break; }
          // if someone turns the light on in his room from outside, go turn it off again
          if (this.hideRoom.on && this.timer > 1.5) { this.state = 'lightsOff'; this.path = null; this.crouch = 0; }
        }
        break;
      }
      case 'chase': {
        this.crouch = 0;
        if (!tgt) { this.state = 'seek'; this.hideRoom = null; break; }
        const d = Math.hypot(tgt.x - this.x, tgt.z - this.z);
        const vis = this.canSee(tgt);
        if (vis) { this.lastSeenT = 0; this.lastKnown = { x: tgt.x, z: tgt.z }; }
        if (d < 1.45 && vis) {
          this.stop();
          this.face(tgt.x, tgt.z, dt, 16);
          if (this.cd <= 0) {
            this.act('axe'); this.cd = 1.15;
            this.pendingHit = { t: 0.26, dmg: 25, range: 1.95 };
          }
        } else {
          this.navTo(this.lastKnown.x, this.lastKnown.z, this.def.run, dt, 0.4);
        }
        if (this.lastSeenT > 6 && !this.playerInHideRoom()) {
          this.state = 'seek'; this.hideRoom = null; this.target = null; this.path = null;
        }
        break;
      }
      default: this.state = 'seek';
    }
  }

  startChase(p) {
    if (this.state !== 'chase') {
      this.say('chase');
      this.game.hostFx('alert', this.x, this.z);
    }
    this.state = 'chase';
    this.target = p.id;
    this.lastSeenT = 0;
    this.lastKnown = { x: p.x, z: p.z };
    this.crouch = 0;
    this.path = null;
  }

  /** Called on a new host after migration: rebuild a sane AI state from replicated data. */
  resumeAsHost() {
    this.path = null;
    this.tx = this.x; this.tz = this.z;
    if (this.dead || this.gone) return;
    if (this.type === 'grandpa') {
      const f = this.game.world.furniture.find((ff) => ff.state === 'carried' && ff.carrier === this.id);
      this.furn = f || null;
      this.state = this.furn ? 'carry' : 'idle';
    } else if (this.type === 'grandma') {
      this.state = this.teddy ? 'leave' : 'stand';
      this.happy = this.teddy;
      this.exitIdx = 0;
    } else {
      this.state = 'seek';
      this.hideRoom = null;
    }
  }

  // ================= NETWORK =================
  snap() {
    let flags = 0;
    if (this.crouch > 0.5) flags |= 1;
    if (this.carry) flags |= 2;
    if (this.cower) flags |= 4;
    if (this.dead) flags |= 8;
    if (this.teddy) flags |= 16;
    if (this.gone) flags |= 32;
    return [this.id, TYPE_CODES.indexOf(this.type), +this.x.toFixed(2), +this.z.toFixed(2), +this.y.toFixed(2), +this.rot.toFixed(2),
      Math.round(this.hp), flags, this.actionSeq, ACTIONS.indexOf(this.actionName), +this.animSpeed.toFixed(1)];
  }
  applySnap(s, first = false) {
    this.tx = s[2]; this.tz = s[3]; this.ty = s[4]; this.trot = s[5];
    if (first) { this.x = this.tx; this.z = this.tz; this.y = this.ty; this.rot = this.trot; }
    if (s[6] < this.hp) flashRig(this.rig);
    this.hp = s[6];
    const f = s[7];
    this.crouch = f & 1 ? 1 : 0;
    this.carry = !!(f & 2);
    this.cower = !!(f & 4);
    this.dead = !!(f & 8);
    this.teddy = !!(f & 16);
    this.gone = !!(f & 32);
    this.netSpeed = s[10];
    if (s[8] !== this.actionSeq) {
      this.actionSeq = s[8];
      const a = ACTIONS[s[9]];
      if (a && !first) { this.actionName = a; startAction(this.rig, a); }
    }
  }
  clientUpdate(dt) {
    this.x = damp(this.x, this.tx, 12, dt);
    this.z = damp(this.z, this.tz, 12, dt);
    this.y = damp(this.y, this.ty, 12, dt);
    this.rot = angDamp(this.rot, this.trot, 12, dt);
    this.animSpeed = this.netSpeed || 0;
  }

  // ================= RENDER =================
  renderUpdate(dt) {
    const r = this.rig;
    r.root.position.set(this.x, this.y, this.z);
    r.root.rotation.y = this.rot;
    const a = r.anim;
    a.speed = this.dead ? 0 : this.animSpeed;
    a.carry = this.carry && !this.dead;
    a.crouch = damp(a.crouch, this.crouch, 6, dt);
    a.cower = this.cower;
    a.dead = this.dead ? 1 : 0;
    if (this.type === 'grandma') {
      if (this.teddy && r.heldType !== 'teddy') setHeld(r, 'teddy', makeItemMesh);
      a.hold = this.teddy;
    }
    animateRig(r, dt);
    if (this.dead && this.deadT !== undefined) {
      // fade out near removal is handled by removal; nothing else
    }
  }
}

export { sfx };
