import { round2 } from "./citizens.js";
import { BUILDINGS, LAMPS, LOTS, ROADS, TREES, type Building, type Lot } from "./world-data.js";

export type Weather = "clear" | "cloudy" | "rain" | "storm" | "snow" | "fog";
export type Season = "spring" | "summer" | "autumn" | "winter";
export type SiteKind = "building" | "pothole" | "lamp" | "tree" | "project";

/** Anything that wears out. `c` is its condition, 0 to 100. */
interface Fixture {
  c: number;
  /** Knocked over: a fallen tree or lamp stays down until fully repaired. */
  down?: boolean;
}

export interface TownState {
  day: number;
  /** Clock, in minutes since midnight. */
  minutes: number;
  weather: Weather;
  weather_hours: number;
  /** Snow on the ground, 0 to 100. */
  snow: number;
  fund: number;
  buildings: Record<string, Fixture & { paint: number }>;
  lamps: Record<string, Fixture>;
  /** `g` is the size of the tree: saplings grow back to 1. */
  trees: Record<string, Fixture & { g: number }>;
  potholes: { id: string; x: number; y: number; c: number }[];
  next_pothole: number;
  /** Money set aside and work done, by lot id or "paint:<building id>". */
  projects: Record<string, { paid: number; work: number }>;
  news: { day: number; text: string }[];
}

/** A place that needs work. */
export interface Site {
  kind: SiteKind;
  id: string;
  name: string;
  x: number;
  y: number;
  /** Condition, or percent complete for a project. */
  c: number;
  urgency: number;
  /** A routine check, with nothing broken. */
  routine?: boolean;
}

export interface Project {
  id: string;
  name: string;
  cost: number;
  perk: string;
  building: Building;
  isPaint: boolean;
}

const SEASONS: Season[] = ["spring", "summer", "autumn", "winter"];
export const SEASON_DAYS = 4;
const WEATHER: Record<Season, Weather[]> = {
  spring: ["clear", "clear", "cloudy", "rain", "rain", "fog"],
  summer: ["clear", "clear", "clear", "clear", "cloudy", "storm"],
  autumn: ["clear", "cloudy", "cloudy", "rain", "fog", "storm"],
  winter: ["clear", "cloudy", "snow", "snow", "snow", "fog"],
};

const DAY_START = 7 * 60 + 30;
const MAX_POTHOLES = 7;
const MAX_FUND = 600;
/** The crew leaves this much for repairs before spending on projects. */
const RESERVE = 30;
const PAINT_COST = 40;
export const PAINT_COLORS = 4;
/** Below this, buildings, lamps and trees are on the crews' list. */
const NEEDS_WORK = 75;
const LAMP_WORKS = 60;
/** Materials, in dollars per point of condition. */
const MATERIALS: Record<Exclude<SiteKind, "project">, number> = { building: 0.12, pothole: 0.05, lamp: 0.05, tree: 0.04 };
/** Sleeping again within this time only sets the clock back. */
const MIN_DAY_MS = 60_000;
/** While nobody plays, the town lives one day per two real hours, up to four. */
const AWAY_HOUR_MS = 5 * 60_000;
const MAX_AWAY_HOURS = 4 * 24;

const TAXPAYERS: Record<string, number> = { mailbox: 5, works: 0, park: 0, home: 0, ballpark: 0, fire_station: 0 };

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function freshTown(): TownState {
  const buildings: TownState["buildings"] = {};
  for (const b of BUILDINGS) if (b.type !== "home") buildings[b.id] = { c: 92, paint: 0 };
  // Enough going on for the first visitor to see the crews at work.
  Object.assign(buildings, { cinema: { c: 58, paint: 0 }, neighbor_house_2: { c: 66, paint: 0 } });
  return {
    day: 1, minutes: 8 * 60 + 30, weather: "clear", weather_hours: 6, snow: 0, fund: 160,
    buildings,
    lamps: Object.fromEntries(LAMPS.map((l, i) => [l.id, { c: i === 6 ? 40 : 100 }])),
    trees: Object.fromEntries(TREES.map((t) => [t.id, { c: 100, g: 1 }])),
    potholes: [{ id: "hole_1", x: 1050, y: 1165, c: 55 }, { id: "hole_2", x: 1330, y: 440, c: 60 }],
    next_pothole: 3,
    projects: {},
    news: [{ day: 1, text: "The town council has voted to build. First on the list is a pie shop." }],
  };
}

/** Fills in whatever an older save lacks, such as a building added since. */
function restoreTown(saved: Partial<TownState> | undefined): TownState {
  const fresh = freshTown();
  if (!saved) return fresh;
  const state = { ...fresh, ...saved };
  for (const key of ["buildings", "lamps", "trees"] as const) {
    Object.assign(state, { [key]: { ...fresh[key], ...(isRecord(saved[key]) ? saved[key] : {}) } });
  }
  return state;
}

/** Distance from a point to the outside of a building, 0 when inside. */
export function distanceTo(b: { x: number; y: number; w: number; h: number }, x: number, y: number) {
  return Math.hypot(Math.max(b.x - x, 0, x - b.x - b.w), Math.max(b.y - y, 0, y - b.y - b.h));
}

/** The shared town: what stands in it, how worn it is, and what gets built next. */
export class Town {
  readonly state: TownState;
  /** Bumped on every change, so clients are only sent news. */
  version = 1;
  private dayStartedAt = -Infinity;
  private quiet = false;

  constructor(
    saved?: Partial<TownState>,
    private readonly announce: (text: string) => void = () => {},
    private readonly random: () => number = Math.random,
  ) {
    this.state = restoreTown(saved);
  }

  get season(): Season {
    return SEASONS[Math.floor((this.state.day - 1) / SEASON_DAYS) % SEASONS.length];
  }

  get year() {
    return 1955 + Math.floor((this.state.day - 1) / (SEASON_DAYS * SEASONS.length));
  }

  get isWorkday() {
    return this.state.minutes >= 7 * 60 && this.state.minutes < 19 * 60;
  }

  isBuilt(lotId: string) {
    return (this.state.projects[lotId]?.work ?? 0) >= 100;
  }

  /** Everything standing, including finished lots. */
  get buildings(): Building[] {
    // A new road leads somewhere, but nothing stands on its plot.
    return [...BUILDINGS, ...LOTS.filter((l) => l.type !== "road" && this.isBuilt(l.id))];
  }

  /** The ground a building or project stands on. */
  placeOf(id: string): Building | undefined {
    return this.buildings.find((b) => b.id === id) ?? this.project(id)?.building;
  }

  /** Well-kept businesses pay up to 10% more; run-down ones up to 20% less. */
  wageFactor(buildingId: string) {
    return round2(0.8 + 0.3 * ((this.state.buildings[buildingId]?.c ?? 100) / 100));
  }

  private news(text: string, important = false) {
    this.state.news = [{ day: this.state.day, text }, ...this.state.news].slice(0, 14);
    this.version++;
    if (important && !this.quiet) this.announce(text);
  }

  // --- Projects ------------------------------------------------------------

  private project(id: string): Project | undefined {
    const isPaint = id.startsWith("paint:");
    const building = isPaint ? this.buildings.find((b) => b.id === id.slice(6)) : LOTS.find((l) => l.id === id);
    if (!building) return undefined;
    if (isPaint) {
      return { id, building, isPaint, name: `Repaint ${building.name}`, cost: PAINT_COST, perk: "Gives the building a fresh new color." };
    }
    const { name, cost, perk } = building as Lot;
    return { id, building, isPaint, name, cost, perk };
  }

  private progress(id: string) {
    return (this.state.projects[id] ??= { paid: 0, work: 0 });
  }

  /** Unfinished projects, the one the crew works on first. Donations move a project up. */
  get projects(): Project[] {
    const open = LOTS.filter((l) => !this.isBuilt(l.id)).map((l) => this.project(l.id)!);
    for (const id of Object.keys(this.state.projects)) if (id.startsWith("paint:")) open.push(this.project(id)!);
    const rank = ({ id, cost }: Project) => {
      const p = this.state.projects[id];
      return p ? (p.paid / cost) * 100 + p.work : 0;
    };
    return open.sort((a, b) => rank(b) - rank(a));
  }

  /** Once every lot is built, the crew keeps repainting the town. */
  private planRepaint() {
    if (this.projects.length) return;
    const candidates = this.buildings.filter((b) => this.state.buildings[b.id] && !["park", "ballpark", "drive_in"].includes(b.type));
    const next = candidates[Math.floor(this.random() * candidates.length)];
    this.progress(`paint:${next.id}`);
    this.news(`The council has picked a new color for ${next.name}.`);
  }

  /** Percent of a project that can be built with the money at hand. */
  private affordable(project: Project) {
    const { paid } = this.progress(project.id);
    return ((paid + Math.max(0, this.state.fund - RESERVE)) / project.cost) * 100;
  }

  private build(project: Project, points: number): number {
    const progress = this.progress(project.id);
    const done = Math.min(points, 100 - progress.work, this.affordable(project));
    if (done <= 0) return 0;
    const price = (done / 100) * project.cost;
    const fromGifts = Math.min(progress.paid, price);
    progress.paid -= fromGifts;
    this.state.fund -= price - fromGifts;
    if (Math.floor(progress.work + done) > Math.floor(progress.work)) this.version++;
    progress.work += done;
    if (progress.work > 99.9) this.finish(project);
    return done;
  }

  private finish({ id, isPaint, building }: Project) {
    this.state.fund += this.progress(id).paid; // Gifts beyond the cost aren't lost
    if (isPaint) {
      delete this.state.projects[id];
      const b = this.state.buildings[building.id];
      if (b) Object.assign(b, { c: 100, paint: (b.paint + 1) % PAINT_COLORS });
      this.news(`Freshly painted: ${building.name}.`);
    } else {
      this.state.projects[id] = { paid: 0, work: 100 };
      if (building.type !== "road") this.state.buildings[id] = { c: 100, paint: 0 };
      this.news(`The ribbon is cut! The ${building.name} is finished.`, true);
    }
    this.planRepaint();
  }

  donate(projectId: unknown, amount: number): string | null {
    const project = this.projects.find((p) => p.id === projectId);
    if (projectId && !project) return null;
    if (project) this.progress(project.id).paid += amount;
    else this.state.fund += amount;
    this.version++;
    return project?.name ?? "Town Repair Fund";
  }

  // --- Wear, damage and repairs ----------------------------------------------

  private fixture(kind: SiteKind, id: string): Fixture | undefined {
    const { buildings, lamps, trees, potholes } = this.state;
    if (kind === "pothole") return potholes.find((p) => p.id === id);
    const table = kind === "building" ? buildings : kind === "lamp" ? lamps : kind === "tree" ? trees : {};
    return Object.hasOwn(table, id) ? (table as Record<string, Fixture>)[id] : undefined;
  }

  /** Looks up one place, whether or not it needs work. */
  site(kind: SiteKind, id: string): Site | undefined {
    if (kind === "project") {
      const project = this.projects.find((p) => p.id === id);
      if (!project) return undefined;
      return {
        kind, id, name: project.name, ...project.building.door,
        c: this.state.projects[id]?.work ?? 0, urgency: 10,
      };
    }
    const f = this.fixture(kind, id);
    if (!f) return undefined;
    const at = { kind, id, c: f.c, urgency: 100 - f.c + (f.down ? 40 : 0) };
    if (kind === "building") {
      const b = this.buildings.find((candidate) => candidate.id === id);
      return b && { ...at, name: b.name, x: b.door.x + 34, y: b.door.y };
    }
    if (kind === "pothole") {
      const hole = f as TownState["potholes"][number];
      const road = ROADS.find((r) => hole.x >= r.x && hole.x <= r.x + r.w && hole.y >= r.y && hole.y <= r.y + r.h);
      return { ...at, name: `Pothole on ${road?.name.replace(/ \(.*/, "") ?? "the road"}`, x: hole.x, y: hole.y, urgency: at.urgency + 15 };
    }
    const spot = (kind === "lamp" ? LAMPS : TREES).find((s) => s.id === id);
    if (!spot) return undefined;
    const name = kind === "lamp" ? (f.down ? "Knocked-down street lamp" : "Street lamp") : f.down ? "Fallen tree" : "Damaged tree";
    return { ...at, name, x: spot.x, y: spot.y };
  }

  needsWork({ kind, c }: Site, down = false) {
    return down || kind === "pothole" || c < (kind === "lamp" ? LAMP_WORKS : NEEDS_WORK);
  }

  /** Everything the crews should fix, most urgent first. */
  get repairs(): Site[] {
    const { buildings, lamps, trees, potholes } = this.state;
    const sites: Site[] = [];
    const collect = (kind: SiteKind, id: string, f: Fixture) => {
      const site = f.c < 100 || f.down ? this.site(kind, id) : undefined;
      if (site && this.needsWork(site, f.down)) sites.push(site);
    };
    for (const [id, f] of Object.entries(buildings)) collect("building", id, f);
    for (const [id, f] of Object.entries(lamps)) collect("lamp", id, f);
    for (const [id, f] of Object.entries(trees)) collect("tree", id, f);
    for (const p of potholes) collect("pothole", p.id, p);
    return sites.sort((a, b) => b.urgency - a.urgency);
  }

  /** Somewhere to look in on when nothing is broken. */
  routineCheck(kinds: readonly SiteKind[]): Site | undefined {
    const kind = kinds.find((k) => k === "lamp" || k === "tree" || k === "building");
    const places = kind === "lamp" ? LAMPS : kind === "tree" ? TREES : this.buildings.filter((b) => this.state.buildings[b.id]);
    const site = kind && this.site(kind, places[Math.floor(this.random() * places.length)].id);
    return site && { ...site, routine: true, name: kind === "tree" ? "Tending the trees" : kind === "lamp" ? "Checking the street lamps" : `Checking on ${site.name}` };
  }

  /** The project the crew can afford to work on now. */
  get buildable(): Site | undefined {
    const project = this.projects.find((p) => this.affordable(p) > 0.5);
    return project && this.site("project", project.id);
  }

  /** Does some work and returns how much got done: 0 when there's no money or nothing left. */
  work(kind: SiteKind, id: string, points: number): number {
    if (kind === "project") {
      const project = this.projects.find((p) => p.id === id);
      return project ? this.build(project, points) : 0;
    }
    const f = this.fixture(kind, id);
    if (!f || (f.c >= 100 && !f.down)) return 0;
    const cost = points * MATERIALS[kind];
    // Without money the work still goes on, with salvaged parts and at a crawl.
    const done = this.state.fund >= cost ? points : points * 0.35;
    this.state.fund = Math.max(0, this.state.fund - cost);
    // Crews call this on every tick; clients only hear about whole points.
    if (Math.round(f.c + done) > Math.round(f.c)) this.version++;
    f.c = Math.min(100, f.c + done);
    if (f.c >= 100) {
      this.version++;
      if (kind === "tree" && f.down) (f as TownState["trees"][string]).g = 0.35; // Replanted
      delete f.down;
      if (kind === "pothole") this.state.potholes = this.state.potholes.filter((p) => p.id !== id);
    }
    return done;
  }

  /**
   * Damage from a car. Returns what was hit and what the driver owes, or null.
   * The bill always exceeds what a player can earn by repairing it.
   */
  hit(kind: SiteKind, id: string, damage: number): { name: string; claim: number } | null {
    const f = this.fixture(kind, id);
    const site = this.site(kind, id);
    if (!f || !site || damage <= 0 || f.down || kind === "pothole" || kind === "project") return null;
    this.version++;
    if (kind === "building") {
      const points = Math.min(35, 4 + damage * 0.5);
      f.c = Math.max(5, f.c - points);
      return { name: site.name, claim: this.collect(1 + points * 0.3) };
    }
    const before = f.c;
    f.c = Math.max(0, f.c - (kind === "lamp" ? 30 + damage * 4 : 10 + damage * 1.3));
    if (f.c <= 15) this.fell(kind, id, f);
    return { name: kind === "lamp" ? "a street lamp" : "a tree", claim: this.collect(f.down ? 8 : Math.max(3, 1.25 + (before - f.c) * 0.05)) };
  }

  /** The town gets the money for the repair at once; the driver still owes it. */
  private collect(claim: number) {
    const amount = round2(claim);
    this.state.fund += amount;
    return amount;
  }

  private fell(kind: SiteKind, id: string, f: Fixture) {
    f.c = 0;
    f.down = true;
    const spot = this.site(kind, id)!;
    const road = [...ROADS].sort((a, b) => distanceTo(a, spot.x, spot.y) - distanceTo(b, spot.x, spot.y))[0];
    this.news(`${kind === "lamp" ? "A street lamp" : "A tree"} came down near ${road.name.replace(/ \(.*/, "")}.`);
  }

  // --- Time --------------------------------------------------------------------

  tick(minutes: number) {
    const hourBefore = Math.floor(this.state.minutes / 60);
    this.state.minutes += minutes;
    if (Math.floor(this.state.minutes / 60) !== hourBefore) this.hour();
  }

  /** One hour of wear, weather and growth. */
  private hour() {
    const { state } = this;
    if (state.minutes >= 24 * 60) {
      state.minutes -= 24 * 60;
      this.newDay();
    }
    const chance = (p: number) => this.random() < p;
    if (--state.weather_hours <= 0) {
      const options = WEATHER[this.season];
      state.weather = options[Math.floor(this.random() * options.length)];
      state.weather_hours = 4 + Math.floor(this.random() * 7);
      if (state.weather === "storm") this.news("Storm clouds are rolling in over Maplewood.", true);
    }
    const storm = state.weather === "storm" ? (this.isBuilt("fire_station") ? 0.5 : 1) : 0;
    const wet = storm > 0 || state.weather === "rain" || state.weather === "snow";
    state.snow = clamp(state.snow + (state.weather === "snow" ? 14 : this.season === "winter" ? -2 : -12), 0, 100);

    for (const b of Object.values(state.buildings)) b.c = Math.max(5, b.c - this.random() * (0.7 + (wet ? 0.5 : 0) + storm));
    for (const hole of state.potholes) hole.c = Math.max(5, hole.c - 1.5);
    for (const t of Object.values(state.trees)) if (!t.down) t.g = Math.min(1, t.g + 0.005);
    if (state.potholes.length < MAX_POTHOLES && chance(wet ? 0.22 : 0.1)) this.crackRoad();
    if (chance(0.07 + storm * 0.15)) {
      const lamp = state.lamps[LAMPS[Math.floor(this.random() * LAMPS.length)].id];
      if (!lamp.down) lamp.c = Math.min(lamp.c, 40);
    }
    if (storm && chance(0.2 * storm)) {
      const { id } = TREES[Math.floor(this.random() * TREES.length)];
      const tree = state.trees[id];
      if (!tree.down) this.fell("tree", id, tree);
    }
    if (storm && chance(0.3 * storm)) {
      const ids = Object.keys(state.buildings);
      const id = ids[Math.floor(this.random() * ids.length)];
      const b = this.buildings.find((candidate) => candidate.id === id);
      if (b) {
        state.buildings[id].c = Math.max(5, state.buildings[id].c - 22);
        this.news(`The storm damaged ${b.name}.`);
      }
    }
    this.version++;
  }

  private crackRoad() {
    const road = ROADS[Math.floor(this.random() * ROADS.length)];
    const horizontal = road.w > road.h;
    const [length, width] = horizontal ? [road.w, road.h] : [road.h, road.w];
    const along = 120 + this.random() * (length - 240);
    // In the wheel track nearest the curb.
    const across = width * (this.random() < 0.5 ? 0.17 : 0.83);
    const x = Math.round(road.x + (horizontal ? along : across));
    const y = Math.round(road.y + (horizontal ? across : along));
    const crossing = ROADS.some((r) => r !== road && distanceTo(r, x, y) < 30);
    if (!crossing) this.state.potholes.push({ id: `hole_${this.state.next_pothole++}`, x, y, c: 65 });
  }

  private newDay() {
    const { state } = this;
    const before = this.season;
    state.day++;
    let taxes = 0;
    for (const b of this.buildings) taxes += (TAXPAYERS[b.type] ?? 10) * ((state.buildings[b.id]?.c ?? 0) / 100);
    state.fund = Math.max(state.fund, Math.min(MAX_FUND, state.fund + taxes));
    if (this.season !== before) this.news(`${this.season[0].toUpperCase()}${this.season.slice(1)} ${this.year} has come to Maplewood.`, true);
  }

  /** Someone slept: skip to the next morning, unless the day has only just begun. */
  nextMorning(now = Date.now()) {
    if (now - this.dayStartedAt >= MIN_DAY_MS) {
      this.dayStartedAt = now;
      const { minutes } = this.state;
      const left = DAY_START - minutes + (minutes < DAY_START ? 0 : 24 * 60);
      this.simulate(Math.floor(left / 60));
    }
    this.state.minutes = DAY_START;
    this.version++;
  }

  /** What happened while nobody was playing. */
  catchUp(awayMs: number) {
    const hours = Math.min(MAX_AWAY_HOURS, Math.floor(awayMs / AWAY_HOUR_MS));
    if (hours > 0) this.simulate(hours);
  }

  private simulate(hours: number) {
    this.quiet = true;
    for (let i = 0; i < hours; i++) {
      this.tick(60);
      if (!this.isWorkday) continue;
      let effort = 130;
      for (const site of this.repairs) {
        if (effort <= 0) break;
        effort -= this.work(site.kind, site.id, Math.min(effort, 100 - site.c));
      }
      const site = effort > 0 && this.buildable;
      if (site) this.work("project", site.id, 4);
    }
    this.quiet = false;
  }

  // --- What clients see -----------------------------------------------------------

  private viewed: { version: number; view: ReturnType<Town["makeView"]> } | undefined;

  view() {
    if (this.viewed?.version !== this.version) this.viewed = { version: this.version, view: this.makeView() };
    return this.viewed!.view;
  }

  private makeView() {
    const { state } = this;
    // Only what isn't in perfect shape: the client assumes the rest is.
    const worn = <T extends Fixture>(table: Record<string, T>, extra: (f: T) => object = () => ({})) =>
      Object.fromEntries(
        Object.entries(table)
          .map(([id, f]) => [id, { c: Math.round(f.c), ...(f.down && { down: 1 }), ...extra(f) }] as const)
          .filter(([, f]) => f.c < 100 || Object.keys(f).length > 1),
      );
    const open = this.projects;
    return {
      day: state.day, season: this.season, season_day: ((state.day - 1) % SEASON_DAYS) + 1, year: this.year,
      weather: state.weather, snow: Math.round(state.snow), fund: round2(state.fund),
      buildings: worn(state.buildings, (b) => (b.paint ? { paint: b.paint } : {})),
      lamps: worn(state.lamps),
      trees: worn(state.trees, (t) => (t.g < 1 ? { g: round2(t.g) } : {})),
      potholes: state.potholes.map((p) => ({ ...p, c: Math.round(p.c) })),
      built: LOTS.filter((l) => this.isBuilt(l.id)).map((l) => l.id),
      projects: open.map((p) => ({
        id: p.id, name: p.name, perk: p.perk, cost: p.cost,
        paid: round2(state.projects[p.id]?.paid ?? 0), work: Math.round(state.projects[p.id]?.work ?? 0),
        ready: this.affordable(p) > 0.5,
      })),
      repairs: this.repairs.slice(0, 12).map(({ kind, id, name, x, y, c }) => ({ kind, id, name, x, y, c: Math.round(c) })),
      repair_count: this.repairs.length,
      news: state.news,
    };
  }
}
