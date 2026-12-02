import * as THREE from 'three';
import {
  BALL_RADIUS,
  BallType,
  HALF_L,
  HALF_W,
  MAX_SHOT_SPEED,
  POCKETS,
} from './constants';
import { sound } from './audio';

export interface SimBall {
  id: string;
  type: BallType;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  omega: THREE.Vector3;
  quat: THREE.Quaternion;
  active: boolean;
  falling: boolean;
}

interface WallSegment {
  x1: number;
  z1: number;
  x2: number;
  z2: number;
}

const SUBSTEPS = 10; // 600Hz 子步进，高速击球零穿透
const GRAVITY = 98.1;
const SLIDE_ACCEL = 30.0;
const ROLL_DECEL = 7.2;
const BALL_RESTITUTION = 0.95;
const WALL_RESTITUTION = 0.82;

export class PhysicsWorld {
  public balls: SimBall[] = [];
  private walls: WallSegment[] = [];
  private onFirstHitCallback?: (type: BallType) => void;
  private lastSoundTime = 0;

  private tmpAxis = new THREE.Vector3();
  private tmpQuat = new THREE.Quaternion();

  constructor() {
    this.buildCushionSegments();
  }

  public setOnFirstHit(cb: (type: BallType) => void) {
    this.onFirstHitCallback = cb;
  }

  private buildCushionSegments() {
    const cg = 0.95;
    const mg = 0.78;

    this.walls.push(
      { x1: -HALF_L + 0.62, z1: -HALF_W - 0.5, x2: -HALF_L + cg, z2: -HALF_W },
      { x1: -HALF_L + cg,   z1: -HALF_W,       x2: -mg,          z2: -HALF_W },
      { x1: -mg,            z1: -HALF_W,       x2: -0.64,        z2: -HALF_W - 0.48 },

      { x1: 0.64,           z1: -HALF_W - 0.48, x2: mg,           z2: -HALF_W },
      { x1: mg,             z1: -HALF_W,        x2: HALF_L - cg,  z2: -HALF_W },
      { x1: HALF_L - cg,    z1: -HALF_W,        x2: HALF_L - 0.62, z2: -HALF_W - 0.5 },

      { x1: -HALF_L + 0.62, z1: HALF_W + 0.5,  x2: -HALF_L + cg, z2: HALF_W },
      { x1: -HALF_L + cg,   z1: HALF_W,        x2: -mg,          z2: HALF_W },
      { x1: -mg,            z1: HALF_W,        x2: -0.64,        z2: HALF_W + 0.48 },

      { x1: 0.64,           z1: HALF_W + 0.48, x2: mg,           z2: HALF_W },
      { x1: mg,             z1: HALF_W,        x2: HALF_L - cg,  z2: HALF_W },
      { x1: HALF_L - cg,    z1: HALF_W,        x2: HALF_L - 0.62, z2: HALF_W + 0.5 },

      { x1: -HALF_L - 0.5,  z1: -HALF_W + 0.62, x2: -HALF_L,     z2: -HALF_W + cg },
      { x1: -HALF_L,        z1: -HALF_W + cg,   x2: -HALF_L,     z2: HALF_W - cg },
      { x1: -HALF_L,        z1: HALF_W - cg,    x2: -HALF_L - 0.5, z2: HALF_W - 0.62 },

      { x1: HALF_L + 0.5,   z1: -HALF_W + 0.62, x2: HALF_L,      z2: -HALF_W + cg },
      { x1: HALF_L,         z1: -HALF_W + cg,   x2: HALF_L,      z2: HALF_W - cg },
      { x1: HALF_L,         z1: HALF_W - cg,    x2: HALF_L + 0.5, z2: HALF_W - 0.62 }
    );
  }

  public addBall(id: string, type: BallType, x: number, z: number): SimBall {
    const ball: SimBall = {
      id,
      type,
      pos: new THREE.Vector3(x, BALL_RADIUS, z),
      vel: new THREE.Vector3(0, 0, 0),
      omega: new THREE.Vector3(0, 0, 0),
      quat: new THREE.Quaternion(),
      active: true,
      falling: false,
    };
    this.balls.push(ball);
    return ball;
  }

  public clearBalls() {
    this.balls = [];
  }

  public strikeCueBall(
    cue: SimBall,
    aimDir: THREE.Vector3,
    power: number,
    spinX: number,
    spinY: number
  ) {
    const speed = Math.max(3.5, power * MAX_SHOT_SPEED);
    const fx = aimDir.x;
    const fz = aimDir.z;
    const len = Math.hypot(fx, fz) || 1;
    const ux = fx / len;
    const uz = fz / len;

    cue.vel.set(ux * speed, 0, uz * speed);

    const baseOmega = speed / BALL_RADIUS;
    const rollRatio = spinY === 0 ? 0.4 : spinY * 1.65;
    // 左右塞限制在合理上限，避免过大自旋原地空转
    const sideOmega = -spinX * Math.min(48, baseOmega * 0.45);

    cue.omega.set(
      (uz * baseOmega) * rollRatio,
      sideOmega,
      (-ux * baseOmega) * rollRatio
    );
  }

  public step(dt: number) {
    const clampedDt = Math.min(dt, 0.04);
    const subDt = clampedDt / SUBSTEPS;

    for (let s = 0; s < SUBSTEPS; s++) {
      this.substep(subDt);
    }
  }

  private substep(dt: number) {
    for (const b of this.balls) {
      if (!b.active) continue;

      if (b.falling) {
        b.vel.y -= GRAVITY * dt;
        b.pos.addScaledVector(b.vel, dt);
        this.integrateRotation(b, dt);
        continue;
      }

      for (const p of POCKETS) {
        const dx = p.x - b.pos.x;
        const dz = p.z - b.pos.z;
        const dist = Math.hypot(dx, dz);

        if (dist < p.r) {
          b.falling = true;
          b.vel.x = b.vel.x * 0.4 + (dx / Math.max(0.05, dist)) * 3.0;
          b.vel.z = b.vel.z * 0.4 + (dz / Math.max(0.05, dist)) * 3.0;
          b.vel.y = -3.2;
          break;
        }

        const lipOuter = p.r + BALL_RADIUS * 0.85;
        if (dist < lipOuter) {
          const ratio = 1 - (dist - p.r) / (BALL_RADIUS * 0.85);
          const pull = 30 * ratio * dt;
          b.vel.x += (dx / dist) * pull;
          b.vel.z += (dz / dist) * pull;
        }
      }
      if (b.falling) continue;

      b.pos.x += b.vel.x * dt;
      b.pos.z += b.vel.z * dt;
      b.pos.y = BALL_RADIUS;

      const ux = b.vel.x + BALL_RADIUS * b.omega.z;
      const uz = b.vel.z - BALL_RADIUS * b.omega.x;
      const uLen = Math.hypot(ux, uz);

      if (uLen > 0.08) {
        const maxDeltaU = 3.5 * SLIDE_ACCEL * dt;
        const frac = Math.min(1, uLen / maxDeltaU);
        const dirX = ux / uLen;
        const dirZ = uz / uLen;
        const dv = SLIDE_ACCEL * dt * frac;

        b.vel.x -= dirX * dv;
        b.vel.z -= dirZ * dv;

        const dOmega = (2.5 * dv) / BALL_RADIUS;
        b.omega.x += dirZ * dOmega;
        b.omega.z -= dirX * dOmega;
      } else {
        const speed = Math.hypot(b.vel.x, b.vel.z);
        const dv = ROLL_DECEL * dt;
        if (speed > dv) {
          const factor = (speed - dv) / speed;
          b.vel.x *= factor;
          b.vel.z *= factor;
        } else {
          b.vel.x = 0;
          b.vel.z = 0;
        }
        b.omega.x = b.vel.z / BALL_RADIUS;
        b.omega.z = -b.vel.x / BALL_RADIUS;
      }

      // 迅速自然衰减左右塞自旋，球停下来后立刻消散，绝不长时间原地转圈
      const speedNow = Math.hypot(b.vel.x, b.vel.z);
      const decayRate = speedNow < 0.8 ? 14.0 : 3.2;
      b.omega.y *= Math.exp(-decayRate * dt);
      const wyDrop = (speedNow < 0.8 ? 28.0 : 8.0) * dt;
      if (Math.abs(b.omega.y) > wyDrop) {
        b.omega.y -= Math.sign(b.omega.y) * wyDrop;
      } else {
        b.omega.y = 0;
      }

      this.integrateRotation(b, dt);
    }

    // 球-球碰撞
    const minDist = BALL_RADIUS * 2;
    const minDistSq = minDist * minDist;
    const count = this.balls.length;

    for (let i = 0; i < count; i++) {
      const a = this.balls[i];
      if (!a.active || a.falling) continue;

      for (let j = i + 1; j < count; j++) {
        const b = this.balls[j];
        if (!b.active || b.falling) continue;

        const dx = b.pos.x - a.pos.x;
        const dz = b.pos.z - a.pos.z;
        const distSq = dx * dx + dz * dz;

        if (distSq >= minDistSq || distSq < 1e-10) continue;

        const dist = Math.sqrt(distSq);
        const nx = dx / dist;
        const nz = dz / dist;

        const overlap = (minDist - dist) * 0.5;
        a.pos.x -= nx * overlap;
        a.pos.z -= nz * overlap;
        b.pos.x += nx * overlap;
        b.pos.z += nz * overlap;

        const rvx = a.vel.x - b.vel.x;
        const rvz = a.vel.z - b.vel.z;
        const velAlongNormal = rvx * nx + rvz * nz;

        if (velAlongNormal > 0) {
          const impulse = ((1 + BALL_RESTITUTION) * 0.5) * velAlongNormal;
          a.vel.x -= impulse * nx;
          a.vel.z -= impulse * nz;
          b.vel.x += impulse * nx;
          b.vel.z += impulse * nz;

          if (a.type === 'CUE' && this.onFirstHitCallback) {
            this.onFirstHitCallback(b.type);
          } else if (b.type === 'CUE' && this.onFirstHitCallback) {
            this.onFirstHitCallback(a.type);
          }
          this.triggerBallSound(velAlongNormal);
        }
      }
    }

    // 库边线段碰撞
    for (const b of this.balls) {
      if (!b.active || b.falling) continue;

      for (const w of this.walls) {
        const abx = w.x2 - w.x1;
        const abz = w.z2 - w.z1;
        const abLenSq = abx * abx + abz * abz;
        let t = ((b.pos.x - w.x1) * abx + (b.pos.z - w.z1) * abz) / abLenSq;
        t = Math.max(0, Math.min(1, t));

        const cx = w.x1 + t * abx;
        const cz = w.z1 + t * abz;
        const dx = b.pos.x - cx;
        const dz = b.pos.z - cz;
        const distSq = dx * dx + dz * dz;

        if (distSq < BALL_RADIUS * BALL_RADIUS && distSq > 1e-10) {
          const dist = Math.sqrt(distSq);
          const nx = dx / dist;
          const nz = dz / dist;

          const pen = BALL_RADIUS - dist;
          b.pos.x += nx * pen;
          b.pos.z += nz * pen;

          const vn = b.vel.x * nx + b.vel.z * nz;
          if (vn < 0) {
            const bounce = -(1 + WALL_RESTITUTION) * vn;
            b.vel.x += nx * bounce;
            b.vel.z += nz * bounce;

            const tx = -nz;
            const tz = nx;
            const spinThrow = b.omega.y * BALL_RADIUS * 0.25;
            b.vel.x += tx * spinThrow;
            b.vel.z += tz * spinThrow;
            b.omega.y *= 0.6;

            this.triggerCushionSound(-vn);
          }
        }
      }
    }
  }

  private integrateRotation(b: SimBall, dt: number) {
    const wLen = b.omega.length();
    if (wLen > 1e-5) {
      this.tmpAxis.copy(b.omega).divideScalar(wLen);
      this.tmpQuat.setFromAxisAngle(this.tmpAxis, wLen * dt);
      b.quat.premultiply(this.tmpQuat).normalize();
    }
  }

  private triggerBallSound(speed: number) {
    const now = performance.now();
    if (now - this.lastSoundTime < 18) return;
    sound.playBallHit(speed);
    this.lastSoundTime = now;
  }

  private triggerCushionSound(speed: number) {
    const now = performance.now();
    if (now - this.lastSoundTime < 22) return;
    sound.playCushionHit(speed);
    this.lastSoundTime = now;
  }
}