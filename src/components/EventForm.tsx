import { useState, type FormEvent } from "react";
import { useApi, type ChurchEvent, type EventInput } from "../api";
import { useAppState } from "../App";
import { errText } from "../lib/hooks";
import { addDays, longDate, plural, weekday } from "../lib/format";
import { Tip } from "./Tip";
import { fmtHours, hoursFromTime } from "../lib/hours";

interface Props {
  event: ChurchEvent | null;
  defaultArea?: string | null;
  /**
   * withJobs: the coordinator chose "Jobs and time shifts", so the event's page should start with adding a job.
   * weeksAdded: for a new weekly event, how many more weeks were added.
   */
  onSaved: (ev: ChurchEvent, withJobs?: boolean, weeksAdded?: number) => void;
  onCancel: () => void;
  /** Called after a delete with how many events went (more than 1 for "this and later weeks"). */
  onDeleted?: (count: number) => void;
  /** True when the event already has jobs and shifts (each shift then has its own number of spots). */
  hasShifts?: boolean;
  /** Leave out the "Jobs and time shifts" choice (when the new event's roster is filled right away). */
  simpleOnly?: boolean;
  /** For a week of a weekly series: how many weeks come after this one. */
  laterWeeks?: number;
}

/** How many weeks a "repeat every week through" date makes, counting the first one. */
export function weeksThrough(first: string, until: string): number {
  let n = 0;
  for (let d = first; d <= until; d = addDays(d, 7)) n++;
  return n;
}

export function EventForm({ event, defaultArea, onSaved, onCancel, onDeleted, hasShifts, simpleOnly, laterWeeks = 0 }: Props) {
  const api = useApi();
  const { ministries } = useAppState();
  const [f, setF] = useState<EventInput>(event
    ? { name: event.name, date: event.date, time: event.time, place: event.place, area: event.area, needed: event.needed, notes: event.notes, open_signup: !!event.open_signup, hours: event.hours ?? null }
    : { name: "", date: null, time: "", place: "", area: defaultArea ?? null, needed: null, notes: "", open_signup: false, hours: null });
  const [hoursText, setHoursText] = useState(f.hours != null ? fmtHours(Number(f.hours)) : "");
  // a new event: one list of volunteers, or jobs and time shifts (added on the event's page after saving)
  const [kind, setKind] = useState<"simple" | "jobs">(hasShifts ? "jobs" : "simple");
  const jobs = kind === "jobs";
  const [warn, setWarn] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const [weekly, setWeekly] = useState(false);
  const [created, setCreated] = useState<ChurchEvent | null>(null);
  const [until, setUntil] = useState("");
  const [alsoLater, setAlsoLater] = useState(true);
  const set = (p: Partial<EventInput>) => setF({ ...f, ...p });
  const untilDefault = f.date ? addDays(f.date, 7 * 12) : "";
  const untilDate = until || untilDefault;
  const repeats = !event && !jobs && weekly && !!f.date;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!f.name.trim()) { setWarn("Give the event or project a name."); return; }
    const h = !jobs && hoursText.trim() ? Number(hoursText.replace(",", ".")) : null;
    if (h !== null && !(Number.isFinite(h) && Math.round(h * 100) > 0 && h <= 24)) { setWarn("Service hours should be a number from 0.25 to 24, like 3 or 2.5. Leave it empty to count from the time."); return; }
    if (!event && !jobs && weekly && !f.date) { setWarn("Pick the date of the first week, so the app knows which day it repeats on."); return; }
    if (repeats && untilDate < f.date!) { setWarn("The last week can't be before the first one."); return; }
    if (repeats && untilDate > addDays(f.date!, 371)) { setWarn("Repeat for up to a year at a time. You can add more weeks later."); return; }
    setBusy(true);
    try {
      const input = { ...f, name: f.name.trim(), needed: jobs ? null : f.needed, hours: jobs || h === null ? null : Math.round(h * 100) / 100 };
      // later weeks first, while this week still has its old date, so a changed date can't move the boundary
      if (event && laterWeeks > 0 && alsoLater) {
        const { date: _d, ...changes } = input; void _d;
        await api.updateLaterWeeks(event.id, changes);
      }
      // a new event saved on an earlier try (whose repeating then failed) is updated, not made twice
      const ev = await api.saveEvent(input, event?.id ?? created?.id);
      if (!event) setCreated(ev);
      const added = repeats ? await api.repeatWeekly(ev.id, untilDate) : undefined;
      onSaved(ev, jobs, added);
    }
    catch (err) { setWarn(errText(err)); setBusy(false); }
  }

  async function del(all: boolean) {
    if (!event || !onDeleted) return;
    try {
      if (all) onDeleted(await api.deleteThisAndLaterWeeks(event.id));
      else { await api.deleteEvent(event.id); onDeleted(1); }
    } catch (err) { setWarn(errText(err)); }
  }

  return (
    <form onSubmit={submit} noValidate>
      <h2 id="ev-dlg-title">{event ? "Edit event" : "New event or project"}</h2>
      {!event && !simpleOnly && (
        <fieldset className="field evkind">
          <legend>How will volunteers help?</legend>
          <label className="inline"><input type="radio" name="ev-kind" id="ev-kind-simple" checked={!jobs} onChange={() => setKind("simple")} />
            <span><b>One list of volunteers</b><small>Everyone does the same thing, like a pancake breakfast crew.</small></span></label>
          <label className="inline"><input type="radio" name="ev-kind" id="ev-kind-jobs" checked={jobs} onChange={() => setKind("jobs")} />
            <span><b>Jobs and time shifts</b><small>A big event like the church picnic: raffle tickets 12–3, 3–6 and 6–9, BBQ booth, cleanup. You'll add the jobs next.</small></span></label>
        </fieldset>
      )}
      <div className="field"><label htmlFor="ev-name">Name</label>
        <input id="ev-name" value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="Fall pierogi batch" /></div>
      <div className="row">
        <div className="field"><label htmlFor="ev-date">Date</label>
          <input id="ev-date" type="date" value={f.date ?? ""} onChange={(e) => set({ date: e.target.value || null })} /></div>
        <div className="field"><label htmlFor="ev-time">Time</label>
          <input id="ev-time" value={f.time} onChange={(e) => set({ time: e.target.value })} placeholder={jobs ? "Noon – 9:00 pm" : "9:00 am – noon"} /></div>
      </div>
      {!event && !jobs && (
        <div className="field repeatopt">
          <label className="inline" htmlFor="ev-weekly">
            <input id="ev-weekly" type="checkbox" checked={weekly} onChange={(e) => setWeekly(e.target.checked)} />
            Repeats every week
          </label>
          {weekly && (f.date ? (
            <>
              <div className="row">
                <div className="field"><label htmlFor="ev-until">Last week</label>
                  <input id="ev-until" type="date" min={f.date} max={addDays(f.date, 371)} value={untilDate} onChange={(e) => setUntil(e.target.value)} /></div>
              </div>
              <p className="hint">Makes {plural(untilDate >= f.date ? weeksThrough(f.date, untilDate) : 0, "event")}, one every {weekday(f.date)} through {longDate(untilDate)}. Each week has its own roster. You can add more weeks later.</p>
            </>
          ) : <p className="hint">Pick the date of the first week above.</p>)}
          {!weekly && <p className="hint">Tick this for a weekly schedule, like lectors for Sunday Mass.</p>}
        </div>
      )}
      {event && laterWeeks > 0 && (
        <div className="field repeatopt">
          <label className="inline" htmlFor="ev-later">
            <input id="ev-later" type="checkbox" checked={alsoLater} onChange={(e) => setAlsoLater(e.target.checked)} />
            Also change the {plural(laterWeeks, "later week")}
          </label>
          <p className="hint">{alsoLater ? "The name, time, place, area, spots, sign-up and notes change on every later week too. Dates and rosters stay as they are."
            : "Only this week changes."}</p>
        </div>
      )}
      <div className="row">
        <div className="field"><label htmlFor="ev-area">Area of interest</label>
          <select id="ev-area" value={f.area ?? ""} onChange={(e) => set({ area: e.target.value || null })}>
            <option value="">General (no specific area)</option>
            <optgroup label="Parish ministries">{ministries.filter((m) => m.kind === "ministry").map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</optgroup>
            <optgroup label="Events">{ministries.filter((m) => m.kind === "event").map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</optgroup>
          </select></div>
        <div className="field"><label htmlFor="ev-place">Where</label>
          <input id="ev-place" value={f.place} onChange={(e) => set({ place: e.target.value })} placeholder="Parish hall" /></div>
      </div>
      {!jobs && <div className="row">
        <div className="field"><label htmlFor="ev-needed">Volunteers needed <Tip>Optional. Set how many people you need, and Home shows how many spots are still open, like “3 of 6”. Once it’s full, volunteers can join a waitlist.</Tip></label>
          <input id="ev-needed" type="number" min={0} inputMode="numeric" value={f.needed ?? ""} placeholder="Optional"
            onChange={(e) => { const n = parseInt(e.target.value, 10); set({ needed: Number.isFinite(n) && n > 0 ? n : null }); }} /></div>
        <div className="field"><label htmlFor="ev-hours">Service hours <Tip>For students who need volunteer hours (Confirmation, National Honor Society, school). Everyone marked Attended earns this many hours. Leave it empty to count from the time.</Tip></label>
          <input id="ev-hours" inputMode="decimal" value={hoursText} onChange={(e) => setHoursText(e.target.value)}
            placeholder={hoursFromTime(f.time) != null ? `${fmtHours(hoursFromTime(f.time)!)} (from the time)` : "Optional, like 3"} /></div>
      </div>}
      <div className="field signupopt">
        <label className="inline" htmlFor="ev-open">
          <input id="ev-open" type="checkbox" checked={f.open_signup} onChange={(e) => set({ open_signup: e.target.checked })} />
          Open for sign-up
        </label>
        <p className="hint">{jobs ? (f.open_signup
          ? `${f.area ? `Volunteers who checked ${ministries.find((m) => m.id === f.area)?.label ?? "this area"}` : "Every volunteer"} will see the shifts on their page and can sign themselves up for any shift that still has room.`
          : "Tick this to let volunteers pick their own shifts on their page. It applies to every shift.")
          : f.open_signup
          ? `${f.area ? `Volunteers who checked ${ministries.find((m) => m.id === f.area)?.label ?? "this area"}` : "Every volunteer"} will see this on their page and can sign themselves up${f.needed ? ` until all ${f.needed} spots are taken` : ". Set “Volunteers needed” to cap the number of spots"}.`
          : "Tick this to let volunteers sign themselves up on their page, instead of assigning everyone yourself."}</p>
      </div>
      <div className="field"><label htmlFor="ev-notes">Notes for volunteers</label>
        <textarea id="ev-notes" rows={2} value={f.notes} onChange={(e) => set({ notes: e.target.value })} placeholder={jobs ? "Where to check in, who's in charge. Everyone on a shift sees this." : "What to bring, who's in charge. Assigned volunteers see this."} /></div>
      {warn && <p className="warn">{warn}</p>}
      <div className="formfoot">
        <div>
          {event && onDeleted && !confirmDel && <button className="btn danger" type="button" onClick={() => setConfirmDel(true)}>Delete</button>}
          {event && onDeleted && confirmDel && (
            <div className="confirmdel">{laterWeeks > 0 ? "Delete which weeks, with their rosters?" : hasShifts ? "Delete this event, all its shifts and their rosters?" : "Delete this event and its roster?"}
              <button className="btn danger" type="button" onClick={() => void del(false)}>{laterWeeks > 0 ? "Only this week" : "Yes, delete"}</button>
              {laterWeeks > 0 && <button className="btn danger" type="button" onClick={() => void del(true)}>This and {plural(laterWeeks, "later week")}</button>}
              <button className="btn" type="button" onClick={() => setConfirmDel(false)}>Keep</button>
            </div>
          )}
        </div>
        <div className="right">
          <button className="btn" type="button" onClick={onCancel}>Cancel</button>
          <button className="btn primary" type="submit" disabled={busy}>Save</button>
        </div>
      </div>
    </form>
  );
}
