import { createServer, type ServerResponse } from "node:http";
import { onShutdown, type Config } from "@netlify/server";
import { WebSocketServer } from "ws";
import { Game } from "./game.js";
import { flushSaves } from "./profile.js";
import { flushTown } from "./town-store.js";

const MAX_SOCKETS = 190;

const game = new Game();
const sockets = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

const server = createServer((req, res) => {
  const path = (req.url ?? "/").split("?")[0];
  if (path === "/healthz") {
    json(res, 200, { status: "ok", players: game.playerCount, ticks: game.tickCount });
  } else if (path === "/api/metrics") {
    json(res, 200, game.metrics());
  } else if (path === "/ws") {
    json(res, 426, { error: "Connect with a WebSocket client" });
  } else {
    json(res, 404, { error: "Not found" });
  }
});

server.on("upgrade", (req, socket, head) => {
  const path = (req.url ?? "/").split("?")[0];
  if (path !== "/ws" || sockets.clients.size >= MAX_SOCKETS) {
    const status = path === "/ws" ? "503 Service Unavailable" : "404 Not Found";
    socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    return;
  }
  const ip = req.socket.remoteAddress ?? "";
  sockets.handleUpgrade(req, socket, head, (ws) => game.connect(ws, ip));
});

onShutdown(async ({ drained }) => {
  game.shutdown();
  for (const ws of sockets.clients) ws.close(1012, "Server restarting");
  await drained;
  await Promise.all([flushSaves(), flushTown()]);
});

export default server;

// One instance only: every player has to share the same in-memory town.
export const config: Config = {
  path: ["/ws", "/api/metrics", "/healthz"],
  scale: { max: 1 },
};
