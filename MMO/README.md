# Maplewood 1955 — Open-World 1950s Life Simulator & MMO Benchmark

A zero-dependency Massive Multiplayer Online (MMO) open-world life simulator set in **Maplewood, 1955**, powered by an authoritative **20 Hz WebSocket server**, **Spatial Hash Area-of-Interest (AOI) culling**, **SQLite persistence with PIN-protected saves**, and live in-game + CLI multi-socket load benchmarks.

---

## Features

- **Drivable Classic 1950s Cars:** Enter/exit (`F`) your `'52 Maplewood Coupe`, honk the dual-tone horn (`H`), refuel at **Rocket Motors & Gas** (\$0.29/gal), and upgrade to a `'55 Bel-Air Pastel Sedan` or `'57 Rocket Starlight Convertible`.
- **Enterable Daily Jobs (`E` at building doors):**
  - **Starlight Chrome Diner** — Short-order grill mini-game (wages + tips).
  - **Apex Radio & Auto Works** — Assembly-line conveyor rivet timing mini-game.
  - **Maplewood Post & Courier** — Open-world 3-stop driving mail route with live radar waypoints.
- **House, Furnishings & Expenses:** Manage mortgage, utilities, and groceries at **Home** and **First National Bank & Realty**, buy mid-century furniture, upgrade house tiers, and sleep to advance days.
- **Dating & Partner System:** Meet 4 townsfolk at **Town Square Park**, **Starlight Diner**, and **Bijou Cinema**, go on dates, and propose (partners split daily mortgage by 35% and boost mood).
- **Real-Time Multiplayer & Live Benchmark (`B`):** Open multiple tabs to drive and chat together, inspect live 20 Hz tick latency, RTT ping, AOI culling %, and bandwidth, or run `server/load_test.py` to benchmark real multi-socket WebSocket load.
- **Public Web Ready:** Auto-switches `ws://` → `wss://` on HTTPS, optional salted PBKDF2 citizen PIN protection, chat rate-limiting, `/healthz` healthchecks, and admin-locked benchmark stress buttons (`ALLOW_PUBLIC_BENCH=0`).

---

## Local Quick Start

No package installs or build step required — runs on Python 3 stdlib + HTML5 Canvas.

```bash
cd /Users/kevin/Documents/SoftwareEngineer/MMO
./run.sh
```

Open **http://localhost:8055** in your browser (open 2+ tabs with different citizen names to test multiplayer).

### Run the Multi-Socket WebSocket Load Test

```bash
python3 /Users/kevin/Documents/SoftwareEngineer/MMO/server/load_test.py --bots 50 --duration 10
```

---

## Uploading to GitHub & Going Live on Your Website

> **Why not GitHub Pages or static hosting alone?**  
> Maplewood 1955 runs a live 20 Hz Python WebSocket game server + SQLite save database. Put the code on **GitHub**, then connect that GitHub repo to a stateful container host (**Railway**, **Fly.io**, or **Render**) — they automatically build the included `Dockerfile`, enable free HTTPS + `wss://`, and map straight to your own website domain or embed cleanly in an `<iframe>`.

### Step 1: Push to Your GitHub Account (`delongkevin`)

Choose **Option A** (recommended for the cleanest one-click cloud deploy) or **Option B** (keep inside your existing `SoftwareEngineer` repo).

#### Option A (Recommended): Dedicated GitHub Repo (`maplewood-1955-mmo`)
1. Go to **https://github.com/new**, sign into your `delongkevin` account, create a new repository named **`maplewood-1955-mmo`** (leave README/.gitignore unchecked so it starts empty), and click **Create repository**.
2. Run these commands in your terminal:
   ```bash
   cd /Users/kevin/Documents/SoftwareEngineer/MMO
   git init -b main
   git add .
   git commit -m "Initial commit: Maplewood 1955 MMO & deployment configs"
   git remote add origin https://github.com/delongkevin/maplewood-1955-mmo.git
   git push -u origin main
   ```

#### Option B: Push Inside Your Existing `delongkevin/SoftwareEngineer` Repo
```bash
cd /Users/kevin/Documents/SoftwareEngineer
git add MMO/
git commit -m "Add Maplewood 1955 open-world MMO and deployment configs"
git push origin main
```
*(If using Option B, set **Root Directory** to `MMO` in Railway or Render when connecting the repo.)*

*(Note: `.gitignore` automatically excludes local SQLite save files `server/data/*.db`, `.env`, and `__pycache__/` so your private test data is never pushed to GitHub.)*

---

### Step 2: Deploy Live from GitHub

Pick any one of these hosts — all three work directly with the included `Dockerfile` and `/healthz` endpoint:

#### Option 1: Railway (Easiest GitHub Auto-Deploy)
1. Sign into **https://railway.com** with your GitHub account.
2. Click **New Project → Deploy from GitHub Repo** and select `maplewood-1955-mmo` (or `SoftwareEngineer` and set **Settings → Source → Root Directory** to `MMO`).
3. Railway detects [railway.json](railway.json) and [Dockerfile](Dockerfile) automatically.
4. In your service's **Variables** tab, add:
   - `ALLOW_PUBLIC_BENCH` = `0` *(locks bot-spawning for public visitors while keeping live stats visible)*
   - `BENCH_ADMIN_KEY` = *(any long random password you choose, so you can still run stress tests)*
   - `MMO_DATA_DIR` = `/data`
5. *(Recommended for persistent saves)* Click **+ New → Volume**, attach it to the service with **Mount Path** = `/data`.
6. Open **Settings → Networking → Generate Domain** — your game is now live over HTTPS & `wss://`! Every `git push` to GitHub auto-redeploys.

#### Option 2: Fly.io (Lowest Latency Global WebSockets)
1. Install the Fly CLI (`brew install flyctl`) and sign in (`fly auth login`).
2. Edit the `app = "maplewood-1955-mmo"` name in [fly.toml](fly.toml) if that global name is taken.
3. Deploy from the `MMO` directory:
   ```bash
   cd /Users/kevin/Documents/SoftwareEngineer/MMO
   fly launch --copy-config --no-deploy
   fly secrets set BENCH_ADMIN_KEY="replace-with-a-long-random-secret"
   fly deploy
   ```
   Fly automatically provisions the 1 GB `/data` persistent volume, TLS certificate, and always-on WebSocket server at `https://<your-app>.fly.dev`.

#### Option 3: Render (One-Click Blueprint)
1. Sign into **https://render.com** with GitHub.
2. Click **New → Blueprint**, select your GitHub repo (`maplewood-1955-mmo`), and Render reads [render.yaml](render.yaml) automatically.
3. Click **Apply** — Render builds the Docker container and gives you a live `https://maplewood-1955-mmo.onrender.com` URL.
4. *(Optional)* On a paid Starter plan, uncomment the `disk:` block in [render.yaml](render.yaml) and change `MMO_DATA_DIR` to `/data` so player saves survive redeploys.

#### Option 4: Self-Hosted VPS (DigitalOcean / Hetzner / AWS EC2)
```bash
git clone https://github.com/delongkevin/maplewood-1955-mmo.git
cd maplewood-1955-mmo
docker build -t maplewood-1955 .
docker run -d --name maplewood --restart unless-stopped \
  -p 8055:8055 \
  -v maplewood_data:/data \
  -e ALLOW_PUBLIC_BENCH=0 \
  -e BENCH_ADMIN_KEY="your-secret-key" \
  maplewood-1955
```
Put **Caddy** or **Nginx** in front of `localhost:8055` for automatic Let's Encrypt HTTPS + WebSocket proxying.

---

### Step 3: Put It on Your Own Website

Once deployed (for example at `https://maplewood-1955.up.railway.app` or `https://maplewood-1955-mmo.fly.dev`), connect it to your website in either way:

#### Method A: Dedicated Subdomain on Your Domain (Best Experience)
Serve the full-screen game at **`https://play.yourwebsite.com`** (or `mmo.yourwebsite.com`):
1. In Railway (**Settings → Networking → Custom Domain**), Render (**Settings → Custom Domains**), or Fly (`fly certs add play.yourwebsite.com`), enter `play.yourwebsite.com`.
2. In your DNS provider (Cloudflare, Namecheap, GoDaddy, Squarespace, etc.), add the `CNAME` record the host gives you:
   - **Type:** `CNAME`
   - **Name / Host:** `play`
   - **Target / Value:** `<your-host-url>` (e.g. `xxxx.up.railway.app`)
   *(If using Cloudflare DNS, keep WebSockets enabled in Network settings — they're on by default.)*
3. Wait 1–5 minutes for automatic TLS. Visit **`https://play.yourwebsite.com`** — the client automatically uses secure `wss://play.yourwebsite.com/ws`.

#### Method B: Embed Directly Inside an Existing Page on Your Website
Drop this responsive iframe snippet into any HTML page, WordPress Custom HTML block, Wix/Squarespace embed block, or portfolio site:

```html
<div style="position:relative;width:100%;height:82vh;min-height:600px;border:3px solid #222a33;border-radius:14px;overflow:hidden;">
  <iframe
    src="https://play.yourwebsite.com"
    title="Maplewood 1955 — Open-World 1950s MMO"
    style="width:100%;height:100%;border:0;"
    allow="autoplay; fullscreen"
    loading="lazy"
  ></iframe>
</div>
```

---

### Step 4: Admin Controls & Health Monitoring in Production

- **Citizen PIN Protection:** Players can set a 4+ character PIN when entering their Citizen Name so strangers on your website cannot sign into their house, cash, or partner.
- **Benchmark Lock:** When `ALLOW_PUBLIC_BENCH=0`, visitors can still press `B` to watch live MMO telemetry, while `+25 Bots`, `+100 Bots`, `Clear Bots`, and `AOI Toggle` are hidden/blocked. To unlock them for yourself, open:
  ```text
  https://play.yourwebsite.com/?admin_key=YOUR_BENCH_ADMIN_KEY
  ```
- **Endpoints:**
  - `GET /healthz` — Lightweight JSON health check (`{"status":"ok","players":...,"ticks":...}`).
  - `GET /api/metrics` — Live MMO server telemetry (tick ms, entity counts, AOI cull %, bandwidth KB/s).

See [.env.example](.env.example) for all configurable environment variables.

---

## Controls

| Key | Action |
|---|---|
| `W A S D` / Arrow Keys | Walk or Drive (steer & accelerate/reverse) |
| `F` | Enter / Exit your 1950s car |
| `E` | Enter nearby building / Talk to partner / Drop off mail |
| `H` | Honk 1955 dual-tone car horn |
| `B` | Toggle live MMO Benchmark & Telemetry Drawer |
| `Enter` | Focus town chat |
| `Esc` | Close active building/job modal |

---

## Project Layout

```text
MMO/
├── Dockerfile             # Production Python 3.12 container with non-root user & /healthz check
├── railway.json           # Railway deployment config
├── render.yaml            # Render Blueprint config
├── fly.toml               # Fly.io WebSocket + persistent volume config
├── .env.example           # Production environment variable reference
├── .gitignore             # Excludes local SQLite databases, .env, and caches from GitHub
├── .dockerignore          # Slims container build context
├── run.sh                 # One-command local launcher
├── README.md              # Gameplay, GitHub upload, and live website deployment guide
├── server/
│   ├── world_data.py      # Shared 1950s town layout, roads, buildings, economy, cars, partners
│   ├── server.py          # Authoritative 20Hz asyncio HTTP + WebSocket + SQLite + AOI server
│   ├── load_test.py       # Standalone multi-socket WebSocket stress & latency benchmark
│   └── data/              # Local SQLite database (auto-created, gitignored)
└── client/
    ├── index.html         # 1950s HUD, login + PIN card, chat, mini-map, benchmark drawer, modals
    ├── styles.css         # Mid-century pastel / Kodachrome UI styling
    ├── audio.js           # Zero-asset Web Audio retro synthesizer
    └── game.js            # 60 FPS Canvas 2D open-world renderer, physics, interpolation & mini-games
```
