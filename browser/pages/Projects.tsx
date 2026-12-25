import {
  ChevronRight,
  CircleCheck,
  CircleDot,
  FolderGit2,
  Folders,
  ListChecks,
  Settings2,
} from "lucide-react";
import { isParentTask, sourceLink } from "../../shared/tasks.ts";
import { NewProject } from "../components/NewProject.tsx";
import { Empty } from "../components/ui.tsx";
import { useDucky } from "../lib/ducky.ts";
import { sources } from "../lib/labels.ts";
import { type View } from "../lib/view.ts";
import { ProjectDetail } from "./ProjectDetail.tsx";

function Projects() {
  const { detail, open, project, projectId, shown } = useDucky();
  if (!projectId) return <List />;
  if (!project)
    return (
      <Empty>Project unavailable. Check your selection in Settings.</Empty>
    );
  if (detail.isPending) return <Empty>Reading project sources…</Empty>;
  if (detail.isError)
    return (
      <div role="alert" className="warning">
        Cannot load this project.{" "}
        <button onClick={() => detail.refetch()}>Retry</button>
      </div>
    );
  return (
    <>
      {Object.entries(shown.errors).map(([source, reason]) => (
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

function List() {
  const { data, go } = useDucky();
  const enabled = data.sources?.filter((p) => p.enabled) ?? [];
  const options = enabled.filter((p) => p.repository);
  return (
    <>
      <div className="line flex-wrap mb-4">
        <button className="secondary" onClick={() => go("Settings")}>
          <Settings2 />
          {enabled.length} {enabled.length === 1 ? "project" : "projects"}{" "}
          enabled
        </button>
        {!!options.length && <NewProject options={options} />}
      </div>
      {!options.length ? (
        <div className="empty panel">
          {enabled.length
            ? "Choose a project with a GitHub origin."
            : "Enable a project in Settings to get started."}
        </div>
      ) : !data.projects?.length ? (
        <div className="empty panel">
          Choose New project to link tasks from Asana or GitHub Issues to a new
          or existing workspace.
        </div>
      ) : (
        enabled.map((p) => {
          const linked = data.projects?.filter(
            (project) => project.sourceId === p.id,
          );
          return (
            !!linked?.length && (
              <section key={p.id}>
                <h2>
                  <FolderGit2 />
                  {p.name} <code>{p.repository}</code>
                </h2>
                <div className="panel">
                  {linked.map((project) => {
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
