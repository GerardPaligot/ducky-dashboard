import { Dialog } from "@base-ui/react/dialog";
import {
  Ellipsis,
  Folders,
  Laptop,
  ListChecks,
  Plus,
  TriangleAlert,
} from "lucide-react";
import { useRef, useState } from "react";
import { type Outage } from "../../shared/schema/projects.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { hasList } from "../../shared/tasks.ts";
import { tasksIn } from "../../services/index.ts";
import { BranchHealth } from "../components/BranchHealth.tsx";
import { ClickNote, ClickState } from "../components/ClickNotes.tsx";
import { ProjectIcon } from "../components/ProjectIcon.tsx";
import { StarButton } from "../components/StarButton.tsx";
import { TrackerLogo } from "../components/TrackerLogo.tsx";
import { ActButton, Empty, Reason, Section } from "../components/ui.tsx";
import { onProject, useOff } from "../lib/clicking.ts";
import { useDucky } from "../lib/ducky.ts";
import { sources } from "../../shared/state/labels.ts";
import {
  fullName,
  projectCards,
  type ProjectCard,
} from "../../shared/state/projects.ts";
import { noticeOf } from "../lib/services.ts";
import { type View } from "../lib/view.ts";
import { age, queue } from "../../shared/state/work.ts";
import { Attention } from "./Attention.tsx";
import { ProjectDetail } from "./ProjectDetail.tsx";

function Projects() {
  const { detail, open, project, projectId, shown } = useDucky();
  if (!projectId) return <List />;
  if (!project) return <Unavailable id={projectId} />;
  if (detail.isPending) return <Empty>Reading project sources…</Empty>;
  if (detail.isError)
    return (
      <div role="alert" className="warning">
        Cannot load this project.{" "}
        <button onClick={() => detail.refetch()}>Retry</button>
      </div>
    );
  // The page can be older than the overview for a moment.
  const outage = project.outage ?? shown.projects?.[0]?.outage;
  return (
    <>
      {outage && <OutageNotice outage={outage} />}
      {Object.entries(shown.errors)
        // The notice above says it for the tools of this project, and its services say
        // the rest next to the tabs.
        .filter(
          ([source, reason]) =>
            !(outage && source in orchestratorNames) &&
            !project.uses?.some(
              (s) => noticeOf[s.id] === source && s.problem === reason,
            ),
        )
        .map(([source, reason]) => (
          <div key={source} className="warning">
            {sources[source]} · {reason}
          </div>
        ))}
      <BranchHealth project={project} />
      <ProjectDetail
        project={project}
        data={shown}
        open={open}
        key={project.id}
      />
    </>
  );
}

function OutageNotice({
  outage: { reason, readAt, since },
}: {
  outage: Outage;
}) {
  const past = age(readAt);
  return (
    <div className="warning" role="status">
      {reason} Trying again.{" "}
      {since
        ? "This can be wrong for a moment. Nothing starts here until then, and agents can be missing."
        : readAt
          ? `Showing what was known ${past === "now" ? "less than a minute" : past} ago.`
          : "There is no answer since Ducky started, so agents and links can be missing."}
    </div>
  );
}

// Only for an answer that is certain. An outage, or an answer that can still be wrong,
// keeps the project on screen.
function Unavailable({ id }: { id: string }) {
  const { data, show } = useDucky();
  const known = data.unavailable?.find((p) => p.id === id);
  return (
    <Empty>
      <p>
        Project unavailable.{" "}
        {known
          ? known.detail
          : "Its link was removed, or the address of this page is wrong."}
      </p>
      {known?.reason === "removed" && (
        <button
          className="secondary mx-auto mt-3"
          onClick={() => show({ kind: "addProject", folder: known.sourceId })}
        >
          Add project
        </button>
      )}
    </Empty>
  );
}

// The workflows that need the owner, and whose project has no page.
function Stranded() {
  const { data, open } = useDucky();
  const items = queue(data).filter(
    ({ entry }) =>
      entry.kind === "Workflow" &&
      !data.projects?.some((p) => p.id === entry.value.projectId),
  );
  if (!items.length) return null;
  return (
    <Section title="Workflows without a project" count={items.length}>
      <Attention data={data} items={items} open={open} />
    </Section>
  );
}

function List() {
  const { data, show } = useDucky();
  const add = (more = "") => (
    <button
      className={"primary " + more}
      onClick={() => show({ kind: "addProject" })}
    >
      <Plus />
      Add project
    </button>
  );
  if (!data.sources?.length)
    return (
      <>
        <div className="empty panel">
          <p>
            There is no project in Ducky. Choose the folder of the first one.
          </p>
          {add("mx-auto mt-3")}
        </div>
        <Stranded />
      </>
    );
  return (
    <>
      <div className="flex justify-end">{add()}</div>
      <Stranded />
      <ul className="project-cards">
        {projectCards(data).map((card) => (
          <Card key={card.id} card={card} />
        ))}
      </ul>
    </>
  );
}

function Card({ card }: { card: ProjectCard }) {
  const { data, go, show } = useDucky();
  const { detail, hasPage, id, name, problem, repair } = card;
  const { repository, source, tracker } = card;
  const place = useRef<HTMLLIElement>(null);
  const [choosing, setChoosing] = useState(false);
  const choose = () => show({ kind: "addProject", folder: source.id });
  const actions = "Actions for " + fullName(card);
  const on = onProject(source.id);
  const off = useOff(on);
  return (
    <li
      className={hasPage ? "project-card" : "project-card unlinked"}
      ref={place}
    >
      <button onClick={() => (hasPage ? go("Projects", id) : choose())}>
        <ProjectIcon id={id} name={name} />
        <b title={name}>{name}</b>
        {repository && <small>{repository}</small>}
        <ClickState on={on}>
          {problem ? (
            <small className="waiting">
              <TriangleAlert />
              <span>{problem}</span>
            </small>
          ) : tracker && !hasList({ tasks: { tracker } }) ? (
            <small>
              <Laptop />
              This Mac
            </small>
          ) : tracker ? (
            <small>
              <TrackerLogo tracker={tracker} />
              {tasksIn({ tracker }).name}
            </small>
          ) : (
            <small className="choose">
              <ListChecks />
              Choose tasks
            </small>
          )}
        </ClickState>
      </button>
      {hasPage && <StarButton card={card} />}
      {/* A dialog, because the menu of Base UI would add 75 kB to the page. */}
      <Dialog.Root open={choosing} onOpenChange={setChoosing} modal={false}>
        <Dialog.Trigger className="more" aria-label={actions}>
          <Ellipsis />
        </Dialog.Trigger>
        <Dialog.Portal container={place}>
          <Dialog.Popup className="menu" aria-label={actions}>
            {detail && <p className="waiting">{detail}</p>}
            {repair && (
              <button
                onClick={() => {
                  setChoosing(false);
                  choose();
                }}
              >
                {repair}
              </button>
            )}
            {data.projects?.some((p) => p.id === id) && (
              <button
                onClick={() => {
                  setChoosing(false);
                  show({ kind: "services", projectId: id });
                }}
              >
                Services
              </button>
            )}
            <ActButton
              off={off}
              onClick={() => {
                setChoosing(false);
                show({ kind: "removeProject", source });
              }}
            >
              Remove from Ducky
            </ActButton>
            <Reason>{off}</Reason>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
      <ClickNote on={on} small />
    </li>
  );
}

export const projects: View<"Projects"> = {
  name: "Projects",
  icon: Folders,
  count: (data) => projectCards(data).length,
  hasAddress: true,
  Content: Projects,
};
