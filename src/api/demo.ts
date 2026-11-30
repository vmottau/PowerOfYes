import type {
  Api, Assignment, Branding, Church, ChurchEvent, Followup, Invite, Ministry, Role, SentEmail, Session, Volunteer, VolunteerInput, WaitlistEntry,
} from "./types";
import { DEFAULT_MINISTRIES } from "../lib/ministries";
import { DEFAULT_BRANDING } from "../lib/brandingDefaults";
import { pickCurrentChurch, rememberChurch } from "./churchChoice";
import { cantMakeItNote } from "../lib/cantMakeIt";
import { addDays, todayISO } from "../lib/format";
import { eventTitle } from "../lib/shifts";

/**
 * Demo mode: everything lives in this browser (localStorage), nothing is sent anywhere.
 * Used to try the app before Supabase is set up, and by the automated tests.
 * It follows the same rules as the real database, in simplified form.
 *
 * Demo sign-ins: owner@… is the platform owner; admin@… and coordinator@… run St. Example Parish;
 * anyone else is a volunteer at whichever church link they came from.
 */
type Row<T> = T & { church_id: string };
const ROLE_NAME: Record<Role, string> = { volunteer: "a volunteer", coordinator: "a volunteer coordinator", admin: "a church admin" };
interface Account { id: string; email: string; isPlatformAdmin: boolean; /** Salted SHA-256 of the demo password, never the password itself. */ pwHash?: string; pwSalt?: string }
interface Store {
  accounts: Account[];
  churches: Church[];
  memberships: { church_id: string; user_id: string; role: Role }[];
  invites: Row<Invite>[];
  ministries: Row<Ministry>[];
  volunteers: Row<Volunteer>[];
  events: Row<ChurchEvent>[];
  assignments: Row<Assignment>[];
  followups: Row<Followup>[];
  /** People waiting for a spot on a full event (missing in demo data saved before the waitlist). */
  waitlist?: Row<WaitlistEntry>[];
  /** Days before an event that reminders go out, by church (missing = 2). */
  reminderDays?: Record<string, number>;
  /** Invitation emails the real site would send (missing in demo data saved before invitation emails). */
  inviteEmails?: { id: string; church_id: string; email: string; role: Role; added: boolean; created_at: string }[];
  sessionUserId: string | null;
}

const KEY = "pov-demo-v8";
/** Demo data lives in localStorage, so keep only a salted hash of a demo password there. */
async function hashPassword(password: string, salt: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(salt + ":" + password));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
const iso = (daysFromNow: number) => {
  const d = new Date(Date.now() + daysFromNow * 86400000);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

/** The next `n` Sundays (starting this week's), as YYYY-MM-DD. */
function sundays(n: number): string[] {
  const d = new Date(); const ahead = (7 - d.getDay()) % 7;
  return Array.from({ length: n }, (_, i) => iso(ahead + 7 * i));
}
/** A weekly series: greeters and ushers for Sunday 9:00 Mass for the next four Sundays. */
function lectorWeeks(church_id: string): Row<ChurchEvent>[] {
  const series_id = uid();
  return sundays(4).map((date) => ({ id: uid(), church_id, name: "Example: Greeters & ushers, 9:00 Mass", date, time: "8:30 am", place: "Church doors", area: "greeter-usher", needed: 3, notes: "Pick up the bulletins in the narthex.", open_signup: false, series_id }));
}

function seed(): Store {
  const now = new Date().toISOString();
  const c1: Church = { ...DEFAULT_BRANDING, id: uid(), slug: "st-example", org_name: "St. Example Parish", active: true };
  const c2: Church = { ...DEFAULT_BRANDING, id: uid(), slug: "grace", org_name: "Grace Community Church", app_title: "Serve at Grace", primary_color: "#24613f", accent_color: "#c08a2b", tagline: "Many hands, one family.", active: true };
  const ministries = [c1, c2].flatMap((c) => DEFAULT_MINISTRIES.map((m) => ({ ...m, church_id: c.id })));
  const v = (church_id: string, name: string, email: string, ms: string[], extra: Partial<Volunteer> = {}): Row<Volunteer> => ({
    id: uid(), church_id, user_id: null, name, phone: "", email, ministries: ms, notes: "", contacted: false, source: "card", created_at: now, ...extra,
  });
  const volunteers = [
    v(c1.id, "Example: Ann Example", "ann@example.org", ["pierogies", "pancake"], { phone: "555-010-0101", contacted: true }),
    v(c1.id, "Example: Ben Sample", "ben@example.org", ["greeter-usher", "parish-security"], { phone: "555-010-0102" }),
    v(c1.id, "Example: Cara Demo", "cara@example.org", ["childrens-liturgy", "movie-night"]),
    v(c1.id, "Example: Dan Placeholder", "dan@example.org", ["pierogies", "craft-flea"], { phone: "555-010-0104" }),
    v(c2.id, "Example: Grace Volunteer", "gv@example.org", ["potluck"]),
    v(c1.id, "Example: Eli Student", "eli@example.org", ["pancake"], { phone: "555-010-0105", notes: "Confirmation class: needs 20 service hours by May." }),
  ];
  const events: Row<ChurchEvent>[] = [
    { id: uid(), church_id: c1.id, name: "Example: Fall pierogi batch", date: iso(9), time: "8:00 am – noon", place: "Parish hall kitchen", area: "pierogies", needed: 6, notes: "", open_signup: false },
    { id: uid(), church_id: c1.id, name: "Example: Pancake breakfast", date: iso(-12), time: "After 9:00 Mass", place: "Parish hall", area: "pancake", needed: 4, notes: "", open_signup: false },
    { id: uid(), church_id: c1.id, name: "Example: Movie night setup", date: iso(16), time: "5:00 pm", place: "Parish lawn", area: "movie-night", needed: 3, notes: "Help set up the screen and chairs.", open_signup: true },
    ...lectorWeeks(c1.id),
    { id: uid(), church_id: c2.id, name: "Example: Harvest potluck", date: iso(5), time: "6:00 pm", place: "Fellowship hall", area: "potluck", needed: 8, notes: "", open_signup: true },
  ];
  // past events a Confirmation student served at: one with hours from its time, one with hours set
  const cleanup: Row<ChurchEvent> = { id: uid(), church_id: c1.id, name: "Example: Parish grounds cleanup", date: iso(-30), time: "1:00 – 4:00 pm", place: "Parish grounds", area: null, needed: 10, notes: "", open_signup: false };
  const pantry: Row<ChurchEvent> = { id: uid(), church_id: c1.id, name: "Example: Food pantry sorting", date: iso(-20), time: "9:30 am", place: "Pantry", area: null, needed: 5, notes: "", open_signup: false, hours: 2.5 };
  events.push(cleanup, pantry);
  // a big event with jobs and shifts
  const picnic: Row<ChurchEvent> = { id: uid(), church_id: c1.id, name: "Example: Church picnic", date: iso(23), time: "Noon – 9:00 pm", place: "Parish grounds", area: null, needed: null, notes: "Wear your parish T-shirt.", open_signup: true, parent_id: null };
  const shift = (name: string, time: string, needed: number | null, sort: number, notes = ""): Row<ChurchEvent> =>
    ({ id: uid(), church_id: c1.id, name, date: picnic.date, time, place: picnic.place, area: null, needed, notes, open_signup: true, parent_id: picnic.id, sort });
  events.push(picnic,
    shift("Build booths", "8:00 – 11:00 am", 6, 1, "Bring a drill if you have one."),
    shift("Raffle tickets", "12:00 – 3:00 pm", 2, 2), shift("Raffle tickets", "3:00 – 6:00 pm", 2, 3), shift("Raffle tickets", "6:00 – 9:00 pm", 2, 4),
    shift("BBQ booth", "12:00 – 4:00 pm", 3, 5), shift("BBQ booth", "4:00 – 8:00 pm", 3, 6),
    shift("Cleanup", "9:00 – 10:30 pm", 8, 7));
  const assignments: Row<Assignment>[] = [
    { id: uid(), church_id: c1.id, event_id: events[0].id, volunteer_id: volunteers[0].id, status: "assigned", cant_reason: "", cant_at: null },
    { id: uid(), church_id: c1.id, event_id: events[1].id, volunteer_id: volunteers[0].id, status: "attended", cant_reason: "", cant_at: null },
    { id: uid(), church_id: c1.id, event_id: events[1].id, volunteer_id: volunteers[3].id, status: "missed", cant_reason: "", cant_at: null },
    // Eli, a Confirmation student, has service hours: 3 from the cleanup's time, 2.5 set on the pantry, and the breakfast (no hours yet)
    { id: uid(), church_id: c1.id, event_id: cleanup.id, volunteer_id: volunteers[5].id, status: "attended", cant_reason: "", cant_at: null },
    { id: uid(), church_id: c1.id, event_id: pantry.id, volunteer_id: volunteers[5].id, status: "attended", cant_reason: "", cant_at: null },
    { id: uid(), church_id: c1.id, event_id: events[1].id, volunteer_id: volunteers[5].id, status: "attended", cant_reason: "", cant_at: null },
    { id: uid(), church_id: c1.id, event_id: cleanup.id, volunteer_id: volunteers[0].id, status: "attended", cant_reason: "", cant_at: null },
  ];
  const followups: Row<Followup>[] = [
    { id: uid(), church_id: c1.id, volunteer_id: volunteers[1].id, note: "Call about greeting at the 10:30 Mass", due: iso(-1), assigned_to: null, done: false, done_at: null, created_at: now },
    { id: uid(), church_id: c1.id, volunteer_id: volunteers[2].id, note: "Ask about Children's Liturgy next month", due: iso(3), assigned_to: null, done: false, done_at: null, created_at: now },
  ];
  const invites: Row<Invite>[] = [
    { id: uid(), church_id: c1.id, email: "admin@example.org", role: "admin", created_at: now },
    { id: uid(), church_id: c1.id, email: "coordinator@example.org", role: "coordinator", created_at: now },
    { id: uid(), church_id: c1.id, email: "volunteer@example.org", role: "volunteer", created_at: now },
    { id: uid(), church_id: c2.id, email: "grace-admin@example.org", role: "admin", created_at: now },
  ];
  return { accounts: [], churches: [c1, c2], memberships: [], invites, ministries, volunteers, events, assignments, followups, sessionUserId: null };
}

function load(): Store {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw) as Store;
  } catch { /* fall through */ }
  return seed();
}

export function createDemoApi(): Api {
  const s = load();
  let churchId: string | null = null;
  let resetting = false;
  const listeners = new Set<() => void>();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* demo only */ } };
  /** Same as queue_invite_email(): a new email unless one for this person is still waiting to go out. */
  const noteInviteEmail = (church_id: string, email: string, role: Role, added: boolean) => {
    const list = (s.inviteEmails ??= []);
    const waiting = list.find((i) => i.church_id === church_id && i.email === email);
    if (waiting) Object.assign(waiting, { role, added });
    else list.push({ id: uid(), church_id, email, role, added, created_at: new Date().toISOString() });
  };
  const out = <T,>(v: T) => new Promise<T>((r) => setTimeout(() => r(structuredClone(v)), 50));
  const strip = <T extends { church_id: string }>(r: T) => { const { church_id: _c, ...rest } = r; void _c; return rest; };
  const me = () => s.accounts.find((a) => a.id === s.sessionUserId) ?? null;
  const cid = () => { if (!churchId) throw new Error("Choose a church first."); return churchId; };
  const roleIn = (c: string): Role | null => me()?.isPlatformAdmin ? "admin" : s.memberships.find((m) => m.church_id === c && m.user_id === s.sessionUserId)?.role ?? null;
  const requireStaff = () => { const r = roleIn(cid()); if (r !== "coordinator" && r !== "admin") throw new Error("Only coordinators can do that."); };
  const requireAdmin = () => { if (roleIn(cid()) !== "admin") throw new Error("Only a church admin can do that."); };
  const requireOwner = (id: string) => {
    if (!me()?.isPlatformAdmin) throw new Error("Only the platform owner can do that.");
    const c = s.churches.find((x) => x.id === id); if (!c) throw new Error("That church isn't on the site anymore.");
    return c;
  };
  // Same as the invites_guard trigger: an admin invitation can't go while it's the church's only way to have an admin.
  const keepsAnAdmin = (inv: Row<Invite> | undefined, newRole?: Role) => {
    if (!inv || inv.role !== "admin" || newRole === "admin") return;
    if (!s.memberships.some((m) => m.church_id === inv.church_id && m.role === "admin")
        && !s.invites.some((i) => i.church_id === inv.church_id && i.role === "admin" && i.id !== inv.id))
      throw new Error("A church must always have at least one admin");
  };
  const mine = <T extends { church_id: string }>(rows: T[]) => rows.filter((r) => r.church_id === churchId);
  const myVol = () => s.volunteers.find((v) => v.church_id === churchId && v.user_id === s.sessionUserId) ?? null;
  const taken = (eventId: string) => s.assignments.filter((a) => a.event_id === eventId && a.status !== "cant_make_it").length;
  const notify = () => listeners.forEach((l) => setTimeout(l, 0));
  const waitlist = () => (s.waitlist ??= []);
  const inLine = (eventId: string) => waitlist().filter((w) => w.event_id === eventId).sort((x, y) => x.created_at.localeCompare(y.created_at) || x.id.localeCompare(y.id));
  const leaveLine = (eventId: string, volunteerId: string) => { s.waitlist = waitlist().filter((w) => !(w.event_id === eventId && w.volunteer_id === volunteerId)); };
  const isOver = (date: string | null) => !!date && date < todayISO();
  const shiftsOf = (eventId: string) => s.events.filter((e) => e.parent_id === eventId);
  const hasShifts = (eventId: string) => s.events.some((e) => e.parent_id === eventId);
  /** The weeks of a weekly series (big events only, never shifts), in date order. */
  const weeksOf = (seriesId: string) => mine(s.events).filter((e) => e.series_id === seriesId && !e.parent_id && e.date).sort((a, b) => a.date!.localeCompare(b.date!));
  // Same as the events_inherit and events_sync_shifts triggers: a shift has its big event's date, place, area and sign-up.
  const inherit = (e: Row<ChurchEvent>) => {
    const p = e.parent_id ? s.events.find((x) => x.id === e.parent_id && x.church_id === e.church_id) : null;
    if (!e.parent_id) return;
    if (!p) throw new Error("That event could not be found.");
    if (p.parent_id) throw new Error("A shift can't have shifts of its own.");
    Object.assign(e, { date: p.date, place: p.place, area: p.area, open_signup: p.open_signup });
  };
  const titleOf = (ev: ChurchEvent) => eventTitle(ev, s.events);
  // Same as the assignments_cant_cleared trigger: taking back "can't make it" clears the note and closes its follow-up.
  // Same as the assignments_backfill trigger: someone on the roster leaves the waitlist; a freed spot goes to the next in line.
  const setStatus = (a: Row<Assignment>, status: Assignment["status"]) => {
    const was = a.status;
    if (was === "cant_make_it" && status !== "cant_make_it") {
      Object.assign(a, { cant_reason: "", cant_at: null });
      for (const f of s.followups) if (f.assignment_id === a.id && !f.done) { f.done = true; f.done_at = new Date().toISOString(); }
    }
    a.status = status;
    if (status !== "cant_make_it") leaveLine(a.event_id, a.volunteer_id);
    else if (was !== "cant_make_it") fillFromWaitlist(a.event_id);
  };
  // Same as fill_from_waitlist() in schema.sql: open spots go to the waitlist, first come first served. Returns who moved up.
  function fillFromWaitlist(eventId: string): string[] {
    const ev = s.events.find((e) => e.id === eventId);
    const moved: string[] = [];
    if (!ev || !ev.open_signup || isOver(ev.date)) return moved;
    // a big event with shifts fills its shifts, never itself
    if (hasShifts(ev.id)) return moved;
    while (ev.needed == null || taken(ev.id) < ev.needed) {
      const w = inLine(ev.id)[0]; if (!w) break;
      s.waitlist = waitlist().filter((x) => x !== w);
      // someone no longer in the church loses their place
      const wv = s.volunteers.find((x) => x.id === w.volunteer_id);
      if (wv?.user_id && !s.memberships.some((m) => m.church_id === ev.church_id && m.user_id === wv.user_id)) continue;
      const now = new Date().toISOString();
      const a = s.assignments.find((x) => x.event_id === ev.id && x.volunteer_id === w.volunteer_id);
      if (a) { setStatus(a, "assigned"); a.from_waitlist_at = now; }
      else s.assignments.push({ id: uid(), church_id: ev.church_id, event_id: ev.id, volunteer_id: w.volunteer_id, status: "assigned", cant_reason: "", cant_at: null, self_signup: true, from_waitlist_at: now });
      moved.push(w.volunteer_id);
    }
    return moved;
  }
  // Same as signup_checks() in schema.sql.
  const signupChecks = (eventId: string) => {
    const ev = mine(s.events).find((e) => e.id === eventId);
    if (!ev) throw new Error("That event could not be found.");
    const v = myVol(); if (!v) throw new Error("Please fill in your volunteer card first.");
    if (!ev.open_signup) throw new Error("This event isn't open for sign-up.");
    if (hasShifts(ev.id)) throw new Error("Please pick one of this event's shifts to sign up for.");
    if (isOver(ev.date)) throw new Error("This event has already happened.");
    if (ev.area && !v.ministries.includes(ev.area)) {
      const label = s.ministries.find((m) => m.church_id === ev.church_id && m.id === ev.area)?.label ?? ev.area;
      throw new Error(`This event is for people who checked ${label}. Add it to your card to sign up.`);
    }
    return { ev, v };
  };

  function syncMe() {
    const a = me(); if (!a) return;
    for (const inv of s.invites.filter((i) => i.email === a.email)) {
      const m = s.memberships.find((x) => x.church_id === inv.church_id && x.user_id === a.id);
      if (!m) s.memberships.push({ church_id: inv.church_id, user_id: a.id, role: inv.role });
      else if (m.role === "volunteer" || (m.role === "coordinator" && inv.role === "admin")) m.role = inv.role;
    }
    s.invites = s.invites.filter((i) => i.email !== a.email);
    for (const m of s.memberships.filter((x) => x.user_id === a.id)) {
      if (s.volunteers.some((v) => v.church_id === m.church_id && v.user_id === a.id)) continue;
      const card = s.volunteers.find((v) => v.church_id === m.church_id && !v.user_id && v.email.toLowerCase() === a.email);
      if (card) card.user_id = a.id;
    }
    save();
  }

  /** Demo mode skips the email: signing in with an address just signs you in (making the account if it's new). */
  function signInAs(email: string) {
    const e = email.trim().toLowerCase();
    let a = s.accounts.find((x) => x.email === e);
    if (!a) { a = { id: uid(), email: e, isPlatformAdmin: e.startsWith("owner") }; s.accounts.push(a); }
    s.sessionUserId = a.id;
    syncMe();
    notify();
  }

  return {
    mode: "demo",

    async getChurchBySlug(slug) { return out(s.churches.find((c) => c.slug === slug.toLowerCase()) ?? null); },

    async getSession(): Promise<Session | null> {
      const a = me();
      if (!a) return out(null);
      const memberships = a.isPlatformAdmin
        ? s.churches.map((church) => ({ church, role: "admin" as Role }))
        : s.memberships.filter((m) => m.user_id === a.id).map((m) => ({ church: s.churches.find((c) => c.id === m.church_id)!, role: m.role })).filter((m) => m.church);
      memberships.sort((x, y) => x.church.org_name.localeCompare(y.church.org_name));
      const cur = pickCurrentChurch(memberships, churchId);
      churchId = cur?.church.id ?? null;
      return out({ userId: a.id, email: a.email, isPlatformAdmin: a.isPlatformAdmin, memberships, current: cur?.church ?? null, profile: { id: a.id, email: a.email, role: cur?.role ?? "volunteer" },
        hasPassword: !!a.pwHash, resettingPassword: resetting });
    },
    onAuthChange(cb) { listeners.add(cb); return () => listeners.delete(cb); },

    async sendSignInLink(email) { signInAs(email); },
    async signInWithPassword(email, password) {
      const a = s.accounts.find((x) => x.email === email.trim().toLowerCase());
      if (!a?.pwHash || !a.pwSalt || a.pwHash !== await hashPassword(password, a.pwSalt)) throw new Error("That email and password don't match. If you haven't set a password yet, use the email link instead.");
      s.sessionUserId = a.id; syncMe(); notify();
    },
    // Demo mode has no email, so "forgot password" signs you straight in and asks for a new one.
    async sendPasswordReset(email) {
      signInAs(email);
      resetting = true; notify();
    },
    async setPassword(password) {
      const a = me(); if (!a) throw new Error("Please sign in again.");
      a.pwSalt = uid(); a.pwHash = await hashPassword(password, a.pwSalt); resetting = false; save(); notify();
    },
    skipPasswordReset() { resetting = false; notify(); },
    async signOut() { s.sessionUserId = null; churchId = null; resetting = false; save(); notify(); },
    forgetLocalSignIn() { s.sessionUserId = null; churchId = null; resetting = false; save(); },

    async joinChurch(slug) {
      const a = me(); if (!a) throw new Error("Please sign in first");
      const c = s.churches.find((x) => x.slug === slug.toLowerCase() && x.active);
      if (!c) throw new Error("That church link is not valid");
      if (!s.memberships.some((m) => m.church_id === c.id && m.user_id === a.id)) s.memberships.push({ church_id: c.id, user_id: a.id, role: "volunteer" });
      syncMe();
      churchId = c.id; rememberChurch(c.id);
      return c.id;
    },
    setCurrentChurch(id) { churchId = id; rememberChurch(id); },
    async saveBranding(b: Branding) {
      requireAdmin();
      Object.assign(s.churches.find((c) => c.id === cid())!, b); save();
    },

    async listMinistries() { cid(); return out(mine(s.ministries).sort((a, b) => a.sort - b.sort).map(strip)); },

    async getMyVolunteer() { cid(); const v = myVol(); return out(v ? strip(v) : null); },
    async saveMyVolunteer(input: VolunteerInput) {
      const a = me(); if (!a) throw new Error("Please sign in again.");
      let v = myVol();
      const fields = { name: input.name, phone: input.phone, email: input.email, ministries: input.ministries };
      if (v) Object.assign(v, fields);
      else { v = { id: uid(), church_id: cid(), user_id: a.id, notes: "", contacted: false, source: "online", created_at: new Date().toISOString(), ...fields }; s.volunteers.push(v); }
      save(); return out(strip(v));
    },
    async listMyAssignments() {
      const v = myVol(); if (!v) return out([]);
      return out(s.assignments.filter((a) => a.volunteer_id === v.id)
        .map((a) => ({ assignment: strip(a), event: s.events.find((e) => e.id === a.event_id)! })).filter((x) => x.event)
        .map((x) => { const p = x.event.parent_id ? s.events.find((e) => e.id === x.event.parent_id) : null; return { ...x, event: strip(x.event), parent: p ? strip(p) : null }; }));
    },

    async cantMakeIt(id, reason) {
      const v = myVol();
      const a = v && s.assignments.find((x) => x.id === id && x.volunteer_id === v.id);
      const ev = a && s.events.find((e) => e.id === a.event_id);
      if (!v || !a || !ev) throw new Error("That event isn't on your schedule.");
      if (a.status !== "assigned") throw new Error("You've already let us know about this event.");
      if (ev.date && ev.date < todayISO()) throw new Error("This event has already happened.");
      const r = reason.trim().slice(0, 500), now = new Date().toISOString();
      Object.assign(a, { status: "cant_make_it", cant_reason: r, cant_at: now });
      // if someone on the waitlist gets the spot, there's no one to find
      if (!fillFromWaitlist(ev.id).length) s.followups.push({ id: uid(), church_id: a.church_id, volunteer_id: v.id, assignment_id: a.id, note: cantMakeItNote({ name: titleOf(ev), date: ev.date }, r), due: todayISO(), assigned_to: null, done: false, done_at: null, created_at: now });
      save();
    },
    async canMakeItAfterAll(id) {
      const v = myVol();
      const a = v && s.assignments.find((x) => x.id === id && x.volunteer_id === v.id);
      const ev = a && s.events.find((e) => e.id === a.event_id);
      if (!v || !a || !ev) throw new Error("That event isn't on your schedule.");
      if (a.status !== "cant_make_it") return;
      if (ev.date && ev.date < todayISO()) throw new Error("This event has already happened.");
      if (ev.open_signup && ev.needed != null && taken(ev.id) >= ev.needed) throw new Error("Sorry, someone else has taken your spot and this event is full now.");
      setStatus(a, "assigned");
      save();
    },

    // Same rules as open_events() and sign_up_for_event() in schema.sql.
    async listOpenEvents() {
      const v = myVol(); if (!v) return out([]);
      const place = (e: ChurchEvent) => { const i = inLine(e.id).findIndex((w) => w.volunteer_id === v.id); return i < 0 ? null : i + 1; };
      return out(mine(s.events)
        .filter((e) => !isOver(e.date) && ((e.open_signup && (!e.area || v.ministries.includes(e.area))) || place(e) !== null)
          && !s.assignments.some((a) => a.event_id === e.id && a.volunteer_id === v.id && a.status !== "cant_make_it") && (!hasShifts(e.id) || place(e) !== null))
        .map((e) => ({ e, p: e.parent_id ? s.events.find((x) => x.id === e.parent_id) ?? null : null }))
        .sort(({ e: x, p: px }, { e: y, p: py }) => (x.date ?? "9999").localeCompare(y.date ?? "9999") || (px ?? x).name.localeCompare((py ?? y).name)
          || (x.parent_id ?? "").localeCompare(y.parent_id ?? "") || (x.sort ?? 0) - (y.sort ?? 0) || x.name.localeCompare(y.name))
        .map(({ e, p }) => ({ ...strip(e), taken: taken(e.id), waiting: inLine(e.id).length, my_place: place(e), parent_name: p?.name ?? null, parent_notes: p?.notes ?? null })));
    },
    async signUpForEvent(eventId) {
      const { ev, v } = signupChecks(eventId);
      const a = s.assignments.find((x) => x.event_id === ev.id && x.volunteer_id === v.id);
      if (a && a.status !== "cant_make_it") throw new Error("You're already signed up for this event.");
      if (ev.needed != null && taken(ev.id) >= ev.needed) throw new Error("Sorry, this event is full now.");
      if (a) setStatus(a, "assigned");
      else s.assignments.push({ id: uid(), church_id: ev.church_id, event_id: ev.id, volunteer_id: v.id, status: "assigned", cant_reason: "", cant_at: null, self_signup: true });
      save();
    },
    // Same as join_waitlist() and leave_waitlist() in schema.sql.
    async joinWaitlist(eventId) {
      const { ev, v } = signupChecks(eventId);
      if (s.assignments.some((a) => a.event_id === ev.id && a.volunteer_id === v.id && a.status !== "cant_make_it")) throw new Error("You're already signed up for this event.");
      if (inLine(ev.id).some((w) => w.volunteer_id === v.id)) return "waitlisted";
      if (ev.needed == null || taken(ev.id) < ev.needed) {
        const a = s.assignments.find((x) => x.event_id === ev.id && x.volunteer_id === v.id);
        if (a) setStatus(a, "assigned");
        else s.assignments.push({ id: uid(), church_id: ev.church_id, event_id: ev.id, volunteer_id: v.id, status: "assigned", cant_reason: "", cant_at: null, self_signup: true });
        save(); return "signed_up";
      }
      waitlist().push({ id: uid(), church_id: ev.church_id, event_id: ev.id, volunteer_id: v.id, created_at: new Date().toISOString() });
      save(); return "waitlisted";
    },
    async leaveWaitlist(eventId) {
      const v = myVol(); if (v) leaveLine(eventId, v.id);
      save();
    },

    async listVolunteers() { requireStaff(); return out(mine(s.volunteers).sort((a, b) => a.name.localeCompare(b.name)).map(strip)); },
    async saveVolunteer(input, id) {
      requireStaff();
      let v = id ? mine(s.volunteers).find((x) => x.id === id) : undefined;
      if (v) Object.assign(v, input);
      else { v = { id: uid(), church_id: cid(), user_id: null, notes: "", contacted: false, source: "card", created_at: new Date().toISOString(), ...input }; s.volunteers.push(v); }
      save(); return out(strip(v));
    },
    async deleteVolunteer(id) {
      requireStaff();
      s.volunteers = s.volunteers.filter((v) => !(v.id === id && v.church_id === churchId));
      const freed = s.assignments.filter((a) => a.volunteer_id === id && a.status !== "cant_make_it").map((a) => a.event_id);
      s.assignments = s.assignments.filter((a) => a.volunteer_id !== id);
      s.followups = s.followups.filter((f) => f.volunteer_id !== id);
      s.waitlist = waitlist().filter((w) => w.volunteer_id !== id);
      freed.forEach(fillFromWaitlist);
      save();
    },
    async listEvents() { requireStaff(); return out(mine(s.events).map(strip)); },
    async saveEvent(input, id) {
      requireStaff();
      let e = id ? mine(s.events).find((x) => x.id === id) : undefined;
      const next: Row<ChurchEvent> = e ? { ...e, ...input, parent_id: e.parent_id ?? null } : { id: uid(), church_id: cid(), ...input, parent_id: input.parent_id ?? null };
      inherit(next);
      if (e) Object.assign(e, next); else { e = next; s.events.push(e); }
      fillFromWaitlist(e.id);
      for (const sh of shiftsOf(e.id)) { inherit(sh); fillFromWaitlist(sh.id); }
      save(); return out(strip(e));
    },
    async deleteEvent(id) {
      requireStaff();
      // deleting a big event deletes its shifts and their rosters
      const gone = new Set([id, ...shiftsOf(id).map((e) => e.id)]);
      s.events = s.events.filter((e) => !(gone.has(e.id) && e.church_id === churchId));
      s.assignments = s.assignments.filter((a) => !gone.has(a.event_id));
      s.waitlist = waitlist().filter((w) => !gone.has(w.event_id));
      save();
    },
    // Same as save_job() in schema.sql: checks everything first, then saves, so it's all or nothing.
    async saveJob(eventId, oldName, name, notes, shifts) {
      requireStaff();
      const p = mine(s.events).find((e) => e.id === eventId);
      if (!p) throw new Error("That event could not be found.");
      if (p.parent_id) throw new Error("A shift can't have shifts of its own.");
      if (!name.trim()) throw new Error("Give the job a name.");
      const kids = shiftsOf(p.id);
      const same = (e: ChurchEvent) => !!oldName.trim() && e.name.trim().toLowerCase() === oldName.trim().toLowerCase();
      if (shifts.some((x) => x.id && !kids.some((k) => k.id === x.id))) throw new Error("That shift could not be found.");
      const mineNow = kids.filter(same);
      const base = mineNow.length ? Math.min(...mineNow.map((k) => k.sort ?? 0)) : kids.reduce((m, k) => Math.max(m, (k.sort ?? 0) + 1), 1);
      const gone = new Set(mineNow.filter((k) => !shifts.some((x) => x.id === k.id)).map((k) => k.id));
      s.events = s.events.filter((e) => !gone.has(e.id));
      s.assignments = s.assignments.filter((a) => !gone.has(a.event_id));
      s.waitlist = waitlist().filter((w) => !gone.has(w.event_id));
      shifts.forEach((x, i) => {
        const fields = { name: name.trim(), notes: notes.trim(), time: x.time.trim(), needed: x.needed || null, sort: base + i };
        const k = x.id ? s.events.find((e) => e.id === x.id) : undefined;
        if (k) { Object.assign(k, fields); fillFromWaitlist(k.id); }
        else { const n: Row<ChurchEvent> = { id: uid(), church_id: p.church_id, parent_id: p.id, date: null, place: "", area: null, open_signup: false, ...fields }; inherit(n); s.events.push(n); }
      });
      save();
    },
    // Same as copy_event() in schema.sql.
    async copyEvent(eventId, date, name) {
      requireStaff();
      const ev = mine(s.events).find((e) => e.id === eventId);
      if (!ev) throw new Error("That event could not be found.");
      if (ev.parent_id) throw new Error("Copy the whole event, not one of its shifts.");
      const copy: Row<ChurchEvent> = { ...ev, id: uid(), name: name?.trim() || ev.name, date, open_signup: false, parent_id: null };
      s.events.push(copy);
      for (const sh of shiftsOf(ev.id)) {
        const c: Row<ChurchEvent> = { ...sh, id: uid(), parent_id: copy.id };
        inherit(c); s.events.push(c);
      }
      save(); return out(copy.id);
    },
    // Same rules as repeat_weekly() in schema.sql: each new week is a copy of the latest week, with its jobs and shifts.
    async repeatWeekly(eventId, until) {
      requireStaff();
      const ev = mine(s.events).find((e) => e.id === eventId);
      if (!ev) throw new Error("That event could not be found.");
      if (ev.parent_id) throw new Error("Repeat the whole event, not one of its shifts.");
      if (!ev.date) throw new Error("Give the event a date first, so the app knows which day it repeats on.");
      const sid = ev.series_id ?? uid();
      ev.series_id = sid;
      const last = weeksOf(sid).at(-1)!;
      if (until > addDays(last.date!, 371)) throw new Error("Add up to a year of weeks at a time.");
      let n = 0;
      for (let d = addDays(last.date!, 7); d <= until; d = addDays(d, 7)) {
        const copy: Row<ChurchEvent> = { ...last, id: uid(), date: d, series_id: sid, parent_id: null };
        s.events.push(copy);
        for (const sh of shiftsOf(last.id)) { const c: Row<ChurchEvent> = { ...sh, id: uid(), parent_id: copy.id, series_id: null }; inherit(c); s.events.push(c); }
        n++;
      }
      save(); return out(n);
    },
    async updateLaterWeeks(eventId, changes) {
      requireStaff();
      const ev = mine(s.events).find((e) => e.id === eventId);
      if (!ev?.series_id || !ev.date || ev.parent_id) return out(0);
      const later = weeksOf(ev.series_id).filter((e) => e.date! > ev.date!);
      for (const e of later) {
        Object.assign(e, changes, hasShifts(e.id) ? { needed: null } : {});
        fillFromWaitlist(e.id);
        for (const sh of shiftsOf(e.id)) { inherit(sh); fillFromWaitlist(sh.id); }
      }
      save(); return out(later.length);
    },
    async deleteThisAndLaterWeeks(eventId) {
      requireStaff();
      const ev = mine(s.events).find((e) => e.id === eventId);
      if (!ev) return out(0);
      const weeks = ev.series_id && ev.date && !ev.parent_id ? weeksOf(ev.series_id).filter((e) => e.date! >= ev.date!) : [ev];
      const gone = new Set(weeks.flatMap((w) => [w.id, ...shiftsOf(w.id).map((e) => e.id)]));
      s.events = s.events.filter((e) => !gone.has(e.id));
      s.assignments = s.assignments.filter((a) => !gone.has(a.event_id));
      s.waitlist = waitlist().filter((w) => !gone.has(w.event_id));
      save(); return out(weeks.length);
    },
    async listAssignments() { requireStaff(); return out(mine(s.assignments).map(strip)); },
    async assign(eventId, ids) {
      requireStaff();
      let n = 0;
      for (const vid of ids) {
        if (s.assignments.some((a) => a.event_id === eventId && a.volunteer_id === vid)) continue;
        s.assignments.push({ id: uid(), church_id: cid(), event_id: eventId, volunteer_id: vid, status: "assigned", cant_reason: "", cant_at: null }); n++;
        leaveLine(eventId, vid);
      }
      save(); return n;
    },
    async setAttendance(id, status) { requireStaff(); const a = mine(s.assignments).find((x) => x.id === id); if (a) setStatus(a, status); save(); },
    async unassign(id) {
      requireStaff();
      const a = mine(s.assignments).find((x) => x.id === id); if (!a) return;
      s.assignments = s.assignments.filter((x) => x !== a);
      if (a.status !== "cant_make_it") fillFromWaitlist(a.event_id);
      save();
    },
    async listWaitlist() { requireStaff(); return out(mine(waitlist()).map(strip)); },
    async removeFromWaitlist(id) { requireStaff(); s.waitlist = waitlist().filter((w) => !(w.id === id && w.church_id === churchId)); save(); },

    async listFollowups() { requireStaff(); return out(mine(s.followups).map(strip)); },
    async saveFollowup(input, id) {
      requireStaff();
      let f = id ? mine(s.followups).find((x) => x.id === id) : undefined;
      if (f) Object.assign(f, input);
      else { f = { id: uid(), church_id: cid(), done: false, done_at: null, created_at: new Date().toISOString(), ...input }; s.followups.push(f); }
      save(); return out(strip(f));
    },
    async setFollowupDone(id, done) {
      requireStaff();
      const f = mine(s.followups).find((x) => x.id === id);
      if (f) { f.done = done; f.done_at = done ? new Date().toISOString() : null; }
      save();
    },
    async deleteFollowup(id) { requireStaff(); s.followups = s.followups.filter((f) => !(f.id === id && f.church_id === churchId)); save(); },

    async saveMinistry(m) {
      requireStaff();
      const i = s.ministries.findIndex((x) => x.church_id === churchId && x.id === m.id);
      if (i >= 0) s.ministries[i] = { ...m, church_id: cid() }; else s.ministries.push({ ...m, church_id: cid() });
      save();
    },
    async deleteMinistry(id) {
      requireStaff();
      s.ministries = s.ministries.filter((m) => !(m.church_id === churchId && m.id === id));
      mine(s.events).forEach((e) => { if (e.area === id) e.area = null; });
      save();
    },

    async listProfiles() {
      requireStaff();
      return out(s.memberships.filter((m) => m.church_id === churchId)
        .map((m) => ({ id: m.user_id, email: s.accounts.find((a) => a.id === m.user_id)?.email ?? "", role: m.role }))
        .sort((a, b) => a.email.localeCompare(b.email)));
    },
    async listInvites() { requireStaff(); return out(mine(s.invites).map(strip)); },
    async invite(email, role) {
      requireAdmin();
      const e = email.trim().toLowerCase();
      const acct = s.accounts.find((a) => a.email === e);
      if (acct) {
        const m = s.memberships.find((x) => x.church_id === churchId && x.user_id === acct.id);
        if (m) m.role = role; else s.memberships.push({ church_id: cid(), user_id: acct.id, role });
        noteInviteEmail(cid(), e, role, true); save(); return "added";
      }
      const inv = mine(s.invites).find((i) => i.email === e);
      keepsAnAdmin(inv, role);
      if (inv) inv.role = role; else s.invites.push({ id: uid(), church_id: cid(), email: e, role, created_at: new Date().toISOString() });
      noteInviteEmail(cid(), e, role, false); save(); return "invited";
    },
    async cancelInvite(id) { requireAdmin(); keepsAnAdmin(mine(s.invites).find((i) => i.id === id)); s.invites = s.invites.filter((i) => !(i.id === id && i.church_id === churchId)); save(); },
    async setRole(userId, role) {
      requireAdmin();
      const m = s.memberships.find((x) => x.church_id === churchId && x.user_id === userId); if (!m) return;
      if (m.role === "admin" && role !== "admin" && s.memberships.filter((x) => x.church_id === churchId && x.role === "admin").length <= 1)
        throw new Error("A church must always have at least one admin.");
      m.role = role; save();
    },
    async removeMember(userId) {
      requireAdmin();
      const m = s.memberships.find((x) => x.church_id === churchId && x.user_id === userId); if (!m) return;
      if (m.role === "admin" && s.memberships.filter((x) => x.church_id === churchId && x.role === "admin").length <= 1)
        throw new Error("A church must always have at least one admin.");
      s.memberships = s.memberships.filter((x) => x !== m); save();
    },

    async getReminderDays() { requireStaff(); return out(s.reminderDays?.[cid()] ?? 2); },
    async setReminderDays(days) {
      requireAdmin();
      if (!Number.isInteger(days) || days < 0 || days > 14) throw new Error("Pick between 0 and 14 days.");
      s.reminderDays = { ...s.reminderDays, [cid()]: days }; save();
    },
    // Demo mode sends nothing. This shows what the real site would send: today's reminders and "can't make it" alerts.
    async listEmails() {
      requireStaff();
      const days = s.reminderDays?.[cid()] ?? 2;
      const today = todayISO();
      const until = new Date(today + "T12:00:00"); until.setDate(until.getDate() + days);
      const last = until.toISOString().slice(0, 10);
      const list: SentEmail[] = [];
      for (const a of mine(s.assignments)) {
        const ev = s.events.find((e) => e.id === a.event_id); const v = s.volunteers.find((x) => x.id === a.volunteer_id);
        if (!ev || !v) continue;
        if (a.status === "assigned" && days > 0 && v.email && ev.date && ev.date > today && ev.date <= last)
          list.push({ id: `r-${a.id}`, kind: "reminder", to_email: v.email, subject: `Reminder: ${titleOf(ev)}`, status: "waiting", error: "", created_at: new Date().toISOString(), sent_at: null });
        if (a.status === "assigned" && a.from_waitlist_at && v.email && !isOver(ev.date))
          list.push({ id: `w-${a.id}`, kind: "waitlist", to_email: v.email, subject: `A spot opened up for you: ${titleOf(ev)}`, status: "waiting", error: "", created_at: a.from_waitlist_at, sent_at: null });
        if (a.status === "cant_make_it")
          list.push({ id: `c-${a.id}`, kind: "cant_make_it", to_email: "the event's coordinator", subject: `${v.name} can't make it to ${titleOf(ev)}`, status: "waiting", error: "", created_at: a.cant_at ?? new Date().toISOString(), sent_at: null });
      }
      const org = s.churches.find((c) => c.id === cid())?.org_name ?? "your church";
      for (const i of s.inviteEmails ?? []) {
        if (i.church_id !== cid()) continue;
        // like the real site: an invitation cancelled before it went out isn't sent
        const cancelled = !i.added && !mine(s.invites).some((x) => x.email === i.email)
          && !s.memberships.some((m) => m.church_id === cid() && s.accounts.find((a) => a.id === m.user_id)?.email === i.email);
        list.push({ id: `i-${i.id}`, kind: "invite", to_email: i.email,
          subject: i.added ? `You're now ${ROLE_NAME[i.role]} in ${org}'s volunteer app` : `You're invited to ${org}'s volunteer app`,
          status: cancelled ? "cancelled" : "waiting", error: "", created_at: i.created_at, sent_at: null });
      }
      return out(list.sort((x, y) => y.created_at.localeCompare(x.created_at)));
    },

    async listAllChurches() { if (!me()?.isPlatformAdmin) throw new Error("Only the platform owner can do that."); return out(s.churches); },
    async createChurch(slug, name, adminEmail) {
      if (!me()?.isPlatformAdmin) throw new Error("Only the platform owner can add churches");
      const sl = slug.trim().toLowerCase();
      if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(sl)) throw new Error("The web address can use lowercase letters, numbers and dashes.");
      if (s.churches.some((c) => c.slug === sl)) throw new Error("That web address is already taken.");
      const c: Church = { ...DEFAULT_BRANDING, id: uid(), slug: sl, org_name: name.trim(), active: true };
      s.churches.push(c);
      s.ministries.push(...DEFAULT_MINISTRIES.map((m) => ({ ...m, church_id: c.id })));
      const e = adminEmail.trim().toLowerCase();
      if (e) {
        const acct = s.accounts.find((a) => a.email === e);
        if (acct) s.memberships.push({ church_id: c.id, user_id: acct.id, role: "admin" });
        else s.invites.push({ id: uid(), church_id: c.id, email: e, role: "admin", created_at: new Date().toISOString() });
        noteInviteEmail(c.id, e, "admin", !!acct);
      }
      save(); return c.id;
    },
    async setChurchActive(id, active) {
      if (!me()?.isPlatformAdmin) throw new Error("Only the platform owner can do that.");
      const c = s.churches.find((x) => x.id === id); if (c) c.active = active; save();
    },

    async getChurchSettings(id) {
      requireOwner(id);
      return out({
        reminder_days: s.reminderDays?.[id] ?? 2,
        admins: s.memberships.filter((m) => m.church_id === id && m.role === "admin")
          .map((m) => ({ id: m.user_id, email: s.accounts.find((a) => a.id === m.user_id)?.email ?? "", role: "admin" as Role }))
          .sort((a, b) => a.email.localeCompare(b.email)),
        adminInvites: s.invites.filter((i) => i.church_id === id && i.role === "admin").map(strip),
      });
    },
    async saveChurchSettings(id, ch) {
      const c = requireOwner(id);
      const sl = ch.slug.trim().toLowerCase();
      if (!ch.org_name.trim()) throw new Error("Enter the church's name.");
      if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(sl)) throw new Error("The link name can use lowercase letters, numbers and dashes.");
      if (s.churches.some((x) => x.slug === sl && x.id !== id)) throw new Error("duplicate key value violates unique constraint");
      if (!Number.isInteger(ch.reminder_days) || ch.reminder_days < 0 || ch.reminder_days > 14) throw new Error("Pick between 0 and 14 days.");
      Object.assign(c, { org_name: ch.org_name.trim(), slug: sl });
      s.reminderDays = { ...s.reminderDays, [id]: ch.reminder_days }; save();
    },
    async addChurchAdmin(id, email) {
      requireOwner(id);
      const e = email.trim().toLowerCase();
      const acct = s.accounts.find((a) => a.email === e);
      if (acct) {
        const m = s.memberships.find((x) => x.church_id === id && x.user_id === acct.id);
        if (m) m.role = "admin"; else s.memberships.push({ church_id: id, user_id: acct.id, role: "admin" });
        noteInviteEmail(id, e, "admin", true); save(); return "added";
      }
      const inv = s.invites.find((i) => i.church_id === id && i.email === e);
      if (inv) inv.role = "admin"; else s.invites.push({ id: uid(), church_id: id, email: e, role: "admin", created_at: new Date().toISOString() });
      noteInviteEmail(id, e, "admin", false); save(); return "invited";
    },
    async removeChurchAdmin(id, userId) {
      requireOwner(id);
      const m = s.memberships.find((x) => x.church_id === id && x.user_id === userId && x.role === "admin"); if (!m) return;
      // Same as the database: the last admin can go only while a new admin's invitation is waiting.
      if (s.memberships.filter((x) => x.church_id === id && x.role === "admin").length <= 1
          && !s.invites.some((i) => i.church_id === id && i.role === "admin"))
        throw new Error("A church must always have at least one admin");
      m.role = "volunteer"; save();
    },
    async cancelChurchInvite(id, inviteId) {
      requireOwner(id);
      keepsAnAdmin(s.invites.find((i) => i.id === inviteId && i.church_id === id));
      s.invites = s.invites.filter((i) => !(i.id === inviteId && i.church_id === id)); save();
    },
  };
}

export function resetDemo() { try { localStorage.removeItem(KEY); } catch { /* ignore */ } }
