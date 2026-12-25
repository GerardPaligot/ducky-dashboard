import { ArrowRight, Boxes, FolderGit2 } from "lucide-react";
import { orchestratorId } from "../../shared/schema/tools.ts";
import { taskErrors } from "../../shared/tasks.ts";
import { demoMode } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { sources } from "../lib/labels.ts";
import { type Page } from "../lib/navigation.ts";
import { type View } from "../lib/view.ts";
import { pages } from "../pages/index.ts";
import { Status } from "./ui.tsx";

export function Sidebar({
  page,
  unknown,
}: {
  page: Page;
  // Nothing is known about the sources yet, or any more.
  unknown: boolean;
}) {
  const { data, go, update } = useDucky();
  const { errors } = data;
  // A tool that is not installed reports nothing, so it has no status.
  const shownSources = Object.entries(sources).filter(([id]) => {
    if (id === "asana" || id === "githubTasks")
      return (
        demoMode ||
        !!errors[id] ||
        data.projects?.some((p) => taskErrors[p.tasks.tracker] === id)
      );
    if (id === "backup" || id === "githubAccount" || id === "findings")
      return !!errors[id];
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
        {pages.map((view: View<Page>) => {
          const { name, icon: Icon, group, tone } = view;
          const items = view.count?.(data) ?? 0;
          const mark = view.mark?.(update.status);
          return (
            <div key={name}>
              {group && <div className="label">{group}</div>}
              <button
                aria-label={name}
                title={mark ? `${name} · ${mark}` : name}
                aria-current={page === name ? "page" : undefined}
                onClick={() => go(name)}
              >
                <Icon />
                <span>{name}</span>
                {items > 0 && <code className={tone ?? ""}>{items}</code>}
                {mark && <i className="mark" />}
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
