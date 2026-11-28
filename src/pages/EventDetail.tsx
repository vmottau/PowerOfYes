import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useApi, type Assignment, type AttendanceStatus, type ChurchEvent, type Volunteer, type WaitlistEntry } from "../api";
import { useAppState } from "../App";
import { Modal } from "../components/Modal";
import { EventForm } from "../components/EventForm";
import { PrintSheet } from "../components/PrintSheet";
import { downloadCSV, fileSlug } from "../lib/export";
import { addDays, dateParts, fmtPhone, isPast, longDate, plural, weekday } from "../lib/format";
import { historyByVolunteer } from "../lib/history";
import { copyText, errText, useLoad, useToast } from "../lib/hooks";
import { Tip } from "../components/Tip";
import { eventHours, hoursText } from "../lib/hours";
import { CopyEventForm, JobForm } from "../components/JobForm";
import { eventTitle, jobsOf, shiftsOf } from "../lib/shifts";

const ATT: { id: AttendanceStatus; label: string }[] = [
  { id: "assigned", label: "Assigned" }, { id: "attended", label: "Attended" }, { id: "missed", label: "Missed" },
];

export function EventDetail() {
  const { id = "" } = useParams();
  const api = useApi();
  const toast = useToast();
  const nav = useNavigate();
  const { ministries } = useAppState();
  const data = useLoad(async () => {
    const [events, vols, asg, wait] = await Promise.all([api.listEvents(), api.listVolunteers(), api.listAssignments(),
      // an older database without the waitlist still shows the rest of the event
      api.listWaitlist().catch(() => [])]);
    return { events, vols, asg, wait };
    // reload when moving between an event and its shifts, or to a copy
  }, [api, id]);
  const [editing, setEditing] = useState(false);
  const [copying, setCopying] = useState(false);
  const [params, setParams] = useSearchParams();
  const [pickQ, setPickQ] = useState("");
  const [onlyInterested, setOnlyInterested] = useState(true);
  const [pickSel, setPickSel] = useState<Set<string>>(new Set());

  const hist = useMemo(() => historyByVolunteer(data.data?.asg ?? [], data.data?.events ?? []), [data.data]);

  if (!data.data) return data.error ? <div className="notice">{data.error}</div> : <p className="muted">Loading…</p>;
  const ev = data.data.events.find((e) => e.id === id);
  if (!ev && data.loading) return <p className="muted">Loading…</p>;
  if (!ev) return <div className="empty"><h3>Event not found</h3><p>It may have been deleted.</p><Link className="btn" to="/events">All events</Link></div>;
  const shifts = shiftsOf(data.data.events, ev.id);
  if (!ev.parent_id && (shifts.length || params.has("jobs"))) {
    return <BigEvent ev={ev} shifts={shifts} events={data.data.events} vols={data.data.vols} asg={data.data.asg} wait={data.data.wait}
      startAdding={params.get("jobs") === "add"} onStarted={() => setParams({ jobs: "1" }, { replace: true })} reload={data.reload} />;
  }
  const parent = ev.parent_id ? data.data.events.find((e) => e.id === ev.parent_id) ?? null : null;
  const jobShifts = parent ? shiftsOf(data.data.events, parent.id).filter((s) => s.name.trim().toLowerCase() === ev.name.trim().toLowerCase()) : [];
  const title = eventTitle(ev, data.data.events);

  const vols = data.data.vols;
  const volById = new Map(vols.map((v) => [v.id, v]));
  const allRs = data.data.asg.filter((a) => a.event_id === ev.id && volById.has(a.volunteer_id));
  const rs = allRs.filter((a) => a.status !== "cant_make_it");
  const cantGo = allRs.filter((a) => a.status === "cant_make_it").map((a) => ({ a, v: volById.get(a.volunteer_id)! }));
  const roster = rs.map((a) => ({ a, v: volById.get(a.volunteer_id)! })).sort((x, y) => x.v.name.localeCompare(y.v.name));
  const onRoster = new Set(allRs.map((a) => a.volunteer_id));
  const waitlist = data.data.wait.filter((w) => w.event_id === ev.id && volById.has(w.volunteer_id))
    .sort((x, y) => x.created_at.localeCompare(y.created_at) || x.id.localeCompare(y.id))
    .map((w) => ({ w, v: volById.get(w.volunteer_id)! }));
  const area = ministries.find((m) => m.id === ev.area);
  const interested = (vid: string) => !!ev.area && !!volById.get(vid)?.ministries.includes(ev.area);
  const cnt = (s: AttendanceStatus) => rs.filter((a) => a.status === s).length;

  const q = pickQ.trim().toLowerCase();
  const cands = vols
    .filter((v) => !onRoster.has(v.id))
    .filter((v) => !(ev.area && onlyInterested) || interested(v.id))
    .filter((v) => !q || `${v.name} ${v.email} ${v.phone}`.toLowerCase().includes(q))
    .sort((a, b) => Number(interested(b.id)) - Number(interested(a.id)) || a.name.localeCompare(b.name));
  const selected = [...pickSel].filter((x) => !onRoster.has(x));

  async function act(fn: () => Promise<unknown>, msg?: string) {
    try { await fn(); if (msg) toast(msg); await data.reload(); } catch (e) { toast(errText(e)); }
  }
  const setStatus = (a: Assignment, s: AttendanceStatus) => a.status !== s && act(() => api.setAttendance(a.id, s));
  const evHours = eventHours(ev);
  const when = [longDate(ev.date), ev.time].filter(Boolean).join(", ");
  const walkIns = Math.min(15, Math.max(3, (ev.needed ?? 0) - roster.length));

  function downloadRoster() {
    const status = (s: AttendanceStatus) => ATT.find((x) => x.id === s)!.label;
    downloadCSV(`${fileSlug(title)}${ev!.date ? "-" + ev!.date : ""}${parent && ev!.time ? "-" + fileSlug(ev!.time) : ""}-roster.csv`,
      ["Event", "Date", "Time", "Place", "Name", "Phone", "Email", "Attendance"],
      roster.map(({ a, v }) => [title, ev!.date ?? "", ev!.time, ev!.place, v.name, fmtPhone(v.phone), v.email, status(a.status)]));
    toast(`Downloaded the roster (${plural(roster.length, "person", "people")})`);
  }

  return (
    <div className="detail">
      {parent ? <Link className="linkbtn back" to={`/events/${parent.id}`}>← {parent.name}</Link> : <Link className="linkbtn back" to="/events">← All events</Link>}
      {parent && <p className="eyebrow">{parent.name} · shift</p>}
      <h2 className="title">{ev.name}{parent && ev.time ? <span className="shifttime"> {ev.time}</span> : null}</h2>
      <div className="meta">
        <span>{longDate(ev.date)}{ev.time && !parent ? ` · ${ev.time}` : ""}</span>
        {ev.place && <span>{ev.place}</span>}
        {evHours.hours != null && <span title={evHours.estimated ? (parent ? "Worked out from the shift's time" : "Worked out from the time. Edit details to set it.") : "Each volunteer marked Attended earns these hours"}>{hoursText(evHours.hours)} of service{evHours.estimated ? " (from the time)" : ""}</span>}
        {area && <span className={"tag" + (area.kind === "event" ? " event" : "")}>{area.label}</span>}
        {ev.open_signup && <span className="pill opensu" title="Volunteers can sign themselves up on their page">Open for sign-up</span>}
        <button className="linkbtn" type="button" onClick={() => setEditing(true)}>{parent ? "Edit this job's shifts" : "Edit details"}</button>
        {!parent && <button className="linkbtn" type="button" onClick={() => setCopying(true)}>Copy to a new date</button>}
        {!parent && <button className="linkbtn" type="button" onClick={() => setParams({ jobs: "add" })}>Split into jobs and shifts</button>}
      </div>
      {parent?.notes && <p className="notes">{parent.notes}</p>}
      {ev.notes && <p className="notes">{ev.notes}</p>}
      {!parent && <SeriesBox key={ev.id} ev={ev} events={data.data.events} asg={data.data.asg} volIds={volById} onRoster={onRoster} reload={data.reload} />}
      <div className="tally">
        <div><b>{ev.needed ? `${rs.length}/${ev.needed}` : rs.length}</b><small>On roster</small></div>
        <div><b>{cnt("attended")}</b><small>Attended</small></div>
        <div><b>{cnt("missed")}</b><small>Missed</small></div>
        {waitlist.length > 0 && <div><b>{waitlist.length}</b><small>Waitlist</small></div>}
      </div>

      <section className="sect">
        <div className="evhead tight">
          <h2>Roster</h2>
          <div className="actions">
            <button className="btn" type="button" onClick={() => window.print()}>Print sign-in sheet</button>
            {roster.length > 0 && <button className="btn" type="button" onClick={downloadRoster}>Download roster</button>}
            {rs.some((a) => a.status === "assigned") && (
              <button className="btn" type="button" onClick={() => act(async () => {
                for (const a of rs.filter((x) => x.status === "assigned")) await api.setAttendance(a.id, "attended");
              }, "Marked everyone attended")}>Mark all attended</button>
            )}
            {rs.some((a) => a.status === "assigned") && (
              <Tip align="right">Marks everyone still on the roster as having come. Then click Missed for anyone who didn't. This builds each volunteer's “served” count.</Tip>
            )}
            {roster.some((x) => x.v.email) && (
              <button className="btn" type="button" onClick={() => {
                const em = [...new Set(roster.map((x) => x.v.email).filter(Boolean))];
                void copyText(em.join(", "), plural(em.length, "email"), toast);
              }}>Copy roster emails</button>
            )}
          </div>
        </div>
        {roster.length ? (
          <div className="roster">
            {roster.map(({ a, v }) => (
              <div className="rrow" key={a.id}>
                <div className="who minw0"><b>{v.name}{a.from_waitlist_at ? <span className="badge">Moved up from waitlist</span> : a.self_signup && <span className="badge">Signed up online</span>}</b><span>{[v.phone, v.email].filter(Boolean).join(" · ") || "No contact info"}</span></div>
                <div className="seg" role="group" aria-label={`Attendance for ${v.name}`}>
                  {ATT.map((s) => (
                    <button key={s.id} type="button" className={`s-${s.id}`} aria-pressed={a.status === s.id} onClick={() => void setStatus(a, s.id)}>{s.label}</button>
                  ))}
                </div>
                <button type="button" className="x" aria-label={`Remove ${v.name} from this event`} title="Remove from roster"
                  onClick={() => void act(() => api.unassign(a.id), `Removed ${v.name}`)}>×</button>
              </div>
            ))}
          </div>
        ) : <p className="muted">No one is assigned yet. Pick volunteers below.</p>}
        {cantGo.length > 0 && (
          <div className="cantlist">
            <h3>Can't make it</h3>
            {cantGo.map(({ a, v }) => (
              <div className="rrow cant" key={a.id}>
                <div className="who minw0">
                  <b>{v.name}</b>
                  <span>{[v.phone, v.email].filter(Boolean).join(" · ") || "No contact info"}</span>
                  {a.cant_reason && <span className="reason">“{a.cant_reason}”</span>}
                </div>
                <div className="actions">
                  <button className="btn small" type="button" onClick={() => void act(() => api.setAttendance(a.id, "assigned"), `${v.name} is back on the roster`)}>Put back on roster</button>
                  <button className="btn small" type="button" onClick={() => void act(() => api.unassign(a.id), `Removed ${v.name}`)}>Remove</button>
                </div>
              </div>
            ))}
          </div>
        )}
        {waitlist.length > 0 && (
          <div className="waitlist-list">
            <h3>Waitlist <Tip>Volunteers who tried to sign up after the event was full, in the order they joined. When a spot opens, the first person is put on the roster and emailed.</Tip></h3>
            {waitlist.map(({ w, v }, i) => (
              <div className="rrow wait" key={w.id}>
                <span className="place" aria-label={`Number ${i + 1} in line`}>{i + 1}</span>
                <div className="who minw0">
                  <b>{v.name}</b>
                  <span>{[v.phone, v.email].filter(Boolean).join(" · ") || "No contact info"}</span>
                </div>
                <div className="actions">
                  <button className="btn small" type="button" onClick={() => {
                    // someone who earlier said they can't make it is put back, not added twice
                    const old = allRs.find((a) => a.volunteer_id === v.id);
                    void act(() => old ? api.setAttendance(old.id, "assigned") : api.assign(ev.id, [v.id]), `${v.name} is on the roster`);
                  }}>Add to roster</button>
                  <button className="btn small" type="button" onClick={() => void act(() => api.removeFromWaitlist(w.id), `Took ${v.name} off the waitlist`)}>Remove</button>
                </div>
              </div>
            ))}
            {!ev.open_signup && <p className="muted small">This event isn't open for sign-up right now, so no one moves up on their own. Add people to the roster yourself.</p>}
          </div>
        )}
      </section>

      <section className="sect">
        <h2 className="subhead">Add volunteers</h2>
        <div className="picker">
          <div className="opts">
            <input type="search" id="pick-q" placeholder="Search volunteers" aria-label="Search volunteers to add" value={pickQ} onChange={(e) => setPickQ(e.target.value)} />
            {area && <label className="inline"><input type="checkbox" id="pick-only" checked={onlyInterested} onChange={(e) => setOnlyInterested(e.target.checked)} /> Only people who checked {area.label}</label>}
            {area && <Tip align="right">This event belongs to {area.label}, so people who ticked that box on their card are listed first. Untick to see every volunteer.</Tip>}
          </div>
          {cands.length ? (
            <div className="plist">
              {cands.map((v) => {
                const h = hist.get(v.id);
                return (
                  <label key={v.id}>
                    <input type="checkbox" checked={pickSel.has(v.id)} onChange={(e) => setPickSel((s) => { const n = new Set(s); if (e.target.checked) n.add(v.id); else n.delete(v.id); return n; })} />
                    <div className="minw0">
                      <div className="nm">{v.name} {interested(v.id) && <span className="badge">Interested</span>}</div>
                      <div className="sub">{[v.phone, h?.attended ? `served ${h.attended}×` : "", h?.missed ? `missed ${h.missed}×` : ""].filter(Boolean).join(" · ")}</div>
                    </div>
                  </label>
                );
              })}
            </div>
          ) : (
            <p className="muted">{!vols.length ? "Add volunteers first, on the Volunteers tab."
              : area && onlyInterested ? `Everyone who checked ${area.label} is already on the roster. Untick the box to see all volunteers.`
              : "Everyone matching is already on the roster."}</p>
          )}
          <div>
            <button className="btn primary" type="button" disabled={!selected.length} onClick={() => void act(async () => {
              const n = await api.assign(ev.id, selected); setPickSel(new Set()); toast(`Added ${n} to the roster`);
            })}>{selected.length ? `Add ${selected.length} to roster` : "Add to roster"}</button>
          </div>
        </div>
      </section>

      <PrintSheet
        title={parent ? `${title}${ev.time ? ` · ${ev.time}` : ""}` : ev.name}
        meta={[when, ev.place, area?.label ?? "", ev.needed ? `${ev.needed} needed` : ""]}
        columns={[{ label: "Name", width: "30%" }, { label: "Phone", width: "17%" }, { label: "Email" }, { label: "Here", kind: "box", width: "8%" }]}
        rows={roster.map(({ v }) => [v.name, fmtPhone(v.phone), v.email])}
        blankRows={walkIns}
        footer={`${plural(roster.length, "person", "people")} on the roster. Add walk-ins on the blank lines.`}
      />

      <Modal open={editing && !parent} onClose={() => setEditing(false)} labelledBy="ev-dlg-title">
        {editing && !parent && <EventForm event={ev} laterWeeks={laterWeeksOf(ev, data.data.events)} onCancel={() => setEditing(false)}
          onSaved={() => { setEditing(false); toast("Saved"); void data.reload(); }}
          onDeleted={(n) => { setEditing(false); toast(deletedMsg(ev, n)); nav("/events"); }} />}
      </Modal>
      <Modal open={editing && !!parent} onClose={() => setEditing(false)} labelledBy="job-dlg-title">
        {editing && parent && <JobForm parent={parent} shifts={jobShifts} assignments={data.data.asg}
          onCancel={() => setEditing(false)}
          onSaved={async () => {
            setEditing(false); toast("Saved");
            const fresh = await api.listEvents();
            if (fresh.some((e) => e.id === ev.id)) await data.reload(); else nav(`/events/${parent.id}`);
          }} />}
      </Modal>
      <Modal open={copying} onClose={() => setCopying(false)} labelledBy="copy-dlg-title">
        {copying && <CopyEventForm event={ev} shiftCount={0} onCancel={() => setCopying(false)}
          onCopied={(newId) => { setCopying(false); toast(`Copied ${ev.name}`); nav(`/events/${newId}`); }} />}
      </Modal>
    </div>
  );
}

/** A big event with jobs and shifts (say the church picnic): every job, its shifts and who's on each. */
function BigEvent({ ev, shifts, events, vols, asg, wait, startAdding, onStarted, reload }: {
  ev: ChurchEvent; shifts: ChurchEvent[]; events: ChurchEvent[]; vols: Volunteer[]; asg: Assignment[]; wait: WaitlistEntry[];
  startAdding: boolean; onStarted: () => void; reload: () => Promise<unknown>;
}) {
  const api = useApi();
  const toast = useToast();
  const nav = useNavigate();
  const { ministries } = useAppState();
  const [jobFor, setJobFor] = useState<string | null>(startAdding ? "" : null);
  const [editing, setEditing] = useState(false);
  const [copying, setCopying] = useState(false);
  // opened with ?jobs=add: the add-a-job form is showing, so leave just ?jobs=1 in the address
  useEffect(() => { if (startAdding) onStarted(); }, [startAdding, onStarted]);

  const volById = new Map(vols.map((v) => [v.id, v]));
  const peopleOn = (id: string) => asg.filter((a) => a.event_id === id && a.status !== "cant_make_it" && volById.has(a.volunteer_id))
    .map((a) => ({ a, v: volById.get(a.volunteer_id)! })).sort((x, y) => x.v.name.localeCompare(y.v.name));
  const cantOn = (id: string) => asg.filter((a) => a.event_id === id && a.status === "cant_make_it").length;
  const waitingOn = (id: string) => wait.filter((w) => w.event_id === id).length;
  const jobs = jobsOf(shifts);
  const filled = shifts.reduce((n, s) => n + peopleOn(s.id).length, 0);
  const needed = shifts.reduce((n, s) => n + (s.needed ?? 0), 0);
  const open = shifts.reduce((n, s) => n + (s.needed ? Math.max(0, s.needed - peopleOn(s.id).length) : 0), 0);
  const waiting = shifts.reduce((n, s) => n + waitingOn(s.id), 0);
  const direct = peopleOn(ev.id);
  // people who joined the waitlist before the event had shifts: nobody moves up onto the event itself now
  const waitingWhole = wait.filter((w) => w.event_id === ev.id && volById.has(w.volunteer_id))
    .sort((x, y) => x.created_at.localeCompare(y.created_at) || x.id.localeCompare(y.id)).map((w) => ({ w, v: volById.get(w.volunteer_id)! }));
  const area = ministries.find((m) => m.id === ev.area);
  const when = [longDate(ev.date), ev.time].filter(Boolean).join(", ");
  const everyone = shifts.flatMap((s) => peopleOn(s.id).map((x) => ({ ...x, s })));
  const jobShifts = jobFor ? jobs.find((j) => j.name === jobFor)?.shifts ?? [] : [];

  async function act(fn: () => Promise<unknown>, msg?: string) {
    try { await fn(); if (msg) toast(msg); await reload(); } catch (e) { toast(errText(e)); }
  }

  function downloadRoster() {
    const status = (s: AttendanceStatus) => s === "cant_make_it" ? "Can't make it" : ATT.find((x) => x.id === s)!.label;
    downloadCSV(`${fileSlug(ev.name)}${ev.date ? "-" + ev.date : ""}-roster.csv`,
      ["Event", "Date", "Place", "Job", "Shift", "Name", "Phone", "Email", "Attendance"],
      everyone.map(({ a, v, s }) => [ev.name, ev.date ?? "", ev.place, s.name, s.time, v.name, fmtPhone(v.phone), v.email, status(a.status)]));
    toast(`Downloaded the roster (${plural(everyone.length, "person", "people")})`);
  }

  // the printed sheet: every shift with its people, then a blank line for each open spot
  const printRows: string[][] = shifts.flatMap((s) => {
    const ppl = peopleOn(s.id);
    const blanks = s.needed ? Math.max(0, s.needed - ppl.length) : 1;
    return [...ppl.map(({ v }) => [s.name, s.time, v.name, fmtPhone(v.phone)]), ...Array.from({ length: blanks }, () => [s.name, s.time, "", ""])];
  });

  return (
    <div className="detail bigevent">
      <Link className="linkbtn back" to="/events">← All events</Link>
      <h2 className="title">{ev.name}</h2>
      <div className="meta">
        <span>{longDate(ev.date)}{ev.time ? ` · ${ev.time}` : ""}</span>
        {ev.place && <span>{ev.place}</span>}
        {area && <span className={"tag" + (area.kind === "event" ? " event" : "")}>{area.label}</span>}
        {ev.open_signup && <span className="pill opensu" title="Volunteers can pick their own shifts on their page">Open for sign-up</span>}
        <button className="linkbtn" type="button" onClick={() => setEditing(true)}>Edit details</button>
        <button className="linkbtn" type="button" onClick={() => setCopying(true)}>Copy to a new date</button>
      </div>
      {ev.notes && <p className="notes">{ev.notes}</p>}
      <SeriesBox key={ev.id} ev={ev} events={events} reload={reload} />
      <div className="tally">
        <div><b>{needed ? `${filled}/${needed}` : filled}</b><small>On shifts</small></div>
        <div><b>{jobs.length}</b><small>{jobs.length === 1 ? "Job" : "Jobs"}</small></div>
        <div><b>{shifts.length}</b><small>{shifts.length === 1 ? "Shift" : "Shifts"}</small></div>
        {needed > 0 && <div><b>{open}</b><small>Open spots</small></div>}
        {waiting > 0 && <div><b>{waiting}</b><small>Waitlist</small></div>}
      </div>

      <section className="sect">
        <div className="evhead tight">
          <h2>Jobs and shifts <Tip>Each shift has its own roster, number of spots and waitlist. Click a shift to add people, mark attendance or see its waitlist.</Tip></h2>
          <div className="actions">
            <button className="btn primary" type="button" onClick={() => setJobFor("")}>+ Add a job</button>
            {shifts.length > 0 && <button className="btn" type="button" onClick={() => window.print()}>Print sign-in sheet</button>}
            {everyone.length > 0 && <button className="btn" type="button" onClick={downloadRoster}>Download roster</button>}
            {everyone.some((x) => x.v.email) && (
              <button className="btn" type="button" onClick={() => {
                const em = [...new Set(everyone.map((x) => x.v.email).filter(Boolean))];
                void copyText(em.join(", "), plural(em.length, "email"), toast);
              }}>Copy everyone's emails</button>
            )}
          </div>
        </div>
        {!jobs.length && (
          <div className="empty small">
            <p>No jobs yet. Add one, like <b>Raffle tickets</b>, with its time shifts (12–3, 3–6, 6–9) and how many people each shift needs.</p>
            <button className="btn primary" type="button" onClick={() => setJobFor("")}>+ Add the first job</button>
          </div>
        )}
        <div className="jobs">
          {jobs.map((job) => (
            <div className="job card" key={job.name}>
              <div className="jobhead">
                <h3>{job.name}</h3>
                <button className="linkbtn" type="button" onClick={() => setJobFor(job.name)}>Edit or add shifts</button>
              </div>
              {job.shifts[0].notes && <p className="muted small">{job.shifts[0].notes}</p>}
              {job.shifts.map((s) => {
                const ppl = peopleOn(s.id), w = waitingOn(s.id), c = cantOn(s.id);
                const full = !!s.needed && ppl.length >= s.needed;
                return (
                  <Link key={s.id} to={`/events/${s.id}`} className={"shiftline" + (full ? " full" : "")} aria-label={`${job.name}, ${s.time || "shift"}: ${ppl.length}${s.needed ? ` of ${s.needed}` : ""} volunteers`}>
                    <span className="stime">{s.time || "Shift"}</span>
                    <span className="snames minw0">{ppl.length ? ppl.map((x) => x.v.name).join(", ") : <span className="muted">No one yet</span>}</span>
                    <span className="scount">
                      <b>{s.needed ? `${ppl.length}/${s.needed}` : ppl.length}</b>
                      {w > 0 && <span className="pill waitlist">{w} waiting</span>}
                      {c > 0 && <span className="cantflag">{c} can't make it</span>}
                    </span>
                  </Link>
                );
              })}
            </div>
          ))}
        </div>
        {direct.length > 0 && (
          <div className="cantlist">
            <h3>Not in a shift <Tip>These people were put on the event before it had jobs. Add them to a shift, then take them off here.</Tip></h3>
            {direct.map(({ a, v }) => (
              <div className="rrow" key={a.id}>
                <div className="who minw0"><b>{v.name}</b><span>{[v.phone, v.email].filter(Boolean).join(" · ") || "No contact info"}</span></div>
                <button type="button" className="x" aria-label={`Remove ${v.name} from this event`} title="Remove"
                  onClick={() => void act(() => api.unassign(a.id), `Removed ${v.name}`)}>×</button>
              </div>
            ))}
          </div>
        )}
        {waitingWhole.length > 0 && (
          <div className="waitlist-list">
            <h3>Waiting for the whole event <Tip>These people joined the waitlist before the event had shifts. They won't be moved up on their own anymore. Add them to a shift from that shift's page, then remove them here.</Tip></h3>
            {waitingWhole.map(({ w, v }, i) => (
              <div className="rrow wait" key={w.id}>
                <span className="place" aria-label={`Number ${i + 1} in line`}>{i + 1}</span>
                <div className="who minw0"><b>{v.name}</b><span>{[v.phone, v.email].filter(Boolean).join(" · ") || "No contact info"}</span></div>
                <div className="actions">
                  <button className="btn small" type="button" onClick={() => void act(() => api.removeFromWaitlist(w.id), `Took ${v.name} off the waitlist`)}>Remove</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <PrintSheet
        title={ev.name}
        meta={[when, ev.place, area?.label ?? ""]}
        columns={[{ label: "Job", width: "20%" }, { label: "Shift", width: "16%" }, { label: "Name", width: "28%" }, { label: "Phone" }, { label: "Here", kind: "box", width: "8%" }]}
        rows={printRows}
        footer={`${plural(everyone.length, "person", "people")} on ${plural(shifts.length, "shift")}. Blank lines are open spots.`}
      />

      <Modal open={jobFor !== null} onClose={() => setJobFor(null)} labelledBy="job-dlg-title">
        {jobFor !== null && <JobForm parent={ev} shifts={jobShifts} assignments={asg}
          onCancel={() => setJobFor(null)}
          onSaved={(name) => { setJobFor(null); toast(jobShifts.length ? `Saved ${name}` : `Added ${name}`); void reload(); }} />}
      </Modal>
      <Modal open={editing} onClose={() => setEditing(false)} labelledBy="ev-dlg-title">
        {editing && <EventForm event={ev} hasShifts={shifts.length > 0} laterWeeks={laterWeeksOf(ev, events)} onCancel={() => setEditing(false)}
          onSaved={() => { setEditing(false); toast("Saved"); void reload(); }}
          onDeleted={(n) => { setEditing(false); toast(deletedMsg(ev, n)); nav("/events"); }} />}
      </Modal>
      <Modal open={copying} onClose={() => setCopying(false)} labelledBy="copy-dlg-title">
        {copying && <CopyEventForm event={ev} shiftCount={shifts.length} onCancel={() => setCopying(false)}
          onCopied={(newId) => { setCopying(false); toast(`Copied ${ev.name} with ${plural(shifts.length, "shift")}`); nav(`/events/${newId}`); }} />}
      </Modal>
    </div>
  );
}

/** The weeks of an event's weekly series in date order (just the big events, never their shifts), or [] for a one-time event. */
function seriesWeeks(ev: ChurchEvent, events: ChurchEvent[]): ChurchEvent[] {
  if (!ev.series_id) return [];
  return events.filter((e) => e.series_id === ev.series_id && !e.parent_id && e.date).sort((a, b) => a.date!.localeCompare(b.date!));
}
function laterWeeksOf(ev: ChurchEvent, events: ChurchEvent[]): number {
  const weeks = seriesWeeks(ev, events);
  const i = weeks.findIndex((e) => e.id === ev.id);
  return i >= 0 ? weeks.length - 1 - i : 0;
}
const deletedMsg = (ev: ChurchEvent, n: number) => n > 1 ? `Deleted ${plural(n, "week")} of ${ev.name}` : `Deleted ${ev.name}`;
const shortDate = (d: string) => { const p = dateParts(d); return `${p.mon} ${p.day}`; };

/**
 * The weekly-series box under an event's details: which week this is, the weeks before and after, "Add more weeks",
 * and (for an ordinary event, given its roster) "Copy roster from" last week. A one-time upcoming event offers to repeat.
 */
function SeriesBox({ ev, events, asg, volIds, onRoster, reload }: {
  ev: ChurchEvent; events: ChurchEvent[]; reload: () => Promise<unknown>;
  /** Only for an ordinary event: lets this week copy last week's roster. */
  asg?: Assignment[]; volIds?: Map<string, unknown>; onRoster?: Set<string>;
}) {
  const api = useApi();
  const toast = useToast();
  const [moreWeeks, setMoreWeeks] = useState<string | null>(null);
  const weeks = seriesWeeks(ev, events);
  const wk = weeks.findIndex((e) => e.id === ev.id);
  const prevWeek: ChurchEvent | undefined = wk > 0 ? weeks[wk - 1] : undefined;
  const nextWeek: ChurchEvent | undefined = wk >= 0 && wk < weeks.length - 1 ? weeks[wk + 1] : undefined;
  const lastWeek = weeks.length ? weeks[weeks.length - 1] : ev;
  const prevRoster = prevWeek && asg && volIds && onRoster ? [...new Set(asg
    .filter((a) => a.event_id === prevWeek.id && a.status !== "cant_make_it" && volIds.has(a.volunteer_id) && !onRoster.has(a.volunteer_id))
    .map((a) => a.volunteer_id))] : [];
  const moreDefault = lastWeek.date ? addDays(lastWeek.date, 7 * 12) : "";

  async function act(fn: () => Promise<unknown>) {
    try { await fn(); await reload(); } catch (e) { toast(errText(e)); }
  }

  return (
    <>
      {weeks.length > 0 && wk >= 0 ? (
        <div className="series">
          <div className="minw0">
            <b>Repeats every {weekday(ev.date!)}</b>
            <span> · week {wk + 1} of {weeks.length}, through {longDate(lastWeek.date)}</span>
          </div>
          <div className="actions">
            {prevWeek && <Link className="btn small" to={`/events/${prevWeek.id}`}>‹ {shortDate(prevWeek.date!)}</Link>}
            {nextWeek && <Link className="btn small" to={`/events/${nextWeek.id}`}>{shortDate(nextWeek.date!)} ›</Link>}
            {moreWeeks === null && <button className="btn small" type="button" onClick={() => setMoreWeeks(moreDefault)}>Add more weeks</button>}
            {prevRoster.length > 0 && (
              <button className="btn small" type="button" onClick={() => void act(async () => {
                const n = await api.assign(ev.id, prevRoster); toast(`Copied ${plural(n, "person", "people")} from ${shortDate(prevWeek!.date!)}`);
              })}>Copy roster from {shortDate(prevWeek!.date!)} ({plural(prevRoster.length, "person", "people")})</button>
            )}
            {prevRoster.length > 0 && <Tip align="right">Puts everyone from last week's roster on this week too (not people who said they can't make it). Anyone already here is skipped.</Tip>}
          </div>
        </div>
      ) : ev.date && !isPast(ev.date) && moreWeeks === null && (
        <div className="series quiet">
          <span className="muted">Happens every week?</span>
          <button className="btn small" type="button" onClick={() => setMoreWeeks(moreDefault)}>Repeat every {weekday(ev.date)}</button>
        </div>
      )}
      {moreWeeks !== null && lastWeek.date && (
        <form className="series addweeks" onSubmit={(e) => { e.preventDefault(); void act(async () => {
          const n = await api.repeatWeekly(ev.id, moreWeeks); setMoreWeeks(null);
          toast(n ? `Added ${plural(n, "week")}, through ${longDate(addDays(lastWeek.date!, 7 * n))}` : "No weeks added. Pick a later date.");
        }); }}>
          <label htmlFor="ev-more">Repeat every {weekday(lastWeek.date)} through</label>
          <input id="ev-more" type="date" min={addDays(lastWeek.date, 7)} max={addDays(lastWeek.date, 371)} value={moreWeeks} onChange={(e) => setMoreWeeks(e.target.value)} />
          <button className="btn primary small" type="submit" disabled={!moreWeeks}>Add weeks</button>
          <button className="btn small" type="button" onClick={() => setMoreWeeks(null)}>Cancel</button>
          <p className="hint">New weeks copy the latest week's details{events.some((e) => e.parent_id === lastWeek.id) ? ", jobs and shifts" : ""}, with nobody on them yet.</p>
        </form>
      )}
    </>
  );
}
