import { getDatabase } from "@netlify/database";
import { drizzle } from "drizzle-orm/netlify-db";

function connect() {
  const client = getDatabase();
  // A pooled connection dropped while idle emits "error"; unhandled, it would
  // take down the whole game server. The pool replaces the connection itself.
  (client.pool as unknown as NodeJS.EventEmitter).on("error", (err: Error) => {
    console.error("Idle database connection dropped:", err.message);
  });
  return drizzle({ client });
}

let instance: ReturnType<typeof connect> | undefined;

export function getDb() {
  return (instance ??= connect());
}
