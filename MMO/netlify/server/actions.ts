import { carDamage, repairCost, TOW_FEE, WRECKED } from "./accidents.js";
import {
  CAR_PAINTS, GARMENTS, HAIR_COLORS, HAIR_STYLES, PAINT_PRICE, PANTS, ROUTES, SHIRTS, SKINS, type Route,
} from "./catalog.js";
import { pick, round2 } from "./citizens.js";
import { charge, cheer, earn, spend } from "./ledger.js";
import { setCheckpoint, type Profile } from "./profile.js";
import { distanceTo, type SiteKind, type Town } from "./town.js";
import {
  CARS, DELIVERY_STOPS, FURNITURE_ITEMS, GARAGE_DOOR, GARAGE_LOT, GARAGE_RADIUS,
  HOME_SPAWN, HOUSE_TIERS, PARTNERS,
} from "./world-data.js";
import { ALL_BUILDINGS, atDoor, isOpen, TICKET, worldAt, WORLDS } from "./worlds.js";

export interface Placement {
  x: number;
  y: number;
  angle: number;
  in_car: boolean;
  car_x: number;
  car_y: number;
  car_angle: number;
}

export type Message = Record<string, unknown>;

export interface ActionWorld {
  /** Where the player currently stands. */
  x: number;
  y: number;
  carX: number;
  carY: number;
  inCar: boolean;
  town: Town;
  /** Moves the player or their car, overriding what the client last reported. */
  place(spot: Partial<Placement>): void;
  announce(text: string): void;
  startMorning(): void;
}

const JOBS: Record<string, { pay: number; title: string; building: string }> = {
  diner_cook: { pay: 18, title: "Starlight Diner Shift", building: "diner" },
  factory_line: { pay: 32, title: "Apex Factory Shift", building: "factory" },
  fishing: { pay: 24, title: "Lakeside Catch", building: "boathouse" },
};

const MAIL: Route = {
  title: "Mail Route", building: "post_office", count: 3, reward: 28, energy: 20,
  pitch: "Deliver three urgent parcels to the highlighted stops around Maplewood.",
  start: "Mail route started. Follow the three highlighted stops on your map.", ledger: "Mail Route",
  verbs: ["deliver mail to"], stops: DELIVERY_STOPS,
};

/** Every job that is a round of stops, by job id. */
export const ALL_ROUTES: Record<string, Route> = { mail_driver: MAIL, ...ROUTES };

const usd = (n: number) => `$${n.toFixed(2)}`;

function own<T>(table: Record<string, T>, key: unknown): T | undefined {
  return typeof key === "string" && Object.hasOwn(table, key) ? table[key] : undefined;
}

function finishShift(p: Profile, jobId: string, energy: number) {
  p.energy = Math.max(0, p.energy - energy);
  p.total_shifts += 1;
  if (!p.jobs_done_today.includes(jobId)) p.jobs_done_today.push(jobId);
}

function completeJob(p: Profile, msg: Message, world: ActionWorld) {
  const jobId = String(msg.job_id);
  const job = own(JOBS, jobId);
  if (!job) return null;
  if (p.energy < 15) return "You're too tired for a shift. Get some rest first.";
  const score = Math.max(0, Math.min(100, Math.trunc(Number(msg.score)) || 0));
  const wage = round2(job.pay * world.town.wageFactor(job.building));
  const tip = round2((score / 100) * wage * 0.45);
  const total = round2(wage + tip);
  finishShift(p, jobId, 25);
  cheer(p, score >= 75 ? 6 : 2);
  earn(p, `${job.title} (with Bonus)`, total);
  return `Shift complete. Earned ${usd(total)} (${usd(wage)} wage + ${usd(tip)} bonus).`;
}

function startRoute(p: Profile, msg: Message, world: ActionWorld) {
  const job = String(msg.job_id ?? "mail_driver");
  const route = own(ALL_ROUTES, job);
  if (!route) return null;
  const office = ALL_BUILDINGS.find((b) => b.id === route.building);
  if (!office || Math.hypot(world.x - office.door.x, world.y - office.door.y) > 160) return `Start this job at ${office?.name}.`;
  if (p.energy < 15) return "You're too tired for a shift. Get some rest first.";
  const pool = [...route.stops];
  const stops: Route["stops"] = [];
  while (stops.length < route.count) {
    const stop = pick(pool);
    stops.push(stop);
    pool.splice(pool.indexOf(stop), 1);
  }
  p.active_delivery = { stops, done: 0, reward: route.reward, job };
  return route.start;
}

function deliverStop(p: Profile, world: ActionWorld) {
  const route = p.active_delivery;
  const stop = route?.stops[route.done];
  if (!route || !stop) return null;
  if (Math.hypot(world.x - stop.x, world.y - stop.y) > 135) return null;
  route.done += 1;
  const job = route.job ?? "mail_driver";
  const { title, energy, ledger } = own(ALL_ROUTES, job) ?? MAIL;
  if (route.done < route.stops.length) return `${stop.name}: done (${route.done} of ${route.stops.length}).`;
  finishShift(p, job, energy);
  earn(p, ledger, route.reward);
  p.active_delivery = null;
  return `${title} complete. Earned ${usd(route.reward)}.`;
}

const billsTotal = ({ bills_due: b }: Profile) => round2(b.mortgage + b.utilities + b.groceries + b.claims);

function payBills(p: Profile) {
  const due = billsTotal(p);
  if (due <= 0) return "Your household bills are already paid.";
  if (p.cash < due) return `You need ${usd(due)} to pay your bills and have ${usd(p.cash)}. Work a shift to earn more.`;
  spend(p, p.bills_due.claims > 0 ? "Household Bills and Accident Claims" : "Household Bills", due);
  p.bills_due = { mortgage: 0, utilities: 0, groceries: 0, claims: 0 };
  cheer(p, 8);
  return `Paid ${usd(due)} in bills. Your credit at First National Bank is spotless.`;
}

function buyFurniture(p: Profile, msg: Message) {
  const item = FURNITURE_ITEMS.find((f) => f.id === msg.item_id);
  if (!item) return null;
  if (p.furniture.includes(item.id)) return `You already own the ${item.name}.`;
  if (p.cash < item.price) return `You need $${item.price} for the ${item.name}.`;
  spend(p, `Bought ${item.name}`, item.price);
  p.furniture.push(item.id);
  cheer(p, item.happiness);
  return `The ${item.name} has been delivered to your home (+${item.happiness} mood).`;
}

function upgradeHouse(p: Profile) {
  const tier = HOUSE_TIERS[p.house_tier + 1];
  if (!tier) return "You already own the finest home in Maplewood.";
  if (p.cash < tier.cost) return `You need $${tier.cost} for the ${tier.name}.`;
  spend(p, `Home Upgrade: ${tier.name}`, tier.cost);
  p.house_tier += 1;
  cheer(p, 18);
  return `Congratulations! You now own the ${tier.name}.`;
}

function refuel(p: Profile) {
  const car = own(CARS, p.car_id) ?? CARS.coupe_52;
  const missing = Math.max(0, car.fuel_cap - p.fuel);
  if (missing <= 2) return "Your tank is already full.";
  const cost = Math.max(1, round2((missing / 10) * 0.29 * 4));
  if (p.cash < cost) return `You need ${usd(cost)} to fill the tank.`;
  spend(p, "Gas at Rocket Motors", cost);
  p.fuel = car.fuel_cap;
  return `Tank filled for ${usd(cost)}.`;
}

const carAtGarage = (world: ActionWorld) =>
  Math.hypot(world.carX - GARAGE_DOOR.x, world.carY - GARAGE_DOOR.y) <= GARAGE_RADIUS;

const LOT = { car_x: GARAGE_LOT.x, car_y: GARAGE_LOT.y, car_angle: GARAGE_LOT.angle };

/** Fixes the whole car, or as much of it as the player can afford. */
function repairCar(p: Profile, world: ActionWorld) {
  const damage = carDamage(p);
  if (damage <= 0) return "Johnny looks the car over and finds no damage.";
  if (!carAtGarage(world)) return "Bring the car to Rocket Motors, or have it towed if it won't run.";
  const cost = repairCost(p);
  if (p.cash >= cost) {
    spend(p, "Car Repairs", cost);
    p.car_damage[p.car_id] = 0;
    cheer(p, 5);
    return `Good as new. Johnny repaired your car for ${usd(cost)}.`;
  }
  if (p.cash < 1) return `Repairs cost ${usd(cost)}. Work a shift to earn some cash. The diner is within walking distance on Main Street.`;
  const paid = p.cash;
  spend(p, "Partial Car Repairs", paid);
  p.car_damage[p.car_id] = Math.max(1, Math.round(damage * (1 - paid / cost)));
  return `${usd(paid)} covered part of the work. Your car still has ${p.car_damage[p.car_id]}% damage.`;
}

function towCar(p: Profile, world: ActionWorld) {
  if (carDamage(p) < WRECKED) return "Your car still runs. Drive it to Rocket Motors.";
  if (carAtGarage(world)) return "Your car is already at Rocket Motors.";
  world.place({ ...LOT, x: GARAGE_DOOR.x, y: GARAGE_DOOR.y + 10, angle: -1.57, in_car: false });
  if (p.cash >= TOW_FEE) {
    spend(p, "Tow Truck", TOW_FEE);
    return `Towed to Rocket Motors for ${usd(TOW_FEE)}. Go inside for repairs.`;
  }
  charge(p, TOW_FEE);
  return `Towed to Rocket Motors. The ${usd(TOW_FEE)} fee was added to your bills.`;
}

function payClaims(p: Profile) {
  const due = p.bills_due.claims;
  if (due <= 0) return "You have no accident claims to pay.";
  if (p.cash < due) return `You need ${usd(due)} to settle your claims and have ${usd(p.cash)}.`;
  spend(p, "Accident Claims Settled", due);
  p.bills_due.claims = 0;
  return `Settled ${usd(due)} in accident claims.`;
}

const MEAL = { price: 3, health: 30 };

function eatMeal(p: Profile) {
  if (p.health >= 100) return "You already have full health.";
  if (p.cash < MEAL.price) return `You need ${usd(MEAL.price)} for a meal.`;
  spend(p, "Hot Meal", MEAL.price);
  p.health = Math.min(100, p.health + MEAL.health);
  return `A hot meal does you good. Your health is now ${p.health}.`;
}

function saveGame(p: Profile, world: ActionWorld) {
  if (Math.hypot(world.x - HOME_SPAWN.x, world.y - HOME_SPAWN.y) > 200) return "You can only save at home.";
  setCheckpoint(p);
  return "Game saved. If the worst happens, you'll return to this point.";
}

function buyCar(p: Profile, msg: Message, world: ActionWorld) {
  const car = own(CARS, msg.car_id);
  if (!car) return null;
  const owned = p.owned_cars.includes(car.id);
  if (!owned) {
    if (p.cash < car.price) return `You need $${car.price} for the ${car.name}.`;
    spend(p, `Bought ${car.name}`, car.price);
    p.owned_cars.push(car.id);
    cheer(p, 15);
  }
  p.car_id = car.id;
  p.fuel = car.fuel_cap;
  // The new car is on the lot, not wherever the old one was left.
  if (!carAtGarage(world)) world.place(LOT);
  return owned ? `You're now driving your ${car.name}.` : `Congratulations on your new ${car.name}!`;
}

function socialize(p: Profile, msg: Message, world: ActionWorld) {
  const partner = PARTNERS.find((candidate) => candidate.id === msg.partner_id);
  if (!partner) return null;
  const current = p.romance[partner.id] ?? 10;
  const grow = (romance: number, mood: number) => {
    p.romance[partner.id] = Math.min(100, current + romance);
    cheer(p, mood);
    return `Romance is now ${p.romance[partner.id]}%.`;
  };

  switch (msg.kind) {
    case "chat":
      if (p.energy < 5) return "You're too tired to chat. Get some rest first.";
      p.energy -= 5;
      return `You had a warm conversation with ${partner.name}. ${grow(10, 5)}`;
    case "milkshake":
      if (p.cash < 3.5) return "You need $3.50 for two milkshakes.";
      spend(p, `Milkshakes with ${partner.name}`, 3.5);
      return `You shared cherry milkshakes with ${partner.name}. ${grow(18, 10)}`;
    case "cinema":
      if (p.cash < 6) return "You need $6.00 for two movie tickets and popcorn.";
      spend(p, `Movie with ${partner.name}`, 6);
      return `You enjoyed a double feature with ${partner.name}. ${grow(26, 15)}`;
    case "propose":
      if (current < 75) {
        return `${partner.name} isn't ready yet. Reach 75% romance first (currently ${current}%).`;
      }
      p.partner_id = partner.id;
      p.partner_status = current >= 95 ? "Married" : "Steady Partner";
      p.happiness = 100;
      world.announce(`${p.name} and ${partner.name} are now ${p.partner_status === "Married" ? "married" : "going steady"}. Congratulations!`);
      return (
        `${partner.name} said yes! You're now ${p.partner_status === "Married" ? "married" : "going steady"}. ` +
        "Your partner pays 35% of your mortgage and lifts your mood each morning."
      );
    default:
      return null;
  }
}

/** Advances to the next morning and posts the day's household expenses. */
function sleep(p: Profile, world: ActionWorld) {
  const tier = HOUSE_TIERS[p.house_tier] ?? HOUSE_TIERS[0];
  const has = (id: string) => p.furniture.includes(id);
  const billsPaid = billsTotal(p) === 0;
  const bills = p.bills_due;
  p.day += 1;
  p.energy = tier.max_energy + (has("midcentury_sofa") ? 15 : 0);
  p.jobs_done_today = [];
  const mortgage = tier.daily_mortgage * (p.partner_id ? 0.65 : 1) * (billsPaid ? 1 : 1.15);
  p.bills_due = {
    mortgage: round2(bills.mortgage + mortgage),
    utilities: round2(bills.utilities + tier.daily_utilities),
    groceries: round2(bills.groceries + (has("turquoise_fridge") ? 4 : 6)),
    claims: bills.claims,
  };
  const mood = (has("hifi_radio") ? 8 : 0) + (p.partner_id ? 10 : 0) - (billsPaid ? 0 : 10) + civicRank(p).mood;
  p.happiness = Math.min(100, Math.max(30, p.happiness + mood));
  p.health = 100;
  world.startMorning();
  setCheckpoint(p);
  return `Good morning! It's Day ${p.day}. Your new bills have arrived, and your game is saved.`;
}

// --- Looking after the town --------------------------------------------------

/** Standing in town, earned by repairs and gifts. Each rank lifts the morning mood. */
export const CIVIC_RANKS = [
  { points: 0, title: "Newcomer", mood: 0 },
  { points: 10, title: "Good Neighbor", mood: 2 },
  { points: 40, title: "Town Volunteer", mood: 4 },
  { points: 100, title: "Pillar of Maplewood", mood: 6 },
  { points: 250, title: "Keeper of the Key to the City", mood: 10 },
];

const civicRank = (p: Profile) => CIVIC_RANKS.findLast((r) => p.civic >= r.points) ?? CIVIC_RANKS[0];

function addCivic(p: Profile, points: number, world: ActionWorld) {
  const before = civicRank(p);
  p.civic += points;
  const rank = civicRank(p);
  if (rank !== before) world.announce(`${p.name} has earned the title ${rank.title}.`);
}

/** One round of hands-on work. `points` is condition restored, or percent of a project. */
const WORK_ROUND = { energy: 4, points: 25, project: 3, pay: 1.25, reach: 95, mood: 1 };
const SITE_KINDS: SiteKind[] = ["building", "pothole", "lamp", "tree", "project"];

function helpRepair(p: Profile, msg: Message, world: ActionWorld) {
  const { town } = world;
  const kind = SITE_KINDS.find((k) => k === msg.kind);
  const id = String(msg.id);
  const site = kind && town.site(kind, id);
  if (!kind || !site) return "Someone just finished that job.";
  if (world.inCar) return "Get out of the car to lend a hand.";
  const building = kind === "building" || kind === "project" ? town.placeOf(id) : undefined;
  const distance = building ? distanceTo(building, world.x, world.y) : Math.hypot(site.x - world.x, site.y - world.y);
  if (distance > WORK_ROUND.reach) return "Walk closer to lend a hand.";
  if (p.energy < WORK_ROUND.energy) return "Too tired to help. Get some rest first.";
  const done = town.work(kind, id, kind === "project" ? WORK_ROUND.project : WORK_ROUND.points);
  if (done <= 0) {
    return kind === "project" ? "No money for materials yet. A donation at the notice board will get this started." : "This is already in good condition.";
  }
  p.energy -= WORK_ROUND.energy;
  addCivic(p, 1, world);
  // Wages come out of the town fund, so they stop when it is empty.
  const pay = Math.min(WORK_ROUND.pay, Math.floor(town.state.fund * 100) / 100);
  if (pay > 0) {
    town.state.fund -= pay;
    earn(p, "Public Works Wages", pay);
  }
  const after = town.site(kind, id);
  if (after && after.c < 100) return null;
  cheer(p, 4);
  if (kind === "project" || kind === "building") world.announce(`${p.name} helped finish a job: ${site.name}.`);
  return `Job done: ${site.name}. The town thanks you.`;
}

const GIFTS = [5, 20, 50];

function donate(p: Profile, msg: Message, world: ActionWorld) {
  const amount = GIFTS.find((g) => g === msg.amount);
  if (!amount) return null;
  if (p.cash < amount) return `You don't have ${usd(amount)} to donate.`;
  const cause = world.town.donate(msg.project_id, amount);
  if (!cause) return "That project is already finished.";
  spend(p, `Donation: ${cause}`, amount);
  addCivic(p, amount / 5, world);
  cheer(p, Math.min(8, amount / 5));
  // The town keeps a gift even if the giver later dies and restarts from a save.
  if (p.checkpoint) {
    p.checkpoint.cash = Math.max(0, round2(p.checkpoint.cash - amount));
    p.checkpoint.civic = p.civic;
  }
  world.announce(`${p.name} donated ${usd(amount)} to a town cause: ${cause}.`);
  return `Thank you. Your ${usd(amount)} donation supports: ${cause}.`;
}

function eatPie(p: Profile, { town }: ActionWorld) {
  if (!town.isBuilt("pie_shop")) return null;
  const cap = (HOUSE_TIERS[p.house_tier] ?? HOUSE_TIERS[0]).max_energy;
  if (p.energy >= cap) return "You already have full energy.";
  if (p.cash < 2) return "You need $2.00 for pie and coffee.";
  spend(p, "Pie and Coffee", 2);
  p.energy = Math.min(cap, p.energy + 20);
  return `Cherry pie and hot coffee. Your energy is up to ${Math.round(p.energy)}.`;
}

function seeDoctor(p: Profile, { town }: ActionWorld) {
  if (!town.isBuilt("clinic")) return null;
  if (p.health >= 100) return "The doctor gives you a clean bill of health.";
  if (p.cash < 6) return "You need $6.00 to see the doctor.";
  spend(p, "Doctor's Visit", 6);
  p.health = 100;
  return "The doctor patched you up. Your health is fully restored.";
}

function playBall(p: Profile, { town }: ActionWorld) {
  if (!town.isBuilt("ballpark")) return null;
  if (p.energy < 10) return "You're too tired for baseball. Get some rest first.";
  p.energy -= 10;
  cheer(p, 12);
  return pick(["You hit one over the fence!", "You made a diving catch at third base!", "You struck out, but what a game!"]) + " Your mood improved by 12.";
}

// --- Looks, paint and travel ---------------------------------------------------

/** Restyling is free; hats and jackets have to be owned. */
function setLook(p: Profile, msg: Message) {
  const wanted = (typeof msg.look === "object" && msg.look !== null ? msg.look : {}) as Record<string, unknown>;
  const index = (key: "skin" | "hair" | "style" | "pants", options: readonly unknown[]) => {
    const n = wanted[key];
    if (typeof n === "number" && Number.isInteger(n) && n >= 0 && n < options.length) p.look[key] = n;
  };
  index("skin", SKINS);
  index("hair", HAIR_COLORS);
  index("style", HAIR_STYLES);
  index("pants", PANTS);
  for (const slot of ["hat", "top"] as const) {
    const id = wanted[slot];
    if (id === "" || (typeof id === "string" && p.wardrobe.includes(id) && GARMENTS.some((g) => g.id === id && g.slot === slot))) p.look[slot] = id;
  }
  if (typeof wanted.shirt === "string" && SHIRTS.includes(wanted.shirt)) p.avatar_color = wanted.shirt;
  return null;
}

function buyGarment(p: Profile, msg: Message, world: ActionWorld) {
  const item = GARMENTS.find((g) => g.id === msg.item_id);
  if (!item) return null;
  if (p.wardrobe.includes(item.id)) return `You already own the ${item.name}.`;
  const shop = atDoor("clothing", world.x, world.y, (id) => world.town.isBuilt(id));
  if (shop?.id !== item.shop) return `The ${item.name} is sold at ${ALL_BUILDINGS.find((b) => b.id === item.shop)?.name}.`;
  if (p.cash < item.price) return `You need ${usd(item.price)} for the ${item.name}.`;
  spend(p, `Bought ${item.name}`, item.price);
  p.wardrobe.push(item.id);
  p.look[item.slot] = item.id;
  cheer(p, 5);
  return `You're now wearing your new ${item.name}.`;
}

function paintCar(p: Profile, msg: Message, world: ActionWorld) {
  const paint = CAR_PAINTS.find((c) => c.color === msg.color);
  if (!paint) return null;
  if (!carAtGarage(world)) return "Bring the car to Rocket Motors for a paint job.";
  if (p.cash < PAINT_PRICE) return `You need ${usd(PAINT_PRICE)} for a paint job.`;
  spend(p, `Paint Job: ${paint.name}`, PAINT_PRICE);
  p.car_paint[p.car_id] = paint.color;
  cheer(p, 4);
  return `Your car is now ${paint.name} and looks brand new.`;
}

function restAtInn(p: Profile, world: ActionWorld) {
  const inn = atDoor("inn", world.x, world.y, (id) => world.town.isBuilt(id));
  if (!inn) return null;
  const cap = (HOUSE_TIERS[p.house_tier] ?? HOUSE_TIERS[0]).max_energy;
  if (p.energy >= cap && p.health >= 100) return "You're already well rested.";
  if (p.cash < 5) return "You need $5.00 for a room.";
  spend(p, `Room at ${inn.name}`, 5);
  p.energy = Math.max(p.energy, Math.min(cap, p.energy + 50));
  p.health = Math.min(100, p.health + 20);
  return `You had a good nap. Your energy is now ${Math.round(p.energy)}.`;
}

/** Your car comes along, so nobody is stranded. The way home is free for the same reason. */
function travel(p: Profile, msg: Message, world: ActionWorld) {
  const isBuilt = (id: string) => world.town.isBuilt(id);
  const to = WORLDS.find((w) => w.id === msg.to);
  if (!to || to === worldAt(world.x) || !isOpen(to, isBuilt)) return null;
  if (world.inCar || !atDoor("station", world.x, world.y, isBuilt)) return "Tickets are sold inside the station.";
  const fare = to === WORLDS[0] ? 0 : TICKET;
  if (p.cash < fare) return `You need ${usd(fare)} for a ticket to ${to.name}.`;
  if (fare) spend(p, `Ticket to ${to.name}`, fare);
  world.place({ ...to.arrive, in_car: false });
  return `Welcome to ${to.name}! Your car is parked nearby.`;
}

/** Applies one player action to their profile and returns the toast to show. */
export function applyAction(p: Profile, msg: Message, world: ActionWorld): string | null {
  switch (msg.action) {
    case "complete_job": return completeJob(p, msg, world);
    case "start_delivery": return startRoute(p, msg, world);
    case "cancel_route":
      p.active_delivery = null;
      return "Job canceled.";
    case "set_look": return setLook(p, msg);
    case "buy_garment": return buyGarment(p, msg, world);
    case "paint_car": return paintCar(p, msg, world);
    case "rest_inn": return restAtInn(p, world);
    case "travel": return travel(p, msg, world);
    case "deliver_stop": return deliverStop(p, world);
    case "pay_bills": return payBills(p);
    case "buy_furniture": return buyFurniture(p, msg);
    case "upgrade_house": return upgradeHouse(p);
    case "refuel": return refuel(p);
    case "buy_car": return buyCar(p, msg, world);
    case "repair_car": return repairCar(p, world);
    case "tow_car": return towCar(p, world);
    case "pay_claims": return payClaims(p);
    case "eat_meal": return eatMeal(p);
    case "save_game": return saveGame(p, world);
    case "social_partner": return socialize(p, msg, world);
    case "sleep_next_day": return sleep(p, world);
    case "help_repair": return helpRepair(p, msg, world);
    case "donate": return donate(p, msg, world);
    case "eat_pie": return eatPie(p, world);
    case "see_doctor": return seeDoctor(p, world);
    case "play_ball": return playBall(p, world);
    default: return null;
  }
}
