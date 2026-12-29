#!/usr/bin/env python3
"""
Maplewood 1955 — Authoritative 20Hz Open-World Life Simulator MMO Benchmark Server
Pure Python 3 stdlib (asyncio + RFC 6455 WebSocket + HTTP + SQLite + Spatial Hash AOI)
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import json
import math
import os
import random
import sqlite3
import struct
import time
from collections import defaultdict, deque

from world_data import (
    AOI_RADIUS,
    BUILDINGS,
    CARS,
    CELL_SIZE,
    DELIVERY_STOPS,
    FURNITURE_ITEMS,
    HOUSE_TIERS,
    PARTNERS,
    ROADS,
    WORLD_HEIGHT,
    WORLD_WIDTH,
)

HOST = os.environ.get("MMO_HOST", "0.0.0.0")
PORT = int(os.environ.get("PORT") or os.environ.get("MMO_PORT", "8055"))
TICK_HZ = 20.0
TICK_DT = 1.0 / TICK_HZ

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CLIENT_DIR = os.path.join(BASE_DIR, "client")
DATA_DIR = os.environ.get("MMO_DATA_DIR") or os.path.join(BASE_DIR, "server", "data")
DB_PATH = os.path.join(DATA_DIR, "maplewood1955.db")

ALLOW_PUBLIC_BENCH = os.environ.get("ALLOW_PUBLIC_BENCH", "1").lower() not in ("0", "false", "no")
BENCH_ADMIN_KEY = os.environ.get("BENCH_ADMIN_KEY", "")
MAX_CLIENTS = int(os.environ.get("MAX_CLIENTS", "300"))
INITIAL_BOTS = max(0, min(100, int(os.environ.get("INITIAL_BOTS", "14"))))

WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"

MIME_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png",
    ".svg": "image/svg+xml",
}


# ---------------------------------------------------------------------------
# SQLite Persistence Layer
# ---------------------------------------------------------------------------
def init_db():
    os.makedirs(DATA_DIR, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS players (
            name TEXT PRIMARY KEY,
            state_json TEXT NOT NULL,
            pass_hash TEXT NOT NULL DEFAULT '',
            updated_at REAL NOT NULL
        )
        """
    )
    cols = {row[1] for row in conn.execute("PRAGMA table_info(players)").fetchall()}
    if "pass_hash" not in cols:
        conn.execute("ALTER TABLE players ADD COLUMN pass_hash TEXT NOT NULL DEFAULT ''")
    conn.commit()
    return conn


def hash_pin(pin: str) -> str:
    salt = os.urandom(16)
    dk = hashlib.pbkdf2_hmac("sha256", pin.encode("utf-8"), salt, 100_000)
    return f"{salt.hex()}:{dk.hex()}"


def verify_pin(pin: str, stored_hash: str) -> bool:
    if not stored_hash or ":" not in stored_hash:
        return True
    try:
        salt_hex, dk_hex = stored_hash.split(":", 1)
        dk = hashlib.pbkdf2_hmac("sha256", pin.encode("utf-8"), bytes.fromhex(salt_hex), 100_000)
        return hmac.compare_digest(dk.hex(), dk_hex)
    except Exception:
        return False


def default_player_profile(name: str) -> dict:
    colors = ["#3b7ea1", "#c95f50", "#558b6e", "#8f6593", "#c98b32", "#47758a"]
    h = int(hashlib.md5(name.encode()).hexdigest()[:6], 16)
    return {
        "name": name,
        "avatar_color": colors[h % len(colors)],
        "x": 800.0,
        "y": 405.0,
        "angle": 0.0,
        "in_car": False,
        "car_x": 725.0,
        "car_y": 455.0,
        "car_angle": 0.0,
        "car_id": "coupe_52",
        "owned_cars": ["coupe_52"],
        "fuel": 100.0,
        "cash": 85.0,
        "day": 1,
        "energy": 100,
        "happiness": 75,
        "house_tier": 0,
        "furniture": [],
        "bills_due": {
            "mortgage": 12.0,
            "utilities": 4.0,
            "groceries": 6.0,
        },
        "ledger": [
            {"day": 1, "label": "Starting Savings (1955)", "amount": 85.0},
        ],
        "jobs_done_today": [],
        "total_shifts": 0,
        "romance": {p["id"]: 10 for p in PARTNERS},
        "partner_id": None,
        "partner_status": "Single",  # Single | Dating | Steady | Married
        "active_delivery": None,
    }


def load_or_auth_player(conn: sqlite3.Connection, name: str, pin: str) -> tuple[dict | None, str | None]:
    """Authenticate an existing citizen or create a new one. Returns (profile, error_message)."""
    row = conn.execute("SELECT state_json, pass_hash FROM players WHERE name = ?", (name,)).fetchone()
    if row:
        state_json, pass_hash = row
        if pass_hash:
            if not pin:
                return None, "This citizen name is PIN-protected. Enter your PIN to sign in."
            if not verify_pin(pin, pass_hash):
                return None, "Incorrect PIN for this citizen name."
        elif pin:
            if len(pin) < 4:
                return None, "PIN must be at least 4 characters."
            conn.execute("UPDATE players SET pass_hash = ? WHERE name = ?", (hash_pin(pin), name))
            conn.commit()
        try:
            saved = json.loads(state_json)
            base = default_player_profile(name)
            base.update(saved)
            return base, None
        except Exception:
            pass
    if pin and len(pin) < 4:
        return None, "PIN must be at least 4 characters (or leave blank for open play)."
    prof = default_player_profile(name)
    pass_hash = hash_pin(pin) if pin else ""
    conn.execute(
        "INSERT OR REPLACE INTO players (name, state_json, pass_hash, updated_at) VALUES (?, ?, ?, ?)",
        (prof["name"], json.dumps(prof), pass_hash, time.time()),
    )
    conn.commit()
    return prof, None


def save_player_profile(conn: sqlite3.Connection, profile: dict):
    conn.execute(
        """
        INSERT INTO players (name, state_json, pass_hash, updated_at)
        VALUES (?, ?, '', ?)
        ON CONFLICT(name) DO UPDATE SET
            state_json = excluded.state_json,
            updated_at = excluded.updated_at
        """,
        (profile["name"], json.dumps(profile), time.time()),
    )
    conn.commit()


# ---------------------------------------------------------------------------
# Minimal RFC 6455 WebSocket Framing Helpers
# ---------------------------------------------------------------------------
def ws_encode_text(payload: str) -> bytes:
    data = payload.encode("utf-8")
    n = len(data)
    if n < 126:
        header = struct.pack("!BB", 0x81, n)
    elif n < 65536:
        header = struct.pack("!BBH", 0x81, 126, n)
    else:
        header = struct.pack("!BBQ", 0x81, 127, n)
    return header + data


async def ws_read_frame(reader: asyncio.StreamReader):
    """Read one RFC 6455 frame. Returns (opcode, bytes) or (None, None) on EOF."""
    try:
        hdr = await reader.readexactly(2)
    except (asyncio.IncompleteReadError, ConnectionResetError, BrokenPipeError):
        return None, None
    b1, b2 = hdr[0], hdr[1]
    opcode = b1 & 0x0F
    masked = (b2 & 0x80) != 0
    length = b2 & 0x7F
    if length == 126:
        length = struct.unpack("!H", await reader.readexactly(2))[0]
    elif length == 127:
        length = struct.unpack("!Q", await reader.readexactly(8))[0]
    if length > 2_000_000:
        return None, None
    mask_key = await reader.readexactly(4) if masked else None
    payload = bytearray(await reader.readexactly(length))
    if masked and mask_key:
        for i in range(length):
            payload[i] ^= mask_key[i & 3]
    return opcode, bytes(payload)


# ---------------------------------------------------------------------------
# Authoritative World & MMO Benchmark Simulation Engine
# ---------------------------------------------------------------------------
class ClientSession:
    def __init__(self, cid: str, writer: asyncio.StreamWriter, profile: dict):
        self.id = cid
        self.writer = writer
        self.profile = profile
        self.x = float(profile["x"])
        self.y = float(profile["y"])
        self.vx = 0.0
        self.vy = 0.0
        self.angle = float(profile["angle"])
        self.in_car = bool(profile["in_car"])
        self.car_x = float(profile["car_x"])
        self.car_y = float(profile["car_y"])
        self.car_angle = float(profile["car_angle"])
        self.speed = 0.0
        self.chat_bubble = ""
        self.chat_until = 0.0
        self.is_bot = False
        self.bytes_sent_window = 0
        self.last_chat_ts = 0.0
        self.write_lock = asyncio.Lock()

    def entity_dict(self) -> dict:
        car = CARS.get(self.profile["car_id"], CARS["coupe_52"])
        return {
            "id": self.id,
            "n": self.profile["name"],
            "x": round(self.x, 1),
            "y": round(self.y, 1),
            "a": round(self.angle, 2),
            "c": self.profile["avatar_color"],
            "drv": 1 if self.in_car else 0,
            "cx": round(self.car_x, 1),
            "cy": round(self.car_y, 1),
            "ca": round(self.car_angle, 2),
            "cc": car["color"],
            "bot": 1 if self.is_bot else 0,
            "say": self.chat_bubble if time.time() < self.chat_until else "",
        }


class SimulatedCitizen:
    """Server-side simulated MMO citizen/driver for live stress-testing & bustling 1950s town life."""

    FIRST_NAMES = [
        "Walt", "Peggy", "Frank", "Doris", "Harold", "Mabel", "Eugene", "Ruth",
        "Chester", "Norma", "Vernon", "Evelyn", "Norman", "Shirley", "Milton", "Lois",
    ]
    LAST_NAMES = ["Kowalski", "Henderson", "Miller", "Carter", "Bennett", "Olsen", "Reyes", "Bauer"]
    CHATTER = [
        "Nice '55 Bel-Air!", "Heading to Starlight Diner!", "Shift starts soon!",
        "Gas is only 29 cents!", "Beautiful evening in Maplewood!", "Honk honk!",
    ]

    def __init__(self, bid: str):
        self.id = bid
        self.name = f"{random.choice(self.FIRST_NAMES)} {random.choice(self.LAST_NAMES)[0]}."
        self.in_car = random.random() < 0.65
        car_choice = random.choice(list(CARS.values()))
        self.car_color = car_choice["color"]
        self.avatar_color = random.choice(["#4e89ae", "#ed6663", "#ffa372", "#68b0ab", "#9d65c9", "#d4a373"])

        # Place drivers on road corridors, walkers near sidewalks/park
        road = random.choice(ROADS)
        self.horiz = road["w"] > road["h"]
        if self.horiz:
            self.dir = random.choice([-1, 1])
            self.x = random.uniform(road["x"] + 40, road["x"] + road["w"] - 40)
            self.y = road["y"] + (road["h"] * (0.72 if self.dir > 0 else 0.28))
            self.angle = 0.0 if self.dir > 0 else math.pi
        else:
            self.dir = random.choice([-1, 1])
            self.x = road["x"] + (road["w"] * (0.28 if self.dir > 0 else 0.72))
            self.y = random.uniform(road["y"] + 40, road["y"] + road["h"] - 40)
            self.angle = math.pi * 0.5 if self.dir > 0 else -math.pi * 0.5

        self.road = road
        self.speed = random.uniform(135, 225) if self.in_car else random.uniform(48, 78)
        self.say = ""
        self.say_until = 0.0

    def step(self, dt: float, now: float):
        if self.horiz:
            self.x += self.dir * self.speed * dt
            if self.x < self.road["x"] + 30:
                self.dir = 1
                self.y = self.road["y"] + self.road["h"] * 0.72
                self.angle = 0.0
            elif self.x > self.road["x"] + self.road["w"] - 30:
                self.dir = -1
                self.y = self.road["y"] + self.road["h"] * 0.28
                self.angle = math.pi
        else:
            self.y += self.dir * self.speed * dt
            if self.y < self.road["y"] + 30:
                self.dir = 1
                self.x = self.road["x"] + self.road["w"] * 0.28
                self.angle = math.pi * 0.5
            elif self.y > self.road["y"] + self.road["h"] - 30:
                self.dir = -1
                self.x = self.road["x"] + self.road["w"] * 0.72
                self.angle = -math.pi * 0.5

        if now > self.say_until and random.random() < 0.0008:
            self.say = random.choice(self.CHATTER)
            self.say_until = now + 4.0

    def entity_dict(self, now: float) -> dict:
        return {
            "id": self.id,
            "n": self.name,
            "x": round(self.x, 1),
            "y": round(self.y, 1),
            "a": round(self.angle, 2),
            "c": self.avatar_color,
            "drv": 1 if self.in_car else 0,
            "cx": round(self.x, 1),
            "cy": round(self.y, 1),
            "ca": round(self.angle, 2),
            "cc": self.car_color,
            "bot": 1,
            "say": self.say if now < self.say_until else "",
        }


class MMOServer:
    def __init__(self):
        self.db = init_db()
        self.sessions: dict[str, ClientSession] = {}
        self.bots: list[SimulatedCitizen] = []
        self.next_id = 1
        self.aoi_enabled = True
        self.world_time_minutes = 8 * 60 + 30  # Starts at 8:30 AM, 1955!
        self.chat_log = deque(maxlen=40)

        # Live MMO benchmark telemetry
        self.tick_ms_history = deque(maxlen=60)
        self.last_tick_ms = 0.0
        self.avg_tick_ms = 0.0
        self.bytes_sent_sec = 0.0
        self._bytes_accum = 0
        self._last_bw_ts = time.perf_counter()
        self.last_cull_pct = 0.0
        self.total_ticks = 0

        # Pre-populate friendly 1950s Maplewood citizens so the town feels alive immediately
        self.spawn_bots(INITIAL_BOTS)

    def can_use_bench(self, admin_key: str = "") -> bool:
        if ALLOW_PUBLIC_BENCH:
            return True
        return bool(BENCH_ADMIN_KEY) and hmac.compare_digest(str(admin_key or ""), BENCH_ADMIN_KEY)

    def spawn_bots(self, count: int):
        cap = 400
        can_add = max(0, min(count, cap - len(self.bots)))
        for _ in range(can_add):
            bid = f"bot_{self.next_id}"
            self.next_id += 1
            self.bots.append(SimulatedCitizen(bid))

    def clear_bots(self):
        self.bots.clear()

    def _cell_coords(self, x: float, y: float):
        return int(x // CELL_SIZE), int(y // CELL_SIZE)

    def _record_ledger(self, prof: dict, label: str, amount: float):
        prof["ledger"].insert(0, {"day": prof["day"], "label": label, "amount": round(amount, 2)})
        prof["ledger"] = prof["ledger"][:25]

    async def send_json(self, session: ClientSession, payload: dict) -> bool:
        frame = ws_encode_text(json.dumps(payload, separators=(",", ":")))
        return await self._send_raw_frame(session, frame)

    async def _send_raw_frame(self, session: ClientSession, frame: bytes, timeout: float = 0.5) -> bool:
        try:
            async with session.write_lock:
                session.writer.write(frame)
                self._bytes_accum += len(frame)
                await asyncio.wait_for(session.writer.drain(), timeout=timeout)
            return True
        except Exception:
            return False

    async def broadcast_chat(self, sender: str, text: str, kind: str = "chat"):
        entry = {"ts": time.strftime("%H:%M"), "sender": sender, "text": text, "kind": kind}
        self.chat_log.append(entry)
        msg = {"type": "chat", "entry": entry}
        for s in list(self.sessions.values()):
            await self.send_json(s, msg)

    async def handle_action(self, session: ClientSession, msg: dict):
        act = msg.get("action")
        prof = session.profile
        reply_msg = None

        if act == "complete_job":
            job_id = msg.get("job_id")
            score = max(0, min(100, int(msg.get("score", 70))))
            if prof["energy"] < 15:
                reply_msg = "Too tired! Go home and rest before taking another shift."
            else:
                base_pay = {"diner_cook": 18.0, "factory_line": 32.0, "mail_driver": 26.0}.get(job_id, 15.0)
                tip = round((score / 100.0) * (base_pay * 0.45), 2)
                total = round(base_pay + tip, 2)
                prof["cash"] = round(prof["cash"] + total, 2)
                prof["energy"] = max(0, prof["energy"] - 25)
                prof["happiness"] = min(100, prof["happiness"] + (6 if score >= 75 else 2))
                prof["total_shifts"] += 1
                if job_id not in prof["jobs_done_today"]:
                    prof["jobs_done_today"].append(job_id)
                job_titles = {
                    "diner_cook": "Starlight Diner Shift",
                    "factory_line": "Apex Factory Shift",
                    "mail_driver": "Mail Courier Route",
                }
                self._record_ledger(prof, f"{job_titles.get(job_id, job_id)} (+tip)", total)
                reply_msg = f"Shift complete! Earned ${total:.2f} (${base_pay:.2f} wage + ${tip:.2f} bonus)."

        elif act == "start_delivery":
            stops = random.sample(DELIVERY_STOPS, 3)
            prof["active_delivery"] = {"stops": stops, "done": 0, "reward": 28.0}
            reply_msg = "Mail route started! Drive to the 3 highlighted mailboxes on your radar."

        elif act == "deliver_stop":
            ad = prof.get("active_delivery")
            if ad and ad["done"] < len(ad["stops"]):
                stop = ad["stops"][ad["done"]]
                dist = math.hypot(session.x - stop["x"], session.y - stop["y"])
                if dist <= 135:
                    ad["done"] += 1
                    if ad["done"] >= len(ad["stops"]):
                        pay = ad["reward"]
                        prof["cash"] = round(prof["cash"] + pay, 2)
                        prof["energy"] = max(0, prof["energy"] - 20)
                        prof["total_shifts"] += 1
                        if "mail_driver" not in prof["jobs_done_today"]:
                            prof["jobs_done_today"].append("mail_driver")
                        self._record_ledger(prof, "Maplewood Mail Route Completed", pay)
                        prof["active_delivery"] = None
                        reply_msg = f"All 3 mail drops delivered! Earned ${pay:.2f}!"
                    else:
                        reply_msg = f"Delivered to {stop['name']}! ({ad['done']}/3)"

        elif act == "pay_bills":
            bills = prof["bills_due"]
            total_due = round(sum(bills.values()), 2)
            if total_due <= 0:
                reply_msg = "All household bills are already paid!"
            elif prof["cash"] < total_due:
                reply_msg = f"Need ${total_due:.2f} to pay bills (you have ${prof['cash']:.2f}). Work a shift!"
            else:
                prof["cash"] = round(prof["cash"] - total_due, 2)
                self._record_ledger(prof, "Paid Household Bills (Mortgage/Util/Food)", -total_due)
                prof["bills_due"] = {"mortgage": 0.0, "utilities": 0.0, "groceries": 0.0}
                prof["happiness"] = min(100, prof["happiness"] + 8)
                reply_msg = f"Paid ${total_due:.2f} in bills! Your credit at First National Bank is spotless."

        elif act == "buy_furniture":
            fid = msg.get("item_id")
            item = next((f for f in FURNITURE_ITEMS if f["id"] == fid), None)
            if item:
                if fid in prof["furniture"]:
                    reply_msg = f"You already own the {item['name']}!"
                elif prof["cash"] < item["price"]:
                    reply_msg = f"Not enough cash for {item['name']} (${item['price']})."
                else:
                    prof["cash"] = round(prof["cash"] - item["price"], 2)
                    prof["furniture"].append(fid)
                    prof["happiness"] = min(100, prof["happiness"] + item["happiness"])
                    self._record_ledger(prof, f"Bought {item['name']}", -item["price"])
                    reply_msg = f"Delivered {item['name']} to your home! (+{item['happiness']} mood)"

        elif act == "upgrade_house":
            next_tier = prof["house_tier"] + 1
            if next_tier >= len(HOUSE_TIERS):
                reply_msg = "You already own Maplewood's finest Mid-Century Modern Estate!"
            else:
                ht = HOUSE_TIERS[next_tier]
                if prof["cash"] < ht["cost"]:
                    reply_msg = f"Need ${ht['cost']} down payment for {ht['name']}."
                else:
                    prof["cash"] = round(prof["cash"] - ht["cost"], 2)
                    prof["house_tier"] = next_tier
                    prof["happiness"] = min(100, prof["happiness"] + 18)
                    self._record_ledger(prof, f"Upgraded Home: {ht['name']}", -ht["cost"])
                    reply_msg = f"Congratulations! You upgraded to the {ht['name']}!"

        elif act == "refuel":
            car = CARS.get(prof["car_id"], CARS["coupe_52"])
            missing = max(0.0, car["fuel_cap"] - prof["fuel"])
            cost = round((missing / 10.0) * 0.29 * 4.0, 2)  # ~$1.16 per 10% tank -> realistic 1955 fill-up ~$3-4
            cost = max(1.0, cost) if missing > 2 else 0.0
            if cost <= 0:
                reply_msg = "Your tank is already topped off!"
            elif prof["cash"] < cost:
                reply_msg = f"Need ${cost:.2f} to fill the tank."
            else:
                prof["cash"] = round(prof["cash"] - cost, 2)
                prof["fuel"] = car["fuel_cap"]
                self._record_ledger(prof, f"Rocket Gas Fill-Up ($0.29/gal)", -cost)
                reply_msg = f"Tank filled to 100% for ${cost:.2f}!"

        elif act == "buy_car":
            cid = msg.get("car_id")
            car = CARS.get(cid)
            if car:
                if cid in prof["owned_cars"]:
                    prof["car_id"] = cid
                    prof["fuel"] = car["fuel_cap"]
                    reply_msg = f"Switched keys to your {car['name']}!"
                elif prof["cash"] < car["price"]:
                    reply_msg = f"Need ${car['price']} for the {car['name']}."
                else:
                    prof["cash"] = round(prof["cash"] - car["price"], 2)
                    prof["owned_cars"].append(cid)
                    prof["car_id"] = cid
                    prof["fuel"] = car["fuel_cap"]
                    prof["happiness"] = min(100, prof["happiness"] + 15)
                    self._record_ledger(prof, f"Purchased {car['name']}", -car["price"])
                    reply_msg = f"Drove off the lot in a shiny {car['name']}!"

        elif act == "social_partner":
            pid = msg.get("partner_id")
            kind = msg.get("kind", "chat")  # chat | milkshake | cinema | propose
            partner = next((p for p in PARTNERS if p["id"] == pid), None)
            if partner:
                cur = prof["romance"].get(pid, 10)
                if kind == "chat":
                    if prof["energy"] < 5:
                        reply_msg = "Too tired to chat — get some rest at home!"
                    else:
                        prof["energy"] = max(0, prof["energy"] - 5)
                        prof["romance"][pid] = min(100, cur + 10)
                        prof["happiness"] = min(100, prof["happiness"] + 5)
                        reply_msg = f"You had a warm conversation with {partner['name']}! (Romance {prof['romance'][pid]}%)"
                elif kind == "milkshake":
                    if prof["cash"] < 3.5:
                        reply_msg = "Need $3.50 for two Starlight milkshakes."
                    else:
                        prof["cash"] = round(prof["cash"] - 3.5, 2)
                        prof["romance"][pid] = min(100, cur + 18)
                        prof["happiness"] = min(100, prof["happiness"] + 10)
                        self._record_ledger(prof, f"Milkshake Date w/ {partner['name']}", -3.5)
                        reply_msg = f"Shared cherry milkshakes with {partner['name']}! (Romance {prof['romance'][pid]}%)"
                elif kind == "cinema":
                    if prof["cash"] < 6.0:
                        reply_msg = "Need $6.00 for two Bijou Cinema tickets & popcorn."
                    else:
                        prof["cash"] = round(prof["cash"] - 6.0, 2)
                        prof["romance"][pid] = min(100, cur + 26)
                        prof["happiness"] = min(100, prof["happiness"] + 15)
                        self._record_ledger(prof, f"Bijou Cinema Date w/ {partner['name']}", -6.0)
                        reply_msg = f"Magical double feature with {partner['name']}! (Romance {prof['romance'][pid]}%)"
                elif kind == "propose":
                    if cur < 75:
                        reply_msg = f"Build Romance to at least 75% with {partner['name']} first! (Currently {cur}%)"
                    else:
                        prof["partner_id"] = pid
                        prof["partner_status"] = "Married" if cur >= 95 else "Steady Partner"
                        prof["happiness"] = 100
                        reply_msg = (
                            f"{partner['name']} said YES!! Status: {prof['partner_status']} — "
                            f"they split your daily mortgage by 35% and boost your morning mood!"
                        )
                        await self.broadcast_chat("Maplewood Gazette", f"{prof['name']} & {partner['name']} are now {prof['partner_status']}!", "news")

        elif act == "sleep_next_day":
            # Advance to next morning, accrue daily household expenses!
            prof["day"] += 1
            ht = HOUSE_TIERS[prof["house_tier"]]
            prof["energy"] = ht["max_energy"] + (15 if "midcentury_sofa" in prof["furniture"] else 0)
            prof["jobs_done_today"] = []
            unpaid_penalty = 1.0 if sum(prof["bills_due"].values()) == 0 else 1.15
            partner_discount = 0.65 if prof["partner_id"] else 1.0
            fridge_discount = 2.0 if "turquoise_fridge" in prof["furniture"] else 0.0
            prof["bills_due"]["mortgage"] = round(prof["bills_due"]["mortgage"] + ht["daily_mortgage"] * partner_discount * unpaid_penalty, 2)
            prof["bills_due"]["utilities"] = round(prof["bills_due"]["utilities"] + ht["daily_utilities"], 2)
            prof["bills_due"]["groceries"] = round(prof["bills_due"]["groceries"] + max(3.0, 6.0 - fridge_discount), 2)
            mood_bonus = (8 if "hifi_radio" in prof["furniture"] else 0) + (10 if prof["partner_id"] else 0)
            prof["happiness"] = min(100, max(30, prof["happiness"] + mood_bonus - (10 if unpaid_penalty > 1.0 else 0)))
            self.world_time_minutes = 7 * 60 + 30  # 7:30 AM fresh morning
            reply_msg = f"Good morning! Welcome to Day {prof['day']} in Maplewood, 1955. New daily bills posted."

        elif act == "bench_spawn_bots":
            if not self.can_use_bench(msg.get("admin_key", "")):
                reply_msg = "Benchmark stress controls are locked on this public server."
            else:
                n = max(1, min(100, int(msg.get("count", 25))))
                self.spawn_bots(n)
                reply_msg = f"Benchmark: spawned +{n} simulated MMO citizens (Total active bots: {len(self.bots)})."

        elif act == "bench_clear_bots":
            if not self.can_use_bench(msg.get("admin_key", "")):
                reply_msg = "Benchmark stress controls are locked on this public server."
            else:
                self.clear_bots()
                reply_msg = "Benchmark: cleared all simulated MMO citizens."

        elif act == "bench_toggle_aoi":
            if not self.can_use_bench(msg.get("admin_key", "")):
                reply_msg = "Benchmark stress controls are locked on this public server."
            else:
                self.aoi_enabled = not self.aoi_enabled
                reply_msg = f"Spatial Hash AOI Culling is now {'ON' if self.aoi_enabled else 'OFF (Full World Broadcast)'}."

        # Persist & push updated profile back to client
        prof["x"] = round(session.x, 1)
        prof["y"] = round(session.y, 1)
        prof["in_car"] = session.in_car
        prof["car_x"] = round(session.car_x, 1)
        prof["car_y"] = round(session.car_y, 1)
        save_player_profile(self.db, prof)
        await self.send_json(session, {"type": "profile", "profile": prof, "toast": reply_msg})

    async def tick_loop(self):
        """Authoritative 20Hz simulation + spatial hash AOI broadcast loop."""
        while True:
            t0 = time.perf_counter()
            now = time.time()
            self.total_ticks += 1
            # Advance 1955 town clock (~1 game minute every 1.25 real seconds -> 30-min full day/night cycle)
            self.world_time_minutes = (self.world_time_minutes + 0.04) % (24 * 60)

            # 1. Step all simulated MMO citizens
            for bot in self.bots:
                bot.step(TICK_DT, now)

            # 2. Build Spatial Hash Grid of all active entities (players + bots)
            grid = defaultdict(list)
            all_entities = []
            for s in self.sessions.values():
                ed = s.entity_dict()
                all_entities.append((s.x, s.y, ed))
                if self.aoi_enabled:
                    grid[self._cell_coords(s.x, s.y)].append((s.x, s.y, ed))
            for bot in self.bots:
                ed = bot.entity_dict(now)
                all_entities.append((bot.x, bot.y, ed))
                if self.aoi_enabled:
                    grid[self._cell_coords(bot.x, bot.y)].append((bot.x, bot.y, ed))

            # 3. Broadcast state snapshot to every connected player (using Spatial AOI culling when enabled!)
            total_possible = max(1, len(all_entities) * max(1, len(self.sessions)))
            total_sent_entities = 0
            cell_span = int(math.ceil(AOI_RADIUS / CELL_SIZE))
            r2 = AOI_RADIUS * AOI_RADIUS

            # Update bandwidth metric once per second
            if t0 - self._last_bw_ts >= 1.0:
                self.bytes_sent_sec = self._bytes_accum / max(0.001, t0 - self._last_bw_ts)
                self._bytes_accum = 0
                self._last_bw_ts = t0

            pending_sends = []
            for cid, s in list(self.sessions.items()):
                if self.aoi_enabled:
                    cx, cy = self._cell_coords(s.x, s.y)
                    visible = []
                    for dx in range(-cell_span, cell_span + 1):
                        for dy in range(-cell_span, cell_span + 1):
                            for ex, ey, ed in grid.get((cx + dx, cy + dy), ()):
                                if (ex - s.x) ** 2 + (ey - s.y) ** 2 <= r2:
                                    visible.append(ed)
                else:
                    visible = [ed for _, _, ed in all_entities]
                total_sent_entities += len(visible)

                snapshot = {
                    "type": "state",
                    "t": round(self.world_time_minutes, 1),
                    "ents": visible,
                    "bench": {
                        "tick_ms": round(self.last_tick_ms, 2),
                        "avg_tick_ms": round(self.avg_tick_ms, 2),
                        "hz": TICK_HZ,
                        "players": len(self.sessions),
                        "bots": len(self.bots),
                        "total_ents": len(all_entities),
                        "visible_ents": len(visible),
                        "cull_pct": round(self.last_cull_pct, 1),
                        "bw_kbps": round(self.bytes_sent_sec / 1024.0, 1),
                        "aoi": self.aoi_enabled,
                    },
                }
                frame = ws_encode_text(json.dumps(snapshot, separators=(",", ":")))
                pending_sends.append((cid, self._send_raw_frame(s, frame, timeout=0.25)))

            dead = []
            if pending_sends:
                results = await asyncio.gather(*(coro for _, coro in pending_sends))
                for (cid, _), ok in zip(pending_sends, results):
                    if not ok:
                        dead.append(cid)

            for cid in dead:
                self._disconnect(cid)

            if self.sessions:
                self.last_cull_pct = 100.0 * (1.0 - (total_sent_entities / total_possible))
            else:
                self.last_cull_pct = 0.0

            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            self.last_tick_ms = elapsed_ms
            self.tick_ms_history.append(elapsed_ms)
            self.avg_tick_ms = sum(self.tick_ms_history) / len(self.tick_ms_history)

            sleep_s = max(0.001, TICK_DT - (time.perf_counter() - t0))
            await asyncio.sleep(sleep_s)

    def _disconnect(self, cid: str):
        s = self.sessions.pop(cid, None)
        if s:
            s.profile["x"] = round(s.x, 1)
            s.profile["y"] = round(s.y, 1)
            s.profile["angle"] = round(s.angle, 2)
            s.profile["in_car"] = s.in_car
            s.profile["car_x"] = round(s.car_x, 1)
            s.profile["car_y"] = round(s.car_y, 1)
            s.profile["car_angle"] = round(s.car_angle, 2)
            if not s.is_bot:
                save_player_profile(self.db, s.profile)
            try:
                s.writer.close()
            except Exception:
                pass

    async def handle_ws(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter):
        cid = f"p_{self.next_id}"
        self.next_id += 1
        session = None
        try:
            while True:
                opcode, payload = await ws_read_frame(reader)
                if opcode is None or opcode == 0x8:  # Close / EOF
                    break
                if opcode == 0x9:  # Ping -> Pong
                    pong_frame = struct.pack("!BB", 0x8A, min(125, len(payload))) + payload[:125]
                    if session:
                        await self._send_raw_frame(session, pong_frame)
                    else:
                        writer.write(pong_frame)
                        await writer.drain()
                    continue
                if opcode != 0x1:
                    continue
                try:
                    msg = json.loads(payload.decode("utf-8"))
                except Exception:
                    continue

                mtype = msg.get("type")
                if mtype == "join":
                    if len(self.sessions) >= MAX_CLIENTS:
                        writer.write(ws_encode_text(json.dumps({"type": "auth_error", "message": "Maplewood is currently at capacity. Try again shortly."})))
                        await writer.drain()
                        break
                    raw_name = str(msg.get("name", "Citizen")).strip()[:18] or f"Citizen_{cid}"
                    pin = str(msg.get("pin", "")).strip()[:32]
                    is_bot = bool(msg.get("is_bot", False))
                    if is_bot:
                        if not self.can_use_bench(msg.get("admin_key", "")):
                            writer.write(ws_encode_text(json.dumps({"type": "auth_error", "message": "Load-test bots require admin_key on this server."})))
                            await writer.drain()
                            break
                        prof = default_player_profile(raw_name)
                        # Spread external load-test bots across town roads
                        road = random.choice(ROADS)
                        prof["x"] = random.uniform(road["x"] + 50, road["x"] + road["w"] - 50)
                        prof["y"] = random.uniform(road["y"] + 25, road["y"] + road["h"] - 25)
                        prof["in_car"] = True
                        prof["car_x"], prof["car_y"] = prof["x"], prof["y"]
                    else:
                        prof, err = load_or_auth_player(self.db, raw_name, pin)
                        if err:
                            writer.write(ws_encode_text(json.dumps({"type": "auth_error", "message": err})))
                            await writer.drain()
                            continue
                        # If this citizen is already connected in another tab, gracefully close the stale session
                        for old_cid, old_s in list(self.sessions.items()):
                            if not old_s.is_bot and old_s.profile["name"] == raw_name:
                                self._disconnect(old_cid)
                    session = ClientSession(cid, writer, prof)
                    session.is_bot = is_bot
                    self.sessions[cid] = session
                    await self.send_json(
                        session,
                        {
                            "type": "welcome",
                            "id": cid,
                            "profile": prof,
                            "public_bench": ALLOW_PUBLIC_BENCH,
                            "world": {
                                "width": WORLD_WIDTH,
                                "height": WORLD_HEIGHT,
                                "roads": ROADS,
                                "buildings": BUILDINGS,
                                "cars": CARS,
                                "house_tiers": HOUSE_TIERS,
                                "furniture": FURNITURE_ITEMS,
                                "partners": PARTNERS,
                            },
                            "chat_log": list(self.chat_log),
                        },
                    )
                    if not is_bot:
                        await self.broadcast_chat("Town Bell", f"{raw_name} arrived in Maplewood, 1955!", "news")

                elif session and mtype == "move":
                    session.x = max(40.0, min(WORLD_WIDTH - 40.0, float(msg.get("x", session.x))))
                    session.y = max(40.0, min(WORLD_HEIGHT - 40.0, float(msg.get("y", session.y))))
                    session.angle = float(msg.get("a", session.angle))
                    session.in_car = bool(msg.get("drv", session.in_car))
                    session.car_x = max(40.0, min(WORLD_WIDTH - 40.0, float(msg.get("cx", session.car_x))))
                    session.car_y = max(40.0, min(WORLD_HEIGHT - 40.0, float(msg.get("cy", session.car_y))))
                    session.car_angle = float(msg.get("ca", session.car_angle))
                    if "fuel" in msg:
                        session.profile["fuel"] = max(0.0, min(150.0, float(msg["fuel"])))

                elif session and mtype == "ping":
                    await self.send_json(session, {"type": "pong", "ts": msg.get("ts", 0)})

                elif session and mtype == "chat":
                    now_ts = time.time()
                    txt = str(msg.get("text", "")).strip()[:120]
                    if txt and (now_ts - session.last_chat_ts) >= 0.75:
                        session.last_chat_ts = now_ts
                        session.chat_bubble = txt
                        session.chat_until = now_ts + 5.0
                        await self.broadcast_chat(session.profile["name"], txt, "chat")

                elif session and mtype == "action":
                    await self.handle_action(session, msg)
        finally:
            if session:
                name = session.profile["name"]
                is_bot = session.is_bot
                self._disconnect(cid)
                if not is_bot:
                    await self.broadcast_chat("Town Bell", f"{name} stepped away from Maplewood.", "news")

    async def handle_connection(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter):
        try:
            req_line = await asyncio.wait_for(reader.readline(), timeout=5.0)
            if not req_line:
                writer.close()
                return
            parts = req_line.decode("utf-8", errors="ignore").strip().split()
            if len(parts) < 2:
                writer.close()
                return
            method, path = parts[0], parts[1].split("?")[0]
            headers = {}
            while True:
                line = await reader.readline()
                if not line or line == b"\r\n":
                    break
                if b":" in line:
                    k, v = line.decode("utf-8", errors="ignore").split(":", 1)
                    headers[k.strip().lower()] = v.strip()

            # WebSocket upgrade on /ws
            if path == "/ws" and headers.get("upgrade", "").lower() == "websocket":
                ws_key = headers.get("sec-websocket-key", "")
                accept = base64.b64encode(hashlib.sha1((ws_key + WS_GUID).encode()).digest()).decode()
                resp = (
                    "HTTP/1.1 101 Switching Protocols\r\n"
                    "Upgrade: websocket\r\n"
                    "Connection: Upgrade\r\n"
                    f"Sec-WebSocket-Accept: {accept}\r\n\r\n"
                )
                writer.write(resp.encode())
                await writer.drain()
                await self.handle_ws(reader, writer)
                return

            # Health check endpoint for Railway / Render / Fly.io / Docker
            if path == "/healthz":
                body = json.dumps(
                    {
                        "status": "ok",
                        "players": len(self.sessions),
                        "ticks": self.total_ticks,
                    }
                ).encode()
                writer.write(
                    f"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {len(body)}\r\nConnection: close\r\n\r\n".encode()
                    + body
                )
                await writer.drain()
                writer.close()
                return

            # JSON metrics endpoint for external benchmark probes
            if path == "/api/metrics":
                body = json.dumps(
                    {
                        "tick_ms": round(self.last_tick_ms, 2),
                        "avg_tick_ms": round(self.avg_tick_ms, 2),
                        "tick_hz": TICK_HZ,
                        "connected_clients": len(self.sessions),
                        "simulated_bots": len(self.bots),
                        "total_entities": len(self.sessions) + len(self.bots),
                        "aoi_enabled": self.aoi_enabled,
                        "aoi_cull_pct": round(self.last_cull_pct, 1),
                        "bandwidth_kbps": round(self.bytes_sent_sec / 1024.0, 2),
                        "total_ticks": self.total_ticks,
                    }
                ).encode()
                writer.write(
                    f"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {len(body)}\r\nConnection: close\r\n\r\n".encode()
                    + body
                )
                await writer.drain()
                writer.close()
                return

            # Serve static client files
            rel = "index.html" if path == "/" else path.lstrip("/")
            full_path = os.path.normpath(os.path.join(CLIENT_DIR, rel))
            if not full_path.startswith(CLIENT_DIR) or not os.path.isfile(full_path):
                writer.write(b"HTTP/1.1 404 Not Found\r\nContent-Length: 9\r\nConnection: close\r\n\r\nNot Found")
                await writer.drain()
                writer.close()
                return
            ext = os.path.splitext(full_path)[1].lower()
            mime = MIME_TYPES.get(ext, "application/octet-stream")
            with open(full_path, "rb") as f:
                body = f.read()
            writer.write(
                f"HTTP/1.1 200 OK\r\nContent-Type: {mime}\r\nContent-Length: {len(body)}\r\nX-Content-Type-Options: nosniff\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n".encode()
                + body
            )
            await writer.drain()
            writer.close()
        except Exception:
            try:
                writer.close()
            except Exception:
                pass


async def main():
    mmo = MMOServer()
    server = await asyncio.start_server(mmo.handle_connection, HOST, PORT)
    print(f"Maplewood 1955 MMO Server listening on http://localhost:{PORT} (ws://localhost:{PORT}/ws)", flush=True)
    asyncio.create_task(mmo.tick_loop())
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print("\nMaplewood 1955 MMO Server stopped.")
