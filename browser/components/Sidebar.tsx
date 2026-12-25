import {
  ArrowRight,
  Boxes,
  CircleCheck,
  FolderGit2,
  Folders,
  GitBranch,
  GitPullRequest,
  Inbox,
  LayoutDashboard,
  ListChecks,
  MonitorPause,
  Settings2,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { orchestratorId } from "../../shared/schema/tools.ts";
import { demoMode } from "../lib/connection.ts";
import { sources } from "../lib/labels.ts";
import { pages, type Page } from "../lib/navigation.ts";
import { Status } from "./ui.tsx";

const icons: Record<Page, LucideIcon> = {
  Overview: LayoutDashboard,
  Projects: Folders,
  Settings: Settings2,
  Attention: Inbox,
  "My tasks": ListChecks,
  "Pull requests": GitPullRequest,
  Reviews: CircleCheck,
  Worktrees: GitBranch,
  Crashes: TriangleAlert,
  ANRs: MonitorPause,
};

export function Sidebar({
  page,
  go,
  counts,
  data,
  unknown,
}: {
  page: Page;
  go: (page: Page) => void;
  counts: Record<Page, number>;
  data: Snapshot;
  // Nothing is known about the sources yet, or any more.
  unknown: boolean;
}) {
  const { errors } = data;
  // A tool that is not installed reports nothing, so it has no status.
  const shownSources = Object.entries(sources).filter(([id]) => {
    if (id === "githubTasks")
      return (
        demoMode ||
        !!errors.githubTasks ||
        data.projects?.some((p) => p.tasks.tracker === "github")
      );
    if (id === "backup" || id === "githubAccount") return !!errors[id];
    const tool = orchestratorId.safeParse(id).data;
    return (
      !tool ||
      demoMode ||
      !!errors[tool] ||
      data.sources?.some((p) => p.orchestrators.includes(tool))
    );
  });
  return (
    <aside>
      <div className="brand">
        <Boxes />
        <strong>Ducky</strong>
      </div>
      <nav>
        {pages.map((p) => {
          const Icon = icons[p];
          const group = (
            {
              Overview: "Workspace",
              "My tasks": "Delivery",
              Crashes: "Play Console",
              Settings: "Configuration",
            } as Partial<Record<Page, string>>
          )[p];
          return (
            <div key={p}>
              {group && <div className="label">{group}</div>}
              <button
                aria-label={p}
                title={p}
                aria-current={page === p ? "page" : undefined}
                onClick={() => go(p)}
              >
                <Icon />
                <span>{p}</span>
                {counts[p] > 0 && (
                  <code className={p === "Attention" ? "waiting" : ""}>
                    {counts[p]}
                  </code>
                )}
              </button>
            </div>
          );
        })}
      </nav>
      <div className="sources">
        <div className="label">{demoMode ? "Sample data" : "Sources"}</div>
        {shownSources.map(([id, name]) => (
          <div key={id}>
            <Status
              tone={
                demoMode || unknown
                  ? "idle"
                  : errors[id as keyof typeof sources]
                    ? "failed"
                    : "passed"
              }
            >
              {name}
            </Status>
          </div>
        ))}
      </div>
      <a
        className="mode"
        href={demoMode ? "/" : "/?demo"}
        title={demoMode ? "Use live data" : "Preview demo"}
      >
        <FolderGit2 />
        <span>{demoMode ? "Use live data" : "Preview demo"}</span>
        <ArrowRight />
      </a>
    </aside>
  );
}
