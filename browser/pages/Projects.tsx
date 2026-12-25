import {
  ChevronRight,
  CircleCheck,
  CircleDot,
  FolderGit2,
  Folders,
  ListChecks,
  FolderCog,
} from "lucide-react";
import {
  unavailableReasons,
  type Outage,
} from "../../shared/schema/projects.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { isParentTask, shortName, sourceLink } from "../../shared/tasks.ts";
import { NewProject } from "../components/NewProject.tsx";
import { Empty } from "../components/ui.tsx";
import { useDucky } from "../lib/ducky.ts";
import { sources } from "../lib/labels.ts";
import { type View } from "../lib/view.ts";
import { age } from "../lib/work.ts";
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

function OutageNotice({ outage: { reason, readAt } }: { outage: Outage }) {
  const past = age(readAt);
  return (
    <div className="warning" role="status">
      {reason} Trying again.{" "}
      {readAt
        ? `Showing what was known ${past === "now" ? "less than a minute" : past} ago.`
        : "There is no answer since Ducky started, so agents and links can be missing."}
    </div>
  );
}

// Only for an answer that is certain. An outage keeps the project on screen.
function Unavailable({ id }: { id: string }) {
  const { data, go } = useDucky();
  const known = data.unavailable?.find((p) => p.id === id);
  return (
    <Empty>
      <p>
        Project unavailable.{" "}
        {known
          ? unavailableReasons[known.reason]
          : "Its link was removed, or the address of this page is wrong."}
      </p>
      {known?.reason === "disabled" && (
        <button className="secondary" onClick={() => go("Local projects")}>
          Open Local projects
        </button>
      )}
    </Empty>
  );
}

function List() {
  const { data, go } = useDucky();
  const enabled = data.sources?.filter((p) => p.enabled) ?? [];
  const options = enabled.filter((p) => p.repository);
  const linked = data.projects ?? [];
  // A tool that did not answer since Ducky started does not list its checkouts.
  const missing = [
    ...new Set(
      linked
        .filter((project) => !enabled.some((p) => p.id === project.sourceId))
        .map((project) => project.sourceId),
    ),
  ].map((id) => {
    const { repository } = linked.find((p) => p.sourceId === id)!;
    return { id, repository, name: shortName(repository) };
  });
  const groups = [...enabled, ...missing];
  return (
    <>
      <div className="line flex-wrap mb-4">
        <button className="secondary" onClick={() => go("Local projects")}>
          <FolderCog />
          {enabled.length} {enabled.length === 1 ? "project" : "projects"}{" "}
          enabled
        </button>
        {!!options.length && <NewProject options={options} />}
      </div>
      {!options.length && !linked.length ? (
        <div className="empty panel">
          {enabled.length
            ? "Choose a project with a GitHub origin."
            : "Enable a project in Local projects to get started."}
        </div>
      ) : !linked.length ? (
        <div className="empty panel">
          Choose New project to link tasks from Asana or GitHub Issues to a new
          or existing workspace.
        </div>
      ) : (
        groups.map((p) => {
          const projects = linked.filter(
            (project) => project.sourceId === p.id,
          );
          return (
            projects.length > 0 && (
              <section key={p.id}>
                <h2>
                  <FolderGit2 />
                  {p.name} <code>{p.repository}</code>
                </h2>
                <div className="panel">
                  {projects.map((project) => {
                    const agents = data.agents.filter(
                      (a) => a.workspace?.id === project.workspaceId,
                    );
                    return (
                      <button
                        className="row project-list"
                        key={project.id}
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
                            <small className="block muted">
                              {sourceLink(project).label}
                            </small>
                          )}
                          {project.outage && (
                            <small className="block waiting">
                              {project.outage.reason} Trying again.
                            </small>
                          )}
                        </div>
                        <span>{project.workspaceName}</span>
                        <code>
                          {agents.length}{" "}
                          {agents.length === 1 ? "agent" : "agents"}
                        </code>
                        <ChevronRight />
                      </button>
                    );
                  })}
                </div>
              </section>
            )
          );
        })
      )}
    </>
  );
}

export const projects: View<"Projects"> = {
  name: "Projects",
  icon: Folders,
  count: (data) => data.projects?.length ?? 0,
  hasAddress: true,
  noRun: true,
  Content: Projects,
};
