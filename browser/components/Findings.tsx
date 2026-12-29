import { mayUseActive } from "./Accounts.tsx";
import { codeName, toolOf } from "../../services/index.ts";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Plus, Send } from "lucide-react";
import { holding, isHeld } from "../lib/client.ts";
import { read, Refused } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { launch, launchNotice } from "../lib/launch.ts";
import {
  findingOf,
  projectFor,
  projectProblem,
  pullLabel,
  toolProblem,
  type Entry,
} from "../lib/work.ts";
import {
  canFixFeedback,
  launchPrompt,
  worktreeReasons,
} from "../../shared/launch.ts";
import { repositoryOf } from "../../shared/links.ts";
import { authorOffer } from "../../shared/schema/conflicts.ts";
import { type Finding, type Sent } from "../../shared/schema/findings.ts";
import { type LaunchRequest } from "../../shared/schema/launch.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { orchestratorNames, provider } from "../../shared/schema/tools.ts";
import { goesOn } from "../../shared/workflows-runs.ts";
import { Status, Reason } from "./ui.tsx";

const comments = (count: number) =>
  `${count} robot ${count === 1 ? "comment is" : "comments are"} not resolved`;

// Sends the robot comments of a pull request to the agent that wrote it.
function Offer({
  finding,
  pr,
  data,
  project,
  newAgent,
}: {
  finding: Finding;
  pr: PR;
  data: Snapshot;
  project: DuckyProject;
  newAgent: () => void;
}) {
  const { data: overview, refresh, report } = useDucky();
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
  const sending = useMutation({
    mutationKey: holding("findings"),
    retry: false,
    mutationFn: launch,
    onSuccess: (launched) => report(launchNotice(launched, "Findings sent")),
    onSettled: () => void refresh(),
  });
  const { error, isPending, isSuccess, variables } = sending;
  // Until the page shows what the agent does with them.
  const sent =
    isPending || (isSuccess && variables.requestId === finding.requestId);
  const failure = error && (
    <p role="alert" className="failed">
      {error.message}
      {!(error instanceof Refused) &&
        variables &&
        ` The message is not confirmed. Check the agent in ${orchestratorNames[variables.orchestrator]}.`}
    </p>
  );
  if (author.isPending)
    return (
      <>
        <small role="status">
          Checking which agent wrote this pull request…
        </small>
        {failure}
      </>
    );
  const found = author.isError ? undefined : author.data;
  const agent =
    found && "id" in found
      ? overview.agents.find((a) => a.id === found.id)
      : undefined;
  const tool = provider.safeParse(agent?.provider.split("/")[0].toLowerCase());
  if (!agent || !tool.success)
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
        {failure}
      </>
    );
  const silent = problem ?? toolProblem(agent.orchestrator, overview);
  const request: LaunchRequest = {
    requestId,
    orchestrator: agent.orchestrator,
    projectId: project.id,
    existingAgentId: agent.id,
    profile: "findings-fixer",
    provider: tool.data,
    prNumber: pr.number,
    revision: pr.headRefOid,
    instructions: "",
  };
  const prompt = launchPrompt(request, {
    ...data,
    findings: [finding],
    projects: [project],
    prs: [pr],
  });
  return (
    <>
      <button
        className="secondary"
        disabled={sent || !!silent}
        title={silent}
        onClick={() => {
          if (!isHeld("findings")) sending.mutate({ ...request, prompt });
        }}
      >
        <Send />
        <span>{sent ? "Sending…" : "Send to " + agent.title}</span>
      </button>
      <p>
        It can push to this pull request, answer the robot comments and resolve
        them, with your {codeName()} account. It never answers a person.
        {toolOf(agent.orchestrator).activeAccount &&
          !agent.account &&
          " " + mayUseActive(agent.orchestrator)}
      </p>
      <details>
        <summary>
          Message <code>{prompt.length} characters</code>
        </summary>
        <pre className="whole">{prompt}</pre>
      </details>
      {failure}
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
              newAgent={() =>
                show({ kind: "launch", profile: "review-fixer", source, from })
              }
            />
          ))}
      </div>
    );
  });
}
