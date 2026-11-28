import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useApi, type Assignment, type ChurchEvent } from "../api";
import { PageHeader, useAppState } from "../App";
import { Modal } from "../components/Modal";
import { EventForm } from "../components/EventForm";
import { dateParts, isPast } from "../lib/format";
import { useLoad, useToast } from "../lib/hooks";
import { jobsOf, shiftsOf } from "../lib/shifts";

export function Events() {
  const api = useApi();
  const nav = useNavigate();
  const toast = useToast();
  const data = useLoad(async () => {
    const [events, asg] = await Promise.all([api.listEvents(), api.listAssignments()]);
    return { events, asg };
  }, [api]);
  const [creating, setCreating] = useState(false);

  const all = data.data?.events ?? [];
  // shifts are listed on their big event's page
  const events = all.filter((e) => !e.parent_id);
  const byDate = (a: ChurchEvent, b: ChurchEvent) => (a.date ?? "9999").localeCompare(b.date ?? "9999") || a.name.localeCompare(b.name);
  const up = events.filter((e) => !isPast(e.date)).sort(byDate);
  const past = events.filter((e) => isPast(e.date)).sort((a, b) => byDate(b, a));

  return (
    <div>
      <PageHeader title="Events & projects" sub="Create an event, assign volunteers, then mark who came.">
        <button className="btn primary" type="button" onClick={() => setCreating(true)}>+ New event or project</button>
      </PageHeader>
      {up.length > 0 && <h2 className="subhead">Upcoming</h2>}
      {data.error && <div className="notice">{data.error}</div>}
      {!data.data ? <p className="muted">Loading events…</p> : !events.length ? (
        <div className="empty">
          <h3>No events yet</h3>
          <p>Create an event or project, like a pancake breakfast or the fall pierogi batch. Then assign volunteers and mark who came.</p>
          <button className="btn primary" type="button" onClick={() => setCreating(true)}>+ Create the first event</button>
        </div>
      ) : (
        <>
          <div className="list">{up.length ? up.map((e) => <EventRow key={e.id} ev={e} asg={data.data!.asg} shifts={shiftsOf(all, e.id)} />) : <p className="muted">Nothing scheduled. Past events are below.</p>}</div>
          {past.length > 0 && (
            <div className="sect">
              <h2 className="subhead">Past · mark attendance</h2>
              <div className="list">{past.map((e) => <EventRow key={e.id} ev={e} asg={data.data!.asg} shifts={shiftsOf(all, e.id)} />)}</div>
            </div>
          )}
        </>
      )}
      <Modal open={creating} onClose={() => setCreating(false)} labelledBy="ev-dlg-title">
        {creating && <EventForm event={null} onCancel={() => setCreating(false)} onSaved={(ev, withJobs, added) => { setCreating(false); toast(added ? `Created ${ev.name} for ${added + 1} weeks` : `Created ${ev.name}`); nav(`/events/${ev.id}${withJobs ? "?jobs=add" : ""}`); }} />}
      </Modal>
    </div>
  );
}

function EventRow({ ev, asg, shifts }: { ev: ChurchEvent; asg: Assignment[]; shifts: ChurchEvent[] }) {
  const { ministries } = useAppState();
  // a big event counts the people on all its shifts
  const ids = new Set(shifts.length ? shifts.map((s) => s.id) : [ev.id]);
  const needed = shifts.length ? shifts.reduce((n, s) => n + (s.needed ?? 0), 0) || null : ev.needed;
  const all = asg.filter((a) => ids.has(a.event_id));
  const rs = all.filter((a) => a.status !== "cant_make_it");
  const cant = all.length - rs.length;
  const att = rs.filter((a) => a.status === "attended").length;
  const past = isPast(ev.date);
  const d = dateParts(ev.date);
  const area = ministries.find((m) => m.id === ev.area);
  return (
    <Link to={`/events/${ev.id}`} className="ev">
      <div className={"date" + (past ? " past" : "")}><small>{d.mon}</small><b>{d.day}</b></div>
      <div className="minw0">
        <h3>{ev.name}</h3>
        <p>{[ev.time, ev.place, area?.label].filter(Boolean).join(" · ") || " "}</p>
        {shifts.length > 0 && <span className="pill jobs">{jobsOf(shifts).length} {jobsOf(shifts).length === 1 ? "job" : "jobs"} · {shifts.length} {shifts.length === 1 ? "shift" : "shifts"}</span>}
        {ev.series_id && <span className="pill weekly" title="Part of a weekly schedule">Weekly</span>}
        {ev.open_signup && !past && <span className="pill opensu">Open for sign-up</span>}
      </div>
      <div className="counts">
        {past ? <><b>{att}/{rs.length}</b> attended</> : <><b>{needed ? `${rs.length}/${needed}` : rs.length}</b> {shifts.length ? "on shifts" : "assigned"}{cant > 0 && <span className="cantflag">{cant} can't make it</span>}</>}
      </div>
    </Link>
  );
}
