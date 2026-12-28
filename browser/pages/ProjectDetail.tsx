import { ArrowUpRight, FolderGit2 } from "lucide-react";
import { toggleOutage } from "../demo/routes/projects.ts";
import { demoMode } from "../lib/connection.ts";
import { botsOf } from "../../shared/bots.ts";
import { ProjectBots } from "../components/ProjectBots.tsx";
import { ProjectCosts } from "../components/ProjectCosts.tsx";
import { ProjectResults } from "../components/ProjectResults.tsx";
import { Brought } from "../components/Brought.tsx";
import { Learning } from "../components/Learning.tsx";
import { ProjectServices } from "../components/ProjectServices.tsx";
import { ProjectTabs } from "../components/ProjectTabs.tsx";
import { ProjectWorkflow } from "../components/ProjectWorkflow.tsx";
import { Roadmaps } from "../components/Roadmap.tsx";
import { useDucky } from "../lib/ducky.ts";
import { AgentRow, Agents } from "../components/Agents.tsx";
import { FinishedAgents } from "../components/Progress.tsx";
import { Empty } from "../components/ui.tsx";
import { useFilter } from "../components/useFilter.tsx";
import { type Open, type ProjectTab } from "../lib/navigation.ts";
import { crashProject } from "../lib/services.ts";
import { byProgress, queue } from "../lib/work.ts";
import { type LinkedProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { isParentTask, sourceLink } from "../../shared/tasks.ts";
import { Board } from "./Attention.tsx";
import { Issues } from "./Issues.tsx";
import { ProjectCode } from "./ProjectCode.tsx";
import { ProjectOverview } from "./ProjectOverview.tsx";
import { ProjectTasks } from "./ProjectTasks.tsx";

export function ProjectDetail({
  project,
  data,
  open,
}: {
  project: LinkedProject;
  data: Snapshot;
  open: Open;
}) {
  const { data: overview, showTab, tab: asked } = useDucky();
  const { app } = project.services.crashes ?? {};
  const crashes = app
    ? overview.issues.filter((i) => crashProject(i, { projects: [project] }))
    : undefined;
  // An old link can name a tab that the project does not have any more.
  const tab = asked === "crashes" && !crashes ? "overview" : asked;
  const github = project.tasks.tracker === "github";
  const link = sourceLink(project);
  const tasks = data.tasks.filter((t) => !t.linkedOnly);
  const bots = botsOf(overview.bots, project.sourceId);
  const tabs: { id: ProjectTab; name: string; count?: number }[] = [
    { id: "overview", name: "Overview" },
    {
      id: "tasks",
      name: isParentTask(project.tasks) ? "Subtasks" : "Tasks",
      count: tasks.length,
    },
    { id: "team", name: "Team" },
    { id: "workflow", name: "Workflow" },
    { id: "results", name: "Results" },
    { id: "code", name: "Code" },
    ...(crashes
      ? [{ id: "crashes" as const, name: "Crashes", count: crashes.length }]
      : []),
  ];
  return (
    <>
      <div className="project-meta">
        <span>
          <FolderGit2 />
          <span>{project.workspaceName}</span>
        </span>
        {demoMode ? (
          <>
            <span>{project.repository}</span>
            <button className="textbtn" onClick={toggleOutage}>
              {project.outage
                ? "Simulate: Paseo answers again"
                : "Simulate: Paseo does not answer"}
            </button>
          </>
        ) : (
          <>
            <a target="_blank" rel="noreferrer" href={link.url}>
              {link.label} <ArrowUpRight />
            </a>
            {github && (
              <a target="_blank" rel="noreferrer" href={link.url + "/new"}>
                New issue <ArrowUpRight />
              </a>
            )}
            <a
              target="_blank"
              rel="noreferrer"
              href={"https://github.com/" + project.repository}
            >
              {project.repository}
              <ArrowUpRight />
            </a>
          </>
        )}
      </div>
      <div className="project-page">
        <div className="project-columns">
          <ProjectServices project={project} />
          <div className="min-w-0">
            <ProjectTabs tabs={tabs} chosen={tab} />
            {tab === "overview" && (
              <ProjectOverview project={project} data={data} />
            )}
            {tab === "tasks" && (
              <>
                <Roadmaps project={project} />
                <ProjectTasks
                  data={{ ...data, tasks }}
                  project={project}
                  open={open}
                />
              </>
            )}
            {tab === "team" && (
              <>
                <ProjectBots project={project} />
                <ProjectAgents data={data} open={open} />
              </>
            )}
            {tab === "workflow" && (
              <>
                <ProjectWorkflow
                  project={project}
                  showBots={() => showTab("team")}
                />
                <Learning project={project} />
              </>
            )}
            {tab === "results" && (
              <>
                <ProjectCosts projectId={project.id} />
                <ProjectResults projectId={project.id} />
                <Brought project={project} hasBots={bots.length > 0} />
              </>
            )}
            {tab === "code" && <ProjectCode project={project} data={data} />}
            {tab === "crashes" && crashes && (
              <Issues list={crashes} project={project} />
            )}
            {tab === "board" && <ProjectBoard data={data} open={open} />}
          </div>
        </div>
      </div>
    </>
  );
}

type Shown = { data: Snapshot; open: Open };

// The agents of a project, with those that need the owner or work first.
function ProjectAgents({ data, open }: Shown) {
  const { left, finished } = byProgress([
    ...data.agents.filter((a) => a.chat),
    ...data.agents.filter((a) => !a.chat),
  ]);
  return (
    <section aria-label="Agents">
      <h2>
        Agents
        <code>{data.agents.length}</code>
      </h2>
      <div className="panel">
        {left.length || !finished.length ? (
          <Agents data={data} list={left} open={open} />
        ) : (
          <Empty>Every agent is finished.</Empty>
        )}
        <FinishedAgents
          agents={finished}
          row={(a) => <AgentRow key={a.id} agent={a} data={data} open={open} />}
        />
      </div>
    </section>
  );
}

function ProjectBoard({ data, open }: Shown) {
  const { data: overview } = useDucky();
  const filter = useFilter();
  return (
    <>
      <div className="board-filter">{filter.input}</div>
      <Board
        data={data}
        attention={queue(data, overview)}
        matches={filter.matches}
        open={open}
      />
    </>
  );
}
