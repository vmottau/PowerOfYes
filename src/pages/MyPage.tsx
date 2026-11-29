import { useEffect, useState, type FormEvent } from "react";
import { useApi, type MyAssignment, type OpenEvent, type VolunteerInput } from "../api";
import { PageHeader, useAppState } from "../App";
import { VolunteerFields, validateVolunteer } from "../components/VolunteerFields";
import { Modal } from "../components/Modal";
import { dateParts, isPast, longDate, plural, todayISO } from "../lib/format";
import { errText, useLoad, useToast } from "../lib/hooks";
import { HoursSheet } from "../components/HoursSheet";
import { fmtHours, schoolYearStart, serviceLines, totalHours } from "../lib/hours";
import { jobsOf } from "../lib/shifts";
import { PasswordCard } from "../components/Password";

/** "Church picnic: Raffle tickets, 12–3 pm" for a shift, the plain name otherwise. */
const openTitle = (ev: OpenEvent) => ev.parent_id ? `${ev.parent_name ?? ""}: ${ev.name}${ev.time ? `, ${ev.time}` : ""}` : ev.name;
/** The same for an event on the volunteer's schedule. */
const myTitle = (x: MyAssignment) => x.parent ? `${x.parent.name}: ${x.event.name}` : x.event.name;

const STATUS_TEXT = { assigned: "Scheduled", attended: "You served", missed: "Marked absent", cant_make_it: "Couldn't make it" } as const;

export function MyPage() {
  const api = useApi();
  const toast = useToast();
  const { session, ministries } = useAppState();
  const me = useLoad(() => api.getMyVolunteer(), [api]);
  const mine = useLoad(() => api.listMyAssignments(), [api]);
  const open = useLoad(() => api.listOpenEvents(), [api]);
  const [signing, setSigning] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<VolunteerInput>({ name: "", phone: "", email: session.email, ministries: [] });
  const [warn, setWarn] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cantFor, setCantFor] = useState<MyAssignment | null>(null);
  const [hoursSince, setHoursSince] = useState<"school" | "all">("school");

  useEffect(() => {
    if (me.data) setForm({ name: me.data.name, phone: me.data.phone, email: me.data.email, ministries: me.data.ministries });
  }, [me.data]);

  async function save(e: FormEvent) {
    e.preventDefault();
    const problem = validateVolunteer(form);
    if (problem) { setWarn(problem); return; }
    setBusy(true); setWarn(null);
    try {
      await api.saveMyVolunteer({ ...form, name: form.name.trim(), email: form.email.trim() });
      await me.reload();
      void open.reload();
      setEditing(false);
      toast(me.data ? "Your card is updated" : "Thank you for saying yes! Your card is saved.");
    } catch (err) { setWarn(errText(err)); } finally { setBusy(false); }
  }

  async function backIn(x: MyAssignment) {
    try { await api.canMakeItAfterAll(x.assignment.id); toast("Great, you're back on the schedule"); await mine.reload(); }
    catch (err) { toast(errText(err)); }
  }

  async function signUp(ev: OpenEvent) {
    setSigning(ev.id);
    try { await api.signUpForEvent(ev.id); toast(`You're signed up for ${openTitle(ev)}. Thank you!`); }
    catch (err) { toast(errText(err)); }
    finally { setSigning(null); await Promise.all([mine.reload(), open.reload()]); }
  }

  async function joinWaitlist(ev: OpenEvent) {
    setSigning(ev.id);
    try {
      const r = await api.joinWaitlist(ev.id);
      toast(r === "signed_up" ? `A spot just opened, so you're signed up for ${openTitle(ev)}. Thank you!`
        : `You're on the waitlist for ${openTitle(ev)}. If a spot opens, we'll put you on the schedule and email you.`);
    } catch (err) { toast(errText(err)); }
    finally { setSigning(null); await Promise.all([mine.reload(), open.reload()]); }
  }

  async function leaveWaitlist(ev: OpenEvent) {
    setSigning(ev.id);
    try { await api.leaveWaitlist(ev.id); toast(`You're off the waitlist for ${openTitle(ev)}`); }
    catch (err) { toast(errText(err)); }
    finally { setSigning(null); await open.reload(); }
  }

  if (me.loading && !me.data) return <p className="muted">Loading your card…</p>;
  if (me.error) return <div className="notice">{me.error}</div>;

  const showForm = editing || !me.data;
  const label = (id: string) => ministries.find((m) => m.id === id)?.label ?? id;
  const items = (mine.data ?? []).slice().sort((a, b) => (a.event.date ?? "9999").localeCompare(b.event.date ?? "9999"));
  const upcoming = items.filter((x) => !isPast(x.event.date));
  const past = items.filter((x) => isPast(x.event.date)).reverse();
  // An event they said they can't make it to shows here only once it's full (to join the waitlist) or they're waiting:
  // while there's room, "I can make it after all" under Where you're scheduled puts them back.
  const cantIds = new Set(items.filter((x) => x.assignment.status === "cant_make_it").map((x) => x.event.id));
  const openList = (open.data ?? []).filter((x) => !isPast(x.date)
    && (!cantIds.has(x.id) || x.my_place != null || (x.needed != null && x.taken >= x.needed)));
  const served = items.filter((x) => x.assignment.status === "attended").length;
  const hoursFrom = hoursSince === "school" ? schoolYearStart(todayISO()) : "";
  const myLines = me.data ? serviceLines(me.data.id, items.map((x) => x.assignment), items.flatMap((x) => x.parent ? [x.event, x.parent] : [x.event]), hoursFrom, "") : [];
  const myTotal = totalHours(myLines);
  // shifts of the same big event are shown together, one job at a time
  const openGroups: { parent_id: string | null; parent_name: string; parent_notes: string; date: string | null; place: string; area: string | null; items: OpenEvent[] }[] = [];
  for (const ev of openList) {
    const g = ev.parent_id ? openGroups.find((x) => x.parent_id === ev.parent_id) : undefined;
    if (g) g.items.push(ev);
    else openGroups.push({ parent_id: ev.parent_id ?? null, parent_name: ev.parent_name ?? "", parent_notes: ev.parent_notes ?? "", date: ev.date, place: ev.place, area: ev.area, items: [ev] });
  }
  /** One event, or one shift inside a big event's card, that the volunteer can sign up for. */
  const openCard = (ev: OpenEvent) => {
    const d = dateParts(ev.date);
    const left = ev.needed == null ? null : Math.max(0, ev.needed - ev.taken);
    const waiting = ev.my_place != null;
    const busyHere = signing === ev.id;
    const shift = !!ev.parent_id;
    return (
      <div key={ev.id} className={"ev static myev openev" + (shift ? " shiftopt" : "") + (left === 0 || waiting ? " full" : "") + (waiting ? " waiting" : "")}>
        {!shift && <div className="date"><small>{d.mon}</small><b>{d.day}</b></div>}
        <div className="minw0">
          <h3>{shift ? ev.time || "Shift" : ev.name}</h3>
          {!shift && <p>{[longDate(ev.date), ev.time, ev.place, ev.area ? label(ev.area) : ""].filter(Boolean).join(" · ")}</p>}
          {!shift && ev.notes && <p>{ev.notes}</p>}
          {waiting ? (
            <p className="cantnote"><span className="pill waitlist">On the waitlist</span>
              You're {ev.my_place === 1 ? "next in line" : `number ${ev.my_place} in line`}. If a spot opens up, we'll put you on the schedule and email you.</p>
          ) : (
            <p className="spots">{left === null ? (ev.taken ? `${ev.taken} signed up so far` : "Be the first to sign up")
              : left === 0 ? `All spots are taken${ev.waiting ? `. ${plural(ev.waiting, "person", "people")} on the waitlist` : ""}`
              : `${left} of ${ev.needed} ${ev.needed === 1 ? "spot" : "spots"} left`}</p>
          )}
        </div>
        <div className="myev-act">
          {waiting
            ? <button className="linkbtn" type="button" disabled={busyHere} aria-label={`Leave the waitlist for ${openTitle(ev)}`} onClick={() => void leaveWaitlist(ev)}>Leave the waitlist</button>
            : left === 0
            ? <button className="btn small" type="button" disabled={busyHere} aria-label={`Join the waitlist for ${openTitle(ev)}`} onClick={() => void joinWaitlist(ev)}>{busyHere ? "Joining…" : "Join the waitlist"}</button>
            : <button className="btn small primary" type="button" disabled={busyHere} aria-label={`Sign me up for ${openTitle(ev)}`} onClick={() => void signUp(ev)}>{busyHere ? "Signing up…" : "Sign me up"}</button>}
        </div>
      </div>
    );
  };

  return (
    <div className="mypage">
      <PageHeader title={me.data ? `Hello, ${me.data.name.replace(/^Example:\s*/, "").split(" ")[0]}` : "Welcome"} sub={me.data ? "Thank you for saying yes." : "Let us know where you'd like to help."} />
      {showForm ? (
        <form className="card pad" onSubmit={save} noValidate>
          <h2 className="section-title">{me.data ? "Edit your card" : "Fill in your volunteer card"}</h2>
          {!me.data && <p className="muted">Check every box you're interested in. No amount of effort is too big or too small. A coordinator will reach out to you.</p>}
          <VolunteerFields value={form} onChange={setForm} ministries={ministries} idPrefix="me" />
          {warn && <p className="warn">{warn}</p>}
          <div className="formfoot">
            <div className="right">
              {me.data && <button className="btn" type="button" onClick={() => setEditing(false)}>Cancel</button>}
              <button className="btn primary" type="submit" disabled={busy}>{busy ? "Saving…" : "Save my card"}</button>
            </div>
          </div>
        </form>
      ) : (
        <section className="card pad">
          <div className="cardhead">
            <h2 className="section-title">{me.data!.name}</h2>
            <button className="btn small" type="button" onClick={() => setEditing(true)}>Edit my card</button>
          </div>
          <p className="contactline">{[me.data!.phone, me.data!.email].filter(Boolean).join(" · ") || "No phone or email yet"}</p>
          <div className="tags">
            {me.data!.ministries.length
              ? me.data!.ministries.map((id) => <span key={id} className={"tag" + (ministries.find((m) => m.id === id)?.kind === "event" ? " event" : "")}>{label(id)}</span>)
              : <span className="muted">You haven't picked any areas yet.</span>}
          </div>
        </section>
      )}

      {me.data && open.error && <div className="notice">We couldn't load the open spots you can sign up for: {open.error}</div>}
      {me.data && !!openList.length && (
        <section className="sect" aria-labelledby="open-title">
          <div className="evhead"><h2 id="open-title">Open spots you can sign up for</h2><span className="muted">Picked from the areas on your card</span></div>
          <div className="list">
            {openGroups.map((g) => g.parent_id ? (
              <div key={g.parent_id} className="card bigopen">
                <div className="bighead">
                  <div className="date"><small>{dateParts(g.date).mon}</small><b>{dateParts(g.date).day}</b></div>
                  <div className="minw0">
                    <h3>{g.parent_name}</h3>
                    <p>{[longDate(g.date), g.place, g.area ? label(g.area) : ""].filter(Boolean).join(" · ")}</p>
                    {g.parent_notes && <p>{g.parent_notes}</p>}
                    <p className="muted small">Pick any shift that works for you. You can sign up for more than one.</p>
                  </div>
                </div>
                {jobsOf([...g.items].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0))).map((job) => (
                  <div className="openjob" key={job.name}>
                    <h4>{job.name}</h4>
                    {job.shifts[0].notes && <p className="muted small">{job.shifts[0].notes}</p>}
                    {job.shifts.map((s) => openCard(s as OpenEvent))}
                  </div>
                ))}
              </div>
            ) : openCard(g.items[0]))}
          </div>
        </section>
      )}

      {me.data && (
        <section className="sect">
          <div className="evhead"><h2>Where you're scheduled</h2>{served > 0 && <span className="muted">You've served {served} {served === 1 ? "time" : "times"}. Thank you!</span>}</div>
          {mine.loading && !mine.data ? <p className="muted">Loading…</p> : upcoming.length ? (
            <div className="list">
              {upcoming.map(({ assignment, event, parent }) => {
                const d = dateParts(event.date);
                const cant = assignment.status === "cant_make_it";
                return (
                  <div key={assignment.id} className={"ev static myev" + (cant ? " cant" : "")}>
                    <div className="date"><small>{d.mon}</small><b>{d.day}</b></div>
                    <div className="minw0">
                      <h3>{myTitle({ assignment, event, parent })}</h3>
                      <p>{[longDate(event.date), event.time, event.place].filter(Boolean).join(" · ")}</p>
                      {parent?.notes && <p>{parent.notes}</p>}
                      {event.notes && <p>{event.notes}</p>}
                      {cant && <p className="cantnote"><span className="pill s-cant_make_it">Can't make it</span> We let the coordinators know. Thank you for telling us ahead of time.</p>}
                      {!cant && assignment.from_waitlist_at && <p className="cantnote"><span className="pill waitlist">From the waitlist</span> A spot opened up, so you're on the schedule now.</p>}
                    </div>
                    <div className="myev-act">
                      {assignment.status === "assigned" && <button className="btn small" type="button" onClick={() => setCantFor({ assignment, event, parent })}>Can't make it</button>}
                      {cant && <button className="linkbtn" type="button" onClick={() => void backIn({ assignment, event, parent })}>I can make it after all</button>}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="empty small"><p>You're not scheduled for anything yet. A coordinator will reach out when something comes up that matches your interests, and open spots you can sign up for will show up on this page.</p></div>
          )}
          {past.length > 0 && (
            <>
              <h2 className="subhead">Past</h2>
              <div className="list">
                {past.map((x) => { const { assignment, event } = x; return (
                  <div key={assignment.id} className="pastrow">
                    <span>{myTitle(x)} <span className="muted">· {longDate(event.date)}</span></span>
                    <span className={`pill s-${assignment.status}`}>{STATUS_TEXT[assignment.status]}</span>
                  </div>
                ); })}
              </div>
            </>
          )}
        </section>
      )}

      {me.data && served > 0 && (
        <section className="sect" aria-labelledby="hours-title">
          <div className="evhead"><h2 id="hours-title">Your service hours</h2>
            <select className="input" style={{ width: "auto" }} aria-label="Which hours" value={hoursSince} onChange={(e) => setHoursSince(e.target.value as "school" | "all")}>
              <option value="school">This school year</option>
              <option value="all">All time</option>
            </select>
          </div>
          <div className="card pad">
            <div className="hourstotal"><b>{fmtHours(myTotal)}</b><span>{myTotal === 1 ? "hour" : "hours"} at {plural(myLines.length, "event")}{hoursSince === "school" ? " this school year" : ""}</span></div>
            {myLines.length > 0 && (
              <>
                <ul className="hourlines">
                  {myLines.map((l) => (
                    <li key={l.event.id}><span>{l.title} <span className="muted">· {longDate(l.event.date)}</span></span>
                      <span>{l.hours == null ? <span className="est">hours not set yet</span> : fmtHours(l.hours)}</span></li>
                  ))}
                </ul>
                <div className="formfoot">
                  <p className="muted">Need these for school, Confirmation or National Honor Society? Print this list and ask a coordinator to sign it.</p>
                  <div className="right"><button className="btn small" type="button" onClick={() => window.print()}>Print my hours</button></div>
                </div>
                <HoursSheet name={me.data.name} lines={myLines} from={hoursFrom} />
              </>
            )}
          </div>
        </section>
      )}

      <PasswordCard />

      <Modal open={!!cantFor} onClose={() => setCantFor(null)} labelledBy="cant-dlg-title">
        {cantFor && <CantMakeItForm item={cantFor} onCancel={() => setCantFor(null)}
          onDone={() => { setCantFor(null); toast("Thanks for letting us know. The coordinators have been told."); void mine.reload(); void open.reload(); }} />}
      </Modal>
    </div>
  );
}

function CantMakeItForm({ item, onCancel, onDone }: { item: MyAssignment; onCancel: () => void; onDone: () => void }) {
  const api = useApi();
  const [reason, setReason] = useState("");
  const [warn, setWarn] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setWarn(null);
    try { await api.cantMakeIt(item.assignment.id, reason); onDone(); }
    catch (err) { setWarn(errText(err)); setBusy(false); }
  }
  return (
    <form onSubmit={submit} noValidate>
      <h2 id="cant-dlg-title">Can't make it?</h2>
      <p className="muted">{myTitle(item)} · {[longDate(item.event.date), item.event.time].filter(Boolean).join(" · ")}</p>
      <p>No problem. We'll free up your spot and let the coordinators know so they can find someone else.</p>
      <div className="field">
        <label htmlFor="cant-reason">Anything they should know? (optional)</label>
        <textarea id="cant-reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Out of town that weekend. Happy to help next time!" />
      </div>
      {warn && <p className="warn">{warn}</p>}
      <div className="formfoot">
        <div />
        <div className="right">
          <button className="btn" type="button" onClick={onCancel}>Keep me on</button>
          <button className="btn primary" type="submit" disabled={busy}>{busy ? "Sending…" : "Let them know"}</button>
        </div>
      </div>
    </form>
  );
}
