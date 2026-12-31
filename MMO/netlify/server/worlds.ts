// Everything beyond the original town: districts that open as Maplewood grows,
// and separate worlds reached from a station. To add one, see AGENTS.md.
import { BUILDINGS, lampsAlong, LOTS, ROADS, type Building } from "./world-data.js";

export type Theme = "town" | "beach" | "mountain";

export interface World {
  id: string;
  name: string;
  theme: Theme;
  blurb: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** The world gets wider once this lot is finished. */
  grows?: { needs: string; w: number };
  /** Closed until this lot is finished. */
  needs?: string;
  /** Where the bus or train sets people down, with their car. */
  arrive: { x: number; y: number; angle: number; car_x: number; car_y: number; car_angle: number };
}

/** Worlds share one coordinate space. Keep them over 2,000 apart so nobody sees across. */
export const WORLDS: World[] = [
  {
    id: "maplewood", name: "Maplewood", theme: "town", blurb: "Your home, and the town you're helping to build.",
    x: 0, y: 0, w: 3200, h: 2200, grows: { needs: "lakeside_road", w: 4800 },
    arrive: { x: 265, y: 1236, angle: -1.57, car_x: 350, car_y: 1224, car_angle: 0 },
  },
  {
    id: "sunset_beach", name: "Sunset Beach", theme: "beach", blurb: "Palm trees, a boardwalk, and warm sand. Join the beach patrol or browse the surf shop.",
    x: 8000, y: 0, w: 2600, h: 1800,
    arrive: { x: 8320, y: 868, angle: 1.57, car_x: 8405, car_y: 873, car_angle: 0 },
  },
  {
    id: "silver_ridge", name: "Silver Ridge", theme: "mountain", blurb: "A snowbound mining town under the peaks. The work is hard, but it pays well.",
    x: 14000, y: 0, w: 2400, h: 1800, needs: "rail_station",
    arrive: { x: 14320, y: 868, angle: 1.57, car_x: 14405, car_y: 873, car_angle: 0 },
  },
];

export const TICKET = 4;

type IsBuilt = (lotId: string) => boolean;

const widest = (w: World) => Math.max(w.w, w.grows?.w ?? 0);

export function worldAt(x: number): World {
  return WORLDS.find((w) => x >= w.x - 200 && x <= w.x + widest(w) + 200) ?? WORLDS[0];
}

export const isOpen = (w: World, isBuilt: IsBuilt) => !w.needs || isBuilt(w.needs);

/** Keeps a position inside the world it is in, as large as that is today. */
export function clampTo(world: World, isBuilt: IsBuilt, x: number, y: number) {
  const width = world.grows && isBuilt(world.grows.needs) ? world.grows.w : world.w;
  return {
    x: Math.max(world.x + 40, Math.min(world.x + width - 40, x)),
    y: Math.max(world.y + 40, Math.min(world.y + world.h - 40, y)),
  };
}

/** A part of a world with its own streets and people. */
export interface Area {
  id: string;
  /** Hidden until this lot is finished. */
  needs?: string;
  roads: { x: number; y: number; w: number; h: number; name: string; continues?: boolean; closed?: "n" | "s" }[];
  buildings: Building[];
  /** Ground nobody can cross. */
  barriers: { id: string; kind: "lake" | "sea" | "peaks"; x: number; y: number; w: number; h: number }[];
  plants: { kind?: "palm" | "pine"; count: number; x: number; y: number; w: number; h: number }[];
}

const house = (id: string, name: string, x: number, y: number, color: string, roof: string, north = true): Building => ({
  id, name, district: "Residential", x, y, w: 260, h: north ? 190 : 150,
  door: { x: x + 130, y: north ? y + 218 : y - 18 }, color, roof, trim: "#fff8e8", type: "mailbox", desc: "A quiet home.",
});

const AREA_DEFS: Area[] = [
  {
    id: "lakeside",
    needs: "lakeside_road",
    // `continues`: already drawn, because Maplewood's roads run on past the edge.
    roads: [
      { x: 3080, y: 420, w: 1600, h: 110, name: "Maple Lane East", continues: true },
      { x: 3080, y: 1060, w: 1600, h: 130, name: "Main Street East", continues: true },
      { x: 3080, y: 1700, w: 1600, h: 110, name: "Foundry Boulevard East", continues: true },
      { x: 4540, y: 140, w: 110, h: 1920, name: "Lakeshore Drive" },
    ],
    barriers: [{ id: "lake", kind: "lake", x: 3440, y: 1345, w: 980, h: 285 }],
    buildings: [
      house("harper_cottage", "Harper Cottage", 3400, 160, "#cfe0c4", "#5d6b58"),
      house("lindqvist_cottage", "Lindqvist Cottage", 3980, 160, "#e8c9a4", "#6a4a3c"),
      {
        id: "lakeside_inn", name: "Lakeside Inn", district: "Lakeside", x: 3420, y: 770, w: 340, h: 230, door: { x: 3590, y: 1020 },
        color: "#d8c7a0", roof: "#4c6b62", trim: "#fff6e0", type: "inn", desc: "Clean sheets, a lake breeze, and coffee at any hour.",
      },
      {
        id: "boathouse", name: "Lakeside Boathouse", district: "Lakeside", x: 3800, y: 1262, w: 270, h: 160, door: { x: 3935, y: 1244 },
        color: "#7fa3b5", roof: "#7a4b3f", trim: "#f7f1de", type: "boathouse", job_id: "fishing",
        desc: "Rods, bait, and a rowboat are provided. The diner buys whatever you catch.",
      },
    ],
    plants: [{ count: 34, x: 3240, y: 60, w: 1500, h: 2080 }],
  },
  {
    id: "sunset_beach",
    roads: [
      { x: 8120, y: 420, w: 2360, h: 110, name: "Ocean Avenue" },
      { x: 8120, y: 900, w: 2360, h: 110, name: "Boardwalk Drive" },
      { x: 8700, y: 140, w: 110, h: 870, name: "Palm Street", closed: "s" },
      { x: 9720, y: 140, w: 110, h: 870, name: "Sunset Way", closed: "s" },
    ],
    barriers: [{ id: "ocean", kind: "sea", x: 8000, y: 1430, w: 2600, h: 370 }],
    buildings: [
      {
        id: "beach_depot", name: "Sunset Beach Depot", district: "Boardwalk", x: 8180, y: 640, w: 280, h: 200, door: { x: 8320, y: 860 },
        color: "#f3e3c0", roof: "#3f7f8c", trim: "#ffffff", type: "station", desc: "Buses home to Maplewood leave all day.",
      },
      {
        id: "surf_shop", name: "Big Wave Surf Shop", district: "Boardwalk", x: 8900, y: 640, w: 300, h: 200, door: { x: 9050, y: 860 },
        color: "#58c4bd", roof: "#e88a4a", trim: "#fff6e0", type: "clothing", desc: "Straw hats, bright shirts, and surf wax.",
      },
      {
        id: "seabreeze_motel", name: "Seabreeze Motel", district: "Boardwalk", x: 9280, y: 640, w: 340, h: 200, door: { x: 9450, y: 860 },
        color: "#f4a7a0", roof: "#5c7f8f", trim: "#ffffff", type: "inn", desc: "Rooms available, steps from the beach.",
      },
      {
        id: "coconut_grill", name: "Coconut Grill", district: "Boardwalk", x: 9920, y: 640, w: 300, h: 200, door: { x: 10070, y: 860 },
        color: "#f2c14e", roof: "#8a5a34", trim: "#fff6e0", type: "grill", desc: "Fresh fish and cold soda, a few steps from the water.",
      },
      {
        id: "beach_patrol_hq", name: "Beach Patrol", district: "Boardwalk", x: 8980, y: 1082, w: 260, h: 150, door: { x: 9110, y: 1064 },
        color: "#e05a47", roof: "#f2ead7", trim: "#ffffff", type: "route_job", job_id: "beach_patrol", desc: "Help keep swimmers safe. A whistle is provided.",
      },
      house("shell_cottage", "Shell Cottage", 8300, 160, "#cfe8ef", "#d98a6a"),
      house("palmer_bungalow", "Palmer Bungalow", 9100, 160, "#f6dfa4", "#5a8f86"),
      house("driftwood_house", "Driftwood House", 10020, 160, "#e6d5c3", "#6f7f8c"),
    ],
    plants: [
      { kind: "palm", count: 26, x: 8060, y: 60, w: 2480, h: 960 },
      { kind: "palm", count: 14, x: 8060, y: 1070, w: 2480, h: 260 },
    ],
  },
  {
    id: "silver_ridge",
    roads: [
      { x: 14120, y: 900, w: 2160, h: 110, name: "Miner's Way" },
      { x: 14120, y: 1400, w: 2160, h: 110, name: "Timber Road" },
      { x: 15000, y: 380, w: 110, h: 1300, name: "Summit Street", closed: "n" },
    ],
    barriers: [{ id: "peaks", kind: "peaks", x: 14000, y: 0, w: 2400, h: 270 }],
    buildings: [
      {
        id: "ridge_station", name: "Silver Ridge Station", district: "Miner's Way", x: 14180, y: 640, w: 280, h: 200, door: { x: 14320, y: 860 },
        color: "#a9553f", roof: "#3f4a52", trim: "#f3ead2", type: "station", desc: "The line ends here, under the peaks.",
      },
      {
        id: "timberline_lodge", name: "Timberline Lodge", district: "Miner's Way", x: 14540, y: 640, w: 340, h: 200, door: { x: 14710, y: 860 },
        color: "#9a6b43", roof: "#4a3a30", trim: "#f0d9a8", type: "inn", desc: "A log fire, thick blankets, and hot cocoa.",
      },
      {
        id: "silver_mine", name: "Silver Ridge Mine", district: "Miner's Way", x: 15230, y: 620, w: 400, h: 220, door: { x: 15430, y: 860 },
        color: "#7d6a5a", roof: "#474d57", trim: "#d9a24c", type: "route_job", job_id: "ore_hauler", desc: "Drivers haul ore out and supplies in. Watch for ice.",
      },
      {
        id: "summit_outfitters", name: "Summit Outfitters", district: "Miner's Way", x: 15720, y: 640, w: 300, h: 200, door: { x: 15870, y: 860 },
        color: "#5e7f6a", roof: "#7a4b3f", trim: "#f4ead6", type: "clothing", desc: "Parkas, wool, and sturdy hats.",
      },
      house("birch_cabin", "Birch Cabin", 14300, 1582, "#b58a5c", "#5a4a40", false),
      house("foreman_cabin", "Foreman's Cabin", 15400, 1582, "#8c5a44", "#3f4a52", false),
      house("ranger_cabin", "Ranger Cabin", 14460, 1082, "#8a7a4e", "#4e5b44", false),
    ],
    plants: [{ kind: "pine", count: 70, x: 14050, y: 300, w: 2300, h: 1440 }],
  },
];

type Rect = { x: number; y: number; w: number; h: number };
const within = (r: Rect, x: number, y: number, pad: number) => x > r.x - pad && x < r.x + r.w + pad && y > r.y - pad && y < r.y + r.h + pad;

/** The same trees every time, clear of streets, buildings, doors and water. */
function plant(area: Area) {
  let seed = [...area.id].reduce((n, c) => (Math.imul(n, 31) + c.charCodeAt(0)) >>> 0, 7);
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const arrivals = WORLDS.flatMap(({ arrive: a }) => [a, { x: a.car_x, y: a.car_y }]);
  const trees: { id: string; x: number; y: number; r: number; kind?: string }[] = [];
  for (const { kind, count, ...bed } of area.plants) {
    for (let tries = 0, planted = 0; tries < count * 30 && planted < count; tries++) {
      const x = Math.round(bed.x + random() * bed.w);
      const y = Math.round(bed.y + random() * bed.h);
      if (area.roads.some((r) => within(r, x, y, 48)) || [...area.buildings, ...area.barriers].some((b) => within(b, x, y, 44))) continue;
      if ([...area.buildings.map((b) => b.door), ...arrivals].some((d) => Math.hypot(d.x - x, d.y - y) < 90)) continue;
      if (trees.some((t) => Math.hypot(t.x - x, t.y - y) < 70)) continue;
      trees.push({ id: `tree_${area.id}_${trees.length}`, x, y, r: 24 + Math.floor(random() * 10), kind });
      planted++;
    }
  }
  return trees;
}

export const AREAS = AREA_DEFS.map((area) => ({
  ...area, trees: plant(area), lamps: lampsAlong(area.roads, area.buildings.map((b) => b.door), `lamp_${area.id}_`),
}));

export const ALL_ROADS = [...ROADS, ...AREAS.flatMap((a) => a.roads)];
export const ALL_BUILDINGS = [...BUILDINGS, ...AREAS.flatMap((a) => a.buildings)];

/** Whether someone stands at the door of a finished building of this type. */
export function atDoor(type: string, x: number, y: number, isBuilt: IsBuilt) {
  return [...ALL_BUILDINGS, ...LOTS.filter((l) => isBuilt(l.id))]
    .find((b) => b.type === type && Math.hypot(b.door.x - x, b.door.y - y) <= 160);
}

/** The map as clients get it. Anything with `needs` stays hidden until that lot is finished. */
export function atlas<T extends { trees: object[]; lamps: object[] }>(base: T) {
  const from = <K extends "roads" | "buildings" | "barriers" | "trees" | "lamps">(key: K) =>
    AREAS.flatMap((a) => (a[key] as object[]).map((item) => (a.needs ? { ...item, needs: a.needs } : item)));
  return {
    ...base, worlds: WORLDS, ticket: TICKET,
    roads: [...ROADS, ...from("roads")], buildings: [...BUILDINGS, ...from("buildings")], barriers: from("barriers"),
    trees: [...base.trees, ...from("trees")], lamps: [...base.lamps, ...from("lamps")],
  };
}
