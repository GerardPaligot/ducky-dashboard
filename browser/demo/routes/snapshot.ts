import { visibleActivity } from "../../../shared/attention.ts";
import { fixesOf } from "../../../shared/conflicts.ts";
import { repositoryOf } from "../../../shared/links.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { issueRepository } from "../../../shared/tasks.ts";
import { notes } from "../data/basics.ts";
import { type Route } from "../route.ts";
import { read } from "../state.ts";
import { clear } from "./cleared.ts";

// What the overview shows of the projects that are selected.
function overview(): Snapshot {
  const data = read();
  const enabled = data.sources!.filter((p) => p.enabled);
  const agents = enabled.some((p) => p.id === "mobile") ? clear(data) : [];
  const shown = (repository?: string) =>
    repository !== notes || enabled.some((p) => p.repository === notes);
  return {
    ...data,
    csrf: "demo",
    agents,
    fixes: fixesOf(data.prs, data),
    prs: data.prs.filter((p) => shown(repositoryOf(p.url))),
    // Other people's issues are only in their project.
    tasks: data.tasks.filter(
      (t) => !(t.author || t.completed) && shown(issueRepository(t.id)),
    ),
    activity: visibleActivity(data.activity ?? [], agents),
    projects: data.projects?.filter((p) =>
      enabled.some((e) => e.id === p.sourceId),
    ),
  };
}

export const snapshot: Route[] = [
  { method: "GET", path: "/api/snapshot", answer: overview },
];
