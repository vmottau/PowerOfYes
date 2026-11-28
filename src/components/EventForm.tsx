import { useState, type FormEvent } from "react";
import { useApi, type ChurchEvent, type EventInput } from "../api";
import { useAppState } from "../App";
import { errText } from "../lib/hooks";
import { addDays, longDate, plural, weekday } from "../lib/format";
import { Tip } from "./Tip";

interface Props {
  event: ChurchEvent | null;
  defaultArea?: string | null;
  /** Called with the saved event and, for a new weekly event, how many more weeks were added. */
  onSaved: (ev: ChurchEvent, weeksAdded?: number) => void;
  onCancel: () => void;
  /** Called after a delete with how many events went (more than 1 for "this and later weeks"). */
  onDeleted?: (count: number) => void;
  /** For a week of a weekly series: how many weeks come after this one. */
  laterWeeks?: number;
}

/** How many weeks a "repeat every week through" date makes, counting the first one. */
export function weeksThrough(first: string, until: string): number {
  let n = 0;
  for (let d = first; d <= until; d = addDays(d, 7)) n++;
  return n;
}

export function EventForm({ event, defaultArea, onSaved, onCancel, onDeleted, laterWeeks = 0 }: Props) {
  const api = useApi();
  const { ministries } = useAppState();
  const [f, setF] = useState<EventInput>(event
    ? { name: event.name, date: event.date, time: event.time, place: event.place, area: event.area, needed: event.needed, notes: event.notes, open_signup: !!event.open_signup }
    : { name: "", date: null, time: "", place: "", area: defaultArea ?? null, needed: null, notes: "", open_signup: false });
  const [warn, setWarn] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const [weekly, setWeekly] = useState(false);
  const [until, setUntil] = useState("");
  const [alsoLater, setAlsoLater] = useState(true);
  const set = (p: Partial<EventInput>) => setF({ ...f, ...p });
  const untilDefault = f.date ? addDays(f.date, 7 * 12) : "";
  const untilDate = until || untilDefault;
  const repeats = !event && weekly && !!f.date;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!f.name.trim()) { setWarn("Give the event or project a name."); return; }
    if (!event && weekly && !f.date) { setWarn("Pick the date of the first week, so the app knows which day it repeats on."); return; }
    if (repeats && untilDate < f.date!) { setWarn("The last week can't be before the first one."); return; }
    if (repeats && untilDate > addDays(f.date!, 371)) { setWarn("Repeat for up to a year at a time. You can add more weeks later."); return; }
    setBusy(true);
    try {
      const input = { ...f, name: f.name.trim() };
      const ev = await api.saveEvent(input, event?.id);
      if (event && laterWeeks > 0 && alsoLater) {
        const { date: _d, ...changes } = input; void _d;
        await api.updateLaterWeeks(ev.id, changes);
      }
      const added = repeats ? await api.repeatWeekly(ev.id, untilDate) : undefined;
      onSaved(ev, added);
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
      <div className="field"><label htmlFor="ev-name">Name</label>
        <input id="ev-name" value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="Fall pierogi batch" /></div>
      <div className="row">
        <div className="field"><label htmlFor="ev-date">Date</label>
          <input id="ev-date" type="date" value={f.date ?? ""} onChange={(e) => set({ date: e.target.value || null })} /></div>
        <div className="field"><label htmlFor="ev-time">Time</label>
          <input id="ev-time" value={f.time} onChange={(e) => set({ time: e.target.value })} placeholder="9:00 am – noon" /></div>
      </div>
      {!event && (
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
      <div className="field"><label htmlFor="ev-needed">Volunteers needed <Tip>Optional. Set how many people you need, and Home shows how many spots are still open, like “3 of 6”.</Tip></label>
        <input id="ev-needed" type="number" min={0} inputMode="numeric" value={f.needed ?? ""} placeholder="Optional"
          onChange={(e) => { const n = parseInt(e.target.value, 10); set({ needed: Number.isFinite(n) && n > 0 ? n : null }); }} /></div>
      <div className="field signupopt">
        <label className="inline" htmlFor="ev-open">
          <input id="ev-open" type="checkbox" checked={f.open_signup} onChange={(e) => set({ open_signup: e.target.checked })} />
          Open for sign-up
        </label>
        <p className="hint">{f.open_signup
          ? `${f.area ? `Volunteers who checked ${ministries.find((m) => m.id === f.area)?.label ?? "this area"}` : "Every volunteer"} will see this on their page and can sign themselves up${f.needed ? ` until all ${f.needed} spots are taken` : ". Set “Volunteers needed” to cap the number of spots"}.`
          : "Tick this to let volunteers sign themselves up on their page, instead of assigning everyone yourself."}</p>
      </div>
      <div className="field"><label htmlFor="ev-notes">Notes for volunteers</label>
        <textarea id="ev-notes" rows={2} value={f.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="What to bring, who's in charge. Assigned volunteers see this." /></div>
      {warn && <p className="warn">{warn}</p>}
      <div className="formfoot">
        <div>
          {event && onDeleted && !confirmDel && <button className="btn danger" type="button" onClick={() => setConfirmDel(true)}>Delete</button>}
          {event && onDeleted && confirmDel && (
            <div className="confirmdel">{laterWeeks > 0 ? "Delete which weeks, with their rosters?" : "Delete this event and its roster?"}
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
