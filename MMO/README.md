# Maplewood 1955

An open-world life simulator set in a 1950s town, shared with everyone online and played in the browser at [freeopenworld.net](https://freeopenworld.net). Drive classic cars, work shifts at the diner, factory, and post office, pay the mortgage, furnish your home, find a partner, and chat with everyone else in town.

This folder deploys to Netlify as it is. The original Python and SQLite version is still here in `client/`, `server/` and the Docker, Fly, Railway and Render files, but Netlify does not use it.

## Technology

- **Client:** HTML, CSS and Canvas 2D in `public/`, with no build step
- **Game server:** Netlify Server (Node.js 24) with `ws`, running a 20 Hz world
- **Saves:** Netlify Database (Postgres) with Drizzle ORM

## Run locally

Requires Node.js 24 and a recent Netlify CLI.

```bash
npm install
NODE_OPTIONS="--import tsx" netlify dev --port 8889
```

In a second terminal, create the local tables once:

```bash
netlify db migrations apply
```

Open http://localhost:8889. Use two tabs with different citizen names to try multiplayer.

## A town that changes

- **Wear:** buildings, roads, street lamps, and trees deteriorate with time, weather, and careless driving. Potholes jolt and damage cars.
- **Crews:** three public works employees drive to whatever is broken and fix it. Staff walk to work, keep shop, and go home. A run-down workplace pays lower wages.
- **Growth:** ten plots get built in stages: a pie shop, clinic, ball field, fire station, drive-in, three homes, the Lakeside Road and a rail station. Each brings something new. Afterwards the crews keep repainting.
- **Players:** hold R near anything broken or under construction to help. Give money at the notice board (T) to decide what is built next. Helping raises your standing.
- **Seasons and weather:** a season lasts four town days. Rain and snow reduce grip, and storms break things.
- **While nobody plays:** the town moves on by one day per two hours, up to four days.

A town day takes 30 minutes, or until someone sleeps.

## Worlds to explore

- **Sunset Beach:** a bus from the Maplewood depot, $4. Beach patrol, a surf shop, a motel, and a grill.
- **Lakeside:** a district east of Maplewood with a lake, an inn, and a fishing job. It opens when the town finishes the Lakeside Road, and the map gets wider.
- **Silver Ridge:** a snowy mining town. It opens when the town finishes the rail station.

Your car travels with you, and the way back to Maplewood is free.

## Make it yours

- **Looks:** press C, or use the mirror at home. Skin, hair, shirt, and pants are free to change. Hats and jackets are sold in three shops in different worlds.
- **Cars:** six to buy at Rocket Motors, and ten paint colors for each.
- **Jobs:** diner, factory, mail, and taxi in Maplewood, fishing at Lakeside, patrol at the beach, and ore hauling at Silver Ridge.

## Accidents, health, and saves

- **Damage:** hitting a car, building or tree damages your car by how hard you hit. Damaged cars are slower, pull to one side and smoke. A wreck has to be towed.
- **Fault:** you are at fault for being in the wrong lane, pulling out into traffic, running into the car ahead or hitting a stopped car. The other driver's repairs go on your bills. If they are at fault, they pay for your repairs in cash.
- **Repairs and claims:** Rocket Motors on Main Street.
- **Health:** hard crashes and being hit on foot cost health. Sleep restores it all, and a $3 meal at the diner restores 30.
- **Death:** at 0 health, everything returns to your last save. The game saves when you sleep, or with Save Now at home.
- Other players can damage your car, but cannot kill you. Cars don't collide with other players' cars in the driveway or tow lot, or with other players' parked cars.

## Controls

| Key | Touch | Action |
|---|---|---|
| WASD / arrows | Stick | Walk or drive |
| F | F button | Enter or leave your car |
| E | E button | Enter a building, deliver mail, call a tow truck |
| R (hold) | R button (hold) | Repair or build, on foot |
| T | Town button | Town notice board |
| H | H button | Horn, while driving |
| U | Hide / Show button | Hide or show all panels |
| O | Settings button | Display settings |
| C | Mirror at home | Change your look |
| B | Server button, or Settings on a phone | Live server statistics |
| Enter | Chat field | Chat |
| Esc | × button | Close a window |

## Display settings

Each player can choose what is on screen: stats, clock, map, chat, hints, and names. They can also set the zoom, panel size and opacity, a ring around their character, touch control size and side, and sound. Choices are kept in the browser, so each device has its own.

## Server settings

All are optional environment variables. Redeploy after changing one.

| Variable | Default | Purpose |
|---|---|---|
| `BENCH_ADMIN_KEY` | none | Unlocks the simulated townspeople controls at `/?admin_key=YOUR_KEY` |
| `ALLOW_PUBLIC_BENCH` | off | `1` unlocks those buttons for every visitor |
| `MAX_CLIENTS` | 150 | Players allowed at once (up to 180) |
| `INITIAL_BOTS` | 14 | Simulated townspeople |

`/healthz` and `/api/metrics` return server status as JSON.

## Tests

```bash
npm test
```

Covers fault, damage, claims, repairs, death and save points, how the town wears, repairs itself and grows, and that the worlds, shops, and jobs fit together.

## Load test

Real WebSocket players, using only the Python standard library:

```bash
python3 tools/load_test.py --bots 50 --duration 10 --admin-key YOUR_KEY
python3 tools/load_test.py --host your-site.netlify.app --port 443 --bots 50 --admin-key YOUR_KEY
```
