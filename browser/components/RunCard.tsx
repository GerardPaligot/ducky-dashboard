import { Reason, ActButton } from "./ui.tsx";
import { DoneButton, FinishedWork, TakeWork } from "./FinishedWork.tsx";
import { ArrowUpRight, RotateCcw, Send } from "lucide-react";
import { answerable, canCheckAgain } from "../../shared/blocked.ts";
import { lastCheck } from "../../shared/final.ts";
import { mergeRefusal } from "../../shared/merge.ts";
import { progressOf } from "../../shared/progress.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { author, type ShownRun } from "../../shared/schema/workflows.ts";
import { below } from "../../shared/stacks.ts";
import {
  agentsOf,
  canResume,
  finalAnswer,
} from "../../shared/workflows-runs.ts";
import { type useResultChange } from "../lib/completions.ts";
import { useDucky } from "../lib/ducky.ts";
import { fixingOf, fixingText, queuedText } from "../../shared/state/fixing.ts";
import { type LineId } from "../../shared/state/stage-line.ts";
import { isOver } from "../../shared/state/stage-path.ts";
import { isLanded, type Subject } from "../../shared/state/stage-subject.ts";
import { type Stage } from "../../shared/state/stage.ts";
import {
  prEntry,
  runEntry,
  type Entry,
  offIn,
} from "../../shared/state/work.ts";
import { type useWorkflowChange } from "../lib/workflows.ts";
import { AgentLink } from "./AgentLink.tsx";
import { AgentAnswer } from "./BlockedAgents.tsx";
import { BotTag, useBotOf } from "./BotTag.tsx";
import { FinalAnswer, ToTry } from "./FinalChecks.tsx";
import { MergeButton, MergeNote } from "./Merge.tsx";
import { ProofResult } from "./ProofList.tsx";
import { canPublish } from "../../shared/publish.ts";
import { Publish } from "./Publish.tsx";
import { FirstScreenshots } from "./Screenshots.tsx";
import { TaskCleanup } from "./TaskCleanup.tsx";
import { StepBot } from "./Steps.tsx";
import { WithoutYou } from "./WithoutYou.tsx";
import { byHandOn, ResumeButton, RunNotes } from "./TaskWorkflow.tsx";

// What every part of the screen of a task gets.
export type PartProps = {
  stage: Stage;
  subject: Subject;
  // The project on screen, when it has this work.
  project?: DuckyProject;
  // The panel to return to. A task with an address needs none.
  source?: Entry;
  change: ReturnType<typeof useWorkflowChange>;
};

export type CardProps = PartProps & {
  // How the owner completes a task that needs no pull request.
  ending: ReturnType<typeof useResultChange>;
  // What the owner wrote in each field of the card. Undefined as long as it has what Ducky
  // put there.
  written: (string | undefined)[];
  write: (text?: string, part?: number) => void;
  // Goes to a line. Undefined when that line has nothing to say.
  see: (line: LineId) => (() => void) | undefined;
  // Something else comes first now, and the card stays because the owner writes in it.
  changed: boolean;
};

type Props = CardProps & { run: ShownRun };

// What the owner can do about a workflow, by where it is.
export const RunCard = (props: Props) =>
  isLanded(props.run) ? (
    <Merged {...props} />
  ) : (
    <>
      <RunNotes run={props.run} />
      <Asked {...props} />
    </>
  );

function Asked(props: Props) {
  const { change, changed, run, see, source, write, written } = props;
  const asking = answerable(run);
  const { local, state } = run;
  const last = lastCheck(run);
  if (asking)
    return (
      <>
        <WithoutYou entry={runEntry(run)} taken={asking.block} />
        <AgentAnswer
          {...{ id: run.id, asking, change, written, write }}
          checks={
            canCheckAgain(asking.block, local) ? run.projectId : undefined
          }
        />
        {local?.unanswered && <Unanswered {...props} besides />}
      </>
    );
  if (finalAnswer(run) && !run.dismissed)
    return (
      <>
        <WithoutYou entry={runEntry(run)} />
        <FinalAnswer
          // Another question starts with its own parts closed.
          key={`${last?.requestId} ${last?.events.length}`}
          {...{ run, source, change, changed, write }}
          draft={written[0]}
          seeFinding={see("comments")}
          seeProof={see("proof")}
        />
        <Reason>{change.off}</Reason>
      </>
    );
  if (state.kind === "stopped") return <Stopped {...props} />;
  if (state.kind === "ready") return <Ready {...props} />;
  return state.you || state.project || local?.unanswered || state.head ? (
    <Held {...props} />
  ) : (
    <GoingOn {...props} />
  );
}

function Merged({ run, subject: { task }, change }: Props) {
  const { pull } = run;
  return (
    <>
      <ToTry run={run} change={change} />
      <div className="now-buttons">
        {task && <TaskCleanup task={task} />}
        {/* It is in no list any more. */}
        {pull && (
          <a href={pull.url} target="_blank" rel="noreferrer">
            Open #{pull.number} <ArrowUpRight />
          </a>
        )}
      </div>
    </>
  );
}

function Stopped({ run, source, change }: Props) {
  const { data } = useDucky();
  return (
    <>
      <p>{byHandOn(run)}</p>
      <div className="now-buttons">
        {canResume(run) ? (
          <ResumeButton className="primary" {...{ run, source, change }} />
        ) : (
          !run.dismissed && (
            <ActButton
              className="primary"
              off={change.off}
              onClick={() => change.act({ type: "dismiss", id: run.id })}
            >
              Dismiss
            </ActButton>
          )
        )}
      </div>
      <Reason>{change.off}</Reason>
      {canResume(run) && (
        <small className="help">
          It continues from this step, with the bots and prompts that you
          approved.{" "}
          {run.unsure?.length
            ? "Ducky first names what may run twice, and where to check."
            : "A step that already started does not start again."}
        </small>
      )}
      {canResume(run) && (
        <Reason projectId={run.projectId}>{offIn(run.projectId, data)}</Reason>
      )}
    </>
  );
}

// Ready without a final check.
function Ready({ change, run, source, see, subject }: Props) {
  const { open, pulls } = useDucky();
  const { agents, view } = subject;
  const { state } = run;
  const url = run.pull?.url.toLowerCase();
  const pr = pulls.find((p) => p.url.toLowerCase() === url);
  const merges = !!pr && !mergeRefusal(pr, below(pr, pulls));
  const comments = see("comments");
  const found = state.kind === "ready" && !!state.open;
  const unsent = pr ? undefined : agents.find(canPublish);
  const proof = <ProofResult proof={run.proof} see={see("proof")} />;
  if (run.local?.stays)
    return (
      <>
        <FinishedWork run={run} />
        {proof}
        <div className="now-buttons">
          <DoneButton run={run} change={change} main />
          <TakeWork run={run} />
          {comments && (
            <button className="secondary" onClick={comments}>
              See the comments
            </button>
          )}
        </div>
        <Reason>{change.off}</Reason>
      </>
    );
  return (
    <>
      {pr && <MergeNote pr={pr} />}
      {proof}
      <div className="now-buttons">
        {unsent && <Publish agent={unsent} data={view} source={source} main />}
        {pr && <MergeButton pr={pr} source={source} main />}
        {comments && (
          <button
            className={found && !merges ? "primary" : "secondary"}
            onClick={comments}
          >
            See the comments
          </button>
        )}
        {pr && (
          <button
            className={merges || (found && comments) ? "secondary" : "primary"}
            onClick={() => open(prEntry(pr))}
          >
            Open #{pr.number}
          </button>
        )}
      </div>
      {merges && <FirstScreenshots url={pr.url} />}
    </>
  );
}

// The agent of the step where the workflow is, or the one that wrote the code.
function agentAt({ agents, overview, talker }: Subject, run: ShownRun) {
  const { state, steps } = run;
  const here = steps.filter((s) => "step" in state && s.id === state.step);
  const of = (some: ShownRun["steps"]) => {
    const ids = agentsOf({ steps: some }, overview.assignments);
    return [...agents, talker].find((a) => a && ids.has(a.id));
  };
  return (
    of(here.filter((s) => s.review === "unsure")) ??
    of(here) ??
    of(steps.slice(0, 1)) ??
    agents[0]
  );
}

// Nothing goes on until the owner does something.
function Held(props: Props) {
  const { run, source, change, see, subject } = props;
  const { open } = useDucky();
  const { act, off } = change;
  const { id, local, pull, state } = run;
  const head = state.kind === "waiting" ? state.head : undefined;
  if (head)
    return (
      <>
        <div className="now-buttons">
          <ActButton
            className="primary"
            off={off}
            onClick={() => act({ type: "anyway", id, head })}
          >
            <Send />
            Go on with this pull request
          </ActButton>
        </div>
        <Reason>{off}</Reason>
        <small className="help">
          Choose this only if the pull request has all the work, as after a
          rebase or a squash.
        </small>
      </>
    );
  if (local?.unanswered) return <Unanswered {...props} />;
  const finding = local?.secrets ? see("comments") : undefined;
  const agent = subject.agents.find(canPublish);
  const writer = agentAt(subject, run);
  const url = pull?.url.toLowerCase();
  const pr = subject.prs.find((p) => p.url.toLowerCase() === url);
  // What is wrong is on the pull request then, and not in the answer of an agent.
  const onPull = "step" in state && ["open", "final"].includes(state.step);
  return (
    <div className="now-buttons">
      {finding && (
        <button className="primary" onClick={finding}>
          See the finding
        </button>
      )}
      {agent && !pr && (
        <Publish
          agent={agent}
          data={subject.view}
          source={source}
          main={!finding}
        />
      )}
      {pr && (
        <button
          className={onPull && !finding ? "primary" : "secondary"}
          onClick={() => open(prEntry(pr))}
        >
          Open #{pr.number}
        </button>
      )}
      {writer && <AgentLink agent={writer} />}
    </div>
  );
}

// Who fixes the findings ended without an answer to all of them, or nobody can fix them.
function Unanswered({
  run: { id, local, pull, steps },
  change: { act, off },
  see,
  besides,
}: Props & {
  // Its agent also asks something, and the answer is the main button.
  besides?: boolean;
}) {
  const send = local?.sends.at(-1);
  const secret = !!local?.secrets;
  const comments = secret ? see("comments") : undefined;
  const byYou = steps.some((s) => s.id === "open" && s.by === "you");
  const first = besides ? "secondary" : "primary";
  return (
    <>
      <div className="now-buttons">
        {comments && (
          <button className={first} onClick={comments}>
            See the finding
          </button>
        )}
        {send && (
          <ActButton
            className={comments ? "secondary" : first}
            off={off}
            onClick={() => act({ type: "resend", id, send })}
          >
            <RotateCcw />
            Send again
          </ActButton>
        )}
        {!(besides && secret) && (
          <ActButton
            className={comments || send ? "secondary" : first}
            disabled={secret}
            off={off}
            onClick={() => act({ type: "anyway", id, send })}
          >
            <Send />
            {pull || local?.stays
              ? "Go on anyway"
              : "Open the pull request anyway"}
          </ActButton>
        )}
      </div>
      {!besides && <Reason>{off}</Reason>}
      <small className="help">
        {secret
          ? `Replace the secret first. The history of the ${local.stays ? "branch" : "pull request"} would show it.`
          : pull || local?.stays
            ? "The findings without an answer stay in Review comments."
            : byYou
              ? "You then choose Open PR on its agent."
              : "Ducky then asks its agent to push the work and to open the pull request."}
      </small>
    </>
  );
}

function GoingOn({ run, see, subject }: Props) {
  const { botId, conflicts, state, steps } = run;
  const { data } = useDucky();
  const fixing = fixingOf(run, data);
  const step = "step" in state ? state.step : undefined;
  const here = steps.filter((s) => s.id === step);
  const reviews = here.filter((s) => s.review);
  const working = reviews.filter((s) => s.review === "working");
  const left = reviews.filter((s) => isOver(s.review));
  const by = step === "conflicts" ? conflicts?.by : here[0]?.by;
  const fixer = steps.find((s) => s.id === "fix")?.by;
  const agent = subject.agents.find((a) => progressOf(a).kind === "working");
  const bot = useBotOf()(agent ?? { id: "" });
  const comments = step === "review" ? see("comments") : undefined;
  const unanswered =
    run.local?.open ??
    subject.prs.reduce((sum, pr) => sum + (pr.unresolved ?? 0), 0);
  const corrections = fixing && (
    <span>
      <StepBot by={fixer === author ? botId : fixer} /> {fixingText(fixing)}.{" "}
      {!!fixing.queued && queuedText(fixing) + ". "}
    </span>
  );
  return (
    <>
      {reviews.length ? (
        <p>
          {left.length} of {reviews.length}{" "}
          {reviews.length === 1 ? "reviewer" : "reviewers"} finished.{" "}
          {working.map((s) => (
            <span key={s.requestId}>
              <StepBot by={s.by} /> is working.{" "}
            </span>
          ))}
          {corrections}
          {!!unanswered &&
            (unanswered === 1
              ? "1 comment is open."
              : `${unanswered} comments are open.`)}
        </p>
      ) : (
        <p>
          {corrections ? (
            corrections
          ) : agent ? (
            <>{bot ? <BotTag bot={bot} /> : <b>{agent.title}</b>} is working.</>
          ) : (
            <StepBot by={by === author || step === "code" ? botId : by} />
          )}
        </p>
      )}
      <div className="now-buttons">
        {comments && (
          <button className="secondary" onClick={comments}>
            See the comments
          </button>
        )}
        {agent && <AgentLink agent={agent} />}
      </div>
    </>
  );
}
