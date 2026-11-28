import { useBranding } from "../lib/branding";
import { longDate } from "../lib/format";
import { fmtHours, hoursText, totalHours, type ServiceLine } from "../lib/hours";
import { PrintSheet } from "./PrintSheet";

/** "Aug 1, 2026 to Nov 28, 2026", "Since Aug 1, 2026", "All service" */
export function periodText(from: string, to: string): string {
  const d = (x: string) => longDate(x).replace(/^\w+, /, "");
  if (from && to) return `${d(from)} to ${d(to)}`;
  if (from) return `Since ${d(from)}`;
  if (to) return `Through ${d(to)}`;
  return "All service";
}

function sincePhrase(from: string, to: string): string {
  const d = (x: string) => longDate(x).replace(/^\w+, /, "");
  if (from && to) return ` between ${d(from)} and ${d(to)}`;
  if (from) return ` since ${d(from)}`;
  if (to) return ` through ${d(to)}`;
  return "";
}

/**
 * The printed service hours summary for one volunteer, with a line for a coordinator to sign.
 * Hidden on screen; prints with window.print() while it's on the page.
 */
export function HoursSheet({ name, lines, from = "", to = "", title }: {
  name: string;
  lines: ServiceLine[];
  from?: string;
  to?: string;
  /** Event title for a line, e.g. "Church picnic: Raffle tickets" for a shift. */
  title?: (l: ServiceLine) => string;
}) {
  const { branding } = useBranding();
  const total = totalHours(lines);
  const shown = name.replace(/^Example:\s*/, "");
  return (
    <PrintSheet title="Service hours" meta={[shown, periodText(from, to)]}
      columns={[{ label: "Date", width: "11em" }, { label: "Event" }, { label: "Where" }, { label: "Hours", width: "5em" }]}
      rows={lines.map((l) => [l.event.date ? longDate(l.event.date).replace(/^\w+, /, "") : "No date", title ? title(l) : l.event.name,
        l.event.place, l.hours == null ? "—" : fmtHours(l.hours)])}
      totalRow={["", `Total: ${lines.length} ${lines.length === 1 ? "event" : "events"}`, "", fmtHours(total)]}
      footer={`${branding.org_name} · ${branding.app_title}`}>
      <div className="signoff">
        <p>I confirm that <b>{shown}</b> completed {hoursText(total)} of volunteer service at {branding.org_name}{sincePhrase(from, to)}.</p>
        <div className="siglines">
          <div className="sigline">Coordinator signature</div>
          <div className="sigline">Date</div>
          <div className="sigline">Printed name and title</div>
          <div className="sigline">Phone or email</div>
        </div>
      </div>
    </PrintSheet>
  );
}
