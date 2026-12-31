import { createHash, pbkdf2, randomBytes, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { and, eq } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { players } from "../../db/schema.js";
import type { Report } from "./accidents.js";
import { HAIR_STYLES, PANTS, SHIRTS, SKINS, type Look } from "./catalog.js";
import { CARS, HOME_SPAWN, PARTNERS } from "./world-data.js";

export interface Profile {
  name: string;
  avatar_color: string;
  x: number;
  y: number;
  angle: number;
  in_car: boolean;
  car_x: number;
  car_y: number;
  car_angle: number;
  car_id: string;
  owned_cars: string[];
  fuel: number;
  cash: number;
  day: number;
  energy: number;
  happiness: number;
  house_tier: number;
  furniture: string[];
  bills_due: { mortgage: number; utilities: number; groceries: number; claims: number };
  ledger: { day: number; label: string; amount: number }[];
  jobs_done_today: string[];
  total_shifts: number;
  romance: Record<string, number>;
  partner_id: string | null;
  partner_status: string;
  /** `job` is missing on mail routes from older saves. */
  active_delivery: { stops: { id: string; name: string; x: number; y: number }[]; done: number; reward: number; job?: string } | null;
  look: Look;
  /** Garments owned. */
  wardrobe: string[];
  /** Colors by car id, for cars that were repainted. */
  car_paint: Record<string, string>;
  health: number;
  /** Damage points (0 to 100) by car id. */
  car_damage: Record<string, number>;
  accidents: ({ day: number } & Report)[];
  /** Community points for repairs and donations. */
  civic: number;
  /** The last save point, restored when the player dies. */
  checkpoint: Checkpoint | null;
}

type Checkpoint = Omit<Profile, "checkpoint">;

const FIRST_COLORS = 6;

/** Looks as sent to other players on every tick, so keep it short. */
export const packLook = (l: Look) => [l.skin, l.hair, l.style, l.pants, l.hat, l.top].join("|");

export const carColor = (p: Profile) => p.car_paint[p.car_id] ?? (CARS[p.car_id] ?? CARS.coupe_52).color;

export function defaultProfile(name: string): Profile {
  const hash = parseInt(createHash("md5").update(name).digest("hex").slice(0, 6), 16);
  return {
    name,
    avatar_color: SHIRTS[hash % FIRST_COLORS],
    look: {
      skin: (hash >> 3) % SKINS.length, hair: (hash >> 6) % 5, style: (hash >> 9) % (HAIR_STYLES.length - 1),
      pants: (hash >> 12) % PANTS.length, hat: "", top: "",
    },
    wardrobe: [],
    car_paint: {},
    ...HOME_SPAWN,
    car_id: "coupe_52",
    owned_cars: ["coupe_52"],
    fuel: 100,
    cash: 85,
    day: 1,
    energy: 100,
    happiness: 75,
    house_tier: 0,
    furniture: [],
    bills_due: { mortgage: 12, utilities: 4, groceries: 6, claims: 0 },
    ledger: [{ day: 1, label: "Starting Savings", amount: 85 }],
    jobs_done_today: [],
    total_shifts: 0,
    romance: Object.fromEntries(PARTNERS.map((p) => [p.id, 10])),
    partner_id: null,
    partner_status: "Single", // Single | Steady Partner | Married
    active_delivery: null,
    health: 100,
    car_damage: {},
    accidents: [],
    civic: 0,
    checkpoint: null,
  };
}

/** Fills in anything a save from an older version lacks. */
export function restoreProfile(name: string, state: Partial<Profile> | undefined): Profile {
  const fresh = defaultProfile(name);
  const profile: Profile = { ...fresh, ...state, name };
  profile.bills_due = { ...fresh.bills_due, ...state?.bills_due };
  profile.look = { ...fresh.look, ...state?.look };
  if (profile.checkpoint) {
    // A save point from an older version lacks the same things.
    const { checkpoint: _, ...defaults } = fresh;
    profile.checkpoint = { ...defaults, ...profile.checkpoint };
  } else setCheckpoint(profile);
  return profile;
}

export function setCheckpoint(p: Profile) {
  const { checkpoint: _, ...state } = p;
  p.checkpoint = structuredClone(state);
}

/** Rewinds everything to the last save point and wakes the player at home, healed. */
export function revertToCheckpoint(p: Profile) {
  if (!p.checkpoint) return;
  Object.assign(p, structuredClone(p.checkpoint), HOME_SPAWN, { health: 100 });
}

/** What the client needs to know: the save point is as large as the profile itself. */
export function forClient(p: Profile) {
  const { checkpoint, ...rest } = p;
  return { ...rest, saved: checkpoint && { day: checkpoint.day, cash: checkpoint.cash } };
}

const pbkdf2Async = promisify(pbkdf2);
const derive = (pin: string, salt: Buffer) => pbkdf2Async(pin, salt, 100_000, 32, "sha256");

async function hashPin(pin: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${(await derive(pin, salt)).toString("hex")}`;
}

async function verifyPin(pin: string, stored: string): Promise<boolean> {
  const [salt, expected] = stored.split(":").map((part) => Buffer.from(part, "hex"));
  if (!salt?.length || expected?.length !== 32) return false;
  return timingSafeEqual(await derive(pin, salt), expected);
}

type AuthResult = { ok: true } | { ok: false; error: string; badPin?: boolean };

/** Signs in an existing citizen or registers a new one. */
export async function authenticate(name: string, pin: string): Promise<AuthResult> {
  const db = getDb();
  const find = async () => {
    const rows = await db
      .select({ passHash: players.passHash })
      .from(players)
      .where(eq(players.name, name));
    return rows[0];
  };

  let row = await find();
  if (!row) {
    if (pin && pin.length < 4) {
      return { ok: false, error: "Your PIN must be at least 4 characters. You can also leave it blank." };
    }
    const created = await db
      .insert(players)
      .values({
        name,
        state: { ...defaultProfile(name) },
        passHash: pin ? await hashPin(pin) : "",
      })
      .onConflictDoNothing()
      .returning({ name: players.name });
    if (created.length) return { ok: true };
    row = await find(); // Someone else registered this name a moment ago.
  }

  if (row?.passHash) {
    if (!pin) {
      return { ok: false, error: "This name is protected by a PIN. Enter the PIN to sign in, or choose another name." };
    }
    if (!(await verifyPin(pin, row.passHash))) {
      return { ok: false, error: "That PIN is incorrect for this name.", badPin: true };
    }
  } else if (pin) {
    if (pin.length < 4) return { ok: false, error: "Your PIN must be at least 4 characters." };
    const claimed = await db
      .update(players)
      .set({ passHash: await hashPin(pin) })
      .where(and(eq(players.name, name), eq(players.passHash, "")))
      .returning({ name: players.name });
    if (!claimed.length) return { ok: false, error: "That PIN is incorrect for this name." };
  }
  return { ok: true };
}

// Writes for one citizen run in order, so an older save can't land on top of a
// newer one, and a sign-in reads only after that citizen's last save.
const pendingSaves = new Map<string, Promise<void>>();

export function saveProfile(profile: Profile): Promise<void> {
  const { name } = profile;
  const state = structuredClone(profile);
  const write = async () => {
    for (let attempt = 1; ; attempt++) {
      try {
        await getDb()
          .update(players)
          .set({ state: { ...state }, updatedAt: new Date() })
          .where(eq(players.name, name));
        return;
      } catch (err) {
        if (attempt >= 3) {
          console.error("Could not save a citizen:", err);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 300 * attempt));
      }
    }
  };
  const save = (pendingSaves.get(name) ?? Promise.resolve()).then(write).finally(() => {
    if (pendingSaves.get(name) === save) pendingSaves.delete(name);
  });
  pendingSaves.set(name, save);
  return save;
}

export async function flushSaves(): Promise<void> {
  await Promise.all(pendingSaves.values());
}

export async function loadProfile(name: string): Promise<Profile> {
  await pendingSaves.get(name);
  const [row] = await getDb()
    .select({ state: players.state })
    .from(players)
    .where(eq(players.name, name));
  return restoreProfile(name, row?.state as Partial<Profile> | undefined);
}
