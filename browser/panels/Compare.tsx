import { Dialog } from "@base-ui/react/dialog";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { AgentBot } from "../components/BotTag.tsx";
import { FileCounts, Patch, readChanges } from "../components/Changes.tsx";
import { Progress } from "../components/Progress.tsx";
import { Checks, Kept, Reason } from "../components/ui.tsx";
import { useDucky } from "../lib/ducky.ts";
import { useKeep } from "../lib/kept.ts";
import { type Popup } from "../lib/popup.ts";
import { notComparable, pullOf, taskAgents, toolProblem } from "../lib/work.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type AgentChanges } from "../../shared/schema/changes.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import {
  orchestratorNames,
  provider,
  providerNames,
} from "../../shared/schema/tools.ts";

const working = (agent: Agent) =>
  agent.status === "running" || agent.status === "waiting";

const providerName = (agent: Agent) => {
  const known = provider.safeParse(agent.provider.split("/")[0].toLowerCase());
  return known.success ? providerNames[known.data] : agent.provider;
};

// The two agents of the latest comparison, or the first two that can be compared.
function firstPair(taskId: string, agents: Agent[], live: Snapshot) {
  const launches = (live.assignments ?? [])
    .filter((a) => a.taskId === taskId && a.comparison)
    // Newest first in the snapshot, so launches of the same time keep their order.
    .reverse()
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const { comparison } of launches.toReversed()) {
    const pair = launches
      .filter((a) => a.comparison!.id === comparison!.id)
      .flatMap((a) => agents.filter((agent) => agent.id === a.agentId));
    if (pair.length > 1) return pair;
  }
  return agents;
}

type Side = ReturnType<typeof useSide>;

function useSide(
  name: string,
  agent: Agent | undefined,
  // Why its changes cannot be compared.
  problem: string | undefined,
  refreshed: number,
) {
  // New edits can come with a message or a status, and at any time while the
  // agent works.
  const version = agent
    ? [agent.id, agent.updatedAt, working(agent) && refreshed].join(" ")
    : "";
  const readAt = useRef("");
  const changes = useQuery({
    enabled: !!agent && !problem,
    queryKey: ["comparison", agent?.id],
    gcTime: 0,
    retry: false,
    // An error is a result too, so it stays on screen during the next read.
    queryFn: async (): Promise<{ list?: AgentChanges; error?: string }> => {
      readAt.current = version;
      try {
        return { list: await readChanges(agent!) };
      } catch (error) {
        return {
          error:
            error instanceof Error ? error.message : "Cannot read the changes.",
        };
      }
    },
  });
  const { isFetching, refetch } = changes;
  // Waits for the read that runs, so slow reads never cancel each other.
  useEffect(() => {
    if (agent && !problem && !isFetching && readAt.current !== version)
      refetch();
  }, [version, isFetching, problem]);
  const { list, error } = (!problem && changes.data) || {};
  return {
    name,
    agent,
    problem,
    list,
    error,
    isFetching,
    refetch,
    readVersion: changes.dataUpdatedAt,
    label: agent ? `${name} · ${providerName(agent)}` : name,
  };
}

type Props = { project: DuckyProject; task: Task };

function Compare({ project, task }: Props) {
  // The overview has the latest status and every agent.
  const { data: live, readAt: refreshed, shown: data } = useDucky();
  const keep = useKeep(task.id);
  const agents = taskAgents(task.id, data, live);
  const reason = (agent: Agent) => notComparable(agent, live.agents, project);
  const [picked, setPicked] = useState(() => {
    const [a, b] = firstPair(
      task.id,
      agents.filter((agent) => !reason(agent)),
      live,
    );
    return [a?.id, b?.id] as (string | undefined)[];
  });
  const [opened, setOpened] = useState(new Set<string>());
  const find = (id?: string) => agents.find((agent) => agent.id === id);
  const problemOf = (id?: string) => {
    const agent = find(id);
    if (agent) return reason(agent);
    return id ? "This agent is no longer available." : "Choose an agent.";
  };
  const [idA, idB] = picked;
  const a = useSide("A", find(idA), problemOf(idA), refreshed);
  const b = useSide("B", find(idB), problemOf(idB), refreshed);
  const sides = [a, b];
  const kept = live.kept?.[task.id];

  const has = (side: Side, path: string) =>
    !!side.list?.files.some((file) => file.path === path);
  const only = (side: Side, other: Side) =>
    (side.list?.files ?? [])
      .map((file) => file.path)
      .filter((path) => !has(other, path));
  const both = !!a.list && !!b.list;
  const groups = [
    ...(both
      ? [
          {
            title: "Changed by both",
            paths: a.list!.files.map((f) => f.path).filter((p) => has(b, p)),
          },
        ]
      : []),
    ...sides
      .filter((side) => side.list)
      .map((side) => ({
        title: (both ? "Only " : "Changed by ") + side.name,
        paths: only(side, side === a ? b : a),
      })),
  ];

  function pull(agent: Agent) {
    return (
      pullOf(agent, data.assignments, data.prs, project.repository) ??
      pullOf(agent, live.assignments, live.prs, project.repository)
    );
  }

  return (
    <>
      <p className="label">{project.name} · Compare results</p>
      <Dialog.Title>{task.title}</Dialog.Title>
      <div className="sides">
        {sides.map((side, i) => {
          const { agent, list } = side;
          const other = sides[1 - i];
          const pr = agent && pull(agent);
          const model =
            agent &&
            live.assignments?.find((x) => x.agentId === agent.id && x.model)
              ?.model;
          const sum = (key: "added" | "removed") =>
            list!.files.reduce((total, file) => total + (file[key] ?? 0), 0);
          return (
            <section key={side.name} aria-label={"Agent " + side.name}>
              <h3>
                {side.label}
                {agent && agent.id === kept && <Kept />}
              </h3>
              <select
                aria-label={"Agent for " + side.name}
                value={picked[i] ?? ""}
                onChange={(e) => setPicked(picked.with(i, e.target.value))}
              >
                {!agent && (
                  <option value={picked[i] ?? ""} disabled>
                    {picked[i]
                      ? "Agent no longer available"
                      : "Choose an agent"}
                  </option>
                )}
                {agents.map((option) => {
                  const problem = reason(option);
                  return (
                    <option
                      key={option.id}
                      value={option.id}
                      disabled={!!problem || option.id === other.agent?.id}
                    >
                      {option.title} · {providerName(option)}
                      {problem
                        ? " · " + problem
                        : option.id === other.agent?.id
                          ? " · Already in " + other.name
                          : ""}
                    </option>
                  );
                })}
              </select>
              {agent && (
                <>
                  <AgentBot agent={agent} />
                  <div className="line">
                    <span className="muted break-anywhere">
                      {orchestratorNames[agent.orchestrator]}
                      {model && " · " + model}
                    </span>
                    <Progress agent={agent} />
                  </div>
                  {working(agent) && (
                    <p className="waiting">
                      Not final. This agent is still working.
                    </p>
                  )}
                </>
              )}
              {side.problem ? (
                <p role="alert" className="waiting">
                  {side.problem}
                </p>
              ) : side.error ? (
                <p role="alert" className="failed">
                  {side.error}{" "}
                  <button
                    className="inline-action"
                    disabled={side.isFetching}
                    onClick={() => side.refetch()}
                  >
                    Retry
                  </button>
                </p>
              ) : !list ? (
                <p className="muted">Reading the checkout…</p>
              ) : (
                <>
                  <p className="totals">
                    <b>
                      {list.files.length + list.hidden}{" "}
                      {list.files.length + list.hidden === 1 ? "file" : "files"}
                    </b>{" "}
                    <FileCounts
                      file={{ added: sum("added"), removed: sum("removed") }}
                    />{" "}
                    <span className="muted">compared with {list.base}</span>
                  </p>
                  {list.hidden > 0 && (
                    <p className="waiting">
                      The list of {side.name} is cut. It leaves out{" "}
                      {list.hidden} {list.hidden === 1 ? "file" : "files"}, so
                      the line totals are incomplete and a file can be in the
                      wrong group.
                    </p>
                  )}
                </>
              )}
              {agent && (
                <>
                  <p className="pull-ci">
                    {!pr ? (
                      <span className="muted">
                        No linked pull request, so no CI results yet.
                      </span>
                    ) : pr.ci ? (
                      <>
                        CI on #{pr.number} <Checks pr={pr} />
                      </>
                    ) : (
                      <span className="muted">
                        #{pr.number} has no CI results.
                      </span>
                    )}
                  </p>
                  <button
                    className="secondary"
                    disabled={
                      keep.isPending ||
                      (agent.id !== kept &&
                        !!toolProblem(agent.orchestrator, live))
                    }
                    onClick={() =>
                      keep.mutate(agent.id === kept ? null : agent.id)
                    }
                  >
                    {agent.id === kept ? "Remove the mark" : "Keep this result"}
                  </button>
                  {agent.id !== kept && (
                    <Reason>{toolProblem(agent.orchestrator, live)}</Reason>
                  )}
                </>
              )}
            </section>
          );
        })}
      </div>
      <p className="muted">
        The mark only shows your choice. It deletes, merges and pushes nothing.
      </p>
      {keep.error && (
        <p role="alert" className="failed">
          {keep.error.message}
        </p>
      )}
      {!both &&
        sides
          .filter((side) => side.error || side.problem)
          .map((side) => (
            <p key={side.name}>
              Ducky cannot tell which files both changed, because it did not
              read {side.name}.
            </p>
          ))}
      {groups.map(({ title, paths }) => (
        <section key={title} className="changes-list" aria-label={title}>
          <h3>
            {title} <code>{paths.length}</code>
          </h3>
          {!paths.length && <p className="muted">No files.</p>}
          {paths.map((path) => (
            <details
              key={path}
              open={opened.has(path)}
              onToggle={(e) => {
                const { open } = e.currentTarget;
                setOpened((old) => {
                  if (old.has(path) === open) return old;
                  const next = new Set(old);
                  if (open) next.add(path);
                  else next.delete(path);
                  return next;
                });
              }}
            >
              <summary>
                <span className="break-anywhere">{path}</span>
                <code>
                  {sides.map((side) => {
                    const file = side.list?.files.find((f) => f.path === path);
                    return (
                      file && (
                        <span key={side.name}>
                          {side.name}{" "}
                          {file.status !== "changed" && file.status + " "}
                          <FileCounts file={file} />
                        </span>
                      )
                    );
                  })}
                </code>
              </summary>
              {opened.has(path) && (
                <div className="sides">
                  {sides.map((side) => (
                    <div key={side.name}>
                      <h4>{side.label}</h4>
                      {has(side, path) ? (
                        <Patch
                          key={side.agent!.id}
                          agent={side.agent!}
                          path={path}
                          version={side.readVersion}
                        />
                      ) : (
                        <p className="muted">
                          {!side.list
                            ? `Ducky did not read ${side.name}.`
                            : side.list.hidden
                              ? `The list of ${side.name} is cut, so Ducky cannot tell if ${side.name} changed this file.`
                              : `${side.name} did not change this file.`}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </details>
          ))}
        </section>
      ))}
    </>
  );
}

export const compare: Popup<Props> = {
  className: "compare",
  Content: Compare,
};
