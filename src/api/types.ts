export type Role = "volunteer" | "coordinator" | "admin";
/** "cant_make_it": the volunteer said ahead of time that they can't come. Their spot is free again. */
export type AttendanceStatus = "assigned" | "attended" | "missed" | "cant_make_it";

/** A person as seen from the current church: their email and role there. */
export interface Profile {
  id: string;
  email: string;
  role: Role;
}

export interface Invite {
  id: string;
  email: string;
  role: Role;
  created_at: string;
}

export interface Ministry {
  id: string;
  label: string;
  kind: "ministry" | "event";
  hint: string;
  sort: number;
  active: boolean;
}

export interface Volunteer {
  id: string;
  user_id: string | null;
  name: string;
  phone: string;
  email: string;
  ministries: string[];
  notes: string;
  contacted: boolean;
  source: "online" | "card";
  created_at: string;
}

export interface VolunteerInput {
  name: string;
  phone: string;
  email: string;
  ministries: string[];
  notes?: string;
  contacted?: boolean;
  source?: "online" | "card";
}

export interface ChurchEvent {
  id: string;
  name: string;
  date: string | null; // YYYY-MM-DD
  time: string;
  place: string;
  area: string | null;
  needed: number | null;
  notes: string;
  /** Volunteers who checked this event's area (or anyone, if it has none) can sign themselves up until it's full. */
  open_signup: boolean;
  /** Events with the same series_id are one weekly series (each week has its own roster). null = a one-time event. */
  series_id?: string | null;
  /**
   * Service hours each volunteer marked "Attended" earns here (for students who need hours).
   * null (or missing, in older data): worked out from the time, like "9:00 am – noon" = 3.
   */
  hours?: number | null;
  /**
   * Set on a shift: the big event it belongs to (say the church picnic). A shift's name is its job
   * ("Raffle tickets"), its time is the shift's hours and needed its spots. It always has its big event's
   * date, place, area and sign-up. null (or missing, in older data) for an ordinary event.
   */
  parent_id?: string | null;
  /** The order shifts are listed in on their big event. */
  sort?: number;
}

export type EventInput = Omit<ChurchEvent, "id" | "series_id">;
/** What "Also change later weeks" copies to the rest of a weekly series: everything but the date. */
export type SeriesChanges = Omit<EventInput, "date" | "parent_id" | "sort">;

/** One shift of a job, as the job form saves it. */
export interface JobShift { id?: string; time: string; needed: number | null }

export interface Assignment {
  id: string;
  event_id: string;
  volunteer_id: string;
  status: AttendanceStatus;
  /** What the volunteer wrote when they said they can't make it ("" if nothing). */
  cant_reason: string;
  /** When they said they can't make it, or null. */
  cant_at: string | null;
  /** True when the volunteer signed themselves up for an open event. */
  self_signup?: boolean;
  /** When they were moved up from the event's waitlist onto the roster, or null. */
  from_waitlist_at?: string | null;
}

/** Someone waiting for a spot on a full event, first come first served. */
export interface WaitlistEntry {
  id: string;
  event_id: string;
  volunteer_id: string;
  created_at: string;
}

export interface Followup {
  id: string;
  volunteer_id: string;
  note: string;
  due: string | null; // YYYY-MM-DD
  assigned_to: string | null;
  done: boolean;
  done_at: string | null;
  created_at: string;
  /** Set when the follow-up was made by a volunteer's "I can't make it". */
  assignment_id?: string | null;
}

export interface FollowupInput {
  volunteer_id: string;
  note: string;
  due: string | null;
  assigned_to: string | null;
}

/** An event open for sign-up, as a volunteer sees it, with how many spots are taken. */
export interface OpenEvent extends ChurchEvent {
  taken: number;
  /** How many people are on the waitlist. */
  waiting: number;
  /** This volunteer's place on the waitlist (1 = next in line), or null if they're not on it. */
  my_place: number | null;
  /** For a shift: its big event's name and notes. */
  parent_name?: string | null;
  parent_notes?: string | null;
}

export interface MyAssignment {
  assignment: Assignment;
  event: ChurchEvent;
  /** For a shift: the big event it belongs to. */
  parent?: ChurchEvent | null;
}

/** An email the app sent or is about to send (Manage → Emails). */
export interface SentEmail {
  id: string;
  kind: "reminder" | "cant_make_it" | "waitlist" | "invite";
  to_email: string;
  subject: string;
  /** waiting and sending: not out yet. failed: gave up after several tries (see error). cancelled: no longer needed. */
  status: "waiting" | "sending" | "sent" | "failed" | "cancelled";
  error: string;
  created_at: string;
  sent_at: string | null;
}

/** The church's "skin". Church admins edit it under Manage → Appearance. */
export interface Branding {
  org_name: string;
  app_title: string;
  tagline: string;
  primary_color: string; // #rrggbb
  accent_color: string; // #rrggbb
  logo: string; // data: URL or https URL, "" for none
}

export interface Church extends Branding {
  id: string;
  slug: string;
  active: boolean;
}

/** Platform owner: the settings of one church, as the Church settings dialog shows them. */
export interface ChurchSettings {
  /** Days before an event that reminders go out (0 = off). */
  reminder_days: number;
  /** People who are admins there now. */
  admins: Profile[];
  /** Admin invitations waiting for that person's first sign-in. */
  adminInvites: Invite[];
}

export interface ChurchChanges {
  org_name: string;
  slug: string;
  reminder_days: number;
}

export interface Membership {
  church: Church;
  role: Role;
}

export interface Session {
  userId: string;
  email: string;
  isPlatformAdmin: boolean;
  /** Churches this person belongs to (for the platform owner: every church, as admin). */
  memberships: Membership[];
  /** The church the app is showing right now, or null if they haven't picked/joined one. */
  current: Church | null;
  /** This person as seen in the current church. */
  profile: Profile;
  /** They've chosen a password, so they can sign in without an email link. */
  hasPassword: boolean;
  /** They just opened a "reset your password" email, so the app should ask for a new password. */
  resettingPassword: boolean;
}

/** Everything the screens need. Two implementations: Supabase (real) and demo (in the browser). */
export interface Api {
  readonly mode: "supabase" | "demo";

  // Churches and sign-in
  /** Public: the church behind a link like /#/c/st-marys (works before sign-in). */
  getChurchBySlug(slug: string): Promise<Church | null>;
  /** Public: active churches, for the "find your church" list. */
  getSession(): Promise<Session | null>;
  onAuthChange(cb: () => void): () => void;
  /** Sends a sign-in link to the email address. */
  sendSignInLink(email: string): Promise<void>;
  /** Signs in with an email and the password they chose earlier. */
  signInWithPassword(email: string, password: string): Promise<void>;
  /** Emails a link that signs them in and asks them to choose a new password. */
  sendPasswordReset(email: string): Promise<void>;
  /** Sets or changes the signed-in person's password. */
  setPassword(password: string): Promise<void>;
  /** Not now: closes the "choose a new password" box after a reset link without changing anything. */
  skipPasswordReset(): void;
  signOut(): Promise<void>;
  /** Drops this app's saved sign-in in this browser right away, without asking the server. */
  forgetLocalSignIn(): void;
  /** Joins a church as a volunteer (or with the role someone invited them with). */
  joinChurch(slug: string): Promise<string>;
  /** Picks which of the person's churches the app shows; all church data below is for this church. */
  setCurrentChurch(id: string): void;
  saveBranding(b: Branding): Promise<void>;

  listMinistries(): Promise<Ministry[]>;

  // Volunteer's own record
  getMyVolunteer(): Promise<Volunteer | null>;
  saveMyVolunteer(input: VolunteerInput): Promise<Volunteer>;
  listMyAssignments(): Promise<MyAssignment[]>;
  /** Volunteer: "I can't make it" for one of their upcoming events. Frees the spot and adds a follow-up for coordinators. */
  cantMakeIt(assignmentId: string, reason: string): Promise<void>;
  /** Volunteer: takes back "I can't make it" (only while the event is still upcoming). */
  canMakeItAfterAll(assignmentId: string): Promise<void>;
  /** Volunteer: upcoming events open for sign-up in areas they checked, that they're not already on. */
  listOpenEvents(): Promise<OpenEvent[]>;
  /** Volunteer: claims a spot on an event that's open for sign-up (refused once it's full). */
  signUpForEvent(eventId: string): Promise<void>;
  /** Volunteer: joins the waitlist of a full open event. If a spot is free after all, signs them up instead. */
  joinWaitlist(eventId: string): Promise<"signed_up" | "waitlisted">;
  leaveWaitlist(eventId: string): Promise<void>;

  // Coordinator and admin
  listVolunteers(): Promise<Volunteer[]>;
  saveVolunteer(input: VolunteerInput, id?: string): Promise<Volunteer>;
  deleteVolunteer(id: string): Promise<void>;
  listEvents(): Promise<ChurchEvent[]>;
  saveEvent(input: EventInput, id?: string): Promise<ChurchEvent>;
  deleteEvent(id: string): Promise<void>;
  /** Makes an event repeat every week through `until` (YYYY-MM-DD), or adds more weeks to its series. Returns how many weeks were added. */
  repeatWeekly(eventId: string, until: string): Promise<number>;
  /** Copies these details to every later week of the event's series. Returns how many weeks changed. */
  updateLaterWeeks(eventId: string, changes: SeriesChanges): Promise<number>;
  /** Deletes this week and every later week of the event's series, with their rosters. Returns how many were deleted. */
  deleteThisAndLaterWeeks(eventId: string): Promise<number>;
  listAssignments(): Promise<Assignment[]>;
  assign(eventId: string, volunteerIds: string[]): Promise<number>;
  setAttendance(assignmentId: string, status: AttendanceStatus): Promise<void>;
  unassign(assignmentId: string): Promise<void>;
  /** Copies an event to a new date with all its jobs and shifts, but nobody on them, and sign-up closed. Returns the copy's id. */
  copyEvent(eventId: string, date: string | null, name?: string): Promise<string>;
  /**
   * Saves one job of a big event in one go (all or nothing): its name, notes and shifts. Shifts with an id are
   * updated, ones without are added, and the job's other shifts are deleted with their rosters. oldName is "" for a new job.
   */
  saveJob(eventId: string, oldName: string, name: string, notes: string, shifts: JobShift[]): Promise<void>;
  /** Everyone waiting for a spot, at every event. When a spot opens, the first in line is moved onto the roster and emailed. */
  listWaitlist(): Promise<WaitlistEntry[]>;
  removeFromWaitlist(id: string): Promise<void>;

  // Follow-ups (coordinator and admin)
  listFollowups(): Promise<Followup[]>;
  saveFollowup(input: FollowupInput, id?: string): Promise<Followup>;
  setFollowupDone(id: string, done: boolean): Promise<void>;
  deleteFollowup(id: string): Promise<void>;

  // Areas of interest (coordinator and admin)
  saveMinistry(m: Ministry): Promise<void>;
  deleteMinistry(id: string): Promise<void>;

  // People in the current church: coordinators can list, admins invite and change roles
  listProfiles(): Promise<Profile[]>;
  listInvites(): Promise<Invite[]>;
  invite(email: string, role: Role): Promise<"added" | "invited">;
  cancelInvite(id: string): Promise<void>;
  setRole(userId: string, role: Role): Promise<void>;
  removeMember(userId: string): Promise<void>;

  // Emails (coordinator and admin; only an admin changes the setting)
  /** How many days before an event volunteers get a reminder email. 0 = no reminders. */
  getReminderDays(): Promise<number>;
  setReminderDays(days: number): Promise<void>;
  /** The church's most recent emails, newest first. */
  listEmails(): Promise<SentEmail[]>;

  // Platform owner
  listAllChurches(): Promise<Church[]>;
  createChurch(slug: string, name: string, adminEmail: string): Promise<string>;
  setChurchActive(id: string, active: boolean): Promise<void>;
  /** Any church's settings and admins, without going into it. */
  getChurchSettings(id: string): Promise<ChurchSettings>;
  saveChurchSettings(id: string, changes: ChurchChanges): Promise<void>;
  /** Makes this email an admin of the church: right away if they have an account, otherwise when they first sign in. */
  addChurchAdmin(id: string, email: string): Promise<"added" | "invited">;
  /** Takes away someone's admin role; they stay in the church as a volunteer. */
  removeChurchAdmin(id: string, userId: string): Promise<void>;
  cancelChurchInvite(id: string, inviteId: string): Promise<void>;
}
