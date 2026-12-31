import { round2 } from "./citizens.js";
import type { Profile } from "./profile.js";

function record(p: Profile, label: string, amount: number) {
  p.ledger = [{ day: p.day, label, amount: round2(amount) }, ...p.ledger].slice(0, 25);
}

export function earn(p: Profile, label: string, amount: number) {
  p.cash = round2(p.cash + amount);
  record(p, label, amount);
}

export function spend(p: Profile, label: string, amount: number) {
  p.cash = round2(p.cash - amount);
  record(p, label, -amount);
}

/** Adds to the accident claims the player still owes. */
export function charge(p: Profile, amount: number) {
  p.bills_due.claims = round2(p.bills_due.claims + amount);
}

export function cheer(p: Profile, amount: number) {
  p.happiness = Math.max(0, Math.min(100, p.happiness + amount));
}
