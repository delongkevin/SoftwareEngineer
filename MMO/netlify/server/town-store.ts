import { eq } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { towns } from "../../db/schema.js";
import type { TownState } from "./town.js";

const TOWN_ID = "maplewood";

export async function loadTown(): Promise<{ state: Partial<TownState>; savedAt: Date } | undefined> {
  const [row] = await getDb().select().from(towns).where(eq(towns.id, TOWN_ID));
  return row && { state: row.state as Partial<TownState>, savedAt: row.updatedAt };
}

// Saves run in order, so an older one can't land on top of a newer one.
let pending: Promise<void> = Promise.resolve();

export function saveTown(town: TownState): Promise<void> {
  const state = structuredClone(town) as unknown as Record<string, unknown>;
  pending = pending.then(async () => {
    const updatedAt = new Date();
    try {
      await getDb().insert(towns).values({ id: TOWN_ID, state, updatedAt })
        .onConflictDoUpdate({ target: towns.id, set: { state, updatedAt } });
    } catch (err) {
      console.error("Could not save the town:", err); // The next save tries again.
    }
  });
  return pending;
}

export const flushTown = () => pending;
