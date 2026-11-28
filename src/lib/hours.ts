import type { Assignment, ChurchEvent } from "../api";
import { shiftLabel } from "./shifts";

/*
  Service hours, for students who need volunteer hours (Confirmation, National Honor Society, school).
  Each event (and each shift of a big event, which is an event of its own) counts its own hours for
  every volunteer marked "Attended" there. The hours come from the event's "Service hours" field, or,
  when that's blank, from its time ("9:00 am – noon" is 3 hours). Nothing is stored per person.
*/

/** Minutes after midnight for "9", "9:30", "9:30 am", "noon", "midnight"; meridiem null when not given. */
function clock(t: string): { min: number; mer: "am" | "pm" | null } | null {
  const s = t.trim().toLowerCase().replace(/\./g, "");
  if (s === "noon") return { min: 12 * 60, mer: "pm" };
  if (s === "midnight") return { min: 0, mer: "am" };
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)?$/.exec(s);
  if (!m) return null;
  let h = Number(m[1]);
  const mm = Number(m[2] ?? 0);
  if (h > 23 || mm > 59) return null;
  const mer = m[3] ? (m[3][0] === "a" ? "am" : "pm") : null;
  if (mer && (h < 1 || h > 12)) return null;
  if (mer === "am" && h === 12) h = 0;
  if (mer === "pm" && h !== 12) h += 12;
  return { min: h * 60 + mm, mer: h > 12 && !mer ? "pm" : mer };
}

const TIME = String.raw`(?:noon|midnight|\d{1,2}(?::\d{2})?\s*(?:[ap]\.?m\.?|[ap]\b)?)`;
const RANGE = new RegExp(String.raw`(${TIME})\s*(?:-|–|—|to|until|till)\s*(${TIME})`, "i");

/**
 * How long a time like "9:00 am – noon", "12–3" or "6-9 pm" lasts, in hours (to the quarter hour).
 * null when the text isn't a from–to range ("5:00 pm", "After 9:00 Mass").
 */
export function hoursFromTime(text: string): number | null {
  const m = RANGE.exec(text || "");
  if (!m) return null;
  const a = clock(m[1]), b = clock(m[2]);
  if (!a || !b) return null;
  // A side written without am/pm ("12–3", "9–1", "11–1 am") could be either; take the reading that gives
  // the shortest stretch of time. Both sides with am/pm: a later end, or overnight ("10 pm – 2 am").
  const DAY = 24 * 60, HALF = 12 * 60;
  const opts = (c: { min: number; mer: string | null }) => c.mer ? [c.min] : [c.min % HALF, (c.min % HALF) + HALF];
  let mins = Infinity;
  for (const s of opts(a)) for (const e of opts(b)) {
    const d = (((e - s) % DAY) + DAY) % DAY;
    if (d > 0 && d < mins) mins = d;
  }
  if (mins <= 0 || mins > 16 * 60) return null;
  return Math.round(mins / 15) / 4;
}

/** The hours one person earns at this event: its Service hours, or an estimate from its time. */
export function eventHours(ev: Pick<ChurchEvent, "time"> & { hours?: number | null }): { hours: number | null; estimated: boolean } {
  if (ev.hours != null) return { hours: Number(ev.hours), estimated: false };
  const h = hoursFromTime(ev.time);
  return { hours: h, estimated: h != null };
}

/** "3", "2.5", "1.25" */
export const fmtHours = (n: number) => String(Math.round(n * 100) / 100);
export const hoursText = (n: number) => `${fmtHours(n)} ${n === 1 ? "hour" : "hours"}`;

export interface ServiceLine {
  event: ChurchEvent;
  /** "Church picnic: Raffle tickets, 12–3" for a shift (when its big event is known), the name otherwise. */
  title: string;
  /** null when the event has no hours and its time isn't a from–to range: it counts 0. */
  hours: number | null;
  estimated: boolean;
}

/** Events this volunteer attended between from and to (inclusive, either may be ""), oldest first. */
export function serviceLines(volunteerId: string, asg: Assignment[], events: ChurchEvent[] | Map<string, ChurchEvent>, from = "", to = ""): ServiceLine[] {
  const byId = events instanceof Map ? events : new Map(events.map((e) => [e.id, e]));
  const bigEvents = new Set([...byId.values()].map((e) => e.parent_id).filter((x): x is string => !!x));
  const lines: ServiceLine[] = [];
  for (const a of asg) {
    if (a.volunteer_id !== volunteerId || a.status !== "attended") continue;
    const ev = byId.get(a.event_id);
    if (!ev || !inRange(ev.date, from, to)) continue;
    // a big event with jobs and shifts earns nothing itself: each shift counts its own hours
    if (bigEvents.has(ev.id)) continue;
    lines.push({ event: ev, title: shiftLabel(ev, byId), ...eventHours(ev) });
  }
  return lines.sort((x, y) => (x.event.date ?? "").localeCompare(y.event.date ?? "") || x.title.localeCompare(y.title));
}

export const totalHours = (lines: ServiceLine[]) => lines.reduce((s, l) => s + (l.hours ?? 0), 0);

/** An undated event only counts when no dates are picked. */
export function inRange(date: string | null, from: string, to: string): boolean {
  if (!from && !to) return true;
  if (!date) return false;
  return (!from || date >= from) && (!to || date <= to);
}

/** August 1 of the current school year, as YYYY-MM-DD. */
export function schoolYearStart(today: string): string {
  const [y, m] = today.split("-").map(Number);
  return `${m >= 8 ? y : y - 1}-08-01`;
}
