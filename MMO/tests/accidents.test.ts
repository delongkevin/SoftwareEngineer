import assert from "node:assert/strict";
import { test } from "node:test";
import {
  carDamage, damageFrom, hitCar, hitObstacle, hitPedestrian, judge, repairCost, struckOnFoot, type Mover,
} from "../netlify/server/accidents.js";
import { applyAction, type ActionWorld, type Placement } from "../netlify/server/actions.js";
import { SimulatedCitizen } from "../netlify/server/citizens.js";
import {
  defaultProfile, forClient, restoreProfile, revertToCheckpoint, type Profile,
} from "../netlify/server/profile.js";
import { Town } from "../netlify/server/town.js";
import { CARS, GARAGE_LOT, HOME_SPAWN } from "../netlify/server/world-data.js";

// Main Street runs y 1060 to 1190: eastbound keeps south (y 1154), westbound north (y 1096).
const EAST = 0;
const WEST = Math.PI;
const car = (x: number, y: number, angle: number, speed: number): Mover => ({ x, y, angle, speed });
const player = (name = "Test") => restoreProfile(name, undefined);
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 0.011, `${a} is not ${b}`);

function world(at: Partial<ActionWorld> = {}) {
  const placed: Partial<Placement>[] = [];
  return {
    placed, x: 800, y: 405, carX: GARAGE_LOT.x, carY: GARAGE_LOT.y,
    place: (spot: Partial<Placement>) => void placed.push(spot),
    inCar: false, town: new Town(), announce() {}, startMorning() {}, ...at,
  };
}

test("rear-ending the car ahead is the rear driver's fault", () => {
  assert.equal(judge(car(700, 1154, EAST, 300), car(745, 1154, EAST, 150)).fault, "a");
  assert.equal(judge(car(745, 1154, EAST, 80), car(700, 1154, EAST, 200)).fault, "b");
});

test("hitting a stopped car is the moving driver's fault", () => {
  assert.equal(judge(car(700, 1154, EAST, 200), car(745, 1154, EAST, 0)).fault, "a");
  assert.equal(judge(car(745, 1096, EAST, 0), car(700, 1096, EAST, 200)).fault, "b");
});

test("head-on, whoever is in the wrong lane is at fault, even when slower", () => {
  const verdict = judge(car(700, 1096, EAST, 100), car(745, 1096, WEST, 220));
  assert.equal(verdict.fault, "a");
  assert.match(verdict.reason, /wrong side/);
  near(verdict.impact, 320);
  assert.equal(judge(car(700, 1154, EAST, 300), car(745, 1154, WEST, 100)).fault, "b");
});

test("pulling out from off the road is at fault", () => {
  assert.equal(judge(car(900, 1190, -Math.PI / 2, 100), car(880, 1154, EAST, 220)).fault, "a");
});

test("reports read correctly for both drivers", () => {
  const [a, b] = [player("A"), player("B")];
  const result = hitCar(
    { name: "A", mover: car(700, 1096, EAST, 100), profile: a },
    { name: "B", mover: car(745, 1096, WEST, 100), profile: b },
  )!;
  assert.equal(result.a.reason, "You were on the wrong side of the road.");
  assert.equal(result.b!.reason, "A was on the wrong side of the road.");
});

test("reversing into someone is the reversing driver's fault", () => {
  assert.equal(judge(car(745, 1154, EAST, -120), car(700, 1154, EAST, 0)).fault, "a");
});

test("the at-fault player is billed and the other player is paid the same amount", () => {
  const a = player("A");
  const b = player("B");
  const result = hitCar(
    { name: "A", mover: car(700, 1154, EAST, 300), profile: a },
    { name: "B", mover: car(745, 1154, EAST, 0), profile: b },
  )!;
  assert.equal(result.a.fault, "you");
  assert.equal(result.b!.fault, "them");
  assert.ok(result.b!.payout > 0);
  near(a.bills_due.claims, result.b!.payout);
  near(b.cash, 85 + result.b!.payout);
  assert.equal(a.cash, 85, "a claim is owed, not taken straight from cash");
  assert.equal(carDamage(a), damageFrom(300));
});

test("being hit never pays more than the repairs cost", () => {
  const p = player();
  for (let i = 0; i < 20; i++) {
    p.health = 100;
    hitCar({ name: "Test", mover: car(745, 1154, EAST, 0), profile: p }, { name: "Walt", mover: car(700, 1154, EAST, 225) });
  }
  assert.equal(carDamage(p), 100);
  near(p.cash - 85, repairCost(p));
});

test("gentle bumps cost nothing", () => {
  const p = player();
  assert.equal(hitObstacle(p, 40), null);
  assert.equal(carDamage(p), 0);
  assert.equal(p.health, 100);
});

test("another player can hurt but not kill you", () => {
  const victim = player("Victim");
  victim.health = 15;
  hitCar(
    { name: "A", mover: car(700, 1154, EAST, 500), profile: player("A") },
    { name: "Victim", mover: car(745, 1154, EAST, 0), profile: victim },
  );
  assert.equal(victim.health, 10);
});

test("pedestrian accidents: the driver pays", () => {
  const p = player();
  assert.ok(hitPedestrian(p, "Doris K.", 200).claim > 0);
  assert.ok(p.bills_due.claims > 0);
  const walker = player();
  const report = struckOnFoot(walker, "Frank H.", 200);
  assert.equal(report.fault, "them");
  assert.equal(walker.health, 100 - report.injury);
});

test("dying rewinds everything to the last save and wakes you at home", () => {
  const p = player();
  p.cash = 200;
  applyAction(p, { action: "save_game" }, world());
  p.cash = 3;
  p.day = 9;
  p.furniture.push("bw_tv");
  p.bills_due.claims = 77;
  p.car_damage.coupe_52 = 100;
  p.health = 5;
  hitObstacle(p, 400);
  assert.equal(p.health, 0);
  revertToCheckpoint(p);
  assert.deepEqual(
    [p.cash, p.day, p.furniture, p.bills_due.claims, carDamage(p), p.health, p.x, p.in_car],
    [200, 1, [], 0, 0, 100, HOME_SPAWN.x, false],
  );
  // The save point survives, so a second death works too.
  p.furniture.push("bw_tv");
  revertToCheckpoint(p);
  assert.deepEqual(p.furniture, []);
});

test("sleeping saves and heals; saving away from home is refused", () => {
  const p = player();
  p.health = 20;
  applyAction(p, { action: "sleep_next_day" }, world());
  assert.equal(p.health, 100);
  assert.equal(p.checkpoint!.day, 2);
  p.cash = 999;
  assert.match(applyAction(p, { action: "save_game" }, world({ x: 2380, y: 1030 }))!, /only save at home/);
  assert.notEqual(p.checkpoint!.cash, 999);
});

test("saves from before this feature load, keep their progress and get a save point", () => {
  const { health, car_damage, accidents, checkpoint, ...old } = defaultProfile("Old");
  const { claims, ...bills } = old.bills_due;
  const p = restoreProfile("Old", { ...old, cash: 512, day: 14, bills_due: bills } as Partial<Profile>);
  assert.equal(p.health, 100);
  assert.equal(p.bills_due.claims, 0);
  revertToCheckpoint(p);
  assert.deepEqual([p.cash, p.day], [512, 14]);
  assert.ok(!("checkpoint" in forClient(p)));
});

test("repairs need the car at the garage and scale with cash", () => {
  const p = player();
  p.car_damage.coupe_52 = 100;
  assert.match(applyAction(p, { action: "repair_car" }, world({ carX: 500, carY: 500 }))!, /Bring the car/);
  p.cash = 17.5;
  applyAction(p, { action: "repair_car" }, world());
  assert.deepEqual([p.cash, carDamage(p)], [0, 50]);
  p.cash = 50;
  applyAction(p, { action: "repair_car" }, world());
  assert.deepEqual([p.cash, carDamage(p)], [32.5, 0]);
});

test("a wreck is towed, on credit when broke; a running car is not", () => {
  const p = player();
  const far = world({ carX: 500, carY: 500 });
  assert.match(applyAction(p, { action: "tow_car" }, far)!, /still runs/);
  p.car_damage.coupe_52 = 100;
  p.cash = 0;
  applyAction(p, { action: "tow_car" }, far);
  assert.equal(far.placed[0].car_x, GARAGE_LOT.x);
  assert.deepEqual([p.cash, p.bills_due.claims], [0, 6]);
});

test("claims can be settled alone or with the household bills", () => {
  const p = player();
  p.bills_due.claims = 20;
  applyAction(p, { action: "pay_claims" }, world());
  assert.deepEqual([p.cash, p.bills_due.claims, p.bills_due.mortgage], [65, 0, 12]);
  p.bills_due.claims = 10;
  applyAction(p, { action: "pay_bills" }, world());
  assert.equal(p.cash, 33);
});

test("damage belongs to a car, not the driver", () => {
  const p = player();
  p.cash = 500;
  p.car_damage.coupe_52 = 80;
  applyAction(p, { action: "buy_car", car_id: "sedan_55" }, world());
  assert.equal(carDamage(p), 0);
  applyAction(p, { action: "buy_car", car_id: "coupe_52" }, world());
  assert.equal(carDamage(p), 80);
  assert.ok(Object.values(CARS).every((c) => c.repair_rate > 0));
});

test("a townsperson brakes for a stopped car, then turns around", () => {
  let driver: SimulatedCitizen;
  do driver = new SimulatedCitizen("bot"); while (!driver.inCar || !driver.horizontal);
  const { road } = driver;
  driver.x = road.x + road.w / 2;
  const start = driver.angle;
  const dir = Math.round(Math.cos(start));
  const parked = { x: driver.x + dir * 300, y: driver.y, parked: true };
  let closest = Infinity;
  let turned = false;
  for (let t = 0; t < 12_000; t += 50) {
    driver.step(0.05, t, [parked]);
    if (driver.angle !== start) { turned = true; break; }
    closest = Math.min(closest, Math.abs(parked.x - driver.x));
  }
  assert.ok(closest > 48, `stopped ${closest}px away`);
  assert.ok(turned);
});
