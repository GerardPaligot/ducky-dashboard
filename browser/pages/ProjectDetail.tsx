import { ArrowUpRight, FolderGit2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toggleOutage } from "../demo/routes/projects.ts";
import { demoMode } from "../lib/connection.ts";
import { botsOf } from "../../shared/bots.ts";
import { ProjectBots } from "../components/ProjectBots.tsx";
import { ProjectCosts } from "../components/ProjectCosts.tsx";
import { ProjectResults } from "../components/ProjectResults.tsx";
import { Brought } from "../components/Brought.tsx";
import { Learning } from "../components/Learning.tsx";
import { LessonCard } from "../components/Lesson.tsx";
import { ProjectServices } from "../components/ProjectServices.tsx";
import { ProjectWorkflow } from "../components/ProjectWorkflow.tsx";
import { Roadmaps } from "../components/Roadmap.tsx";
import { useDucky } from "../lib/ducky.ts";
import { Agents } from "../components/Agents.tsx";
import { Empty, Section, Status } from "../components/ui.tsx";
import { useFilter } from "../components/useFilter.tsx";
import { attentionSpot, worktreeHash, type Open } from "../lib/navigation.ts";
import { crashProject } from "../lib/services.ts";
import { age, events, key, queue } from "../lib/work.ts";
import { readyWorktrees, useProjectWorktrees } from "../lib/worktrees.ts";
import { type LinkedProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { isParentTask, sourceLink } from "../../shared/tasks.ts";
import { Attention, Board } from "./Attention.tsx";
import { Issues } from "./Issues.tsx";
import { ProjectTasks } from "./ProjectTasks.tsx";
import { StackedPulls } from "./PullRequests.tsx";
import { WorktreeBoard } from "./Worktrees.tsx";

export function ProjectDetail({
  project,
  data,
  open,
}: {
  project: LinkedProject;
  data: Snapshot;
  open: Open;
}) {
  const ducky = useDucky();
  const { arrived, data: overview, projectTab, showTab, spot } = ducky;
  // The history has the tabs without an address, so Back finds them again.
  const [other, setOther] = useState<string>(history.state?.tab ?? "Overview");
  useEffect(() => {
    const back = () => setOther((old) => history.state?.tab ?? old);
    // Two of these tabs have the same address, so the hash may not change.
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  // An address that was just opened has no tab yet.
  useEffect(() => {
    if (!history.state?.tab) history.replaceState({ tab: other }, "");
  });
  const chosen = projectTab ?? other;
  const { app } = project.services.crashes ?? {};
  const crashes = app
    ? overview.issues.filter((i) => crashProject(i, { projects: [project] }))
    : undefined;
  const tab = chosen === "Crashes" && !crashes ? "Overview" : chosen;
  function setTab(name: string) {
    if (name === "Workflow" || name === "Worktrees") return showTab(name);
    showTab();
    setOther(name);
    history.replaceState({ tab: name }, "");
  }
  const filter = useFilter();
  const worktreeFilter = useFilter();
  const place = { ...ducky.worktreePlace, projectId: project.id };
  const placeKey = worktreeHash(place);
  useEffect(() => worktreeFilter.setQuery(""), [placeKey]);
  const checkouts = useProjectWorktrees(project, tab === "Worktrees");
  // The rest of the project can fill a phone. Without the list, the page is too short.
  const tabsRow = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (place.taskId || place.pull) tabsRow.current?.scrollIntoView();
  }, [placeKey, !checkouts.data]);
  const subtasks = isParentTask(project.tasks);
  const github = project.tasks.tracker === "github";
  const link = sourceLink(project);
  const tasks = data.tasks.filter((t) => !t.linkedOnly);
  const taskTab = subtasks ? "Subtasks" : "Tasks";
  const attention = queue(data, overview);
  const recent = events(data);
  const bots = botsOf(overview.bots, project.sourceId);
  // The cards of a plan and of the rules are only there.
  useEffect(() => {
    if (spot === attentionSpot) {
      filter.setQuery("");
      setTab("Attention");
      arrived();
    } else if (spot) setTab("Overview");
  }, [spot]);
  const tabs = [
    ["Overview", undefined],
    ["Attention", attention.length],
    [taskTab, tasks.length],
    ["Agents", data.agents.length],
    ["Bots", bots.length],
    ["Workflow", undefined],
    ["Pull requests", data.prs.length],
    ["Worktrees", checkouts.data && readyWorktrees(checkouts.data).length],
    ...(crashes ? ([["Crashes", crashes.length]] as const) : []),
    ["Activity", recent.length],
  ] as const;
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
            <div className="project-tabs" ref={tabsRow}>
              {tabs.map(([name, count]) => (
                <button
                  key={name}
                  onClick={() => setTab(name)}
                  aria-pressed={tab === name}
                >
                  {name}
                  {count !== undefined && <code>{count}</code>}
                </button>
              ))}
              {tab === "Attention" && filter.input}
              {tab === "Worktrees" && worktreeFilter.input}
            </div>
            {tab === "Overview" && (
              <>
                <Roadmaps project={project} />
                <LessonCard project={project} />
                <Section
                  title="Needs attention"
                  count={attention.length}
                  go={() => {
                    filter.setQuery("");
                    setTab("Attention");
                  }}
                >
                  <Attention data={data} items={attention} open={open} />
                </Section>
                <ProjectCosts projectId={project.id} />
                <ProjectResults projectId={project.id} />
              </>
            )}
            {tab === "Attention" && (
              <Board
                data={data}
                attention={attention}
                matches={filter.matches}
                open={open}
              />
            )}
            {(tab === taskTab || tab === "Overview") && (
              <section>
                <h2>
                  {subtasks ? "Subtasks" : "Tasks and subtasks"}
                  <code>{tasks.length}</code>
                </h2>
                <p className="muted">
                  {github
                    ? "The 200 latest open and 50 latest closed · Everyone who can see the repository can read them"
                    : "Section headings and Meta work hidden · Links among the 50 latest open repository PRs"}
                </p>
                <ProjectTasks
                  data={{ ...data, tasks }}
                  project={project}
                  open={open}
                />
              </section>
            )}
            {tab === "Agents" && (
              <div className="panel">
                <Agents
                  data={data}
                  list={[
                    ...data.agents.filter((a) => a.chat),
                    ...data.agents.filter((a) => !a.chat),
                  ]}
                  open={open}
                />
              </div>
            )}
            {tab === "Bots" && <ProjectBots project={project} />}
            {tab === "Workflow" && (
              <>
                <ProjectWorkflow
                  project={project}
                  showBots={() => setTab("Bots")}
                />
                <Brought project={project} hasBots={bots.length > 0} />
                <Learning project={project} />
              </>
            )}
            {tab === "Pull requests" && (
              <>
                <p className="muted">
                  {github
                    ? "The 50 latest open PRs of the repository"
                    : "Linked PRs among the 50 latest open repository PRs"}
                </p>
                <div className="panel">
                  <StackedPulls data={data} list={data.prs} open={open} />
                </div>
              </>
            )}
            {tab === "Worktrees" && (
              <WorktreeBoard
                key={placeKey}
                check={checkouts}
                matches={worktreeFilter.matches}
                project={project}
                {...ducky.worktreePlace}
              />
            )}
            {tab === "Crashes" && crashes && (
              <Issues list={crashes} project={project} />
            )}
            {tab === "Activity" && (
              <div className="panel">
                {recent.map(({ entry, label, at, tone }) => (
                  <button
                    key={key(entry)}
                    className="row"
                    onClick={() => open(entry)}
                  >
                    <Status tone={tone}>{label}</Status>
                    <b>{entry.value.title}</b>
                    <code>{age(at)}</code>
                  </button>
                ))}
                {!recent.length && <Empty>No recent activity.</Empty>}
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
