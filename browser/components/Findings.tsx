import { agentProblem } from "../../shared/state/computers.ts";
import { mayUseActive } from "../../shared/start-notes.ts";
import { codeName, toolOf } from "../../services/index.ts";
import { useQuery } from "@tanstack/react-query";
import { Plus, Send as SendIcon } from "lucide-react";
import { onPull, useClick, useOff } from "../lib/clicking.ts";
import { read } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { launchedOf, launchNotice } from "../lib/launch.ts";
import { usePrompts } from "../lib/prompts.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { PromptProblem } from "./Prompts.tsx";
import {
  findingOf,
  prEntry,
  projectFor,
  projectProblem,
  pullLabel,
  type Entry,
} from "../../shared/state/work.ts";
import { canFixFeedback, worktreeReasons } from "../../shared/launch.ts";
import { repositoryOf } from "../../shared/links.ts";
import { computerOf } from "../../shared/places.ts";
import { authorOffer } from "../../shared/schema/conflicts.ts";
import { type Finding, type Sent } from "../../shared/schema/findings.ts";
import { type LaunchRequest } from "../../shared/schema/launch.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { providerOf } from "../../shared/tool-names.ts";
import { goesOn } from "../../shared/workflows-runs.ts";
import { ActButton, Status, Reason } from "./ui.tsx";

const comments = (count: number) =>
  `${count} robot ${count === 1 ? "comment is" : "comments are"} not resolved`;

// Sends the robot comments of a pull request to the agent that wrote it.
function Offer({
  finding,
  pr,
  data,
  project,
  newAgent,
  from,
}: {
  finding: Finding;
  pr: PR;
  data: Snapshot;
  project: DuckyProject;
  newAgent: () => void;
  from?: Entry;
}) {
  const { data: overview } = useDucky();
  const { requestId } = finding;
  const problem = projectProblem(project, overview);
  // The server checks the author again before it sends.
  const author = useQuery({
    queryKey: ["author", project.id, pr.number, pr.headRefOid, requestId],
    gcTime: 0,
    retry: false,
    refetchInterval: 15000,
    queryFn: ({ signal }) =>
      read(
        `/api/projects/${encodeURIComponent(project.id)}/author?pr=${pr.number}`,
        authorOffer,
        { signal },
      ),
  });
  if (author.isPending)
    return (
      <small role="status">Checking which agent wrote this pull request…</small>
    );
  const found = author.isError ? undefined : author.data;
  const agent =
    found && "id" in found
      ? overview.agents.find((a) => a.id === found.id)
      : undefined;
  const tool = agent && providerOf(agent);
  if (!agent || !tool)
    return (
      <>
        <p className="muted">
          The agent that wrote it cannot take them now.{" "}
          <span>
            {found && "reason" in found
              ? found.reason
              : "Ducky could not check it."}
          </span>
        </p>
        <button className="secondary" disabled={!!problem} onClick={newAgent}>
          <Plus />
          Start another agent
        </button>
        <Reason projectId={project.id}>{problem}</Reason>
      </>
    );
  const silent = problem ?? agentProblem(agent, overview);
  const request: LaunchRequest = {
    requestId,
    orchestrator: agent.orchestrator,
    projectId: project.id,
    ...{ existingAgentId: agent.id, computer: computerOf(agent.id) },
    profile: "findings-fixer",
    provider: tool,
    prNumber: pr.number,
    revision: pr.headRefOid,
    instructions: "",
  };
  return <Send {...{ agent, data, from, pr, request, silent }} />;
}

// What the agent gets, and the button that sends it.
function Send({
  agent,
  data,
  from,
  pr,
  request,
  silent,
}: {
  agent: Agent;
  data: Snapshot;
  from?: Entry;
  pr: PR;
  request: LaunchRequest;
  // Why the agent cannot take it now.
  silent?: string;
}) {
  const act = useClick();
  const on = onPull(pr, data);
  const off = useOff(on);
  const asking = usePrompts<"launch">({ kind: "start", launch: request });
  const { call } = asking;
  const text = asking.prompts.at(0)?.text;
  return (
    <>
      <ActButton
        className="secondary"
        disabled={!!silent || !call}
        off={off}
        title={silent ?? off}
        onClick={() =>
          call &&
          act({
            ...{ ...call, title: pr.title, on },
            again: { entry: from ?? prEntry(pr) },
            said: (body) => launchNotice(launchedOf(body), "Findings sent"),
          })
        }
      >
        <SendIcon />
        <span>Send to {agent.title}</span>
      </ActButton>
      <p>
        It can push to this pull request, answer the robot comments and resolve
        them, with your {codeName()} account. It never answers a person.
        {toolOf(agent.orchestrator).activeAccount &&
          !agent.account &&
          " " + mayUseActive(agent.orchestrator)}
      </p>
      <PromptProblem {...asking} />
      {text && (
        <details>
          <summary>
            Message <code>{text.length} characters</code>
          </summary>
          <pre className="whole">{text}</pre>
        </details>
      )}
    </>
  );
}

// What became of the last ones that were sent.
function Result({ sent, data }: { sent: Sent; data: Snapshot }) {
  switch (sent.state) {
    case "working":
      return <Status tone="running">Fixing the findings</Status>;
    case "uncertain": {
      const agent = data.agents.find((a) => a.id === sent.agentId);
      const tool = agent ? orchestratorNames[agent.orchestrator] : "its tool";
      return (
        <p className="waiting">
          Not confirmed. Check the agent in {tool} before you send again.
        </p>
      );
    }
    case "nothing":
      return (
        <p className="waiting">
          The agent pushed nothing and answered nothing. Check its answer.
        </p>
      );
    case "done":
      return (
        <p className="result">
          {sent.resolved} resolved, {sent.answered} answered and open,{" "}
          {sent.unanswered} without an answer
        </p>
      );
  }
}

// Names the robot comments of each pull request, and offers to send them.
export function Findings({
  prs,
  data,
  project,
  from,
}: {
  prs: PR[];
  data: Snapshot;
  // The project on screen, if there is one.
  project?: DuckyProject;
  // The task that lists these pull requests.
  from?: Entry;
}) {
  const { data: overview, show } = useDucky();
  return prs.map((pr) => {
    const finding = findingOf(pr, data);
    if (!finding) return null;
    const { fixing, open, reviewing, sent } = finding;
    const repository = repositoryOf(pr.url);
    const source = { kind: "PR" as const, value: pr };
    const home = project ?? projectFor(source, data);
    const pending = sent?.state === "working" || sent?.state === "uncertain";
    // Two agents must not get the same findings.
    const followed = overview.workflows?.runs.some(
      (r) =>
        r.pull?.url.toLowerCase() === pr.url.toLowerCase() &&
        goesOn(r) &&
        // Only conflicts are left to do.
        !r.result &&
        // It sends the findings of Ducky, not these comments.
        !r.local &&
        r.steps.some((s) => s.id === "fix"),
    );
    const refusal = reviewing
      ? "A review is still running. You can send them when it ends."
      : fixing
        ? "An agent is already fixing this pull request. You can send them when it ends."
        : followed
          ? "The workflow of its task sends them."
          : !canFixFeedback(pr)
            ? worktreeReasons.branch
            : home?.repository.toLowerCase() !== repository &&
              "To send them, link its repository as a project or open it from its project.";
    return (
      <div className="findings" key={pr.url}>
        <p>
          {pullLabel(pr.number, repository, data)}:{" "}
          {open.length
            ? comments(open.length)
            : "every robot comment is resolved"}
        </p>
        {sent && <Result sent={sent} data={overview} />}
        {!pending &&
          open.length > 0 &&
          (refusal ? (
            <p className="muted">{refusal}</p>
          ) : (
            <Offer
              finding={finding}
              pr={pr}
              data={data}
              project={home!}
              from={from}
              newAgent={() =>
                show({ kind: "launch", profile: "review-fixer", source, from })
              }
            />
          ))}
      </div>
    );
  });
}
