// What players can wear, paint and work at. Add an entry here to add one to the
// game; clothes and car bodies also need a drawing in public/art.js.

export const SKINS = ["#f7dcc4", "#edc6a0", "#d9a577", "#b97e50", "#8d5a37", "#5c3a26"];
export const HAIR_COLORS = ["#4a3222", "#2a2320", "#a5713a", "#7c7a78", "#d8ae5a", "#b4472c", "#ece6da", "#3f5f8c"];
export const HAIR_STYLES = ["Short", "Pompadour", "Long", "Bun", "Bald"];
/** The first six are the colors new citizens are given. */
export const SHIRTS = [
  "#3b7ea1", "#c95f50", "#558b6e", "#8f6593", "#c98b32", "#47758a",
  "#f0f0ea", "#2d3642", "#f2a7b5", "#e8d25a", "#6fc0c8", "#7a2f3a",
];
export const PANTS = ["#2c2622", "#3b4f73", "#8a7352", "#6b6f75", "#efe6d2", "#7a2f3a"];

export interface Garment {
  id: string;
  name: string;
  slot: "hat" | "top";
  price: number;
  /** The building that sells it. */
  shop: string;
}

export const GARMENTS: Garment[] = [
  { id: "fedora", name: "Felt Fedora", slot: "hat", price: 12, shop: "department_store" },
  { id: "ball_cap", name: "Maplewood Ball Cap", slot: "hat", price: 8, shop: "department_store" },
  { id: "varsity", name: "Varsity Jacket", slot: "top", price: 28, shop: "department_store" },
  { id: "leather", name: "Leather Jacket", slot: "top", price: 45, shop: "department_store" },
  { id: "stripes", name: "Striped Shirt", slot: "top", price: 10, shop: "department_store" },
  { id: "straw_hat", name: "Straw Sun Hat", slot: "hat", price: 10, shop: "surf_shop" },
  { id: "aloha", name: "Aloha Shirt", slot: "top", price: 18, shop: "surf_shop" },
  { id: "beanie", name: "Wool Beanie", slot: "hat", price: 9, shop: "summit_outfitters" },
  { id: "cowboy", name: "Ranger Hat", slot: "hat", price: 22, shop: "summit_outfitters" },
  { id: "parka", name: "Down Parka", slot: "top", price: 34, shop: "summit_outfitters" },
];

export interface Look {
  skin: number;
  hair: number;
  style: number;
  pants: number;
  /** Garment ids, or "" for none. */
  hat: string;
  top: string;
}

export const CAR_PAINTS = [
  { name: "Turquoise", color: "#48bfb2" }, { name: "Cherry", color: "#d93b44" }, { name: "Butter", color: "#f0d684" },
  { name: "Sky", color: "#7db7e0" }, { name: "Rose", color: "#eb9fb0" }, { name: "Forest", color: "#3d6b4f" },
  { name: "Midnight", color: "#2b3a5c" }, { name: "Ivory", color: "#f1ead8" }, { name: "Tangerine", color: "#ea7f35" },
  { name: "Onyx", color: "#30343b" },
];
export const PAINT_PRICE = 15;

export interface Stop {
  id: string;
  name: string;
  x: number;
  y: number;
}

/** Jobs done by going from stop to stop. */
export interface Route {
  title: string;
  pitch: string;
  building: string;
  count: number;
  reward: number;
  energy: number;
  start: string;
  /** What happens at each stop, in turn. */
  verbs: string[];
  ledger: string;
  stops: Stop[];
}

const stop = (id: string, name: string, x: number, y: number): Stop => ({ id, name, x, y });

export const ROUTES: Record<string, Route> = {
  // The stops for mail are in world-data.ts, shared with older saves.
  taxi_driver: {
    title: "Taxi Shift", building: "bus_depot", count: 4, reward: 36, energy: 20,
    pitch: "Two passengers are waiting. Pick each one up and drive them to their destination.",
    start: "Taxi shift started. Pick up your first passenger.", ledger: "Taxi Shift",
    verbs: ["pick up your passenger at", "drop off your passenger at"],
    stops: [
      stop("taxi_home", "Maple Lane", 800, 405), stop("taxi_miller", "Miller Residence", 1200, 395), stop("taxi_jenkins", "Jenkins Residence", 1965, 395),
      stop("taxi_diner", "Starlight Diner", 810, 1035), stop("taxi_bank", "First National Bank", 1270, 1035), stop("taxi_post", "Post Office", 1930, 1035),
      stop("taxi_cinema", "Bijou Cinema", 800, 1255), stop("taxi_gazebo", "Town Square", 1260, 1245), stop("taxi_factory", "Apex Works", 2010, 1665),
      stop("taxi_store", "Daisy's Department Store", 2340, 545),
    ],
  },
  beach_patrol: {
    title: "Beach Patrol", building: "beach_patrol_hq", count: 3, reward: 26, energy: 20,
    pitch: "Walk or drive along the sand and check on three posts.",
    start: "Patrol started. Check on the three posts shown on your map.", ledger: "Beach Patrol", verbs: ["check on"],
    stops: [
      stop("west_tower", "West Lifeguard Tower", 8330, 1330), stop("palm_camp", "Palm Grove Picnickers", 8760, 1270),
      stop("volleyball", "Volleyball Court", 9420, 1250), stop("old_pier", "Old Pier", 9780, 1370), stop("east_tower", "East Lifeguard Tower", 10330, 1330),
    ],
  },
  ore_hauler: {
    title: "Ore Haul", building: "silver_mine", count: 3, reward: 44, energy: 25,
    pitch: "Haul supplies around the mountain on icy roads. It pays well for a steady hand.",
    start: "Your car is loaded. Make three deliveries around Silver Ridge.", ledger: "Ore Haul", verbs: ["unload at"],
    stops: [
      stop("ore_station", "Silver Ridge Station", 14320, 875), stop("ore_lodge", "Timberline Lodge", 14710, 875), stop("ore_birch", "Birch Cabin", 14430, 1550),
      stop("ore_foreman", "Foreman's Cabin", 15530, 1550), stop("ore_ranger", "Ranger Cabin", 14590, 1050), stop("ore_east", "East Switchback", 16180, 1455),
    ],
  },
};
