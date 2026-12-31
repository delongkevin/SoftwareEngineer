import { CAR_PAINTS } from "./catalog.js";
import { CARS, ROADS } from "./world-data.js";

type Street = { x: number; y: number; w: number; h: number };

/** What every client receives for each visible player or simulated citizen. */
export interface Entity {
  id: string;
  n: string;
  x: number;
  y: number;
  a: number;
  c: string;
  drv: 0 | 1;
  cx: number;
  cy: number;
  ca: number;
  cc: string;
  /** Car body, when it isn't a plain hardtop. */
  ck?: string;
  /** Looks, packed by packLook. Townspeople get theirs from their id. */
  lk?: string;
  bot: 0 | 1;
  say: string;
  /** Signed speed along the heading. */
  v: number;
  /** Car damage, 0 to 100. */
  dmg: number;
  /** 1 while a townsperson lies knocked down. */
  down?: 1;
  /** Townspeople with a job. */
  job?: "crew" | "staff";
  /** 1 for crews, whose truck stands at cx, cy when they're on foot. */
  veh?: 1;
  /** What a worker is working on. */
  act?: string;
  /** 1 while indoors: only the truck shows. */
  hid?: 1;
}

/** Something a townsperson brakes for. */
export interface Obstacle {
  x: number;
  y: number;
  /** An empty parked car, which even a distracted driver avoids. */
  parked?: boolean;
}

const BRAKING = 320;
const ACCELERATION = 130;
const LANE_CHANGE_SPEED = 110;
const PATIENCE_MS = 2500;
/** Drivers slow down to pass a crew at work. */
const WORK_ZONE = 170;
const WORK_ZONE_SPEED = 75;

const FIRST_NAMES = [
  "Frank", "Shirley", "Milton", "Lois", "Ernie", "Dolores", "Stanley", "June",
  "Clyde", "Marge", "Leonard", "Phyllis", "Roy", "Gladys", "Howard", "Irene",
];
const LAST_INITIALS = ["K", "H", "M", "C", "B", "O", "R"];
const CHATTER = [
  "Nice car!", "Heading to Starlight Diner!", "My shift starts soon!",
  "Gas is only 29 cents!", "Love this town!", "Lovely day for a drive!", "Have you seen what they're building?",
];
const COLORS = ["#4e89ae", "#ed6663", "#ffa372", "#68b0ab", "#9d65c9", "#d4a373"];

export const pick = <T>(items: readonly T[]): T => items[Math.floor(Math.random() * items.length)];
export const uniform = (min: number, max: number) => min + Math.random() * (max - min);
export const round1 = (n: number) => Math.round(n * 10) / 10;
export const round2 = (n: number) => Math.round(n * 100) / 100;

/** A server-driven townsperson who walks or drives back and forth along one road. */
export class SimulatedCitizen {
  readonly name = `${pick(FIRST_NAMES)} ${pick(LAST_INITIALS)}.`;
  readonly inCar = Math.random() < 0.65;
  readonly car = pick(Object.values(CARS));
  readonly carColor = Math.random() < 0.5 ? this.car.color : pick(CAR_PAINTS).color;
  readonly avatarColor = pick(COLORS);
  readonly road: Street;
  readonly horizontal: boolean;
  readonly speed = this.inCar ? uniform(135, 225) : uniform(48, 78);
  x = 0;
  y = 0;
  angle = 0;
  /** Current speed; drivers slow down for whatever is ahead. */
  v = this.speed;
  damage = 0;
  private lane = 0;
  private stoppedUntil = 0;
  private repairedAt = 0;
  private distractedUntil = 0;
  private waitingSince = 0;
  private dir = 1;
  private say = "";
  private sayUntil = 0;

  constructor(readonly id: string, roads: readonly Street[] = ROADS) {
    const road = (this.road = pick(roads));
    this.horizontal = road.w > road.h;
    if (this.horizontal) this.x = uniform(road.x + 40, road.x + road.w - 40);
    else this.y = uniform(road.y + 40, road.y + road.h - 40);
    this.head(pick([-1, 1]));
    if (this.horizontal) this.y = this.lane;
    else this.x = this.lane;
  }

  /** Across the road: drivers keep right, walkers use the sidewalk. */
  private laneFor(dir: number) {
    const { road } = this;
    const start = this.horizontal ? road.y : road.x;
    const width = this.horizontal ? road.h : road.w;
    const farSide = this.horizontal === dir > 0;
    if (!this.inCar) return farSide ? start + width + 7 : start - 7;
    return start + width * (farSide ? 0.72 : 0.28);
  }

  /** Faces a direction and picks the matching lane. */
  private head(dir: number) {
    this.dir = dir;
    this.lane = this.laneFor(dir);
    if (this.horizontal) {
      this.angle = dir > 0 ? 0 : Math.PI;
    } else {
      this.angle = (dir * Math.PI) / 2;
    }
  }

  isDown(now: number) {
    return !this.inCar && now < this.stoppedUntil;
  }

  /** Stops after a collision. A driver's dents stay visible for a while. */
  crash(now: number, damage: number) {
    this.v = 0;
    this.stoppedUntil = now + (this.inCar ? 3500 : 5000);
    this.damage = Math.min(100, this.damage + damage);
    this.repairedAt = now + 45_000;
    this.say = this.inCar ? "" : "Watch where you're going!";
    this.sayUntil = now + 5000;
  }

  /** Whether anything is within a box reaching `ahead` along the travel direction. */
  private blocked(obstacles: readonly Obstacle[], behind: number, ahead: number, across: number) {
    return obstacles.some((o) => {
      const along = (this.horizontal ? o.x - this.x : o.y - this.y) * this.dir;
      const side = this.horizontal ? o.y : o.x;
      return along > behind && along < ahead && Math.abs(side - across) < 30;
    });
  }

  /** Drivers brake for what they see. One in ten is fiddling with the radio. */
  private drive(dt: number, now: number, obstacles: readonly Obstacle[], others: readonly SimulatedCitizen[], workZones: readonly { x: number; y: number }[]) {
    if (now > this.repairedAt) this.damage = 0;
    if (now < this.stoppedUntil) return;
    if (this.v > 100 && Math.random() < 0.035 * dt) this.distractedUntil = now + 3000;
    const reach = 64 + this.v * 0.15 + this.v ** 2 / (2 * BRAKING);
    const across = this.horizontal ? this.y : this.x;
    const traffic = others.filter((o) => {
      if (o === this || !o.inCar) return false;
      // Follow the car ahead; north-south traffic gives way at junctions.
      return o.road === this.road ? o.dir === this.dir : !this.horizontal && o.horizontal;
    });
    const mustStop =
      this.blocked(now < this.distractedUntil ? obstacles.filter((o) => o.parked) : obstacles, 0, reach, across) ||
      this.blocked(traffic, 0, reach, across);
    if (!mustStop) {
      this.waitingSince = 0;
      const slow = workZones.some((z) => Math.hypot(z.x - this.x, z.y - this.y) < WORK_ZONE);
      const top = slow ? WORK_ZONE_SPEED : this.speed;
      this.v = this.v > top ? Math.max(top, this.v - BRAKING * 0.6 * dt) : Math.min(top, this.v + ACCELERATION * dt);
      return;
    }
    this.v = Math.max(0, this.v - BRAKING * dt);
    if (this.v > 0) return;
    this.waitingSince ||= now;
    // Turn around rather than queue forever behind a parked car.
    const everyone = [...obstacles, ...others.filter((o) => o !== this)];
    if (now - this.waitingSince > PATIENCE_MS && !this.blocked(everyone, -160, 160, this.laneFor(-this.dir))) {
      this.waitingSince = 0;
      this.head(-this.dir);
    }
  }

  step(
    dt: number, now: number, obstacles: readonly Obstacle[] = [], others: readonly SimulatedCitizen[] = [],
    workZones: readonly { x: number; y: number }[] = [],
  ) {
    const { road } = this;
    if (this.inCar) this.drive(dt, now, obstacles, others, workZones);
    else this.v = now < this.stoppedUntil ? 0 : this.speed;
    const drift = LANE_CHANGE_SPEED * dt;
    const steer = (at: number) => at + Math.max(-drift, Math.min(drift, this.lane - at));
    if (this.v > 0) {
      if (this.horizontal) this.y = steer(this.y);
      else this.x = steer(this.x);
    }
    const travel = this.dir * this.v * dt;
    if (this.horizontal) {
      this.x += travel;
      if (this.x < road.x + 30) this.head(1);
      else if (this.x > road.x + road.w - 30) this.head(-1);
    } else {
      this.y += travel;
      if (this.y < road.y + 30) this.head(1);
      else if (this.y > road.y + road.h - 30) this.head(-1);
    }
    if (now > this.sayUntil && Math.random() < 0.0008) {
      this.say = pick(CHATTER);
      this.sayUntil = now + 4000;
    }
  }

  entity(now: number): Entity {
    const x = round1(this.x);
    const y = round1(this.y);
    const a = round2(this.angle);
    return {
      id: this.id, n: this.name, x, y, a, c: this.avatarColor,
      drv: this.inCar ? 1 : 0, cx: x, cy: y, ca: a, cc: this.carColor, ck: this.car.body,
      bot: 1, say: now < this.sayUntil ? this.say : "",
      v: Math.round(this.v), dmg: this.damage, ...(this.isDown(now) && { down: 1 as const }),
    };
  }
}
