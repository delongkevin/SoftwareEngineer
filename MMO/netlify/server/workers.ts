import { round1, round2, type Entity, type Obstacle } from "./citizens.js";
import type { Site, SiteKind, Town } from "./town.js";
import { ROADS, TREES } from "./world-data.js";

interface Point {
  x: number;
  y: number;
  /** Part of the way around an obstacle, not of the planned route. */
  detour?: boolean;
}

type Road = (typeof ROADS)[number];

const isHorizontal = (r: Road) => r.w > r.h;
const along = (r: Road, p: Point) => (isHorizontal(r) ? p.x : p.y);
const at = (r: Road, alongRoad: number, across: number): Point =>
  isHorizontal(r) ? { x: alongRoad, y: across } : { x: across, y: alongRoad };
const middle = (r: Road) => (isHorizontal(r) ? r.y + r.h / 2 : r.x + r.w / 2);

function nearestRoad(p: Point): Road {
  const gap = (r: Road) => Math.hypot(Math.max(r.x - p.x, 0, p.x - r.x - r.w), Math.max(r.y - p.y, 0, p.y - r.y - r.h));
  return ROADS.reduce((best, r) => (gap(r) < gap(best) ? r : best));
}

/** Across the road, for someone heading in `dir`: right-hand lane, curb or sidewalk. */
function track(r: Road, dir: number, place: "lane" | "curb" | "walk") {
  const [start, width] = isHorizontal(r) ? [r.y, r.h] : [r.x, r.w];
  const farSide = isHorizontal(r) === dir > 0;
  const inset = { lane: width * 0.28, curb: -6, walk: -7 }[place];
  return farSide ? start + width - inset : start + inset;
}

/** Follows the streets between two places, keeping right. Drivers park at the curb. */
export function route(from: Point, to: Point, driving: boolean): Point[] {
  const first = nearestRoad(from);
  const last = nearestRoad(to);
  const roads = [first];
  if (first !== last) {
    if (isHorizontal(first) === isHorizontal(last)) {
      const detour = (r: Road) => Math.abs(along(first, from) - middle(r)) + Math.abs(along(last, to) - middle(r));
      roads.push(
        ROADS.filter((r) => isHorizontal(r) !== isHorizontal(first)).reduce((best, r) => (detour(r) < detour(best) ? r : best)),
      );
    }
    roads.push(last);
  }
  const place = driving ? "lane" : "walk";
  const legs = roads.map((road, i) => {
    const start = i === 0 ? along(road, from) : middle(roads[i - 1]);
    const end = i === roads.length - 1 ? along(road, to) : middle(roads[i + 1]);
    const dir = end >= start ? 1 : -1;
    return { road, start, end, dir, across: track(road, dir, place) };
  });
  const points = [at(first, legs[0].start, legs[0].across)];
  for (let i = 1; i < legs.length; i++) points.push(at(legs[i - 1].road, legs[i].across, legs[i - 1].across));
  const { road, start, end, dir, across } = legs[legs.length - 1];
  if (!driving) return [...points, at(road, end, across)];
  // Stop a little short, so the truck doesn't stand on the job.
  const stop = Math.abs(end - start) > 60 ? end - dir * 56 : end;
  return [...points, at(road, stop - dir * 30, across), at(road, stop, track(road, dir, "curb"))];
}

/** Anyone with a job: moves, works, and can be hit by a car. */
export interface WorkerDef {
  id: string;
  name: string;
  title: string;
  color: string;
  role: "crew" | "staff";
  /** Crew: what they like to fix. */
  trade?: SiteKind[];
  /** Staff: the building they work in, and the lot it needs first. */
  building?: string;
  hours?: [number, number];
  home: Point;
}

/** Some staff live beyond the edge of the map and walk in along Main Street. */
const OUT_OF_TOWN_WEST = { x: -400, y: 1050 };
const OUT_OF_TOWN_EAST = { x: 3600, y: 1050 };
const MILLER = { x: 1200, y: 378 };
const JENKINS = { x: 1965, y: 378 };

export const WORKERS: WorkerDef[] = [
  { id: "w_walt", name: "Walt K.", title: "Street Crew", color: "#e08a2e", role: "crew", trade: ["pothole", "lamp"], home: { x: 1150, y: 1816 } },
  { id: "w_peggy", name: "Peggy B.", title: "Carpenter", color: "#4e7fae", role: "crew", trade: ["building", "project"], home: { x: 1275, y: 1816 } },
  { id: "w_eugene", name: "Eugene M.", title: "Groundskeeper", color: "#5b8f4a", role: "crew", trade: ["tree", "lamp"], home: { x: 1400, y: 1816 } },
  { id: "w_doris", name: "Doris H.", title: "Diner Cook", color: "#f0f0ea", role: "staff", building: "diner", hours: [8, 20], home: MILLER },
  { id: "w_harold", name: "Harold C.", title: "Bank Teller", color: "#3d4a5c", role: "staff", building: "bank", hours: [9, 17], home: MILLER },
  { id: "w_mabel", name: "Mabel O.", title: "Postmistress", color: "#5d82a6", role: "staff", building: "post_office", hours: [8, 17], home: JENKINS },
  { id: "w_vernon", name: "Vernon R.", title: "Pump Attendant", color: "#4ab7a9", role: "staff", building: "dealership", hours: [8, 19], home: OUT_OF_TOWN_EAST },
  { id: "w_chester", name: "Chester B.", title: "Factory Foreman", color: "#8c6454", role: "staff", building: "factory", hours: [8, 18], home: JENKINS },
  { id: "w_norma", name: "Norma K.", title: "Cinema Usher", color: "#a8445c", role: "staff", building: "cinema", hours: [12, 23], home: OUT_OF_TOWN_WEST },
  { id: "w_ruth", name: "Ruth C.", title: "Baker", color: "#f2b5c0", role: "staff", building: "pie_shop", hours: [7, 18], home: JENKINS },
  { id: "w_evelyn", name: "Dr. Evelyn H.", title: "Town Doctor", color: "#ffffff", role: "staff", building: "clinic", hours: [8, 19], home: OUT_OF_TOWN_WEST },
  { id: "w_norman", name: "Norman R.", title: "Fire Chief", color: "#b23a34", role: "staff", building: "fire_station", hours: [7, 21], home: OUT_OF_TOWN_EAST },
];

const DRIVE_SPEED = 170;
const WALK_SPEED = 66;
const REACH_ON_FOOT = 5;
/** Work per second on each kind of site. */
const PACE: Record<SiteKind, number> = { building: 1.6, pothole: 3, lamp: 3, tree: 2.5, project: 0.25 };
/** A long project gets a pause now and then to check for urgent repairs. */
const SHIFT_MS = 60_000;
const ROUTINE_MS = 14_000;

/** What a worker needs to know about the world around them. */
export interface Surroundings {
  town: Town;
  /** Players and their cars, which workers always stop for. */
  obstacles: readonly Obstacle[];
  /** Other townspeople on the road. */
  traffic: readonly Obstacle[];
  isClaimed(site: Site, by: Worker): boolean;
}

/** A townsperson with a job: crews drive to repairs, staff commute and keep shop. */
export class Worker {
  readonly name: string;
  x: number;
  y: number;
  angle = 0;
  v = 0;
  damage = 0;
  inCar = false;
  /** Out of sight, inside a building. */
  indoors = true;
  working = false;
  site: Site | null = null;
  private truck: Point & { angle: number };
  private path: Point[] = [];
  private then: "park" | "work" | "board" | "indoors" | null = null;
  private stoppedUntil = 0;
  private repairedAt = 0;
  private nextChoiceAt = 0;
  private waitingSince = 0;
  /** Which side they last tried to get around something: -1 is left. */
  private side = 1;
  private attempts = 0;
  private blockedAt = 0;
  private atWork = false;
  private say = "";
  private sayUntil = 0;

  constructor(readonly def: WorkerDef) {
    this.name = def.name;
    this.x = def.home.x;
    this.y = def.home.y;
    this.truck = { ...def.home, angle: 0 };
  }

  get id() {
    return this.def.id;
  }

  get isCrew() {
    return this.def.role === "crew";
  }

  isDown(now: number) {
    return !this.inCar && now < this.stoppedUntil;
  }

  /** Whether this worker exists yet: some come with a new building. */
  isEmployed(town: Town) {
    return !this.def.building || Boolean(town.state.buildings[this.def.building]);
  }

  isHidden() {
    return this.indoors && !this.isCrew;
  }

  crash(now: number, damage: number) {
    this.v = 0;
    this.stoppedUntil = now + (this.inCar ? 3500 : 5000);
    this.damage = Math.min(100, this.damage + damage);
    this.repairedAt = now + 45_000;
    if (!this.inCar) this.speak("Hey! People are working here!", now);
  }

  private speak(text: string, now: number) {
    this.say = text;
    this.sayUntil = now + 4500;
  }

  /** What the notice board says about them. */
  status(town: Town): string {
    if (this.working && this.site) return this.site.routine ? this.site.name : `Working on: ${this.site.name}`;
    if (this.site) return this.site.routine ? "Making the rounds" : `On the way to: ${this.site.name}`;
    if (this.isCrew) return this.indoors ? (town.isWorkday ? "Waiting for a job" : "Off duty until 7 AM") : "Heading back to the yard";
    if (this.path.length) return this.atWork ? "Walking to work" : "Walking home";
    if (this.working) return "Sweeping out front";
    return this.atWork ? "On shift" : "At home";
  }

  step(dt: number, now: number, around: Surroundings) {
    if (now > this.repairedAt) this.damage = 0;
    if (now < this.stoppedUntil) {
      this.v = 0;
      return;
    }
    if (this.path.length) this.travel(dt, now, around);
    else if (this.isCrew) this.crew(dt, now, around);
    else this.staff(dt, now, around.town);
  }

  // --- Getting around ---------------------------------------------------------

  private go(path: Point[], then: Worker["then"]) {
    this.path = path;
    this.then = then;
    this.working = false;
    this.indoors = false;
  }

  private isBlocked(obstacles: readonly Obstacle[]) {
    const reach = this.inCar ? 62 + this.v * 0.35 : 26;
    const width = this.inCar ? 27 : 14;
    const cos = Math.cos(this.angle);
    const sin = Math.sin(this.angle);
    return obstacles.some((o) => {
      const dx = o.x - this.x;
      const dy = o.y - this.y;
      const forward = dx * cos + dy * sin;
      return forward > 4 && forward < reach && Math.abs(dy * cos - dx * sin) < width;
    });
  }

  private travel(dt: number, now: number, { obstacles, traffic }: Surroundings) {
    const target = this.path[0];
    const dx = target.x - this.x;
    const dy = target.y - this.y;
    const left = Math.hypot(dx, dy);
    if (left <= Math.max(this.inCar ? 14 : REACH_ON_FOOT, this.v * dt)) {
      this.path.shift();
      if (!this.path.length) this.arrive(target, now);
      return;
    }
    const heading = Math.atan2(dy, dx);
    if (now - this.blockedAt > 6000) this.attempts = 0;
    // Two townspeople can end up nose to nose. After a few tries they squeeze past.
    const givesWay = this.attempts < 3;
    if (this.isBlocked(obstacles) || (givesWay && this.isBlocked(traffic))) {
      this.blockedAt = now;
      this.v = Math.max(0, this.v - 340 * dt);
      if (this.v === 0) {
        this.waitingSince ||= now;
        // Something is parked in the way: pull around it, on the other side each time.
        if (now - this.waitingSince > 2800) {
          this.waitingSince = 0;
          this.attempts++;
          this.pullAround(target);
          this.speak(this.inCar ? "Coming through!" : "Pardon me!", now);
        }
      }
    } else {
      this.waitingSince = 0;
      const top = this.inCar ? (left < 90 && this.path.length === 1 ? 70 : DRIVE_SPEED) : WALK_SPEED;
      this.v = this.v < top ? Math.min(top, this.v + (this.inCar ? 120 : 200) * dt) : Math.max(top, this.v - 260 * dt);
    }
    const turn = Math.atan2(Math.sin(heading - this.angle), Math.cos(heading - this.angle));
    this.angle += Math.max(-5 * dt, Math.min(5 * dt, turn)) || 0;
    // Slow into corners, but always head straight for the next point.
    if (this.inCar && Math.abs(turn) > 0.5) this.v = Math.min(this.v, 80);
    this.x += (dx / left) * this.v * dt;
    this.y += (dy / left) * this.v * dt;
  }

  private pullAround(target: Point) {
    this.side = this.side < 0 ? 1 : -1;
    const [out, across, past] = this.inCar ? [30, 58, 165] : [14, 28, 70];
    const gap = (p: Point) => Math.hypot(p.x - this.x, p.y - this.y);
    this.path = this.path.filter((p) => !p.detour);
    // Skip turning points the detour would overshoot, or they'd come straight back.
    while (this.path.length > 1 && gap(this.path[0]) < past + 20) this.path.shift();
    const goal = this.path[0] ?? target;
    const left = gap(goal) || 1;
    if (left < past && this.attempts > 2) {
      this.path = [{ x: this.x, y: this.y }]; // The spot is taken: this is close enough.
      return;
    }
    const [cos, sin] = [(goal.x - this.x) / left, (goal.y - this.y) / left];
    const point = (ahead: number) => ({
      x: this.x + cos * ahead - sin * across * this.side, y: this.y + sin * ahead + cos * across * this.side, detour: true,
    });
    this.path.unshift(point(out), point(Math.min(past, left)));
  }

  private arrive(target: Point, now: number) {
    this.v = 0;
    const then = this.then;
    this.then = null;
    if (then === "park") {
      this.truck = { x: this.x, y: this.y, angle: this.parkedAngle() };
      this.inCar = false;
      if (this.site) this.go([this.standFor(this.site)], "work");
      else this.go([{ x: this.def.home.x, y: 1836 }], "indoors");
    } else if (then === "board") {
      this.x = this.truck.x;
      this.y = this.truck.y;
      this.angle = this.truck.angle;
      this.inCar = true;
      this.go(route(this.truck, this.site ?? this.def.home, true), "park");
    } else if (then === "indoors") {
      this.x = target.x;
      this.y = target.y;
      this.indoors = true;
    } else if (then === "work") {
      this.working = true;
      this.nextChoiceAt = now + (this.site?.routine ? ROUTINE_MS : SHIFT_MS);
      if (this.site) this.angle = Math.atan2(this.site.y - this.y, this.site.x - this.x);
    }
  }

  /** Along the curb, whichever way the truck was heading. */
  private parkedAngle() {
    if (isHorizontal(nearestRoad(this))) return Math.cos(this.angle) >= 0 ? 0 : Math.PI;
    return Math.sin(this.angle) >= 0 ? Math.PI / 2 : -Math.PI / 2;
  }

  /** Where to stand: beside the job, and at the curb rather than in traffic. */
  private standFor(site: Site): Point {
    if (site.kind === "pothole") {
      const road = nearestRoad(site);
      const near = along(road, site);
      const [start, width] = isHorizontal(road) ? [road.y, road.h] : [road.x, road.w];
      const across = isHorizontal(road) ? site.y : site.x;
      return at(road, near, across > start + width / 2 ? start + width + 4 : start - 4);
    }
    if (site.kind === "tree") {
      const tree = TREES.find((t) => t.id === site.id);
      const angle = Math.atan2(this.y - site.y, this.x - site.x);
      const gap = (tree?.r ?? 24) + 6;
      return { x: site.x + Math.cos(angle) * gap, y: site.y + Math.sin(angle) * gap };
    }
    return { x: site.x + (site.kind === "lamp" ? 16 : 0), y: site.y };
  }

  // --- Crews ----------------------------------------------------------------------

  private crew(dt: number, now: number, around: Surroundings) {
    const { town } = around;
    if (this.working && this.site?.routine) {
      const { kind, id } = this.site;
      if ((town.site(kind, id)?.c ?? 100) < 100) town.work(kind, id, PACE[kind] * dt);
      if (now < this.nextChoiceAt) return;
      this.site = null;
      this.working = false;
    }
    if (this.working && this.site) {
      const { kind, id } = this.site;
      const done = town.work(kind, id, PACE[kind] * dt);
      const current = town.site(kind, id);
      if (current) this.site = current;
      const urgent = kind === "project" && now > this.nextChoiceAt && this.choose(around)?.kind !== "project";
      if (done > 0 && town.isWorkday && !urgent) {
        this.nextChoiceAt = now > this.nextChoiceAt ? now + SHIFT_MS : this.nextChoiceAt;
        return;
      }
      if (!current || current.c >= 100) this.speak("Good as new!", now);
      this.site = null;
      this.working = false;
      this.nextChoiceAt = now + 1500;
      return;
    }
    if (now < this.nextChoiceAt) return;
    this.nextChoiceAt = now + 3000;
    const site = town.isWorkday ? (this.choose(around) ?? town.routineCheck(this.def.trade ?? []) ?? null) : null;
    if (site) {
      this.site = site;
      if (!this.indoors && Math.hypot(site.x - this.x, site.y - this.y) < 160) this.go([this.standFor(site)], "work");
      else this.go([this.truck], "board");
    } else if (!this.indoors) {
      this.go([this.truck], "board");
    }
  }

  /** Urgent work first, with a preference for their own trade and for what's close. */
  private choose({ town, isClaimed }: Surroundings): Site | null {
    const trade = this.def.trade ?? [];
    const project = town.buildable;
    const options = [...town.repairs, ...(project ? [project] : [])].filter((s) => !isClaimed(s, this));
    // Only carpenters build. Everyone pitches in on repairs.
    const score = (s: Site) => s.urgency + (trade.includes(s.kind) ? 60 : 0) - Math.hypot(s.x - this.x, s.y - this.y) / 60;
    return options
      .filter((s) => s.kind !== "project" || trade.includes("project"))
      .reduce<Site | null>((best, s) => (!best || score(s) > score(best) ? s : best), null);
  }

  // --- Staff ----------------------------------------------------------------------

  private staff(dt: number, now: number, town: Town) {
    const { building, home, hours = [8, 17] } = this.def;
    const place = town.buildings.find((b) => b.id === building);
    if (!place) return;
    const hour = town.state.minutes / 60;
    const onShift = hour >= hours[0] && hour < hours[1];
    if (onShift !== this.atWork) {
      this.atWork = onShift;
      const to = onShift ? place.door : home;
      this.go([...route(this, to, false), to], "indoors");
      this.nextChoiceAt = now + 20_000;
      return;
    }
    if (!onShift) return;
    // Upkeep out front slows the wear, but real damage takes the crew.
    if (this.working && (town.state.buildings[place.id]?.c ?? 100) < 98) town.work("building", place.id, 0.15 * dt);
    if (now < this.nextChoiceAt) return;
    if (this.working) {
      this.go([place.door], "indoors");
      this.nextChoiceAt = now + 30_000 + Math.random() * 40_000;
    } else {
      this.go([{ x: place.door.x + (Math.random() < 0.5 ? -44 : 44), y: place.door.y }], "work");
      this.nextChoiceAt = now + SHIFT_MS;
      if (Math.random() < 0.5) this.speak(`Morning! ${place.name.split(" ").slice(0, 2).join(" ")} is open.`, now);
    }
  }

  entity(now: number): Entity {
    const x = round1(this.x);
    const y = round1(this.y);
    const angle = round2(this.angle);
    const truck = this.inCar ? { x, y, angle } : this.truck;
    return {
      id: this.id, n: `${this.name} · ${this.def.title}`, x, y, a: angle, c: this.def.color,
      drv: this.inCar ? 1 : 0, cx: round1(truck.x), cy: round1(truck.y), ca: round2(truck.angle), cc: this.def.color,
      bot: 1, say: now < this.sayUntil ? this.say : "", v: Math.round(this.v), dmg: this.damage,
      ...(this.isDown(now) && { down: 1 as const }),
      job: this.def.role,
      ...(this.isCrew && { veh: 1 as const }),
      ...(this.working && { act: this.site?.kind ?? "sweep" }),
      ...(this.indoors && { hid: 1 as const }),
    };
  }
}
