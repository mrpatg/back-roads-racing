import * as THREE from 'three';
import type { Located, TrackPath } from '../track/path.ts';
import type { Surface } from '../track/schema.ts';
import type { InputState } from './input.ts';

/** Arcade kart tuning. Units: metres, seconds. */
export const TUNING = {
  maxSpeed: 27, // ~97 km/h on asphalt
  accel: 15,
  brake: 28,
  reverseMax: 8,
  drag: 0.25,
  turnRate: 2.1, // rad/s at low-mid speed
  driftTurnMin: 0.7,
  driftTurnMax: 2.6,
  boostSpeed: 7,
  gravity: 26,
};

const SURFACE: Record<Surface | 'grass', { max: number; grip: number; drag: number }> = {
  asphalt: { max: 1, grip: 1, drag: 0 },
  gravel: { max: 0.9, grip: 0.8, drag: 0.15 },
  dirt: { max: 0.88, grip: 0.75, drag: 0.2 },
  grass: { max: 0.5, grip: 0.7, drag: 1.4 },
};

export class Kart {
  pos = new THREE.Vector3();
  heading = 0;
  speed = 0;
  vy = 0;
  grounded = true;
  slip = 0; // sideways slide speed (drift)
  drifting = false;
  driftDir = 0;
  driftTime = 0;
  boost = 0;
  /** Current nearest sample index along the track. */
  idx = 0;
  loc!: Located;
  wallHit = 0;
  offRoad = false;
  pitch = 0;
  /** -1 left / 1 right / 0: visual body yaw while drifting. */
  bodyYaw = 0;

  constructor(private path: TrackPath) {}

  forward(out = new THREE.Vector3()) {
    return out.set(Math.sin(this.heading), 0, Math.cos(this.heading));
  }

  placeAt(sampleIdx: number, back = 0) {
    const S = this.path.samples;
    const k = this.path.wrap(sampleIdx - Math.round(back / 2));
    const sm = S[k];
    this.pos.copy(sm.p);
    this.heading = Math.atan2(sm.t.x, sm.t.z);
    this.speed = 0;
    this.slip = 0;
    this.vy = 0;
    this.boost = 0;
    this.drifting = false;
    this.idx = k;
    this.loc = this.path.locate(this.pos.x, this.pos.z, k);
    this.pos.y = this.loc.y;
  }

  step(dt: number, inp: InputState, frozen: boolean) {
    const T = TUNING;
    const sm = this.loc.sample;
    const surf = SURFACE[this.offRoad ? 'grass' : sm.surface];
    const boosting = this.boost > 0;
    const vmax = (T.maxSpeed + (boosting ? T.boostSpeed : 0)) * surf.max;

    if (frozen) {
      // Countdown: let the engine rev but hold the kart.
      this.speed = 0;
    } else {
      // Longitudinal
      if (inp.brake > 0) {
        if (this.speed > 0.5) this.speed -= T.brake * dt;
        else this.speed = Math.max(-T.reverseMax, this.speed - T.accel * 0.6 * dt);
      } else if (inp.throttle > 0 || boosting) {
        const a = boosting ? T.accel * 2.2 : T.accel;
        if (this.speed < vmax) this.speed += a * (1 - Math.max(0, this.speed) / vmax) ** 0.6 * dt + 0.5 * dt;
        else this.speed -= (this.speed - vmax) * 2 * dt;
      } else {
        this.speed -= Math.sign(this.speed) * Math.min(Math.abs(this.speed), 6 * dt);
      }
      this.speed -= this.speed * (T.drag + surf.drag) * dt * 0.3;
      if (this.grounded) this.speed -= 9.8 * 0.55 * (this.loc.sample.grade || 0) * dt;
    }

    // Drift: hold drift while steering at speed. Release for a mini-boost.
    const sp = Math.abs(this.speed);
    if (!this.drifting && inp.drift && Math.abs(inp.steer) > 0.3 && this.speed > 9 && this.grounded) {
      this.drifting = true;
      this.driftDir = Math.sign(inp.steer);
      this.driftTime = 0;
      this.vy = 3.2; // little hop
      this.grounded = false;
    }
    if (this.drifting && (!inp.drift || this.speed < 6)) {
      if (this.driftTime > 0.9) this.boost = this.driftTime > 2 ? 1.3 : 0.7;
      this.drifting = false;
    }

    // Steering
    let turn: number;
    const speedFactor = Math.min(1, sp / 7) * (1 - 0.3 * Math.min(1, sp / T.maxSpeed));
    if (this.drifting) {
      this.driftTime += dt;
      const d = this.driftDir;
      const amt = (inp.steer * d + 1) / 2; // 0 = counter-steer, 1 = full in
      turn = d * (T.driftTurnMin + (T.driftTurnMax - T.driftTurnMin) * amt) * surf.grip;
      this.slip += (-d * sp * 0.22 - this.slip) * Math.min(1, dt * 4);
    } else {
      turn = inp.steer * T.turnRate * speedFactor * (0.6 + 0.4 * surf.grip);
      this.slip += (0 - this.slip) * Math.min(1, dt * 6);
    }
    if (this.speed < 0) turn = -turn;
    if (this.grounded || this.drifting) this.heading -= turn * dt;
    this.bodyYaw += ((this.drifting ? -this.driftDir * 0.45 : -inp.steer * 0.08) - this.bodyYaw) * Math.min(1, dt * 8);
    if (this.boost > 0) this.boost -= dt;

    // Integrate horizontal motion. right = (-cos h, 0, sin h)
    const fx = Math.sin(this.heading),
      fz = Math.cos(this.heading);
    this.pos.x += (fx * this.speed + -fz * this.slip) * dt;
    this.pos.z += (fz * this.speed + fx * this.slip) * dt;

    // Track constraint
    this.loc = this.path.locate(this.pos.x, this.pos.z, this.idx);
    this.idx = this.loc.i;
    const s = this.loc.sample;
    const wall = this.path.wallOffset(s) - 0.85;
    this.offRoad = Math.abs(this.loc.lateral) > s.half + 0.3;
    this.wallHit = Math.max(0, this.wallHit - dt);
    if (Math.abs(this.loc.lateral) > wall) {
      const side = Math.sign(this.loc.lateral);
      const push = Math.abs(this.loc.lateral) - wall;
      this.pos.x -= s.r.x * side * push;
      this.pos.z -= s.r.z * side * push;
      // Component of heading into the wall.
      const into = (fx * s.r.x + fz * s.r.z) * side * Math.sign(this.speed || 1);
      if (into > 0) {
        // Rotate heading toward the wall tangent; lose speed by impact angle.
        const th = Math.atan2(s.t.x, s.t.z) + (this.speed < 0 ? Math.PI : 0);
        let d = th - this.heading;
        while (d > Math.PI) d -= 2 * Math.PI;
        while (d < -Math.PI) d += 2 * Math.PI;
        this.heading += d * Math.min(1, 0.6 + into);
        this.speed *= 1 - Math.min(0.75, into * 0.9);
        if (into > 0.25) this.wallHit = 0.3;
        this.slip *= 0.3;
        if (this.drifting && into > 0.4) this.drifting = false;
      }
    }

    // Vertical: follow ground, but fly off crests.
    const ground = this.loc.y;
    if (this.grounded) {
      this.pos.y = ground;
      this.vy = this.speed * s.grade;
      // Crest: if the road curves down faster than gravity can follow, take off.
      const dir = this.speed >= 0 ? 1 : -1;
      const ahead = this.path.samples[this.path.wrap(this.idx + dir * 3)];
      const kv = ((s.grade - ahead.grade) * dir) / 6;
      if (sp > 12 && sp * sp * kv > T.gravity) this.grounded = false;
    } else {
      this.vy -= T.gravity * dt;
      this.pos.y += this.vy * dt;
      if (this.pos.y <= ground) {
        this.pos.y = ground;
        this.grounded = true;
        this.vy = 0;
      }
    }
    if (this.pos.y < ground - 0.01) this.pos.y = ground;
    const targetPitch = Math.atan(s.grade) * Math.sign(this.speed >= 0 ? 1 : -1);
    this.pitch += (targetPitch - this.pitch) * Math.min(1, dt * 6);
  }
}
