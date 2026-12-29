import { crashServices } from "../../services/index.ts";
import { MonitorPause, TriangleAlert } from "lucide-react";
import { type Issue } from "../../shared/schema/issues.ts";
import { type LinkedProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { Empty } from "../components/ui.tsx";
import { useDucky } from "../lib/ducky.ts";
import { emptyLabel } from "../lib/labels.ts";
import { projectsOf, usesCrashes } from "../lib/services.ts";
import { type View } from "../lib/view.ts";
import { issueEntry, since } from "../lib/work.ts";

const only = ({ issues }: Snapshot, kind: Issue["kind"]) =>
  issues.filter((i) => i.kind === kind);

export function Issues({
  list: all,
  overview = false,
  project,
}: {
  list: Issue[];
  overview?: boolean;
  // Its page needs no name of a project, and has no filter.
  project?: LinkedProject;
}) {
  const { data, filter, open } = useDucky();
  const namesOf = (issue: Issue) =>
    project
      ? ""
      : projectsOf(issue, data)
          .map((p) => p.name)
          .join(", ");
  const list = all.filter(
    (i) =>
      project || filter.matches([i.title, i.version, namesOf(i)].join(" ")),
  );
  const paused = (project ? [project] : (data.projects ?? [])).flatMap(
    ({ id, name, uses }) => {
      const service = uses?.find((s) => s.role === "crashes" && s.pausedAt);
      return service ? { id, name, readAt: service.readAt } : [];
    },
  );
  const places = crashServices().map((s) => s.errors);
  return (
    <section>
      {overview && <h2>Stability</h2>}
      <p className="muted">
        {crashServices()
          .map((s) => s.shows)
          .join(" · ")}
      </p>
      {paused.map(({ id, name, readAt }) => (
        <p key={id} className="muted">
          The crashes of {name} are paused.{" "}
          {readAt
            ? `Showing what was read ${since(readAt)}.`
            : "Nothing was read yet."}
        </p>
      ))}
      <div className="panel">
        {list.length ? (
          list.slice(0, overview ? 4 : undefined).map((i) => (
            <button
              key={i.app + i.id}
              className="row issue"
              onClick={() => open(issueEntry(i))}
            >
              <span className={i.kind === "anr" ? "waiting" : "failed"}>
                {i.kind.toUpperCase()}
              </span>
              <b>
                {i.title}
                {namesOf(i) && <small>{namesOf(i)}</small>}
              </b>
              <span>{i.users ?? "—"} users</span>
              <code>{i.version}</code>
            </button>
          ))
        ) : (
          <Empty>
            {data.issues.length
              ? "No issues to display."
              : emptyLabel("No issues to display.", data, ...places)}
          </Empty>
        )}
      </div>
    </section>
  );
}

export const crashes: View<"Crashes"> = {
  name: "Crashes",
  icon: TriangleAlert,
  group: crashServices()
    .map((s) => s.name)
    .join(" · "),
  count: (data) => only(data, "crash").length,
  hidden: (data) => !usesCrashes(data),
  filter: true,
  Content: () => <Issues list={only(useDucky().data, "crash")} />,
};

export const anrs: View<"ANRs"> = {
  name: "ANRs",
  icon: MonitorPause,
  count: (data) => only(data, "anr").length,
  hidden: (data) => !usesCrashes(data),
  filter: true,
  Content: () => <Issues list={only(useDucky().data, "anr")} />,
};
