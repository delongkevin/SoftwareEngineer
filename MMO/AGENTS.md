# Maplewood 1955: notes for agents

## Architecture

Static client in `public/`, plus one Netlify Server that owns the live world over a WebSocket at `/ws`.

- `public/game.js`: rendering, input, physics, modals, minigames and connection handling, in one IIFE
- `public/art.js`: how everything looks (`TownArt`): ground, buildings, trees, cars, people, night light, weather. Pure drawing, no game state
- `public/settings.js`: display settings (`TownSettings`): values in `localStorage`, `ui-` body classes and CSS variables, the settings form
- `public/audio.js`: Web Audio sound effects
- `netlify/server/index.ts`: HTTP and WebSocket entry, server config, shutdown
- `netlify/server/game.ts`: sessions, joining, chat, 20 Hz tick, area-of-interest culling, server statistics controls
- `netlify/server/actions.ts`: economy and social rules, as functions over a profile
- `netlify/server/accidents.ts`: who is at fault, damage, injuries, claims and payouts
- `netlify/server/ledger.ts`: cash, bills and mood changes shared by actions and accidents
- `netlify/server/profile.ts`: default profile, PIN sign-in, saves
- `netlify/server/town.ts`: the shared town: clock, seasons, weather, wear, repairs, projects, fund, news
- `netlify/server/town-store.ts`: loads and saves the town (one row in `towns`)
- `netlify/server/workers.ts`: townspeople with jobs: crews that drive to repairs, staff who commute; street routing
- `netlify/server/citizens.ts`: ambient townspeople and the entity format
- `netlify/server/world-data.ts`: original Maplewood map, prices, cars, partners, lots. Sent to clients on join.
- `netlify/server/worlds.ts`: other worlds and districts (`WORLDS`, `AREA_DEFS`), bounds and travel destinations
- `netlify/server/catalog.ts`: looks, garments, car paint and jobs that are a round of stops (`ROUTES`)
- `client/`, `server/`, `Dockerfile`, `fly.toml`, `railway.json`, `render.yaml`, `run.sh`: the original Python version. Not deployed to Netlify.
- `db/`, `drizzle.config.ts`, `netlify/database/migrations/`: schema and generated migrations
- `tests/`: rule tests, run with `npm test`
- `tools/`: Python load test. `tools/world_data.py` mirrors the map size and `ROADS`.

## Decisions to keep

- **One instance (`scale.max = 1`).** The world is in memory, so a second instance would split players into separate towns.
- **The tick runs only while someone is playing**, so the server can scale to zero. Don't add keep-alives. The client also disconnects after 60 seconds in a hidden tab.
- **Disconnects are routine** (deploys, connection limits, idle stop). The client reconnects by itself. Close code `4001` means the citizen signed in elsewhere and must not reconnect, or two tabs would evict each other forever.
- **Saves are queued per citizen** in `profile.ts`. Load only through `loadProfile`, which waits for pending saves.
- **Citizen names are the account key.** Joining with a connected name replaces that session. A PIN is optional and claims the name.
- **Movement and job scores are trusted from the client**, as in the original game. Money and prices are computed on the server.
- The client sends movement before `deliver_stop`, because the server checks distance to the mailbox.
- **The client detects collisions, the server settles them.** It sends `crash` with who it hit; `game.ts` checks the distance and drops the other driver's duplicate report.
- **A payout never exceeds the damage it covers**, so getting hit can't be farmed for cash.
- **Players can't kill each other.** Death rewinds progress, so a player hit by another keeps at least 10 health.
- **Death restores `profile.checkpoint`**, a full copy of the profile made by sleeping or saving at home. It is never sent to clients (`forClient`). The normal database save is separate and still runs after every action.
- **When the server moves a player** (tow, death) it raises `placeSeq`; movement carrying an older `ps` is ignored, or packets in flight would undo the move.

- **The town is shared and saved**, every 30 seconds and when the last player leaves. Time away is simulated on return: one town day per two real hours, up to four days.
- **`town.version` drives updates.** Clients get a new `town` message at most once a second, and only when the version changed. Bump it for anything a client can see.
- **Players may break and repair the town, never profit from it.** The bill for damage exceeds the wages for repairing it, and wages come out of the town fund. A test checks this.
- **A gift is also deducted from the save point**, or dying would refund it.
- **The town must never deadlock**: with an empty fund, repairs continue slowly; only projects wait for money.
- Town day and a citizen's own `day` are separate. Sleeping advances the town at most once a minute.
- Workers always stop for players, but squeeze past other townspeople after a few tries, or they block each other for good.
- To add a place: append to `LOTS`, add its art and modal, and optionally staff in `WORKERS`. Tests check that plots don't overlap roads, trees or lamps.

## Adding to the game

The game is meant to keep growing. `tests/worlds.test.ts` checks that new entries fit and that every reference exists.

- **Garment:** add to `GARMENTS`, then draw it in `HATS` or `TOPS` in `art.js`.
- **Paint, skin, hair or shirt color:** append to its list in `catalog.ts`. Looks are saved as positions in the list, so never reorder or remove.
- **Car:** add to `CARS`. Reuse a `body` or draw a new one in `carSprite`.
- **Job with stops:** add to `ROUTES`, with `job_id` on its building.
- **District:** add an entry to `AREA_DEFS` with `needs`, plus a lot in `LOTS` that opens it. Raise `grows.w` if the world must get wider.
- **World:** add to `WORLDS` and `AREA_DEFS`, over 2,000 units from the others. A new `theme` needs handling in `sky()` in `game.js` and `terrain()` in `art.js`. Every world needs a `station`, or players can't leave.
- Worlds share one coordinate space. The client keeps only the current world in `world`; the full map is in `atlas`.
- Crews, wear, taxes and seasons belong to original Maplewood only. Buildings elsewhere have no saved condition and count as 100%.
- The server keeps players inside their world. Only `travel` moves them to another.

## Writing for players

- Never call the game an "MMO", in the game or its documentation. The folder name, the `MMO_` settings and the host app names of the Python version stay, because deployments depend on them.
- Headings and buttons use title case; labels, notes and messages are full sentences. Use serial commas, "and" instead of "&" outside proper names, and exclamation marks only for greetings, celebrations and speech.
- No developer terms (tick, AOI, bot, benchmark) outside the server statistics panel.
- `game.js` picks a sound by looking for "Earned", "Paid", "Romance" or "said yes" in a server message. Keep those words, or change both sides.

## Conventions

- Wire messages and saved profiles use the original snake_case or short keys. Renaming one breaks existing saves or the load test.
- Give new profile fields a default in `defaultProfile`; `restoreProfile` fills them in for older saves.
- Local dev needs `NODE_OPTIONS="--import tsx"`, because Node can't resolve the server's `.js` imports to `.ts` files.
- Escape anything a player typed before putting it in `innerHTML` (`escapeHtml`).
- Client code ships unbuilt: keep it to syntax and APIs that current and slightly older browsers support, or add a fallback.
- To add a display setting: add it to `SECTIONS` in `settings.js`, then act on it in `apply()` or read `settings.<key>` in `game.js`. Hide panels with `ui-` body classes, not `.hidden`, which the game itself toggles.
- Panels under the top bar are positioned from `--hud-bottom`, set by `layoutHUD()`. Touch layout hangs off `body.touch`.
- Change the schema in `db/schema.ts`, then run `npx drizzle-kit generate --name <change>`. Never edit an applied migration.
