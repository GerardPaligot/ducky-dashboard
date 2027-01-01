import { startsIn } from "../components/ClickNotes.tsx";
import { agentsOff, hasAgents } from "../../shared/services.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { codeOf, firstTool, tasksIn } from "../../services/index.ts";
import { ArrowUpRight, FolderGit2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toggleOutage } from "../demo/routes/projects.ts";
import { demoMode } from "../lib/connection.ts";
import { botsOf } from "../../shared/bots.ts";
import { ProjectBots } from "../components/ProjectBots.tsx";
import { ProjectResults } from "../components/ProjectResults.tsx";
import { ProjectServices } from "../components/ProjectServices.tsx";
import { ProjectTabs } from "../components/ProjectTabs.tsx";
import { ProjectWorkflow } from "../components/ProjectWorkflow.tsx";
import { Roadmaps } from "../components/Roadmap.tsx";
import { isPart } from "../../shared/state/splits.ts";
import { useDucky } from "../lib/ducky.ts";
import { AgentRow, Agents } from "../components/Agents.tsx";
import { FinishedAgents } from "../components/Progress.tsx";
import { Empty, Reason } from "../components/ui.tsx";
import { useFilter } from "../components/useFilter.tsx";
import { type ProjectTab } from "../../shared/page-address.ts";
import { type Open } from "../lib/navigation.ts";
import { byProgress, splitQueue } from "../../shared/state/work.ts";
import { type LinkedProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import {
  isParentTask,
  sourceLink,
  hasCode,
  hasList,
} from "../../shared/tasks.ts";
import { Board } from "./Attention.tsx";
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
  // The workflow asked for the last answers of the final check, until another tab opens.
  const [toAnswers, setToAnswers] = useState(false);
  const listed = hasList(project);
  const coded = hasCode(project);
  // An old link can name a tab that the project does not have any more.
  const tab = asked === "tasks" && !listed ? "overview" : asked;
  useEffect(() => {
    if (tab !== "results") setToAnswers(false);
  }, [tab]);
  const link = sourceLink(project);
  // A sub task that only Ducky has is on the screen of its whole task.
  const tasks = data.tasks.filter((t) => !t.linkedOnly && !isPart(t));
  const bots = botsOf(overview.bots, project.sourceId);
  const tabs: { id: ProjectTab; name: string; count?: number }[] = [
    { id: "overview", name: "Overview" },
    ...(listed
      ? [
          {
            id: "tasks" as const,
            name: isParentTask(project.tasks) ? "Subtasks" : "Tasks",
            count: tasks.length,
          },
        ]
      : []),
    { id: "team", name: "Team" },
    { id: "workflow", name: "Workflow" },
    { id: "results", name: "Results" },
    { id: "code", name: "Code" },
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
            {coded && <span>{project.repository}</span>}
            <button className="textbtn" onClick={toggleOutage}>
              {project.outage
                ? `Simulate: ${orchestratorNames[firstTool()]} answers again`
                : `Simulate: ${orchestratorNames[firstTool()]} does not answer`}
            </button>
          </>
        ) : (
          <>
            {listed &&
              (link.url ? (
                <a target="_blank" rel="noreferrer" href={link.url}>
                  {link.label} <ArrowUpRight />
                </a>
              ) : (
                <span>{link.label}</span>
              ))}
            {link.create && (
              <a target="_blank" rel="noreferrer" href={link.create}>
                New {tasksIn(project.tasks).words.noun} <ArrowUpRight />
              </a>
            )}
            {coded && (
              <a
                target="_blank"
                rel="noreferrer"
                href={codeOf(project.repository).url(project.repository)}
              >
                {project.repository}
                <ArrowUpRight />
              </a>
            )}
          </>
        )}
      </div>
      <div className="project-page">
        <div className="project-columns">
          <ProjectServices project={project} />
          <div className="min-w-0">
            <ProjectTabs tabs={tabs} chosen={tab} />
            {!hasAgents(project) && (
              <div className="warning" role="note">
                <Reason projectId={project.id}>{agentsOff}</Reason>
              </div>
            )}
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
              <ProjectWorkflow
                project={project}
                showBots={() => showTab("team")}
                seeAnswers={() => {
                  setToAnswers(true);
                  showTab("results");
                }}
              />
            )}
            {tab === "results" && (
              <ProjectResults
                project={project}
                hasBots={bots.length > 0}
                toAnswers={toAnswers}
              />
            )}
            {tab === "code" && <ProjectCode project={project} data={data} />}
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
    ...data.agents.filter((a) => a.chat && !a.talk),
    ...data.agents.filter((a) => !a.chat || a.talk),
  ]);
  const { projectId } = useDucky();
  const starts = startsIn(data, { projectId });
  return (
    <section aria-label="Agents">
      <h2>
        Agents
        <code>{data.agents.length}</code>
      </h2>
      <div className="panel">
        {left.length || starts.length || !finished.length ? (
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
  const { clicked, needs } = splitQueue(data, overview);
  return (
    <>
      <div className="board-filter">{filter.input}</div>
      <Board
        data={data}
        attention={needs}
        clicked={clicked}
        matches={filter.matches}
        open={open}
      />
    </>
  );
}
