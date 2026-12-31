import assert from "node:assert/strict";
import { test } from "node:test";
import { ALL_ROUTES, applyAction, type ActionWorld } from "../netlify/server/actions.js";
import { GARMENTS } from "../netlify/server/catalog.js";
import { restoreProfile, revertToCheckpoint } from "../netlify/server/profile.js";
import { freshTown, Town } from "../netlify/server/town.js";
import { LOTS } from "../netlify/server/world-data.js";
import { ALL_BUILDINGS, AREAS, clampTo, worldAt, WORLDS } from "../netlify/server/worlds.js";

const player = (cash = 500) => ({ ...restoreProfile("Test", undefined), cash });
const townWith = (...built: string[]) => {
  const state = freshTown();
  for (const id of built) state.projects[id] = { paid: 0, work: 100 };
  return new Town(state);
};
function at(buildingId: string, town = townWith()) {
  const { door } = [...ALL_BUILDINGS, ...LOTS].find((b) => b.id === buildingId)!;
  const placed: { x?: number; y?: number }[] = [];
  const world: ActionWorld = {
    x: door.x, y: door.y, carX: door.x, carY: door.y, inCar: false, town, place: (spot) => void placed.push(spot), announce() {}, startMorning() {},
  };
  return { world, placed };
}

type Rect = { x: number; y: number; w: number; h: number };
const overlap = (a: Rect, b: Rect, gap: number) =>
  a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;
const dot = (p: { x: number; y: number }): Rect => ({ x: p.x, y: p.y, w: 0, h: 0 });

test("districts and worlds have nothing on top of anything else", () => {
  for (const area of AREAS) {
    for (const [i, a] of area.buildings.entries()) {
      for (const b of area.buildings.slice(i + 1)) assert.ok(!overlap(a, b, 20), `${a.id} overlaps ${b.id}`);
      for (const r of area.roads) assert.ok(!overlap(a, r, 14), `${a.id} is on ${r.name}`);
      for (const t of [...area.trees, ...area.lamps]) assert.ok(!overlap(a, dot(t), 8), `${t.id} is in ${a.id}`);
      for (const t of [...area.trees, ...area.lamps, ...area.barriers]) assert.ok(!overlap({ w: 0, h: 0, ...t }, dot(a.door), 12), `${t.id} blocks ${a.id}`);
    }
    for (const t of area.trees) assert.ok(!area.roads.some((r) => overlap(r, dot(t), 30)), `${t.id} is on a road`);
  }
});

test("everything lies inside a world, and worlds are out of sight of each other", () => {
  const all = () => true;
  for (const a of AREAS) {
    for (const { x, y } of [...a.trees, ...a.lamps, ...a.buildings.map((b) => b.door)]) {
      const world = worldAt(x);
      assert.deepEqual(clampTo(world, all, x, y), { x, y }, `${a.id}: ${x}, ${y} is outside ${world.id}`);
    }
  }
  const sorted = [...WORLDS].sort((a, b) => a.x - b.x);
  for (const [i, w] of sorted.slice(1).entries()) assert.ok(w.x - (sorted[i].x + (sorted[i].grows?.w ?? sorted[i].w)) > 2000);
});

test("references point at things that exist", () => {
  for (const [id, r] of Object.entries(ALL_ROUTES)) {
    assert.ok(ALL_BUILDINGS.some((b) => b.id === r.building && b.job_id === id), `${id} has no office`);
    assert.ok(r.stops.length >= r.count);
    const home = worldAt(ALL_BUILDINGS.find((b) => b.id === r.building)!.x);
    for (const s of r.stops) {
      assert.equal(worldAt(s.x), home, `${s.id} is in another world`);
      const barriers = AREAS.flatMap((a) => a.barriers);
      assert.ok(![...ALL_BUILDINGS, ...barriers].some((b) => !("type" in b && b.type === "park") && overlap(b, dot(s), 0)), `${s.id} can't be reached`);
    }
  }
  for (const g of GARMENTS) assert.equal(ALL_BUILDINGS.find((b) => b.id === g.shop)?.type, "clothing", g.id);
  for (const needs of [...AREAS.map((a) => a.needs), ...WORLDS.flatMap((w) => [w.needs, w.grows?.needs])]) {
    if (needs) assert.ok(LOTS.some((l) => l.id === needs), needs);
  }
});

test("Maplewood gets wider once the town builds the road", () => {
  const before = townWith(), after = townWith("lakeside_road");
  const far = (t: Town) => clampTo(WORLDS[0], (id) => t.isBuilt(id), 4000, 1100).x;
  assert.equal(far(before), 3160);
  assert.equal(far(after), 4000);
  assert.ok(!after.buildings.some((b) => b.id === "lakeside_road"), "a road is not a building");
});

test("the crew can finish a road without breaking the town", () => {
  const town = townWith();
  town.donate("lakeside_road", 50);
  town.state.fund = 600;
  for (let i = 0; i < 60; i++) town.work("project", "lakeside_road", 3);
  assert.ok(town.isBuilt("lakeside_road"));
  assert.equal(town.state.buildings.lakeside_road, undefined);
  for (let i = 0; i < 200; i++) town.tick(60);
  assert.ok(town.view().built.includes("lakeside_road"));
});

test("tickets need a station, money and a line that is open", () => {
  const p = player();
  const depot = at("bus_depot");
  assert.match(applyAction(p, { action: "travel", to: "sunset_beach" }, depot.world)!, /Welcome to Sunset Beach/);
  assert.equal(p.cash, 496);
  assert.equal(worldAt(depot.placed[0].x!).id, "sunset_beach");
  assert.equal(applyAction(p, { action: "travel", to: "silver_ridge" }, depot.world), null);
  assert.equal(depot.placed.length, 1);
  const rail = at("rail_station", townWith("rail_station"));
  assert.match(applyAction(p, { action: "travel", to: "silver_ridge" }, rail.world)!, /Silver Ridge/);
  const diner = at("diner");
  applyAction(p, { action: "travel", to: "sunset_beach" }, diner.world);
  assert.equal(diner.placed.length, 0);
  assert.match(applyAction(player(0), { action: "travel", to: "maplewood" }, at("beach_depot").world)!, /Welcome to Maplewood/);
});

test("clothes are bought where they are sold, and only owned ones can be worn", () => {
  const p = player(30);
  applyAction(p, { action: "set_look", look: { hat: "fedora", skin: 99, hair: 2, shirt: "red" } }, at("home").world);
  assert.equal(p.look.hat, "");
  assert.equal(p.look.hair, 2);
  assert.ok(p.look.skin < 6);
  assert.notEqual(p.avatar_color, "red");
  assert.match(applyAction(p, { action: "buy_garment", item_id: "aloha" }, at("department_store").world)!, /Big Wave Surf Shop/);
  applyAction(p, { action: "buy_garment", item_id: "fedora" }, at("department_store").world);
  assert.equal(p.look.hat, "fedora");
  assert.equal(p.cash, 18);
  applyAction(p, { action: "set_look", look: { hat: "" } }, at("home").world);
  assert.equal(p.look.hat, "");
});

test("paint stays with the car it was put on", () => {
  const p = player();
  const { world } = at("dealership");
  applyAction(p, { action: "paint_car", color: "#d93b44" }, world);
  assert.equal(p.car_paint.coupe_52, "#d93b44");
  assert.equal(p.cash, 485);
  applyAction(p, { action: "paint_car", color: "url(x)" }, world);
  assert.equal(p.cash, 485);
  applyAction(p, { action: "paint_car", color: "#48bfb2" }, at("diner").world);
  assert.equal(p.car_paint.coupe_52, "#d93b44");
});

test("each route job runs from start to pay", () => {
  for (const [job, route] of Object.entries(ALL_ROUTES)) {
    const p = player(0);
    const { world } = at(route.building);
    assert.equal(applyAction(p, { action: "start_delivery", job_id: job }, at("home").world)?.startsWith("Start this job"), true);
    applyAction(p, { action: "start_delivery", job_id: job }, world);
    for (const s of [...p.active_delivery!.stops]) applyAction(p, { action: "deliver_stop" }, { ...world, x: s.x, y: s.y });
    assert.equal(p.active_delivery, null, job);
    assert.equal(p.cash, route.reward, job);
  }
});

test("a mail route from an older save can still be finished", () => {
  const p = player(0);
  p.active_delivery = { stops: [{ id: "a", name: "A", x: 0, y: 0 }], done: 0, reward: 28 };
  applyAction(p, { action: "deliver_stop" }, { ...at("home").world, x: 0, y: 0 });
  assert.equal(p.cash, 28);
});

test("saves from before looks existed are completed, and dying still works", () => {
  const { look: _, wardrobe: __, car_paint: ___, checkpoint, ...old } = restoreProfile("Old", undefined);
  const { look: a, wardrobe: b, car_paint: c, ...oldCheckpoint } = checkpoint!;
  const p = restoreProfile("Old", { ...old, cash: 9, checkpoint: oldCheckpoint } as never);
  assert.ok(p.look && p.wardrobe && p.car_paint);
  revertToCheckpoint(p);
  assert.equal(p.cash, 85);
  assert.ok(p.look && p.wardrobe && p.car_paint && p.checkpoint);
});
