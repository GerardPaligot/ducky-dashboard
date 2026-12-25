import { MonitorPause, TriangleAlert } from "lucide-react";
import { type Issue } from "../../shared/schema/issues.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { Empty } from "../components/ui.tsx";
import { useDucky } from "../lib/ducky.ts";
import { emptyLabel } from "../lib/labels.ts";
import { type View } from "../lib/view.ts";
import { issueEntry } from "../lib/work.ts";

const only = ({ issues }: Snapshot, kind: Issue["kind"]) =>
  issues.filter((i) => i.kind === kind);

export function Issues({
  list: all,
  overview = false,
}: {
  list: Issue[];
  overview?: boolean;
}) {
  const { data, filter, open } = useDucky();
  const list = all.filter((i) => filter.matches(i.title + " " + i.version));
  return (
    <section>
      {overview && <h2>Stability</h2>}
      <p className="muted">Top 10 per type · Last 24 complete UTC hours</p>
      <div className="panel">
        {list.length ? (
          list.slice(0, overview ? 4 : undefined).map((i) => (
            <button
              key={i.id}
              className="row issue"
              onClick={() => open(issueEntry(i))}
            >
              <span className={i.kind === "anr" ? "waiting" : "failed"}>
                {i.kind.toUpperCase()}
              </span>
              <b>{i.title}</b>
              <span>{i.users ?? "—"} users</span>
              <code>{i.version}</code>
            </button>
          ))
        ) : (
          <Empty>
            {data.issues.length
              ? "No issues to display."
              : emptyLabel("No issues to display.", data, "vitals")}
          </Empty>
        )}
      </div>
    </section>
  );
}

export const crashes: View<"Crashes"> = {
  name: "Crashes",
  icon: TriangleAlert,
  group: "Play Console",
  count: (data) => only(data, "crash").length,
  filter: true,
  Content: () => <Issues list={only(useDucky().data, "crash")} />,
};

export const anrs: View<"ANRs"> = {
  name: "ANRs",
  icon: MonitorPause,
  count: (data) => only(data, "anr").length,
  filter: true,
  Content: () => <Issues list={only(useDucky().data, "anr")} />,
};
