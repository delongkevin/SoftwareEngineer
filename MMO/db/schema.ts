import { jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const players = pgTable("players", {
  name: text().primaryKey(),
  state: jsonb().$type<Record<string, unknown>>().notNull(),
  // "<salt hex>:<pbkdf2 hex>", or empty for citizens who never set a PIN.
  passHash: text("pass_hash").notNull().default(""),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** The shared town, one row: its clock, wear, projects and funds. */
export const towns = pgTable("towns", {
  id: text().primaryKey(),
  state: jsonb().$type<Record<string, unknown>>().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
