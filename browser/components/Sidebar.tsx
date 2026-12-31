import { codeServices } from "../../services/index.ts";
import { ArrowRight, Boxes, FolderGit2 } from "lucide-react";
import { Fragment } from "react";
import { demoMode } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { sources } from "../../shared/state/labels.ts";
import { type Page } from "../lib/navigation.ts";
import {
  fullName,
  starredProjects,
  type ProjectCard,
} from "../../shared/state/projects.ts";
import { usedServices } from "../lib/services.ts";
import { type View } from "../lib/view.ts";
import { pages } from "../pages/index.ts";
import { ProjectIcon } from "./ProjectIcon.tsx";
import { Status } from "./ui.tsx";

const noServices = [
  "backup",
  "findings",
  ...codeServices().map((s) => s.account),
  "health",
  "screenshots",
];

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
  const services = usedServices(data);
  // What is no service of a project has a line only while it does not work.
  const others = noServices.filter((id) => errors[id]);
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
        {pages
          .filter((view: View<Page>) => !view.hidden?.(data))
          .map((view: View<Page>) => {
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
        {services.length + others.length > 0 && (
          <div className="label">{demoMode ? "Sample data" : "Sources"}</div>
        )}
        {services.map(({ id, name, paused, problem, projects }) => (
          <div key={id} title={problem}>
            <Status
              tone={unknown || paused ? "idle" : problem ? "failed" : "passed"}
            >
              <span>
                {name}
                {paused && " · Paused"}
                {problem && projects.length > 0 && (
                  <small>{projects.join(", ")}</small>
                )}
              </span>
            </Status>
          </div>
        ))}
        {others.map((id) => (
          <div key={id} title={errors[id]}>
            <Status tone={unknown ? "idle" : "failed"}>{sources[id]}</Status>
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
