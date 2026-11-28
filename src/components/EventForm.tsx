import { useState, type FormEvent } from "react";
import { useApi, type ChurchEvent, type EventInput } from "../api";
import { useAppState } from "../App";
import { errText } from "../lib/hooks";
import { Tip } from "./Tip";
import { fmtHours, hoursFromTime } from "../lib/hours";

interface Props {
  event: ChurchEvent | null;
  defaultArea?: string | null;
  onSaved: (ev: ChurchEvent) => void;
  onCancel: () => void;
  onDeleted?: () => void;
}

export function EventForm({ event, defaultArea, onSaved, onCancel, onDeleted }: Props) {
  const api = useApi();
  const { ministries } = useAppState();
  const [f, setF] = useState<EventInput>(event
    ? { name: event.name, date: event.date, time: event.time, place: event.place, area: event.area, needed: event.needed, notes: event.notes, open_signup: !!event.open_signup, hours: event.hours ?? null }
    : { name: "", date: null, time: "", place: "", area: defaultArea ?? null, needed: null, notes: "", open_signup: false, hours: null });
  const [hoursText, setHoursText] = useState(f.hours != null ? fmtHours(Number(f.hours)) : "");
  const [warn, setWarn] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const set = (p: Partial<EventInput>) => setF({ ...f, ...p });

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!f.name.trim()) { setWarn("Give the event or project a name."); return; }
    const h = hoursText.trim() ? Number(hoursText.replace(",", ".")) : null;
    if (h !== null && !(Number.isFinite(h) && h > 0 && h <= 24)) { setWarn("Service hours should be a number from 0.25 to 24, like 3 or 2.5. Leave it empty to count from the time."); return; }
    setBusy(true);
    try { onSaved(await api.saveEvent({ ...f, name: f.name.trim(), hours: h === null ? null : Math.round(h * 4) / 4 }, event?.id)); }
    catch (err) { setWarn(errText(err)); setBusy(false); }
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
      <div className="row">
        <div className="field"><label htmlFor="ev-needed">Volunteers needed <Tip>Optional. Set how many people you need, and Home shows how many spots are still open, like “3 of 6”.</Tip></label>
          <input id="ev-needed" type="number" min={0} inputMode="numeric" value={f.needed ?? ""} placeholder="Optional"
            onChange={(e) => { const n = parseInt(e.target.value, 10); set({ needed: Number.isFinite(n) && n > 0 ? n : null }); }} /></div>
        <div className="field"><label htmlFor="ev-hours">Service hours <Tip>For students who need volunteer hours (Confirmation, National Honor Society, school). Everyone marked Attended earns this many hours. Leave it empty to count from the time.</Tip></label>
          <input id="ev-hours" inputMode="decimal" value={hoursText} onChange={(e) => setHoursText(e.target.value)}
            placeholder={hoursFromTime(f.time) != null ? `${fmtHours(hoursFromTime(f.time)!)} (from the time)` : "Optional, like 3"} /></div>
      </div>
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
            <div className="confirmdel">Delete this event and its roster?
              <button className="btn danger" type="button" onClick={async () => { try { await api.deleteEvent(event.id); onDeleted(); } catch (err) { setWarn(errText(err)); } }}>Yes, delete</button>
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
