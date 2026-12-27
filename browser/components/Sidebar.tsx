import { ArrowRight, Boxes, FolderGit2 } from "lucide-react";
import { Fragment } from "react";
import { orchestratorId } from "../../shared/schema/tools.ts";
import { taskErrors } from "../../shared/tasks.ts";
import { demoMode } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { sources } from "../lib/labels.ts";
import { type Page } from "../lib/navigation.ts";
import {
  fullName,
  starredProjects,
  type ProjectCard,
} from "../lib/projects.ts";
import { type View } from "../lib/view.ts";
import { pages } from "../pages/index.ts";
import { ProjectIcon } from "./ProjectIcon.tsx";
import { Status } from "./ui.tsx";

function Starred({ cards }: { cards: ProjectCard[] }) {
  const { go, projectId } = useDucky();
  return (
    <div role="group" aria-label="Starred">
      <div className="label">Starred</div>
      {cards.map((card) => (
        <button
          key={card.id}
          aria-label={fullName(card)}
          title={fullName(card)}
          aria-current={card.id === projectId ? "page" : undefined}
          onClick={() => go("Projects", card.id)}
        >
          <ProjectIcon id={card.id} name={card.name} />
          <span className="truncate">{card.name}</span>
        </button>
      ))}
    </div>
  );
}

export function Sidebar({
  page,
  unknown,
}: {
  page: Page;
  // Nothing is known about the sources yet, or any more.
  unknown: boolean;
}) {
  const { data, go, projectId, update } = useDucky();
  const { errors } = data;
  // A tool that is not installed reports nothing, so it has no status.
  const shownSources = Object.entries(sources).filter(([id]) => {
    if (id === "asana" || id === "githubTasks")
      return (
        demoMode ||
        !!errors[id] ||
        data.projects?.some((p) => taskErrors[p.tasks.tracker] === id)
      );
    if (
      ["backup", "findings", "githubAccount", "health", "screenshots"].includes(
        id,
      )
    )
      return !!errors[id as keyof typeof errors];
    const tool = orchestratorId.safeParse(id).data;
    return (
      !tool ||
      demoMode ||
      !!errors[tool] ||
      data.sources?.some((p) => p.orchestrators.includes(tool))
    );
  });
  // The starred project on screen is marked in the place of its page.
  const starred = starredProjects(data);
  const onStarred = starred.some((card) => card.id === projectId);
  return (
    <aside>
      <div className="brand">
        <Boxes />
        <strong>Ducky</strong>
      </div>
      <nav>
        {pages.map((view: View<Page>) => {
          const { name, icon: Icon, group } = view;
          const items = view.count?.(data) ?? 0;
          const mark = view.mark?.(update.status);
          return (
            <Fragment key={name}>
              <div>
                {group && <div className="label">{group}</div>}
                <button
                  aria-label={name}
                  title={mark ? `${name} · ${mark}` : name}
                  aria-current={
                    page === name && !onStarred ? "page" : undefined
                  }
                  onClick={() => go(name)}
                >
                  <Icon />
                  <span>{name}</span>
                  {items > 0 && <code>{items}</code>}
                  {mark && <i className="mark" />}
                </button>
              </div>
              {name === "Projects" && starred.length > 0 && (
                <Starred cards={starred} />
              )}
            </Fragment>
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
