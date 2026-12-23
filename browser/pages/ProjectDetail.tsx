import { ArrowUpRight, FolderGit2 } from "lucide-react";
import { useState } from "react";
import { demoMode } from "../lib/connection.ts";
import { Agents } from "../components/Agents.tsx";
import { Empty, Section, Status } from "../components/ui.tsx";
import { useFilter } from "../components/useFilter.tsx";
import { type Open } from "../lib/navigation.ts";
import { age, events, key, queue } from "../lib/work.ts";
import { type DuckyProject, type Snapshot } from "../../shared/schema.ts";
import { Attention, Board } from "./Attention.tsx";
import { ProjectTasks } from "./ProjectTasks.tsx";
import { Pulls } from "./PullRequests.tsx";

export function ProjectDetail({
  project,
  data,
  open,
}: {
  project: DuckyProject;
  data: Snapshot;
  open: Open;
}) {
  const [tab, setTab] = useState("Overview");
  const filter = useFilter();
  const subtasks = project.asanaKind === "task";
  const tasks = data.tasks.filter((t) => !t.linkedOnly);
  const taskTab = subtasks ? "Subtasks" : "Tasks";
  const attention = queue(data);
  const recent = events(data);
  const tabs = [
    ["Overview", undefined],
    ["Attention", attention.length],
    [taskTab, tasks.length],
    ["Agents", data.agents.length],
    ["Pull requests", data.prs.length],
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
          <span>{project.repository}</span>
        ) : (
          <>
            <a
              target="_blank"
              rel="noreferrer"
              href={
                subtasks
                  ? "https://app.asana.com/0/0/" + project.asanaProjectId
                  : "https://app.asana.com/0/" +
                    project.asanaProjectId +
                    "/list"
              }
            >
              {subtasks ? "Asana parent task" : "Asana project"}{" "}
              <ArrowUpRight />
            </a>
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
      <div className="project-tabs">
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
      </div>
      {tab === "Overview" && (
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
      )}
      {tab === "Attention" && (
        <Board
          data={data}
          attention={attention}
          matches={filter.matches}
          open={open}
          showTasks
        />
      )}
      {(tab === taskTab || tab === "Overview") && (
        <section>
          <h2>
            {subtasks ? "Subtasks" : "Tasks and subtasks"}
            <code>{tasks.length}</code>
          </h2>
          <p className="muted">
            Section headings and Meta work hidden · Links among the 50 latest
            open repository PRs
          </p>
          <ProjectTasks
            data={{ ...data, tasks }}
            subtasks={subtasks}
            open={open}
          />
        </section>
      )}
      {tab === "Agents" && (
        <div className="panel">
          <Agents data={data} list={data.agents} open={open} />
        </div>
      )}
      {tab === "Pull requests" && (
        <>
          <p className="muted">
            Linked PRs among the 50 latest open repository PRs
          </p>
          <div className="panel">
            <Pulls list={data.prs} open={open} />
          </div>
        </>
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
    </>
  );
}
