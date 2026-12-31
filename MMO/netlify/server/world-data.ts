// Shared 1950s Maplewood map, economy, cars, jobs, house tiers and partners.
// tools/world_data.py mirrors the size and the roads for the load test. Other
// districts and worlds are in worlds.ts; clothes, paint and routes in catalog.ts.

export interface Car {
  id: string;
  name: string;
  price: number;
  max_speed: number;
  accel: number;
  turn_rate: number;
  color: string;
  accent: string;
  /** Shape, drawn by public/art.js. */
  body: "hard" | "open" | "pickup" | "wagon" | "rod";
  fuel_cap: number;
  /** Dollars per point of damage. A wreck is 100 points. */
  repair_rate: number;
}

export const WORLD_WIDTH = 3200;

export const WORLD_HEIGHT = 2200;

export const CELL_SIZE = 400;

export const AOI_RADIUS = 950;

/** Where a new or restored citizen starts, with the car in the driveway. */
export const HOME_SPAWN = { x: 800, y: 405, angle: 0, in_car: false, car_x: 1010, car_y: 330, car_angle: 1.57 };

/** Tow trucks leave cars here. Repairs need the car within GARAGE_RADIUS of the door. */
export const GARAGE_LOT = { x: 2150, y: 900, angle: 1.57 };

export const GARAGE_DOOR = { x: 2380, y: 1020 };

export const GARAGE_RADIUS = 320;

/** Players share these spots, so their cars pass through each other here. */
export const SAFE_ZONES = [
  { x: 1010, y: 340, r: 130 },
  { x: 2150, y: 900, r: 150 },
  // Where buses and trains set cars down
  { x: 350, y: 1224, r: 110 },
  { x: 8405, y: 873, r: 110 },
  { x: 14405, y: 873, r: 110 },
];

export const ROADS = [
  {
    "x": 120,
    "y": 420,
    "w": 2960,
    "h": 110,
    "name": "Maple Lane (Suburbs)"
  },
  {
    "x": 120,
    "y": 1060,
    "w": 2960,
    "h": 130,
    "name": "Main Street (Downtown)"
  },
  {
    "x": 120,
    "y": 1700,
    "w": 2960,
    "h": 110,
    "name": "Foundry Boulevard (Industry)"
  },
  {
    "x": 420,
    "y": 140,
    "w": 110,
    "h": 1920,
    "name": "Oak Avenue"
  },
  {
    "x": 1520,
    "y": 140,
    "w": 120,
    "h": 1920,
    "name": "Lincoln Way"
  },
  {
    "x": 2620,
    "y": 140,
    "w": 110,
    "h": 1920,
    "name": "Chrome Drive"
  }
];

export interface Building {
  id: string;
  name: string;
  district: string;
  x: number;
  y: number;
  w: number;
  h: number;
  door: { x: number; y: number };
  color: string;
  roof: string;
  trim: string;
  type: string;
  job_id?: string;
  desc: string;
}

export const BUILDINGS: Building[] = [
  {
    "id": "home",
    "name": "Your 1955 Ranch Home",
    "district": "Maple Lane",
    "x": 640,
    "y": 160,
    "w": 320,
    "h": 210,
    "door": {
      "x": 800,
      "y": 388
    },
    "color": "#7ec4b6",
    "roof": "#c45a47",
    "trim": "#f7f1de",
    "type": "home",
    "desc": "Manage your home, pay bills, furnish rooms, rest to start a new day, and spend time with your partner."
  },
  {
    "id": "neighbor_house_1",
    "name": "Miller Residence",
    "district": "Maple Lane",
    "x": 1060,
    "y": 160,
    "w": 280,
    "h": 200,
    "door": {
      "x": 1200,
      "y": 378
    },
    "color": "#f4d08c",
    "roof": "#7b6254",
    "trim": "#fff8e8",
    "type": "mailbox",
    "desc": "A tidy suburban home with a white picket fence and a red-flag mailbox."
  },
  {
    "id": "neighbor_house_2",
    "name": "Jenkins Residence",
    "district": "Maple Lane",
    "x": 1820,
    "y": 160,
    "w": 290,
    "h": 200,
    "door": {
      "x": 1965,
      "y": 378
    },
    "color": "#f0a69d",
    "roof": "#5c5460",
    "trim": "#fff8e8",
    "type": "mailbox",
    "desc": "Classic pastel ranch with a manicured lawn and chrome mailbox."
  },
  {
    "id": "diner",
    "name": "Starlight Chrome Diner",
    "district": "Main Street",
    "x": 620,
    "y": 760,
    "w": 380,
    "h": 240,
    "door": {
      "x": 810,
      "y": 1020
    },
    "color": "#d94f4f",
    "roof": "#c8d4dc",
    "trim": "#54d1c9",
    "type": "diner",
    "job_id": "diner_cook",
    "desc": "Neon chrome diner! Work daily short-order shifts ($18/shift + tips) or meet & date townsfolk over milkshakes."
  },
  {
    "id": "bank",
    "name": "First National Bank & Realty",
    "district": "Main Street",
    "x": 1100,
    "y": 760,
    "w": 340,
    "h": 240,
    "door": {
      "x": 1270,
      "y": 1020
    },
    "color": "#d7cfb9",
    "roof": "#53606e",
    "trim": "#d6b05c",
    "type": "bank",
    "desc": "Review your 1955 expense ledger, pay bills & mortgage, or upgrade your family home."
  },
  {
    "id": "post_office",
    "name": "Maplewood Post & Courier",
    "district": "Main Street",
    "x": 1760,
    "y": 760,
    "w": 340,
    "h": 240,
    "door": {
      "x": 1930,
      "y": 1020
    },
    "color": "#5d82a6",
    "roof": "#425366",
    "trim": "#f3ead2",
    "type": "post_office",
    "job_id": "mail_driver",
    "desc": "Start daily driving mail-delivery routes across Maplewood! Earn $28 per completed route."
  },
  {
    "id": "dealership",
    "name": "Rocket Motors & Gas",
    "district": "Main Street",
    "x": 2200,
    "y": 760,
    "w": 360,
    "h": 240,
    "door": {
      "x": 2380,
      "y": 1020
    },
    "color": "#4ab7a9",
    "roof": "#e8c468",
    "trim": "#ffffff",
    "type": "dealership",
    "desc": "Fill up at $0.29/gallon, tune up your engine, or upgrade to a tail-finned 1955 classic!"
  },
  {
    "id": "gazebo",
    "name": "Town Square Park & Gazebo",
    "district": "Downtown South",
    "x": 1080,
    "y": 1270,
    "w": 360,
    "h": 320,
    "door": {
      "x": 1260,
      "y": 1250
    },
    "color": "#6fb06c",
    "roof": "#f2ead7",
    "trim": "#d6b05c",
    "type": "park",
    "desc": "Meet neighbors, chat with online players, and take your partner on romantic evening strolls."
  },
  {
    "id": "factory",
    "name": "Apex Radio & Auto Works",
    "district": "Foundry Blvd",
    "x": 1780,
    "y": 1350,
    "w": 460,
    "h": 280,
    "door": {
      "x": 2010,
      "y": 1650
    },
    "color": "#8c6454",
    "roof": "#474d57",
    "trim": "#d9a24c",
    "type": "factory",
    "job_id": "factory_line",
    "desc": "High-paying 1950s assembly-line shift! Time rivets & quality checks to earn $32/shift + bonus."
  },
  {
    "id": "cinema",
    "name": "Bijou Starlight Cinema",
    "district": "Downtown South",
    "x": 620,
    "y": 1290,
    "w": 360,
    "h": 260,
    "door": {
      "x": 800,
      "y": 1268
    },
    "color": "#a8445c",
    "roof": "#2f3242",
    "trim": "#f5d061",
    "type": "cinema",
    "desc": "Classic 1955 picture palace! Take your partner to a double feature ($6) for big romance boosts."
  },
  {
    "id": "works",
    "name": "Maplewood Public Works",
    "district": "Foundry Blvd",
    "x": 1110,
    "y": 1856,
    "w": 330,
    "h": 180,
    "door": {
      "x": 1275,
      "y": 1836
    },
    "color": "#b98a4e",
    "roof": "#6f7a68",
    "trim": "#f0e2b8",
    "type": "works",
    "desc": "Home of the crews who patch roads, mend buildings and build the town. See what needs doing and chip in."
  },
  {
    id: "bus_depot", name: "Maplewood Bus Depot", district: "Main Street", x: 140, y: 1262, w: 250, h: 160,
    door: { x: 265, y: 1244 }, color: "#e3d3a6", roof: "#3f6f8c", trim: "#fff6e0", type: "station", job_id: "taxi_driver",
    desc: "Buses to other towns, and a rank of taxis that need drivers.",
  },
  {
    id: "department_store", name: "Daisy's Department Store", district: "Maple Lane", x: 2200, y: 572, w: 290, h: 140,
    door: { x: 2340, y: 552 }, color: "#c9b3d9", roof: "#5b5470", trim: "#fff6e6", type: "clothing",
    desc: "Hats, jackets and shirts for every citizen.",
  },
];

/** What the town builds over the years. A lot is empty until its work is done. */
export interface Lot extends Building {
  cost: number;
  /** What it brings to town, shown on the notice board. */
  perk: string;
}

export const LOTS: Lot[] = [
  {
    id: "pie_shop", name: "Blue Ribbon Pie Shop", district: "Main Street", x: 2280, y: 1290, w: 270, h: 190,
    door: { x: 2415, y: 1268 }, color: "#f2b5c0", roof: "#8a4b5a", trim: "#fff6e6", type: "pie_shop", cost: 140,
    perk: "Fresh pie and coffee: a quick +20 energy.",
    desc: "Warm pies in the window from open to close. A slice and a coffee will keep you going.",
  },
  {
    id: "house_garland", name: "Garland Residence", district: "Maple Lane", x: 660, y: 572, w: 230, h: 140,
    door: { x: 775, y: 552 }, color: "#b9d6e8", roof: "#4d6478", trim: "#ffffff", type: "mailbox", cost: 90,
    perk: "Two new neighbors, and more taxes for repairs.", desc: "A freshly built ranch house.",
  },
  {
    id: "lakeside_road", name: "Lakeside Road", district: "Main Street", x: 3094, y: 1225, w: 90, h: 60,
    door: { x: 3120, y: 1214 }, color: "#50555c", roof: "#50555c", trim: "#ffffff", type: "road", cost: 120,
    perk: "Opens a whole new district: a lake, an inn and fishing.", desc: "The road east.",
  },
  {
    id: "clinic", name: "Maplewood Clinic", district: "Main Street", x: 140, y: 790, w: 250, h: 200,
    door: { x: 265, y: 1020 }, color: "#e9eef0", roof: "#6d8ea0", trim: "#d94f4f", type: "clinic", cost: 160,
    perk: "A doctor in town: full health for $6.",
    desc: "The doctor is in. No appointment needed.",
  },
  {
    id: "ballpark", name: "Maplewood Ball Field", district: "Foundry Blvd", x: 600, y: 1850, w: 400, h: 300,
    door: { x: 800, y: 1836 }, color: "#6fb06c", roof: "#f2ead7", trim: "#d6b05c", type: "ballpark", cost: 80,
    perk: "Play a few innings for a better mood.",
    desc: "Bases loaded, bottom of the ninth. Grab a glove.",
  },
  {
    id: "rail_station", name: "Maplewood Rail Station", district: "Foundry Blvd", x: 2780, y: 1856, w: 280, h: 170,
    door: { x: 2920, y: 1836 }, color: "#a9553f", roof: "#3f4a52", trim: "#f3ead2", type: "station", cost: 180,
    perk: "Trains to a new world: Silver Ridge, up in the snow.", desc: "All aboard for the mountains.",
  },
  {
    id: "house_dawson", name: "Dawson Residence", district: "Maple Lane", x: 1120, y: 572, w: 230, h: 140,
    door: { x: 1235, y: 552 }, color: "#e8dfa8", roof: "#7a5a48", trim: "#ffffff", type: "mailbox", cost: 90,
    perk: "Two new neighbors, and more taxes for repairs.", desc: "A freshly built ranch house.",
  },
  {
    id: "fire_station", name: "Maplewood Fire Station", district: "Main Street", x: 2780, y: 1262, w: 280, h: 150,
    door: { x: 2920, y: 1244 }, color: "#b23a34", roof: "#54585e", trim: "#f3ead2", type: "fire_station", cost: 150,
    perk: "Storms do half the damage.",
    desc: "Engine No. 1 stands ready. Storms do half the damage while the crew keeps watch.",
  },
  {
    id: "drive_in", name: "Starlight Drive-In", district: "Foundry Blvd", x: 1740, y: 1856, w: 520, h: 270,
    door: { x: 2000, y: 1836 }, color: "#4a4f5c", roof: "#f4f1e6", trim: "#f5d061", type: "drive_in", cost: 200,
    perk: "Movie dates under the stars.",
    desc: "Park up, hang the speaker on the window and share the popcorn.",
  },
  {
    id: "house_whitaker", name: "Whitaker Residence", district: "Maple Lane", x: 1850, y: 572, w: 230, h: 140,
    door: { x: 1965, y: 552 }, color: "#d9b8d4", roof: "#5b4a63", trim: "#ffffff", type: "mailbox", cost: 90,
    perk: "Two new neighbors, and more taxes for repairs.", desc: "A freshly built ranch house.",
  },
];

export const TREES = ([
  [560, 210], [560, 330], [1005, 220], [1395, 240], [1740, 220], [2180, 240], [2420, 280],
  [1110, 1340], [1140, 1520], [1390, 1340], [1400, 1530], [1260, 1550],
  [560, 820], [560, 1360], [1480, 820], [1700, 820], [2580, 820], [2850, 860],
  [750, 1620], [1250, 1650], [2380, 1550], [2820, 1450],
] as const).map(([x, y], i) => ({ id: `tree_${i}`, x, y, r: 24 + ((x * 7 + y * 3) % 10) }));

/** Street lamps stand at the outer edge of the sidewalk, on alternating sides. */
export function lampsAlong(roads: readonly { x: number; y: number; w: number; h: number }[], keepClear: readonly { x: number; y: number }[], prefix = "lamp_") {
  const lamps: { id: string; x: number; y: number }[] = [];
  for (const road of roads) {
    const horizontal = road.w > road.h;
    const length = horizontal ? road.w : road.h;
    let side = 0;
    for (let at = 130; at < length - 60; at += 230) {
      const edge = side++ % 2 ? (horizontal ? road.h : road.w) + 13 : -13;
      const x = horizontal ? road.x + at : road.x + edge;
      const y = horizontal ? road.y + edge : road.y + at;
      const onRoad = roads.some((r) => x > r.x - 40 && x < r.x + r.w + 40 && y > r.y - 40 && y < r.y + r.h + 40 && r !== road);
      const inTheWay = keepClear.some((d) => Math.hypot(d.x - x, d.y - y) < 62);
      if (!onRoad && !inTheWay) lamps.push({ id: `${prefix}${lamps.length}`, x, y });
    }
  }
  return lamps;
}

export const LAMPS = lampsAlong(ROADS, [
  ...[...BUILDINGS, ...LOTS].map((b) => b.door), { x: HOME_SPAWN.car_x, y: 420 }, { x: GARAGE_LOT.x, y: 1060 }, { x: 350, y: 1210 },
]);

export const CARS: Record<string, Car> = {
  "coupe_52": {
    "id": "coupe_52",
    "name": "1952 Maple Economy Coupe",
    "price": 0,
    "max_speed": 310,
    "accel": 340,
    "turn_rate": 2.9,
    "color": "#d6c59c",
    "accent": "#4a5b66",
    "body": "hard",
    "fuel_cap": 100.0,
    "repair_rate": 0.35
  },
  "sedan_55": {
    "id": "sedan_55",
    "name": "1955 Bel-Air Turquoise Sedan",
    "price": 180,
    "max_speed": 410,
    "accel": 450,
    "turn_rate": 3.2,
    "color": "#48bfb2",
    "accent": "#f7f3e8",
    "body": "hard",
    "fuel_cap": 120.0,
    "repair_rate": 0.6
  },
  "convertible_57": {
    "id": "convertible_57",
    "name": "1957 Cherry Rocket Convertible",
    "price": 420,
    "max_speed": 500,
    "accel": 560,
    "turn_rate": 3.5,
    "color": "#d93b44",
    "accent": "#ffe8a3",
    "body": "open",
    "fuel_cap": 135.0,
    "repair_rate": 0.9
  },
  pickup_54: {
    id: "pickup_54", name: "1954 Farmhand Pickup", price: 130, max_speed: 350, accel: 400, turn_rate: 2.8,
    color: "#5f8f6a", accent: "#f1ead8", body: "pickup", fuel_cap: 150, repair_rate: 0.4,
  },
  wagon_56: {
    id: "wagon_56", name: "1956 Country Woodie Wagon", price: 260, max_speed: 430, accel: 440, turn_rate: 3.1,
    color: "#7db7e0", accent: "#b98148", body: "wagon", fuel_cap: 145, repair_rate: 0.65,
  },
  hotrod_32: {
    id: "hotrod_32", name: "1932 Midnight Hot Rod", price: 780, max_speed: 580, accel: 700, turn_rate: 3.7,
    color: "#2b3a5c", accent: "#ea7f35", body: "rod", fuel_cap: 110, repair_rate: 1.2,
  },
};

export const HOUSE_TIERS = [
  {
    "tier": 0,
    "name": "Maple Lane Starter Bungalow",
    "cost": 0,
    "daily_mortgage": 12.0,
    "daily_utilities": 4.0,
    "max_energy": 100
  },
  {
    "tier": 1,
    "name": "Sunlit Suburban Ranch",
    "cost": 220,
    "daily_mortgage": 18.0,
    "daily_utilities": 6.0,
    "max_energy": 120
  },
  {
    "tier": 2,
    "name": "Mid-Century Modern Estate",
    "cost": 550,
    "daily_mortgage": 26.0,
    "daily_utilities": 9.0,
    "max_energy": 145
  }
];

export const FURNITURE_ITEMS = [
  {
    "id": "hifi_radio",
    "name": "Walnut Hi-Fi Console Radio",
    "price": 35,
    "happiness": 10,
    "desc": "+10 daily mood & jazz vibes"
  },
  {
    "id": "turquoise_fridge",
    "name": "1955 Turquoise Frigidaire",
    "price": 55,
    "happiness": 12,
    "desc": "Cuts daily grocery bill by $2"
  },
  {
    "id": "bw_tv",
    "name": "17-Inch Console Television",
    "price": 85,
    "happiness": 18,
    "desc": "+18 daily mood & cozy partner nights"
  },
  {
    "id": "patio_grill",
    "name": "Backyard Charcoal Patio Grill",
    "price": 65,
    "happiness": 14,
    "desc": "Great for weekend neighbor cookouts"
  },
  {
    "id": "midcentury_sofa",
    "name": "Mustard Tufted Sofa Set",
    "price": 75,
    "happiness": 15,
    "desc": "+15 energy recovery when resting"
  }
];

export const PARTNERS = [
  {
    "id": "betty",
    "name": "Betty Miller",
    "role": "Starlight Diner Waitress & Baker",
    "hangout": "diner",
    "favorite": "Cherry Milkshake",
    "bio": "Always smiling behind the chrome counter; dreams of opening Maplewood's best pie shop.",
    "color": "#e87a90",
    "x": 855,
    "y": 1030
  },
  {
    "id": "arthur",
    "name": "Arthur Vance",
    "role": "Junior Architect at Town Hall",
    "hangout": "gazebo",
    "favorite": "Jazz LP Record",
    "bio": "Sketches sleek mid-century homes in the park and loves classic cars.",
    "color": "#4f81bd",
    "x": 1295,
    "y": 1290
  },
  {
    "id": "clara",
    "name": "Clara Jenkins",
    "role": "Bijou Cinema Projectionist",
    "hangout": "cinema",
    "favorite": "Fresh Roses",
    "bio": "Knows every Technicolor film by heart and loves midnight drives.",
    "color": "#9b6bc2",
    "x": 835,
    "y": 1275
  },
  {
    "id": "johnny",
    "name": "Johnny Brooks",
    "role": "Rocket Motors Master Mechanic",
    "hangout": "dealership",
    "favorite": "Chrome Polish Kit",
    "bio": "Can tune a V8 blindfolded; loyal, warm, and always up for a cruise down Main Street.",
    "color": "#e09f3e",
    "x": 2415,
    "y": 1035
  }
];

export const DELIVERY_STOPS = [
  {
    "id": "miller_box",
    "name": "Miller Residence Mailbox",
    "x": 1200,
    "y": 395
  },
  {
    "id": "jenkins_box",
    "name": "Jenkins Residence Mailbox",
    "x": 1965,
    "y": 395
  },
  {
    "id": "diner_box",
    "name": "Starlight Diner Drop",
    "x": 810,
    "y": 1035
  },
  {
    "id": "bank_box",
    "name": "First National Bank Drop",
    "x": 1270,
    "y": 1035
  },
  {
    "id": "factory_box",
    "name": "Apex Factory Gate",
    "x": 2010,
    "y": 1665
  },
  {
    "id": "cinema_box",
    "name": "Bijou Cinema Box Office",
    "x": 800,
    "y": 1255
  }
];

