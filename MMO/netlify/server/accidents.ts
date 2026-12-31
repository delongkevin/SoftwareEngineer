import { round2 } from "./citizens.js";
import { charge, cheer, earn } from "./ledger.js";
import type { Profile } from "./profile.js";
import { CARS } from "./world-data.js";
import { ALL_ROADS } from "./worlds.js";

/** A road user at the moment of impact. Speed is signed: negative in reverse. */
export interface Mover {
  x: number;
  y: number;
  angle: number;
  speed: number;
}

export interface Report {
  /** From the reader's side: who has to pay. */
  fault: "you" | "them" | "none";
  other: string;
  reason: string;
  damage: number;
  injury: number;
  /** Added to the reader's bills. */
  claim: number;
  /** Paid to the reader straight away. */
  payout: number;
}

/** Bumps slower than this do no harm. The client uses the same limit. */
export const MIN_IMPACT = 60;
export const WRECKED = 100;
export const TOW_FEE = 6;

const STOPPED = 15;
const BOT_REPAIR_RATE = 0.4;
const MIN_CLAIM = 3;

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

export const damageFrom = (impact: number) =>
  impact < MIN_IMPACT ? 0 : Math.round(clamp((impact - MIN_IMPACT) / 5.5, 1, 100));

/** Drivers walk away from slow crashes. There are no seat belts in 1955. */
export const driverInjuryFrom = (impact: number) => Math.round(clamp((impact - 180) / 6, 0, 100));

export const pedestrianInjuryFrom = (speed: number) => Math.round(clamp(15 + Math.abs(speed) * 0.2, 0, 100));

/** Whether someone is driving along a road in its right-hand lane. */
export function inLane({ x, y, angle, speed }: Mover): boolean {
  const heading = speed < 0 ? angle + Math.PI : angle;
  return ALL_ROADS.some((r) => {
    if (x < r.x || x > r.x + r.w || y < r.y || y > r.y + r.h) return false;
    const eastWest = r.w > r.h;
    const along = eastWest ? Math.cos(heading) : Math.sin(heading);
    if (Math.abs(along) < 0.8) return false;
    const across = eastWest ? (y - r.y) / r.h : (x - r.x) / r.w;
    // Right-hand traffic: eastbound keeps south, southbound keeps west.
    return eastWest === along > 0 ? across > 0.45 : across < 0.55;
  });
}

/** Decides who caused a collision between two cars, and how hard they hit. */
export function judge(a: Mover, b: Mover): { fault: "a" | "b"; reason: string; impact: number } {
  const dist = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const nx = (b.x - a.x) / dist;
  const ny = (b.y - a.y) / dist;
  const velocity = (m: Mover) => ({ x: Math.cos(m.angle) * m.speed, y: Math.sin(m.angle) * m.speed });
  const va = velocity(a);
  const vb = velocity(b);
  const aToward = va.x * nx + va.y * ny;
  const bToward = -(vb.x * nx + vb.y * ny);
  const impact = Math.max(0, aToward + bToward);
  const faster = aToward >= bToward ? "a" : "b";

  const aStopped = Math.abs(a.speed) < STOPPED;
  const bStopped = Math.abs(b.speed) < STOPPED;
  if (aStopped !== bStopped) return { fault: aStopped ? "b" : "a", reason: "hit a stopped car", impact };

  const sameWay = (va.x * vb.x + va.y * vb.y) / (Math.hypot(va.x, va.y) * Math.hypot(vb.x, vb.y) || 1);
  if (sameWay > 0.7) return { fault: faster, reason: "ran into the car ahead", impact };

  const aLawful = inLane(a);
  if (aLawful !== inLane(b)) {
    const reason = sameWay < -0.7 ? "was on the wrong side of the road" : "pulled out into traffic";
    return { fault: aLawful ? "b" : "a", reason, impact };
  }
  return { fault: faster, reason: "failed to yield", impact };
}

export const carDamage = (p: Profile) => p.car_damage[p.car_id] ?? 0;
const repairRate = (p: Profile) => (CARS[p.car_id] ?? CARS.coupe_52).repair_rate;
export const repairCost = (p: Profile) => round2(carDamage(p) * repairRate(p));

/** Returns the damage actually added: a wreck can't get worse. */
function dent(p: Profile, points: number): number {
  const before = carDamage(p);
  const after = Math.min(WRECKED, before + points);
  p.car_damage[p.car_id] = after;
  return after - before;
}

function hurt(p: Profile, points: number, floor: number): number {
  const before = p.health;
  p.health = Math.min(before, Math.max(floor, before - points));
  return before - p.health;
}

function log(p: Profile, report: Report): Report {
  p.accidents = [{ day: p.day, ...report }, ...p.accidents].slice(0, 6);
  cheer(p, -5);
  return report;
}

/** A driver who breaks town property owes the town for the repair. */
export function hitObstacle(p: Profile, impact: number, property?: { name: string; claim: number } | null): Report | null {
  if (impact < MIN_IMPACT) return null;
  if (property) charge(p, property.claim);
  return log(p, {
    fault: property ? "you" : "none", other: property ? "the town" : "",
    reason: property ? `You drove into ${property.name}.` : "You drove into something that doesn't move.",
    damage: dent(p, damageFrom(impact)), injury: hurt(p, driverInjuryFrom(impact), 0),
    claim: property?.claim ?? 0, payout: 0,
  });
}

/** A pothole taken at speed: a few points of damage, more the faster you go. */
export function hitPothole(p: Profile, speed: number): number {
  return dent(p, Math.round(clamp((Math.abs(speed) - 90) / 90, 1, 4)));
}

export interface Party {
  name: string;
  mover: Mover;
  /** Missing for simulated townspeople. */
  profile?: Profile;
}

/**
 * Settles a two-car collision. The driver at fault is billed for exactly what the
 * other car needs in repairs, and never more is paid out, so crashing earns nothing.
 */
export function hitCar(a: Party & { profile: Profile }, b: Party): { a: Report; b?: Report; impact: number } | null {
  const { fault, reason, impact } = judge(a.mover, b.mover);
  if (impact < MIN_IMPACT) return null;
  const points = damageFrom(impact);
  const injury = driverInjuryFrom(impact);
  // A player who gets hit by another player is hurt but never killed: dying
  // costs progress, and that shouldn't be in someone else's hands.
  const settle = (side: "a" | "b", p: Profile) => ({
    damage: dent(p, points),
    injury: hurt(p, injury, fault !== side && b.profile ? 10 : 0),
  });
  const sideA = settle("a", a.profile);
  const sideB = b.profile ? settle("b", b.profile) : { damage: points, injury: 0 };

  const report = (side: "a" | "b", p: Profile): Report => {
    const mine = side === "a" ? sideA : sideB;
    const theirs = side === "a" ? sideB : sideA;
    const them = side === "a" ? b : a;
    const theirRate = them.profile ? repairRate(them.profile) : BOT_REPAIR_RATE;
    if (fault === side) {
      const claim = Math.max(MIN_CLAIM, round2(theirs.damage * theirRate));
      charge(p, claim);
      return log(p, { fault: "you", other: them.name, reason: `You ${reason.replace(/^was /, "were ")}.`, ...mine, claim, payout: 0 });
    }
    const payout = round2(mine.damage * repairRate(p));
    if (payout > 0) earn(p, `Claim paid by ${them.name}`, payout);
    return log(p, { fault: "them", other: them.name, reason: `${them.name} ${reason}.`, ...mine, claim: 0, payout });
  };
  return { impact, a: report("a", a.profile), b: b.profile && report("b", b.profile) };
}

export function hitPedestrian(p: Profile, name: string, speed: number): Report {
  const claim = round2(12 + Math.abs(speed) * 0.06);
  charge(p, claim);
  return log(p, {
    fault: "you", other: name, reason: `You knocked down ${name} and owe the doctor's bill.`,
    damage: dent(p, Math.round(damageFrom(Math.abs(speed)) * 0.3)), injury: 0, claim, payout: 0,
  });
}

/** A townsperson's car hits the player on foot. The payout covers only the healing. */
export function struckOnFoot(p: Profile, name: string, speed: number): Report {
  const injury = hurt(p, pedestrianInjuryFrom(speed), 0);
  const payout = round2(injury * 0.1);
  if (payout > 0) earn(p, `Medical costs paid by ${name}`, payout);
  return log(p, {
    fault: "them", other: name, reason: `${name} hit you while you were on foot.`,
    damage: 0, injury, claim: 0, payout,
  });
}
