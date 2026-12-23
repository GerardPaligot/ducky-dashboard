import {
  ChevronRight,
  CircleCheck,
  FolderGit2,
  ListChecks,
  Settings2,
} from "lucide-react";
import { NewProject } from "../panels/NewProject.tsx";
import { type ConfigProps } from "./Settings.tsx";

export function Projects(
  props: ConfigProps & { settings: () => void; open: (id: string) => void },
) {
  const { data, settings, open } = props;
  const enabled = data.sources?.filter((p) => p.enabled) ?? [];
  const options = enabled.filter((p) => p.repository);
  return (
    <>
      <div className="line flex-wrap mb-4">
        <button className="secondary" onClick={settings}>
          <Settings2 />
          {enabled.length} {enabled.length === 1 ? "project" : "projects"}{" "}
          enabled
        </button>
        {!!options.length && <NewProject {...props} options={options} />}
      </div>
      {!options.length ? (
        <div className="empty panel">
          {enabled.length
            ? "Choose a project with a GitHub origin."
            : "Enable a project in Settings to get started."}
        </div>
      ) : !data.projects?.length ? (
        <div className="empty panel">
          Choose New project to link an Asana project or parent task to a new or
          existing workspace.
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
                        onClick={() => open(project.id)}
                      >
                        {project.asanaKind === "task" ? (
                          <CircleCheck />
                        ) : (
                          <ListChecks />
                        )}
                        <div>
                          <b>{project.name}</b>
                          {project.asanaKind === "task" && (
                            <small className="block muted">
                              Asana parent task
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
