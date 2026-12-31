import assert from "node:assert/strict";
import { test } from "node:test";
import { applyAction, type ActionWorld } from "../netlify/server/actions.js";
import { hitObstacle } from "../netlify/server/accidents.js";
import { restoreProfile } from "../netlify/server/profile.js";
import { freshTown, Town, type TownState } from "../netlify/server/town.js";
import { route, Worker, WORKERS } from "../netlify/server/workers.js";
import { BUILDINGS, LAMPS, LOTS, ROADS, TREES } from "../netlify/server/world-data.js";

const player = () => restoreProfile("Test", undefined);
const world = (town: Town, at: Partial<ActionWorld> = {}): ActionWorld => ({
  x: 1050, y: 1200, carX: 0, carY: 0, inCar: false, town, place() {}, announce() {}, startMorning() {}, ...at,
});
const townWith = (change: (s: TownState) => void, random = Math.random) => {
  const state = freshTown();
  change(state);
  return new Town(state, undefined, random);
};

/** Runs the crews and staff for some minutes of real time. */
function run(town: Town, minutes: number, onTick: (workers: Worker[]) => void = () => {}) {
  const workers = WORKERS.map((def) => new Worker(def));
  for (let i = 0, now = 1e6; i < minutes * 600; i++, now += 100) {
    town.tick(0.08);
    const staff = workers.filter((w) => w.isEmployed(town));
    for (const w of staff) {
      w.step(0.1, now, {
        town, obstacles: [], traffic: [],
        isClaimed: (s, by) => staff.some((o) => o !== by && o.site?.kind === s.kind && o.site.id === s.id),
      });
    }
    onTick(staff);
  }
  return workers;
}

test("nothing on the map overlaps", () => {
  const plots = [...BUILDINGS, ...LOTS];
  const overlap = (a: { x: number; y: number; w: number; h: number }, b: typeof a, gap: number) =>
    a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;
  for (const [i, a] of plots.entries()) {
    for (const b of plots.slice(i + 1)) assert.ok(!overlap(a, b, 20), `${a.id} overlaps ${b.id}`);
    for (const r of ROADS) assert.ok(!overlap(a, r, 14), `${a.id} is on ${r.name}`);
    if (a.type === "park") continue; // Trees grow in the park
    for (const t of [...TREES, ...LAMPS]) assert.ok(!overlap(a, { x: t.x, y: t.y, w: 0, h: 0 }, 8), `${t.id} is in ${a.id}`);
  }
  for (const l of LAMPS) assert.ok(!ROADS.some((r) => overlap(r, { x: l.x, y: l.y, w: 0, h: 0 }, 5)), `${l.id} is on a road`);
});

test("crews repair the town and start building on their own", () => {
  const town = new Town();
  assert.ok(town.repairs.length >= 4);
  run(town, 7);
  assert.ok(town.state.buildings.cinema.c > 85);
  assert.ok(!town.state.potholes.some((p) => p.id === "hole_1"));
  assert.ok(town.state.projects.pie_shop.work > 30);
});

test("workers travel without jumping and are home at night", () => {
  const last = new Map<string, [number, number]>();
  const town = townWith((s) => { s.minutes = 17 * 60; });
  const workers = run(town, 6, (staff) => {
    for (const w of staff) {
      const before = last.get(w.id);
      // Getting in or out of the truck is the largest step.
      if (before) assert.ok(Math.hypot(w.x - before[0], w.y - before[1]) < 45, `${w.name} jumped`);
      last.set(w.id, [w.x, w.y]);
    }
  });
  for (const w of workers.filter((o) => o.isCrew)) assert.equal(w.status(town), "Off duty until 7 AM");
});

test("a truck pulls around a car parked in its lane", () => {
  const walt = new Worker(WORKERS[0]);
  const town = townWith((s) => { s.potholes = [{ id: "far", x: 2300, y: 1791, c: 40 }]; });
  const obstacles = [{ x: 1700, y: 1779, parked: true }];
  let closest = Infinity;
  for (let i = 0, now = 1e6; i < 1200 && !walt.working; i++, now += 50) {
    walt.step(0.05, now, { town, obstacles, traffic: [], isClaimed: (s) => s.kind !== "pothole" });
    closest = Math.min(closest, Math.hypot(walt.x - 1700, walt.y - 1779));
  }
  assert.ok(walt.working, "never got there");
  assert.ok(closest > 40, `drove through it: ${closest}`);
});

test("routes stay on the streets and keep right", () => {
  const path = route({ x: 1275, y: 1816 }, { x: 1965, y: 378 }, true);
  for (const p of path) assert.ok(ROADS.some((r) => p.x >= r.x - 8 && p.x <= r.x + r.w + 8 && p.y >= r.y - 8 && p.y <= r.y + r.h + 8));
  assert.ok(path[1].x > 1580, "northbound keeps east of the center line");
});

test("a neglected town wears down but never falls to nothing", () => {
  const town = townWith((s) => { s.fund = 0; });
  for (let i = 0; i < 24 * 30; i++) town.tick(60);
  assert.ok(Object.values(town.state.buildings).every((b) => b.c >= 5 && b.c < 90));
  assert.ok(town.state.potholes.length > 2 && town.state.potholes.length <= 7);
});

test("absence is caught up, but only so far", () => {
  const town = new Town();
  town.catchUp(4 * 3600_000);
  assert.equal(town.state.day, 3);
  town.catchUp(365 * 86400_000);
  assert.equal(town.state.day, 7);
  const same = new Town();
  same.catchUp(60_000);
  assert.equal(same.state.day, 1);
});

test("sleeping brings the next morning, but can't race through the seasons", () => {
  const town = new Town();
  town.nextMorning(1_000_000);
  assert.deepEqual([town.state.day, town.state.minutes], [2, 450]);
  town.nextMorning(1_010_000);
  assert.equal(town.state.day, 2);
  town.nextMorning(1_070_000);
  assert.equal(town.state.day, 3);
});

test("the seasons turn every four days", () => {
  const seasons = [1, 5, 9, 13, 17].map((day) => townWith((s) => { s.day = day; }));
  assert.deepEqual(seasons.map((t) => t.season), ["spring", "summer", "autumn", "winter", "spring"]);
  assert.equal(seasons[4].year, 1956);
});

test("the whole plan gets built in the end, then the crew repaints", () => {
  const town = new Town();
  for (let i = 0; i < 200 && LOTS.some((l) => !town.isBuilt(l.id)); i++) town.catchUp(2 * 3600_000);
  assert.ok(LOTS.every((l) => town.isBuilt(l.id)));
  assert.match(town.projects[0].id, /^paint:/);
  for (let i = 0; i < 30; i++) town.catchUp(2 * 3600_000);
  assert.ok(Object.values(town.state.buildings).some((b) => b.paint > 0));
});

test("a player fills a pothole: it costs energy and pays from the town fund", () => {
  const town = new Town();
  const p = player();
  const fund = town.state.fund;
  assert.equal(applyAction(p, { action: "help_repair", kind: "pothole", id: "hole_1" }, world(town)), null);
  assert.match(applyAction(p, { action: "help_repair", kind: "pothole", id: "hole_1" }, world(town))!, /Job done/);
  assert.equal(p.energy, 92);
  assert.equal(p.cash, 87.5);
  assert.equal(p.civic, 2);
  assert.ok(town.state.fund < fund - 2.4);
});

test("helping needs to be close, on foot, awake and real", () => {
  const town = new Town();
  const p = player();
  const help = (w: Partial<ActionWorld>, msg = {}) => applyAction(p, { action: "help_repair", kind: "pothole", id: "hole_1", ...msg }, world(town, w));
  assert.match(help({ x: 2000 })!, /closer/);
  assert.match(help({ inCar: true })!, /out of the car/);
  assert.match(help({}, { kind: "building", id: "__proto__" })!, /just finished/);
  assert.match(help({}, { kind: "nonsense" })!, /just finished/);
  p.energy = 3;
  assert.match(help({})!, /Too tired/);
  assert.equal(p.cash, 85);
});

test("an empty fund stops wages and projects, not repairs", () => {
  const town = townWith((s) => { s.fund = 0; });
  const p = player();
  applyAction(p, { action: "help_repair", kind: "pothole", id: "hole_1" }, world(town));
  assert.equal(p.cash, 85);
  assert.ok(town.site("pothole", "hole_1")!.c > 55);
  const lot = LOTS[0];
  assert.match(applyAction(p, { action: "help_repair", kind: "project", id: lot.id }, world(town, lot.door))!, /No money/);
});

test("a gift moves a project to the front and survives the giver's death", () => {
  const town = new Town();
  const p = player();
  applyAction(p, { action: "donate", project_id: "clinic", amount: 20 }, world(town));
  assert.equal(town.projects[0].id, "clinic");
  assert.equal(p.cash, 65);
  assert.equal(p.checkpoint!.cash, 65);
  assert.equal(applyAction(p, { action: "donate", project_id: "clinic", amount: -500 }, world(town)), null);
  assert.equal(applyAction(p, { action: "donate", project_id: "clinic", amount: 1e9 }, world(town)), null);
  assert.equal(p.cash, 65);
});

test("breaking things and repairing them never earns money", () => {
  for (const [kind, id] of [["building", "bank"], ["lamp", LAMPS[0].id], ["tree", TREES[0].id]] as const) {
    for (let damage = 1; damage <= 100; damage += 3) {
      const town = townWith((s) => { s.buildings.bank.c = 100; });
      const { claim } = town.hit(kind, id, damage)!;
      let rounds = 0;
      while (town.work(kind, id, 25) > 0) rounds++;
      assert.ok(claim >= rounds * 1.25, `${kind} at ${damage}: ${claim} for ${rounds} rounds`);
    }
  }
});

test("hitting town property is billed; hitting a fallen lamp is not", () => {
  const town = new Town();
  const p = player();
  const report = hitObstacle(p, 300, town.hit("lamp", LAMPS[0].id, 40))!;
  assert.equal(report.fault, "you");
  assert.equal(report.claim, 8);
  assert.equal(p.bills_due.claims, 8);
  assert.equal(town.state.lamps[LAMPS[0].id].down, true);
  assert.equal(town.hit("lamp", LAMPS[0].id, 40), null);
});

test("a fallen tree is replanted as a sapling and grows back", () => {
  const town = townWith((s) => { s.trees.tree_0 = { c: 0, g: 1, down: true }; });
  while (town.work("tree", "tree_0", 25) > 0);
  assert.equal(town.state.trees.tree_0.down, undefined);
  assert.equal(town.state.trees.tree_0.g, 0.35);
  for (let i = 0; i < 48; i++) town.tick(60);
  assert.ok(town.state.trees.tree_0.g > 0.5);
});

test("wages follow the condition of the building", () => {
  const pay = (c: number) => {
    const p = player();
    applyAction(p, { action: "complete_job", job_id: "diner_cook", score: 0 }, world(townWith((s) => { s.buildings.diner.c = c; })));
    return p.cash - 85;
  };
  assert.ok(Math.abs(pay(100) - 19.8) < 0.001);
  assert.ok(pay(10) < 15.2);
});

test("new places only open once they are built", () => {
  const p = player();
  p.energy = 50;
  const town = new Town();
  assert.equal(applyAction(p, { action: "eat_pie" }, world(town)), null);
  town.state.projects.pie_shop = { paid: 0, work: 100 };
  assert.match(applyAction(p, { action: "eat_pie" }, world(town))!, /up to 70/);
});

test("an older or partial save is completed", () => {
  const town = new Town({ day: 9, buildings: { diner: { c: 40, paint: 0 } } });
  assert.equal(town.season, "autumn");
  assert.equal(town.state.buildings.diner.c, 40);
  assert.equal(town.state.buildings.bank.c, 92);
  assert.ok(town.view().repairs.some((r) => r.id === "diner"));
});
