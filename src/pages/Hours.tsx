import { Fragment, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useApi } from "../api";
import { PageHeader } from "../App";
import { HoursSheet, periodText } from "../components/HoursSheet";
import { Tip } from "../components/Tip";
import { downloadCSV } from "../lib/export";
import { digits, fmtPhone, longDate, plural, todayISO } from "../lib/format";
import { fmtHours, hoursText, schoolYearStart, serviceLines, totalHours, type ServiceLine } from "../lib/hours";
import { useLoad, useToast } from "../lib/hooks";

/** Coordinators: each volunteer's service hours from the events they were marked Attended at, with a summary to print and sign. */
export function Hours() {
  const api = useApi();
  const toast = useToast();
  const data = useLoad(async () => {
    const [vols, events, asg] = await Promise.all([api.listVolunteers(), api.listEvents(), api.listAssignments()]);
    return { vols, events, asg };
  }, [api]);
  const today = todayISO();
  const [from, setFrom] = useState(() => schoolYearStart(today));
  const [to, setTo] = useState(today);
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);

  const rows = useMemo(() => {
    if (!data.data) return [];
    const byId = new Map(data.data.events.map((e) => [e.id, e]));
    return data.data.vols
      .map((v) => { const lines = serviceLines(v.id, data.data!.asg, byId, from, to); return { v, lines, total: totalHours(lines) }; })
      .filter((r) => r.lines.length)
      .sort((a, b) => a.v.name.localeCompare(b.v.name));
  }, [data.data, from, to]);

  const s = q.trim().toLowerCase(), d = digits(q);
  const shown = rows.filter(({ v }) => !s || `${v.name} ${v.email}`.toLowerCase().includes(s) || (d.length >= 3 && digits(v.phone).includes(d)));
  // events in these dates that someone attended but that have no hours: they count 0 until a coordinator adds them
  const noHours = [...new Map(rows.flatMap((r) => r.lines).filter((l) => l.hours == null).map((l) => [l.event.id, l])).values()];
  const open = shown.find((r) => r.v.id === openId) ?? null;
  const allHours = totalHours(rows.flatMap((r) => r.lines));

  function setPreset(p: "school" | "year" | "all") {
    if (p === "school") { setFrom(schoolYearStart(today)); setTo(today); }
    else if (p === "year") { setFrom(`${today.slice(0, 4)}-01-01`); setTo(today); }
    else { setFrom(""); setTo(""); }
  }

  function download() {
    const range = from || to ? `${from || "start"}-to-${to || "now"}` : "all";
    downloadCSV(`service-hours-${range}.csv`, ["Name", "Email", "Phone", "From", "To", "Events attended", "Hours"],
      shown.map(({ v, lines, total }) => [v.name, v.email, fmtPhone(v.phone), from, to, lines.length, Number(fmtHours(total))]));
    toast(`Downloaded hours for ${plural(shown.length, "volunteer")}`);
  }

  return (
    <div>
      <PageHeader title="Service hours" sub="Hours each volunteer served, from the attendance you marked. Print a summary for school, Confirmation or National Honor Society, and sign it.">
        {shown.length > 0 && <button className="btn" type="button" onClick={download}>Download spreadsheet</button>}
      </PageHeader>

      <div className="hoursfilters">
        <div className="field"><label htmlFor="hr-from">From</label><input id="hr-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div className="field"><label htmlFor="hr-to">To</label><input id="hr-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        <div className="field grow"><label htmlFor="hr-q">Find a volunteer</label><input id="hr-q" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, email or phone" /></div>
        <div className="presets">
          <button className="btn small" type="button" onClick={() => setPreset("school")}>This school year</button>
          <button className="btn small" type="button" onClick={() => setPreset("year")}>This calendar year</button>
          <button className="btn small" type="button" onClick={() => setPreset("all")}>All time</button>
        </div>
      </div>

      {data.error && <div className="notice">{data.error}</div>}
      {noHours.length > 0 && (
        <div className="notice">
          {noHours.length === 1 ? "One event" : `${noHours.length} events`} people attended {noHours.length === 1 ? "has" : "have"} no service hours yet, so {noHours.length === 1 ? "it counts" : "they count"} 0.
          Open {noHours.length === 1 ? "it" : "each one"}, click Edit details and fill in Service hours (for a shift, give it a time like 12:00 – 3:00 pm):{" "}
          {noHours.map((l, i) => <Fragment key={l.event.id}>{i > 0 && ", "}<Link to={`/events/${l.event.id}`}>{l.title}</Link></Fragment>)}
        </div>
      )}

      {!data.data ? <p className="muted">Loading hours…</p> : !rows.length ? (
        <div className="empty">
          <h3>No hours {from || to ? "in these dates" : "yet"}</h3>
          <p>Hours count once you mark volunteers Attended on an event's page. Each event counts its Service hours, or the length of its time, like “9:00 am – noon” for 3 hours.</p>
          {(from || to) && <button className="btn" type="button" onClick={() => setPreset("all")}>Show all time</button>}
        </div>
      ) : (
        <>
          <p className="muted">{periodText(from, to)}: {hoursText(allHours)} from {plural(rows.length, "volunteer")}.</p>
          <div className="tablewrap card">
            <table className="table hourstable">
              <thead><tr><th>Volunteer</th><th className="hrs">Events</th><th className="hrs">Hours</th><th className="act"><span className="visually-hidden">Summary</span></th></tr></thead>
              <tbody>
                {shown.map(({ v, lines, total }) => (
                  <Fragment key={v.id}>
                    <tr className={openId === v.id ? "open" : ""}>
                      <td><b>{v.name}</b>{v.email && <div className="muted">{v.email}</div>}</td>
                      <td className="hrs">{lines.length}</td>
                      <td className="hrs"><b>{fmtHours(total)}</b></td>
                      <td className="act">
                        <button className="btn small" type="button" aria-expanded={openId === v.id} onClick={() => setOpenId(openId === v.id ? null : v.id)}>
                          {openId === v.id ? "Hide" : "Details & print"}
                        </button>
                      </td>
                    </tr>
                    {openId === v.id && (
                      <tr className="open"><td colSpan={4}><Detail name={v.name} lines={lines} total={total} /></td></tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          {!shown.length && <p className="muted">No one matches “{q}”.</p>}
        </>
      )}
      {open && <HoursSheet name={open.v.name} lines={open.lines} from={from} to={to} />}
    </div>
  );
}

function Detail({ name, lines, total }: { name: string; lines: ServiceLine[]; total: number }) {
  return (
    <div className="hoursdetail">
      <ul className="hourlines">
        {lines.map((l) => (
          <li key={l.event.id}>
            <span><Link to={`/events/${l.event.id}`}>{l.title}</Link> <span className="muted">· {longDate(l.event.date)}</span></span>
            <span>{l.hours == null ? <span className="est">no hours set</span> : <>{fmtHours(l.hours)}{l.estimated && <span className="est"> from the time</span>}</>}</span>
          </li>
        ))}
      </ul>
      <div className="formfoot">
        <div className="muted">{name.replace(/^Example:\s*/, "")}: {hoursText(total)}</div>
        <div className="right">
          <button className="btn primary small" type="button" onClick={() => window.print()}>Print summary to sign</button>
          <Tip align="right">Prints a page listing each event and the total, with lines for a coordinator to sign and date. The dates above set which events it covers.</Tip>
        </div>
      </div>
    </div>
  );
}
