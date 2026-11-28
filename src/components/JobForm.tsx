import { useState, type FormEvent } from "react";
import { useApi, type Assignment, type ChurchEvent } from "../api";
import { errText } from "../lib/hooks";
import { plural } from "../lib/format";

interface Props {
  /** The big event the job belongs to. */
  parent: ChurchEvent;
  /** The job's shifts when editing a job, or [] to add a new one. */
  shifts: ChurchEvent[];
  /** Roster entries, to warn before a shift with people on it is removed. */
  assignments: Assignment[];
  onSaved: (jobName: string) => void;
  onCancel: () => void;
}

interface Row { id?: string; time: string; needed: number | null }

/** Add or edit one job of a big event: its name, notes, and its time shifts with their spots. */
export function JobForm({ parent, shifts, assignments, onSaved, onCancel }: Props) {
  const api = useApi();
  const editing = shifts.length > 0;
  const [name, setName] = useState(shifts[0]?.name ?? "");
  const [notes, setNotes] = useState(shifts[0]?.notes ?? "");
  const [rows, setRows] = useState<Row[]>(editing ? shifts.map((s) => ({ id: s.id, time: s.time, needed: s.needed })) : [{ time: "", needed: null }]);
  const [warn, setWarn] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<string | null>(null);

  const onShift = (id: string) => assignments.filter((a) => a.event_id === id && a.status !== "cant_make_it").length;
  const removed = shifts.filter((s) => !rows.some((r) => r.id === s.id));
  const removedPeople = removed.reduce((n, s) => n + onShift(s.id), 0);
  const setRow = (i: number, p: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const job = name.trim();
    if (!job) { setWarn("Give the job a name, like Raffle tickets."); return; }
    if (!rows.length && !editing) { setWarn("Add at least one shift."); return; }
    if (removedPeople > 0 && confirm !== "remove") { setConfirm("remove"); return; }
    setBusy(true); setWarn(null);
    try {
      // all or nothing: the job keeps its place in the list, and a new job goes after the others
      await api.saveJob(parent.id, editing ? shifts[0].name : "", job, notes.trim(), rows.map((r) => ({ id: r.id, time: r.time.trim(), needed: r.needed })));
      onSaved(job);
    } catch (err) { setWarn(errText(err)); setBusy(false); }
  }

  return (
    <form onSubmit={submit} noValidate>
      <h2 id="job-dlg-title">{editing ? `Edit ${shifts[0].name}` : "Add a job"}</h2>
      <p className="muted">{parent.name}</p>
      <div className="field"><label htmlFor="job-name">Job</label>
        <input id="job-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Raffle tickets" /></div>
      <fieldset className="field shiftrows">
        <legend>Shifts <span className="muted small">Each shift has its own sign-up, spots and waitlist.</span></legend>
        {rows.map((r, i) => (
          <div className="shiftrow" key={r.id ?? `new-${i}`}>
            <div className="field"><label htmlFor={`shift-time-${i}`}>Time</label>
              <input id={`shift-time-${i}`} value={r.time} onChange={(e) => setRow(i, { time: e.target.value })} placeholder={["12:00 – 3:00 pm", "3:00 – 6:00 pm", "6:00 – 9:00 pm"][i % 3]} /></div>
            <div className="field"><label htmlFor={`shift-needed-${i}`}>Volunteers needed</label>
              <input id={`shift-needed-${i}`} type="number" min={0} inputMode="numeric" value={r.needed ?? ""} placeholder="Optional"
                onChange={(e) => { const n = parseInt(e.target.value, 10); setRow(i, { needed: Number.isFinite(n) && n > 0 ? n : null }); }} /></div>
            <button type="button" className="x" aria-label={`Remove shift ${i + 1}`} title="Remove this shift"
              onClick={() => { setRows(rows.filter((_, j) => j !== i)); setConfirm(null); }}>×</button>
          </div>
        ))}
        <button className="btn small" type="button" onClick={() => setRows([...rows, { time: "", needed: rows[rows.length - 1]?.needed ?? null }])}>+ Add another shift</button>
      </fieldset>
      <div className="field"><label htmlFor="job-notes">Notes for this job</label>
        <textarea id="job-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Cash box is in the parish office. Volunteers on these shifts see this." /></div>
      {confirm === "remove" && <p className="warn">You removed {plural(removed.length, "shift")} with {plural(removedPeople, "person", "people")} on {removed.length === 1 ? "it" : "them"}. Press Save again to remove {removed.length === 1 ? "it" : "them"} and {removedPeople === 1 ? "that person" : "those people"} from the schedule.</p>}
      {warn && <p className="warn">{warn}</p>}
      <div className="formfoot">
        <div />
        <div className="right">
          <button className="btn" type="button" onClick={onCancel}>Cancel</button>
          <button className="btn primary" type="submit" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </div>
    </form>
  );
}

/** Copy an event (with all its jobs and shifts) to a new date, for next year's picnic. */
export function CopyEventForm({ event, shiftCount, onCopied, onCancel }: { event: ChurchEvent; shiftCount: number; onCopied: (id: string) => void; onCancel: () => void }) {
  const api = useApi();
  // the same day a year later (February 29 becomes February 28)
  const nextYear = event.date ? (() => {
    const [y, m, d] = event.date!.split("-").map(Number);
    const last = new Date(Date.UTC(y + 1, m, 0)).getUTCDate();
    return `${y + 1}-${String(m).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
  })() : null;
  const [date, setDate] = useState<string | null>(nextYear);
  const [name, setName] = useState(event.name.replace(/\b(19|20)\d{2}\b/, (y) => String(Number(y) + 1)));
  const [warn, setWarn] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) { setWarn("Give the copy a name."); return; }
    setBusy(true); setWarn(null);
    try { onCopied(await api.copyEvent(event.id, date, name.trim())); }
    catch (err) { setWarn(errText(err)); setBusy(false); }
  }
  return (
    <form onSubmit={submit} noValidate>
      <h2 id="copy-dlg-title">Copy to a new date</h2>
      <p>Makes a new event with the same details{shiftCount ? ` and all ${plural(shiftCount, "shift")}` : ""}. Nobody is on it yet, and sign-up starts closed so you can check it first.</p>
      <div className="row">
        <div className="field"><label htmlFor="copy-name">Name</label>
          <input id="copy-name" value={name} onChange={(e) => setName(e.target.value)} /></div>
        <div className="field"><label htmlFor="copy-date">New date</label>
          <input id="copy-date" type="date" value={date ?? ""} onChange={(e) => setDate(e.target.value || null)} /></div>
      </div>
      {warn && <p className="warn">{warn}</p>}
      <div className="formfoot">
        <div />
        <div className="right">
          <button className="btn" type="button" onClick={onCancel}>Cancel</button>
          <button className="btn primary" type="submit" disabled={busy}>{busy ? "Copying…" : "Make the copy"}</button>
        </div>
      </div>
    </form>
  );
}
