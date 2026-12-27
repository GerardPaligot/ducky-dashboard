import {
  ChevronRight,
  CircleCheck,
  CircleDot,
  FolderGit2,
  Folders,
  ListChecks,
  Plus,
  TriangleAlert,
} from "lucide-react";
import {
  type LinkedProject,
  type Outage,
  type SourceProject,
} from "../../shared/schema/projects.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { isParentTask, sourceLink } from "../../shared/tasks.ts";
import { Empty, Section } from "../components/ui.tsx";
import { useDucky } from "../lib/ducky.ts";
import { sources } from "../lib/labels.ts";
import { type View } from "../lib/view.ts";
import { age, queue } from "../lib/work.ts";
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
        // The notice above says it for the tools of this project.
        .filter(([source]) => !(outage && source in orchestratorNames))
        .map(([source, reason]) => (
          <div key={source} className="warning">
            {sources[source as keyof typeof sources]} · {reason}
          </div>
        ))}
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
      <div className="line flex-wrap">
        <p className="muted">
          These are the projects that you added. Their agents run in Paseo and
          Orca.
        </p>
        {add()}
      </div>
      <Stranded />
      {data.sources.map((source) => (
        <Source key={source.id} source={source} />
      ))}
    </>
  );
}

// A project in Ducky, with the tasks that are linked to it.
function Source({ source }: { source: SourceProject }) {
  const { data, show } = useDucky();
  const { id, name, orchestrators, outage, repository } = source;
  const linked = data.projects?.filter((p) => p.sourceId === id) ?? [];
  const unavailable = data.unavailable?.filter((p) => p.sourceId === id) ?? [];
  const add = () => show({ kind: "addProject", folder: id });
  return (
    <section aria-label={name}>
      <h2 className="source">
        <FolderGit2 />
        <span>
          {name} <code>{repository}</code>
        </span>
        <button
          className="textbtn"
          onClick={() => show({ kind: "removeProject", source })}
        >
          Remove from Ducky
        </button>
      </h2>
      <div className="panel">
        {linked.map((project) => (
          <LinkedRow key={project.id} project={project} />
        ))}
        {unavailable.map((p) => (
          <div className="row source-note" key={p.id}>
            <TriangleAlert className="waiting" />
            <div>
              <b>{p.name}</b>
              <small className="waiting">{p.detail}</small>
            </div>
          </div>
        ))}
        {!linked.length && (
          <div className="row source-note">
            <ListChecks />
            <div>
              <b>{unavailable.length ? "No other tasks" : "No tasks yet"}</b>
              {outage && (
                <small className="waiting">{outage.reason} Trying again.</small>
              )}
            </div>
            <button className="secondary" onClick={add}>
              Choose tasks
            </button>
          </div>
        )}
        {!orchestrators.length && !outage && (
          <div className="row source-note">
            <TriangleAlert className="waiting" />
            <div>
              <b>No agent tool has this folder any more</b>
              <small>Nothing can start in this project.</small>
            </div>
            <button className="secondary" onClick={add}>
              Add it again
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

function LinkedRow({ project }: { project: LinkedProject }) {
  const { data, go } = useDucky();
  const agents = data.agents.filter(
    (a) => a.workspace?.id === project.workspaceId,
  );
  return (
    <button
      className="row project-list"
      onClick={() => go("Projects", project.id)}
    >
      {isParentTask(project.tasks) ? (
        <CircleCheck />
      ) : project.tasks.tracker === "github" ? (
        <CircleDot />
      ) : (
        <ListChecks />
      )}
      <div>
        <b>{project.name}</b>
        {(isParentTask(project.tasks) ||
          project.tasks.tracker === "github") && (
          <small className="block muted">{sourceLink(project).label}</small>
        )}
        {project.outage && (
          <small className="block waiting">
            {project.outage.reason} Trying again.
          </small>
        )}
      </div>
      <span>{project.workspaceName}</span>
      <code>
        {agents.length} {agents.length === 1 ? "agent" : "agents"}
      </code>
      <ChevronRight />
    </button>
  );
}

export const projects: View<"Projects"> = {
  name: "Projects",
  icon: Folders,
  count: (data) => data.sources?.length ?? 0,
  hasAddress: true,
  Content: Projects,
};
