import { timingSafeEqual } from "node:crypto";
import { WebSocket } from "ws";
import {
  carDamage, damageFrom, hitCar, hitObstacle, hitPedestrian, hitPothole, struckOnFoot, TOW_FEE, WRECKED, type Mover, type Report,
} from "./accidents.js";
import { ALL_ROUTES, applyAction, CIVIC_RANKS, type Message, type Placement } from "./actions.js";
import {
  CAR_PAINTS, GARMENTS, HAIR_COLORS, HAIR_STYLES, PAINT_PRICE, PANTS, SHIRTS, SKINS,
} from "./catalog.js";
import { pick, round1, round2, SimulatedCitizen, uniform, type Entity, type Obstacle } from "./citizens.js";
import {
  authenticate, carColor, defaultProfile, forClient, loadProfile, packLook, revertToCheckpoint, saveProfile, type Profile,
} from "./profile.js";
import { loadTown, saveTown } from "./town-store.js";
import { distanceTo, Town, type SiteKind } from "./town.js";
import { Worker, WORKERS } from "./workers.js";
import {
  AOI_RADIUS, CARS, CELL_SIZE, FURNITURE_ITEMS, GARAGE_DOOR, GARAGE_LOT, GARAGE_RADIUS,
  HOME_SPAWN, HOUSE_TIERS, LAMPS, LOTS, PARTNERS, ROADS, SAFE_ZONES, TREES,
} from "./world-data.js";
import { AREAS, atlas, clampTo, worldAt } from "./worlds.js";

const TICK_HZ = 20;
const TICK_MS = 1000 / TICK_HZ;
const HEARTBEAT_TICKS = 30 * TICK_HZ;
const MAX_BOTS = 400;
const JOIN_TIMEOUT_MS = 120_000;
const MAX_MESSAGES_PER_SECOND = 80;
const MAX_BAD_PINS = 8;
const BAD_PIN_WINDOW_MS = 10 * 60_000;

/** Close code telling the client that the same citizen signed in elsewhere. */
const CLOSE_REPLACED = 4001;
const CLOSE_NOT_JOINED = 4002;

function envInt(name: string, fallback: number, min: number, max: number) {
  const value = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isNaN(value) ? fallback : Math.max(min, Math.min(max, value));
}

// Netlify allows a couple of hundred WebSockets per server instance.
const MAX_CLIENTS = envInt("MAX_CLIENTS", 150, 1, 180);
const INITIAL_BOTS = envInt("INITIAL_BOTS", 14, 0, 100);
const PUBLIC_BENCH = ["1", "true", "yes"].includes((process.env.ALLOW_PUBLIC_BENCH ?? "").toLowerCase());
const BENCH_ADMIN_KEY = process.env.BENCH_ADMIN_KEY ?? "";

function canUseBench(key: unknown): boolean {
  if (PUBLIC_BENCH) return true;
  if (!BENCH_ADMIN_KEY || typeof key !== "string") return false;
  const given = Buffer.from(key);
  const expected = Buffer.from(BENCH_ADMIN_KEY);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function num(value: unknown, fallback: number, min = -Infinity, max = Infinity): number {
  const n = Number(value ?? fallback);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

const cleanText = (value: unknown, max: number) =>
  (typeof value === "string" ? value : "").trim().slice(0, max).trim();

const WORLD = atlas({
  cars: CARS,
  house_tiers: HOUSE_TIERS, furniture: FURNITURE_ITEMS, partners: PARTNERS,
  safe_zones: SAFE_ZONES, garage: { ...GARAGE_LOT, door: GARAGE_DOOR, radius: GARAGE_RADIUS }, tow_fee: TOW_FEE,
  driveway: { x: HOME_SPAWN.car_x, y: HOME_SPAWN.car_y },
  lots: LOTS, trees: TREES, lamps: LAMPS, civic_ranks: CIVIC_RANKS,
  routes: ALL_ROUTES, paints: CAR_PAINTS, paint_price: PAINT_PRICE,
  looks: { skins: SKINS, hair: HAIR_COLORS, styles: HAIR_STYLES, shirts: SHIRTS, pants: PANTS, garments: GARMENTS },
});

/** Townspeople who appear when a district or world first opens. */
const LOCALS = 5;

const TOWN_SAVE_TICKS = 30 * TICK_HZ;
/** Town changes go out at most this often. */
const TOWN_SEND_TICKS = TICK_HZ;
const HELP_COOLDOWN_MS = 500;
const POTHOLE_COOLDOWN_MS = 1200;
/** Town property a car can break. */
const BREAKABLE: SiteKind[] = ["building", "lamp", "tree"];

/** One collision is reported by both drivers, and again while the cars still touch. */
const CRASH_COOLDOWN_MS = 2500;
const WALL_COOLDOWN_MS = 600;
/** How far apart two sides may look when one is a moving picture of the other. */
const CRASH_REACH = 170;

class Session {
  x: number;
  y: number;
  angle: number;
  inCar: boolean;
  carX: number;
  carY: number;
  carAngle: number;
  chatBubble = "";
  chatUntil = 0;
  lastChat = 0;
  lastWallHit = 0;
  lastPothole = 0;
  lastHelp = 0;
  /** The version of the town this player last received. */
  townVersion = 0;
  /** Bumped whenever the server moves the player; older reports are ignored. */
  placeSeq = 0;
  private speeds: { at: number; v: number }[] = [];

  constructor(
    readonly id: string,
    readonly socket: WebSocket,
    readonly profile: Profile,
    readonly isBot: boolean,
    private readonly town: Town,
  ) {
    ({ x: this.x, y: this.y } = this.inBounds(profile.x, profile.y));
    this.angle = profile.angle;
    this.inCar = profile.in_car;
    this.carX = profile.car_x;
    this.carY = profile.car_y;
    this.carAngle = profile.car_angle;
  }

  get mover(): Mover {
    const now = Date.now();
    // Use the speed just before the impact: the client may have bounced already.
    const recent = this.inCar ? this.speeds.filter((s) => now - s.at < 350) : [];
    const speed = recent.reduce((best, s) => (Math.abs(s.v) > Math.abs(best) ? s.v : best), 0);
    return { x: this.carX, y: this.carY, angle: this.carAngle, speed };
  }

  get speed() {
    return this.inCar ? (this.speeds.at(-1)?.v ?? 0) : 0;
  }

  forgetSpeed() {
    this.speeds = [];
  }

  isCurrent(msg: Message) {
    return num(msg.ps, 0) === this.placeSeq;
  }

  place(spot: Partial<Placement>) {
    this.placeSeq++;
    this.speeds = [];
    this.x = spot.x ?? this.x;
    this.y = spot.y ?? this.y;
    this.angle = spot.angle ?? this.angle;
    this.inCar = spot.in_car ?? this.inCar;
    this.carX = spot.car_x ?? this.carX;
    this.carY = spot.car_y ?? this.carY;
    this.carAngle = spot.car_angle ?? this.carAngle;
  }

  get placement() {
    return {
      seq: this.placeSeq, x: this.x, y: this.y, angle: this.angle, in_car: this.inCar,
      car_x: this.carX, car_y: this.carY, car_angle: this.carAngle,
    };
  }

  /** Only a ticket leads to another world, so stay within the current one. */
  private inBounds(x: number, y: number) {
    return clampTo(worldAt(this.x ?? x), (id) => this.town.isBuilt(id), x, y);
  }

  move(msg: Message) {
    if (!this.isCurrent(msg)) return;
    const top = (CARS[this.profile.car_id] ?? CARS.coupe_52).max_speed;
    this.speeds = [...this.speeds, { at: Date.now(), v: num(msg.v, 0, -top, top) }].slice(-10);
    ({ x: this.x, y: this.y } = this.inBounds(num(msg.x, this.x), num(msg.y, this.y)));
    this.angle = num(msg.a, this.angle);
    if (msg.drv !== undefined) this.inCar = Boolean(msg.drv);
    ({ x: this.carX, y: this.carY } = this.inBounds(num(msg.cx, this.carX), num(msg.cy, this.carY)));
    this.carAngle = num(msg.ca, this.carAngle);
    this.profile.fuel = num(msg.fuel, this.profile.fuel, 0, 150);
  }

  /** Copies the live position into the profile and persists it. */
  save() {
    Object.assign(this.profile, {
      x: round1(this.x), y: round1(this.y), angle: round2(this.angle), in_car: this.inCar,
      car_x: round1(this.carX), car_y: round1(this.carY), car_angle: round2(this.carAngle),
    });
    if (!this.isBot) void saveProfile(this.profile);
  }

  entity(now: number): Entity {
    return {
      id: this.id, n: this.profile.name,
      x: round1(this.x), y: round1(this.y), a: round2(this.angle), c: this.profile.avatar_color,
      drv: this.inCar ? 1 : 0,
      cx: round1(this.carX), cy: round1(this.carY), ca: round2(this.carAngle),
      cc: carColor(this.profile), ck: (CARS[this.profile.car_id] ?? CARS.coupe_52).body, lk: packLook(this.profile.look),
      bot: this.isBot ? 1 : 0, say: now < this.chatUntil ? this.chatBubble : "",
      v: Math.round(this.speed), dmg: carDamage(this.profile),
    };
  }
}

/** The authoritative 20 Hz world. It only ticks while someone is playing. */
export class Game {
  private sessions = new Map<string, Session>();
  private bots: SimulatedCitizen[] = [];
  private nextId = 1;
  private aoiEnabled = true;
  private town: Town | undefined;
  private townLoading: Promise<Town> | undefined;
  private townSavedVersion = 0;
  private stoppedAt = 0;
  private statuses = "";
  private workers = WORKERS.map((def) => new Worker(def));
  /** Lots whose new residents have moved in. */
  private settled = new Set<string>();
  private chatLog: { ts: string; sender: string; text: string; kind: string }[] = [];
  private timer: NodeJS.Timeout | undefined;
  private lastTickAt = 0;
  private alive = new WeakMap<WebSocket, boolean>();
  private crashes = new Map<string, number>();
  private badPins = new Map<string, { count: number; resetAt: number }>();

  private tickHistory: number[] = [];
  private tickMs = 0;
  private avgTickMs = 0;
  private ticks = 0;
  private cullPct = 0;
  private bytes = 0;
  private bytesPerSecond = 0;
  private bandwidthAt = performance.now();

  constructor() {
    this.spawnBots(INITIAL_BOTS);
  }

  get playerCount() {
    return this.sessions.size;
  }

  get tickCount() {
    return this.ticks;
  }

  metrics() {
    return {
      tick_ms: round2(this.tickMs),
      avg_tick_ms: round2(this.avgTickMs),
      tick_hz: TICK_HZ,
      connected_clients: this.sessions.size,
      simulated_bots: this.bots.length,
      total_entities: this.sessions.size + this.bots.length + this.workers.length,
      aoi_enabled: this.aoiEnabled,
      aoi_cull_pct: round1(this.cullPct),
      bandwidth_kbps: round2(this.bytesPerSecond / 1024),
      total_ticks: this.ticks,
    };
  }

  private spawnBots(count: number, roads?: (typeof AREAS)[number]["roads"]) {
    for (let i = 0; i < count && this.bots.length < MAX_BOTS; i++) {
      this.bots.push(new SimulatedCitizen(`bot_${this.nextId++}`, roads));
    }
  }

  /** The town is loaded once per server, by whoever joins first. */
  private openTown(): Promise<Town> {
    this.townLoading ??= loadTown().then(
      (saved) => {
        const town = new Town(saved?.state, (text) => this.broadcastChat("Maplewood Gazette", text, "news"));
        if (saved) town.catchUp(Date.now() - saved.savedAt.getTime());
        this.town = town;
        return town;
      },
      (err) => {
        this.townLoading = undefined; // Let the next visitor try again.
        throw err;
      },
    );
    return this.townLoading;
  }

  private saveTownNow(force = false) {
    if (!this.town || (!force && this.town.version === this.townSavedVersion)) return;
    this.townSavedVersion = this.town.version;
    void saveTown(this.town.state);
  }

  private townView(town: Town) {
    return {
      ...town.view(),
      workers: this.workers.filter((w) => w.isEmployed(town)).map((w) => ({ name: w.name, title: w.def.title, status: w.status(town) })),
    };
  }

  private send(socket: WebSocket, payload: unknown) {
    if (socket.readyState !== WebSocket.OPEN) return;
    const text = JSON.stringify(payload);
    this.bytes += Buffer.byteLength(text);
    socket.send(text);
  }

  private broadcastChat(sender: string, text: string, kind = "chat") {
    const entry = { ts: new Date().toISOString().slice(11, 16), sender, text, kind };
    this.chatLog = [...this.chatLog, entry].slice(-40);
    for (const s of this.sessions.values()) this.send(s.socket, { type: "chat", entry });
  }

  // --- Connections -------------------------------------------------------

  connect(socket: WebSocket, ip: string) {
    let session: Session | undefined;
    let joining = false;
    let windowStart = 0;
    let received = 0;

    this.alive.set(socket, true);
    socket.on("pong", () => this.alive.set(socket, true));
    socket.on("error", () => socket.terminate());

    // An open socket keeps the server running, so don't hold ones nobody plays on.
    const joinTimer = setTimeout(() => socket.close(CLOSE_NOT_JOINED, "No citizen joined"), JOIN_TIMEOUT_MS);

    socket.on("message", (data, isBinary) => {
      if (isBinary) return;
      const now = Date.now();
      if (now - windowStart >= 1000) {
        windowStart = now;
        received = 0;
      }
      if (++received > MAX_MESSAGES_PER_SECOND) return;

      let msg: Message;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return;
      }
      if (!msg || typeof msg !== "object") return;

      if (session) {
        this.handle(session, msg);
      } else if (msg.type === "join" && !joining) {
        joining = true;
        this.join(socket, msg, ip)
          .then((joined) => {
            session = joined;
            if (session) clearTimeout(joinTimer);
          })
          .catch((err) => {
            console.error("Join failed:", err);
            this.rejectJoin(socket, "Town Hall couldn't open your records. Please try again in a moment.");
          })
          .finally(() => {
            joining = false;
          });
      }
    });

    socket.on("close", () => {
      clearTimeout(joinTimer);
      if (session) this.leave(session);
    });
  }

  private rejectJoin(socket: WebSocket, message: string) {
    this.send(socket, { type: "auth_error", message });
  }

  private async join(socket: WebSocket, msg: Message, ip: string): Promise<Session | undefined> {
    const id = `p_${this.nextId++}`;
    const name = cleanText(msg.name, 18) || `Citizen_${id}`;
    const isBot = Boolean(msg.is_bot);
    const isFull = () =>
      this.sessions.size >= MAX_CLIENTS && (isBot || !this.findPlayer(name));

    if (isFull()) {
      this.rejectJoin(socket, "Maplewood is currently at capacity. Try again shortly.");
      return;
    }

    const town = await this.openTown();
    let profile: Profile;
    if (isBot) {
      if (!canUseBench(msg.admin_key)) {
        this.rejectJoin(socket, "Load-test bots require admin_key on this server.");
        return;
      }
      profile = defaultProfile(name);
      const road = pick(ROADS);
      profile.x = profile.car_x = uniform(road.x + 50, road.x + road.w - 50);
      profile.y = profile.car_y = uniform(road.y + 25, road.y + road.h - 25);
      profile.in_car = true;
    } else {
      if (!(await this.signIn(socket, name, cleanText(msg.pin, 32), ip))) return;
      // Save and close this citizen's other tab before reading their records.
      this.replaceExisting(name);
      profile = await loadProfile(name);
      this.replaceExisting(name);
      if (socket.readyState !== WebSocket.OPEN) return;
    }

    const session = new Session(id, socket, profile, isBot, town);
    this.sessions.set(id, session);
    this.start();
    this.send(socket, {
      type: "welcome", id, profile: forClient(profile), public_bench: PUBLIC_BENCH, world: WORLD,
      chat_log: this.chatLog, town: this.townView(town),
    });
    session.townVersion = town.version;
    if (!isBot) this.broadcastChat("Town Bell", `${name} arrived in Maplewood, 1955!`, "news");
    return session;
  }

  private async signIn(socket: WebSocket, name: string, pin: string, ip: string): Promise<boolean> {
    const now = Date.now();
    const key = `${ip}\n${name}`;
    for (const [k, v] of this.badPins) if (v.resetAt <= now) this.badPins.delete(k);
    if (pin && (this.badPins.get(key)?.count ?? 0) >= MAX_BAD_PINS) {
      this.rejectJoin(socket, "Too many incorrect PINs. Wait ten minutes and try again.");
      return false;
    }
    const result = await authenticate(name, pin);
    if (result.ok) {
      this.badPins.delete(key);
      return true;
    }
    if (result.badPin) {
      const entry = this.badPins.get(key) ?? { count: 0, resetAt: now + BAD_PIN_WINDOW_MS };
      entry.count += 1;
      this.badPins.set(key, entry);
    }
    this.rejectJoin(socket, result.error);
    return false;
  }

  private findPlayer(name: string): Session | undefined {
    for (const s of this.sessions.values()) if (!s.isBot && s.profile.name === name) return s;
  }

  private replaceExisting(name: string) {
    const existing = this.findPlayer(name);
    if (!existing) return;
    this.leave(existing, false);
    existing.socket.close(CLOSE_REPLACED, "Signed in elsewhere");
  }

  private leave(session: Session, announce = true) {
    if (!this.sessions.delete(session.id)) return;
    session.save();
    if (announce && !session.isBot) {
      this.broadcastChat("Town Bell", `${session.profile.name} stepped away from Maplewood.`, "news");
    }
    if (this.sessions.size === 0) this.stop();
  }

  /** Saves everyone and asks clients to reconnect to the next instance. */
  shutdown() {
    this.stop();
    for (const session of this.sessions.values()) {
      session.save();
      session.socket.close(1012, "Server restarting");
    }
    this.sessions.clear();
  }

  // --- Messages ----------------------------------------------------------

  private handle(session: Session, msg: Message) {
    if (!this.sessions.has(session.id)) return;
    switch (msg.type) {
      case "move":
        session.move(msg);
        break;
      case "ping":
        this.send(session.socket, { type: "pong", ts: num(msg.ts, 0) });
        break;
      case "crash":
        this.crash(session, msg);
        break;
      case "chat": {
        const now = Date.now();
        const text = cleanText(msg.text, 120);
        if (!text || now - session.lastChat < 750) return;
        session.lastChat = now;
        session.chatBubble = text;
        session.chatUntil = now + 5000;
        this.broadcastChat(session.profile.name, text);
        break;
      }
      case "action": {
        const { profile, placeSeq } = session;
        const { town } = this;
        if (!town) return;
        if (msg.action === "help_repair") {
          if (Date.now() - session.lastHelp < HELP_COOLDOWN_MS) return;
          session.lastHelp = Date.now();
        }
        const toast = String(msg.action).startsWith("bench_")
          ? this.bench(msg)
          : applyAction(profile, msg, {
              x: session.x,
              y: session.y,
              carX: session.carX,
              carY: session.carY,
              inCar: session.inCar,
              town,
              place: (spot) => session.place(spot),
              announce: (text) => this.broadcastChat("Maplewood Gazette", text, "news"),
              startMorning: () => town.nextMorning(),
            });
        session.save();
        this.send(session.socket, {
          type: "profile", profile: forClient(profile), toast,
          place: session.placeSeq === placeSeq ? undefined : session.placement,
        });
        break;
      }
    }
  }

  /** Settles a collision that a player's client reports. */
  private crash(s: Session, msg: Message) {
    if (s.isBot || !s.isCurrent(msg)) return;
    const now = Date.now();
    const top = (CARS[s.profile.car_id] ?? CARS.coupe_52).max_speed;

    if (msg.with === "wall") {
      if (!s.inCar || now - s.lastWallHit < WALL_COOLDOWN_MS) return;
      s.lastWallHit = now;
      const impact = num(msg.v, 0, 0, top);
      this.report(s, hitObstacle(s.profile, impact, this.breakProperty(s, msg, impact)), "");
      return;
    }
    if (msg.with === "pothole") {
      const hole = this.town?.state.potholes.find((p) => p.id === msg.id);
      if (!hole || !s.inCar || now - s.lastPothole < POTHOLE_COOLDOWN_MS) return;
      if (Math.hypot(hole.x - s.carX, hole.y - s.carY) > 90) return;
      s.lastPothole = now;
      const damage = hitPothole(s.profile, num(msg.v, 0, 0, top));
      if (!damage) return;
      s.save();
      this.send(s.socket, { type: "profile", profile: forClient(s.profile), toast: `Pothole! ${damage}% damage to your car.` });
      return;
    }

    const bot = this.bots.find((b) => b.id === msg.with) ?? this.workers.find((w) => w.id === msg.with && !w.isHidden() && (w.inCar || !w.indoors));
    const player = typeof msg.with === "string" ? this.sessions.get(msg.with) : undefined;
    const other = bot ?? player;
    if (!other || other === s) return;
    const otherName = bot ? bot.name : player!.profile.name;
    if (Math.hypot(other.x - s.x, other.y - s.y) > CRASH_REACH) return;
    const pair = [s.id, other.id].sort().join("|");
    if (now < (this.crashes.get(pair) ?? 0)) return;

    // Judge the positions this driver saw, which trail the server's by a moment.
    const seen = (m: Mover): Mover => ({
      ...m, x: num(msg.ox, m.x, m.x - CRASH_REACH, m.x + CRASH_REACH), y: num(msg.oy, m.y, m.y - CRASH_REACH, m.y + CRASH_REACH),
    });
    let mine: Report | null = null;
    let theirs: Report | undefined;
    if (bot && !s.inCar) {
      if (!bot.inCar || bot.v < 40) return;
      mine = struckOnFoot(s.profile, bot.name, bot.v);
      bot.crash(now, 0);
    } else if (bot && !bot.inCar) {
      const { speed } = s.mover;
      if (bot.isDown(now) || Math.abs(speed) < 40) return;
      mine = hitPedestrian(s.profile, bot.name, speed);
      bot.crash(now, 0);
    } else if (s.inCar && (bot || player!.inCar)) {
      const shared = SAFE_ZONES.some((z) => Math.hypot(s.x - z.x, s.y - z.y) < z.r);
      if (player && (shared || player.isBot)) return;
      const mover = bot ? { x: bot.x, y: bot.y, angle: bot.angle, speed: bot.v } : player!.mover;
      const result = hitCar(
        { name: s.profile.name, mover: s.mover, profile: s.profile },
        { name: otherName, mover: seen(mover), profile: player?.profile },
      );
      if (!result) return;
      mine = result.a;
      theirs = result.b;
      bot?.crash(now, damageFrom(result.impact));
    }
    if (!mine) return;
    for (const [key, until] of this.crashes) if (until <= now) this.crashes.delete(key);
    this.crashes.set(pair, now + CRASH_COOLDOWN_MS);
    s.forgetSpeed();
    this.report(s, mine, otherName);
    if (player && theirs) {
      player.forgetSpeed();
      this.report(player, theirs, s.profile.name);
    }
  }

  /** Damages the building, lamp or tree a car ran into, and prices the repair. */
  private breakProperty(s: Session, msg: Message, impact: number) {
    const kind = BREAKABLE.find((k) => k === msg.kind);
    const id = String(msg.id);
    if (!this.town || !kind || id === "home") return null;
    const building = kind === "building" ? this.town.placeOf(id) : undefined;
    const site = this.town.site(kind, id);
    if (!site) return null;
    const distance = building ? distanceTo(building, s.carX, s.carY) : Math.hypot(site.x - s.carX, site.y - s.carY);
    return distance > 90 ? null : this.town.hit(kind, id, damageFrom(impact));
  }

  private report(s: Session, report: Report | null, otherName: string) {
    if (!report) return;
    const died = s.profile.health <= 0;
    if (died) {
      revertToCheckpoint(s.profile);
      s.place(HOME_SPAWN);
      this.broadcastChat("Maplewood Gazette", `${s.profile.name} was badly hurt in an accident. Drive safely, folks!`, "news");
    } else if (report.damage > 0 && carDamage(s.profile) >= WRECKED) {
      const cause = otherName ? ` after a collision with ${otherName}` : "";
      this.broadcastChat("Maplewood Gazette", `${s.profile.name}'s car is a wreck${cause}!`, "news");
    }
    s.save();
    this.send(s.socket, {
      type: died ? "died" : "crash", report, profile: forClient(s.profile), place: died ? s.placement : undefined,
    });
  }

  private bench(msg: Message): string | null {
    if (!canUseBench(msg.admin_key)) return "Benchmark stress controls are locked on this public server.";
    switch (msg.action) {
      case "bench_spawn_bots": {
        const count = Math.trunc(num(msg.count, 25, 1, 100));
        this.spawnBots(count);
        return `Benchmark: spawned +${count} simulated MMO citizens (Total active bots: ${this.bots.length}).`;
      }
      case "bench_clear_bots":
        this.bots = [];
        return "Benchmark: cleared all simulated MMO citizens.";
      case "bench_toggle_aoi":
        this.aoiEnabled = !this.aoiEnabled;
        return `Spatial Hash AOI Culling is now ${this.aoiEnabled ? "ON" : "OFF (Full World Broadcast)"}.`;
      default:
        return null;
    }
  }

  // --- Simulation --------------------------------------------------------

  private start() {
    if (this.timer) return;
    // An idle server may be kept around: the town lived on in the meantime.
    if (this.stoppedAt) this.town?.catchUp(Date.now() - this.stoppedAt);
    this.lastTickAt = performance.now();
    this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  private stop() {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = undefined;
    this.stoppedAt = Date.now();
    this.saveTownNow(true);
  }

  private tick() {
    const { town } = this;
    if (!town) return;
    const startedAt = performance.now();
    const now = Date.now();
    // Real elapsed time keeps the town at the right speed when a tick is late.
    const dt = Math.min(0.25, (startedAt - this.lastTickAt) / 1000);
    this.lastTickAt = startedAt;
    this.ticks++;
    town.tick(0.8 * dt);
    if (this.ticks % TOWN_SAVE_TICKS === 0) this.saveTownNow();

    if (this.ticks % HEARTBEAT_TICKS === 0) this.checkHeartbeats();
    if (startedAt - this.bandwidthAt >= 1000) {
      this.bytesPerSecond = (this.bytes * 1000) / (startedAt - this.bandwidthAt);
      this.bytes = 0;
      this.bandwidthAt = startedAt;
    }

    const entities: Entity[] = [];
    const obstacles: Obstacle[] = [];
    for (const s of this.sessions.values()) {
      if (s.isBot) continue;
      obstacles.push({ x: s.carX, y: s.carY, parked: !s.inCar });
      if (!s.inCar) obstacles.push({ x: s.x, y: s.y });
    }
    for (const lot of LOTS) {
      if (lot.type !== "mailbox" || this.settled.has(lot.id) || !town.isBuilt(lot.id)) continue;
      this.settled.add(lot.id);
      this.spawnBots(2);
    }

    for (const area of AREAS) {
      if (this.settled.has(area.id) || (area.needs && !town.isBuilt(area.needs))) continue;
      this.settled.add(area.id);
      this.spawnBots(LOCALS, area.roads);
    }

    const staff = this.workers.filter((w) => w.isEmployed(town));
    const outside = staff.filter((w) => !w.indoors);
    const claims = new Map(staff.flatMap((w) => (w.site ? [[`${w.site.kind}:${w.site.id}`, w] as const] : [])));
    for (const w of staff) {
      w.step(dt, now, {
        town,
        obstacles,
        traffic: [...this.bots, ...outside].filter((o) => o !== w && o.inCar),
        isClaimed: (site, by) => {
          const owner = claims.get(`${site.kind}:${site.id}`);
          return Boolean(owner && owner !== by);
        },
      });
      if (w.site) claims.set(`${w.site.kind}:${w.site.id}`, w);
      if (!w.isHidden()) entities.push(w.entity(now));
    }
    const workZones = outside.filter((w) => w.isCrew && w.working);
    const inTheWay = [...obstacles, ...outside];
    for (const bot of this.bots) {
      bot.step(dt, now, inTheWay, this.bots, workZones);
      entities.push(bot.entity(now));
    }
    for (const s of this.sessions.values()) entities.push(s.entity(now));

    const grid = new Map<string, Entity[]>();
    const cell = (n: number) => Math.floor(n / CELL_SIZE);
    if (this.aoiEnabled) {
      for (const e of entities) {
        const key = `${cell(e.x)},${cell(e.y)}`;
        const bucket = grid.get(key);
        if (bucket) bucket.push(e);
        else grid.set(key, [e]);
      }
    }

    const sendTown = this.ticks % TOWN_SEND_TICKS === 0;
    if (sendTown) {
      const statuses = staff.map((w) => w.status(town)).join("\n");
      if (statuses !== this.statuses) town.version++;
      this.statuses = statuses;
    }
    const townView = sendTown ? { type: "town", town: this.townView(town) } : undefined;
    let sentEntities = 0;
    for (const s of this.sessions.values()) {
      const visible = this.aoiEnabled ? this.visibleFrom(s, grid) : entities;
      sentEntities += visible.length;
      // Skip snapshots for a slow connection instead of queueing stale ones.
      if (s.socket.bufferedAmount > 256 * 1024) continue;
      if (townView && s.townVersion !== town.version && !s.isBot) {
        s.townVersion = town.version;
        this.send(s.socket, townView);
      }
      this.send(s.socket, {
        type: "state",
        t: round1(town.state.minutes),
        ents: visible,
        bench: {
          tick_ms: round2(this.tickMs),
          avg_tick_ms: round2(this.avgTickMs),
          hz: TICK_HZ,
          players: this.sessions.size,
          bots: this.bots.length + staff.length,
          total_ents: entities.length,
          visible_ents: visible.length,
          cull_pct: round1(this.cullPct),
          bw_kbps: round1(this.bytesPerSecond / 1024),
          aoi: this.aoiEnabled,
        },
      });
    }

    this.cullPct = 100 * (1 - sentEntities / Math.max(1, entities.length * this.sessions.size));
    this.tickMs = performance.now() - startedAt;
    this.tickHistory = [...this.tickHistory, this.tickMs].slice(-60);
    this.avgTickMs = this.tickHistory.reduce((sum, ms) => sum + ms, 0) / this.tickHistory.length;
  }

  private visibleFrom(s: Session, grid: Map<string, Entity[]>): Entity[] {
    const span = Math.ceil(AOI_RADIUS / CELL_SIZE);
    const cx = Math.floor(s.x / CELL_SIZE);
    const cy = Math.floor(s.y / CELL_SIZE);
    const visible: Entity[] = [];
    for (let gx = cx - span; gx <= cx + span; gx++) {
      for (let gy = cy - span; gy <= cy + span; gy++) {
        for (const e of grid.get(`${gx},${gy}`) ?? []) {
          if ((e.x - s.x) ** 2 + (e.y - s.y) ** 2 <= AOI_RADIUS ** 2) visible.push(e);
        }
      }
    }
    return visible;
  }

  /** Drops players whose connection died without closing, such as a lost phone signal. */
  private checkHeartbeats() {
    for (const { socket } of this.sessions.values()) {
      if (!this.alive.get(socket)) {
        socket.terminate();
        continue;
      }
      this.alive.set(socket, false);
      if (socket.readyState === WebSocket.OPEN) socket.ping();
    }
  }
}
