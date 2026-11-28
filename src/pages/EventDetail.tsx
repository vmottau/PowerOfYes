import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useApi, type Assignment, type AttendanceStatus, type ChurchEvent } from "../api";
import { useAppState } from "../App";
import { Modal } from "../components/Modal";
import { EventForm } from "../components/EventForm";
import { PrintSheet } from "../components/PrintSheet";
import { downloadCSV, fileSlug } from "../lib/export";
import { addDays, dateParts, fmtPhone, isPast, longDate, plural, weekday } from "../lib/format";
import { historyByVolunteer } from "../lib/history";
import { copyText, errText, useLoad, useToast } from "../lib/hooks";
import { Tip } from "../components/Tip";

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
  }, [api]);
  const [editing, setEditing] = useState(false);
  const [pickQ, setPickQ] = useState("");
  const [onlyInterested, setOnlyInterested] = useState(true);
  const [pickSel, setPickSel] = useState<Set<string>>(new Set());
  const [moreWeeks, setMoreWeeks] = useState<string | null>(null);
  // Moving to another week of a series keeps this page mounted, so start each week fresh.
  useEffect(() => { setMoreWeeks(null); setPickSel(new Set()); setPickQ(""); }, [id]);

  const hist = useMemo(() => historyByVolunteer(data.data?.asg ?? [], data.data?.events ?? []), [data.data]);

  if (!data.data) return data.error ? <div className="notice">{data.error}</div> : <p className="muted">Loading…</p>;
  const ev = data.data.events.find((e) => e.id === id);
  if (!ev) return <div className="empty"><h3>Event not found</h3><p>It may have been deleted.</p><Link className="btn" to="/events">All events</Link></div>;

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
  const when = [longDate(ev.date), ev.time].filter(Boolean).join(", ");
  const walkIns = Math.min(15, Math.max(3, (ev.needed ?? 0) - roster.length));

  // Weekly series: the weeks in date order, and where this one sits.
  const weeks = ev.series_id ? data.data.events.filter((e) => e.series_id === ev.series_id && e.date).sort((a, b) => a.date!.localeCompare(b.date!)) : [];
  const wk = weeks.findIndex((e) => e.id === ev.id);
  const prevWeek: ChurchEvent | undefined = wk > 0 ? weeks[wk - 1] : undefined;
  const nextWeek: ChurchEvent | undefined = wk >= 0 && wk < weeks.length - 1 ? weeks[wk + 1] : undefined;
  const lastWeek = weeks.length ? weeks[weeks.length - 1] : ev;
  const laterWeeks = wk >= 0 ? weeks.length - 1 - wk : 0;
  const prevRoster = prevWeek ? [...new Set(data.data.asg
    .filter((a) => a.event_id === prevWeek.id && a.status !== "cant_make_it" && volById.has(a.volunteer_id) && !onRoster.has(a.volunteer_id))
    .map((a) => a.volunteer_id))] : [];
  const short = (d: string) => { const p = dateParts(d); return `${p.mon} ${p.day}`; };
  const moreDefault = lastWeek.date ? addDays(lastWeek.date, 7 * 12) : "";

  function downloadRoster() {
    const status = (s: AttendanceStatus) => ATT.find((x) => x.id === s)!.label;
    downloadCSV(`${fileSlug(ev!.name)}${ev!.date ? "-" + ev!.date : ""}-roster.csv`,
      ["Event", "Date", "Time", "Place", "Name", "Phone", "Email", "Attendance"],
      roster.map(({ a, v }) => [ev!.name, ev!.date ?? "", ev!.time, ev!.place, v.name, fmtPhone(v.phone), v.email, status(a.status)]));
    toast(`Downloaded the roster (${plural(roster.length, "person", "people")})`);
  }

  return (
    <div className="detail">
      <Link className="linkbtn back" to="/events">← All events</Link>
      <h2 className="title">{ev.name}</h2>
      <div className="meta">
        <span>{longDate(ev.date)}{ev.time ? ` · ${ev.time}` : ""}</span>
        {ev.place && <span>{ev.place}</span>}
        {area && <span className={"tag" + (area.kind === "event" ? " event" : "")}>{area.label}</span>}
        {ev.open_signup && <span className="pill opensu" title="Volunteers can sign themselves up on their page">Open for sign-up</span>}
        <button className="linkbtn" type="button" onClick={() => setEditing(true)}>Edit details</button>
      </div>
      {ev.notes && <p className="notes">{ev.notes}</p>}
      {weeks.length > 0 ? (
        <div className="series">
          <div className="minw0">
            <b>Repeats every {weekday(ev.date!)}</b>
            <span> · week {wk + 1} of {weeks.length}, through {longDate(lastWeek.date)}</span>
          </div>
          <div className="actions">
            {prevWeek && <Link className="btn small" to={`/events/${prevWeek.id}`}>‹ {short(prevWeek.date!)}</Link>}
            {nextWeek && <Link className="btn small" to={`/events/${nextWeek.id}`}>{short(nextWeek.date!)} ›</Link>}
            {moreWeeks === null && <button className="btn small" type="button" onClick={() => setMoreWeeks(moreDefault)}>Add more weeks</button>}
            {prevRoster.length > 0 && (
              <button className="btn small" type="button" onClick={() => void act(async () => {
                const n = await api.assign(ev.id, prevRoster); toast(`Copied ${plural(n, "person", "people")} from ${short(prevWeek!.date!)}`);
              })}>Copy roster from {short(prevWeek!.date!)} ({plural(prevRoster.length, "person", "people")})</button>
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
          <p className="hint">New weeks copy the latest week's details, with an empty roster.</p>
        </form>
      )}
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
        title={ev.name}
        meta={[when, ev.place, area?.label ?? "", ev.needed ? `${ev.needed} needed` : ""]}
        columns={[{ label: "Name", width: "30%" }, { label: "Phone", width: "17%" }, { label: "Email" }, { label: "Here", kind: "box", width: "8%" }]}
        rows={roster.map(({ v }) => [v.name, fmtPhone(v.phone), v.email])}
        blankRows={walkIns}
        footer={`${plural(roster.length, "person", "people")} on the roster. Add walk-ins on the blank lines.`}
      />

      <Modal open={editing} onClose={() => setEditing(false)} labelledBy="ev-dlg-title">
        {editing && <EventForm event={ev} laterWeeks={laterWeeks} onCancel={() => setEditing(false)}
          onSaved={() => { setEditing(false); toast("Saved"); void data.reload(); }}
          onDeleted={(n) => { setEditing(false); toast(n > 1 ? `Deleted ${plural(n, "week")} of ${ev.name}` : `Deleted ${ev.name}`); nav("/events"); }} />}
      </Modal>
    </div>
  );
}
