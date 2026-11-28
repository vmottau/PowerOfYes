import type { ChurchEvent } from "../api";

/*
  Jobs and shifts. A big event (the church picnic) can hold shifts: each one is an event of its own
  whose parent_id is the big event, whose name is its job ("Raffle tickets") and whose time is its hours.
  Shifts with the same job name are shown together as one job.
*/

export const isShift = (e: Pick<ChurchEvent, "parent_id">) => !!e.parent_id;

/** The shifts of a big event, in their order. */
export function shiftsOf(events: ChurchEvent[], parentId: string): ChurchEvent[] {
  return events.filter((e) => e.parent_id === parentId).sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.name.localeCompare(b.name));
}

export interface Job { name: string; shifts: ChurchEvent[] }

/** Shifts grouped by job, in the order each job first appears. */
export function jobsOf(shifts: ChurchEvent[]): Job[] {
  const jobs: Job[] = [];
  for (const s of shifts) {
    const key = s.name.trim().toLowerCase();
    const j = jobs.find((x) => x.name.trim().toLowerCase() === key);
    if (j) j.shifts.push(s); else jobs.push({ name: s.name, shifts: [s] });
  }
  return jobs;
}

/** "Church picnic: Raffle tickets" for a shift, the plain name otherwise. Matches event_title() in schema.sql. */
export function eventTitle(ev: ChurchEvent, byId: Map<string, ChurchEvent> | ChurchEvent[] | null | undefined): string {
  if (!ev.parent_id) return ev.name;
  const parent = Array.isArray(byId) ? byId.find((e) => e.id === ev.parent_id) : byId?.get(ev.parent_id);
  return parent ? `${parent.name}: ${ev.name}` : ev.name;
}

/** "Church picnic: Raffle tickets, 12–3" for lists where several shifts of one job sit side by side. */
export function shiftLabel(ev: ChurchEvent, byId: Map<string, ChurchEvent> | ChurchEvent[]): string {
  return eventTitle(ev, byId) + (ev.parent_id && ev.time ? `, ${ev.time}` : "");
}
