import { Send } from "lucide-react";
import { useId, useState } from "react";
import {
  askingBlock,
  openBlock,
  placeOf,
  type BlockState,
} from "../../shared/blocked.ts";
import { type Block } from "../../shared/schema/blocks.ts";
import { reasonLimit } from "../../shared/schema/checks.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { runItem, stepNames } from "../../shared/workflows.ts";
import { answersOf, blockEventText, blockLabel } from "../lib/blocked.ts";
import { useDucky } from "../lib/ducky.ts";
import { ago } from "../lib/work.ts";
import { type useWorkflowChange } from "../lib/workflows.ts";
import { Message } from "./Answer.tsx";

// Each time that an agent of this task stopped before its step was done, the latest first.
export function BlockedAgents({ run }: { run: ShownRun }) {
  const { blocks = [] } = run;
  if (!blocks.length) return null;
  const now = openBlock(run)?.block.id;
  return (
    <section className="blocked-agents" aria-label="Blocked agents">
      <h4>When its agent was blocked</h4>
      {blocks.toReversed().map((block) => (
        <Blocked
          key={block.id}
          block={block}
          open={block.id === now}
          stopped={run.state.kind === "stopped"}
          inDucky={!!run.local}
        />
      ))}
    </section>
  );
}

function Blocked({
  block,
  open,
  stopped,
  inDucky,
}: {
  block: Block;
  open: boolean;
  stopped: boolean;
  // Whether the bots review this task in Ducky.
  inDucky: boolean;
}) {
  const { answer, at, events, said, step, why } = block;
  const { tone, label } = blockLabel(block, stopped);
  return (
    <details className="final-check" open={open}>
      <summary>
        <span className={tone}>{label}</span>
        <span className="muted">
          {stepNames[placeOf(step, inDucky)]} · {ago(answer?.at ?? at)}
        </span>
      </summary>
      <p>{why}</p>
      <h5>The agent wrote</h5>
      <Message text={said} />
      {answer && (
        <>
          <h5>The Chief of Staff wrote</h5>
          {answer.question && <p className="words">{answer.question}</p>}
          <p className="words">
            {answer.kind === "ask" && <small>What it suggests to answer</small>}
            {answer.message}
          </p>
          <p className="words">
            <small>Why</small>
            {answer.reason}
          </p>
        </>
      )}
      {events.map((event) => (
        <p key={event.kind + event.at} className="next">
          {blockEventText(event, block)}
        </p>
      ))}
    </details>
  );
}

type Change = ReturnType<typeof useWorkflowChange>;

// What the owner answers to a blocked agent, starting from what is suggested.
export function OwnAnswer({ run, change }: { run: ShownRun; change: Change }) {
  const asking = askingBlock(run);
  return asking ? (
    <Form
      key={asking.block.id}
      runId={run.id}
      block={asking.block}
      asks={asking.asks}
      change={change}
    />
  ) : null;
}

function Form({
  runId,
  block,
  asks: { message = "", question, reason, yours },
  change: { act, busy },
}: {
  runId: string;
  block: Block;
  asks: Extract<BlockState, { kind: "asks" }>;
  change: Change;
}) {
  const [text, setText] = useState(message);
  const help = useId();
  const words = text.trim();
  return (
    <form
      className="final-decision"
      onSubmit={(e) => {
        e.preventDefault();
        if (words && !busy)
          act({ type: "answer", id: runId, block: block.id, text: words });
      }}
    >
      {/* Without a question, the reason is already above. */}
      {question && <p>{reason}</p>}
      <label>
        Your answer to the agent
        <textarea
          value={text}
          maxLength={reasonLimit}
          aria-describedby={help}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <small id={help}>
        {message &&
          (yours
            ? "This is your last text, which Ducky could not send. "
            : "The Chief of Staff suggests this text. Change what you want. ")}
        It goes to the agent in its own conversation, and gives it no other
        permission.
      </small>
      <button className="primary" disabled={busy || !words}>
        <Send />
        Send to the agent
      </button>
    </form>
  );
}

// For a step of a plan: that its agent got answers without the owner.
export function Unblocked({ runId, title }: { runId: string; title: string }) {
  const { card, data, open } = useDucky();
  const run = data.workflows?.runs.find((r) => r.id === runId);
  const times = answersOf(run?.blocks);
  if (!times) return null;
  const entry = card(runItem(runId));
  return (
    <p className="step-who">
      <span>
        The Chief of Staff answered its agent
        {times > 1 && ` ${times} times`}.
      </span>
      {entry && (
        <button
          className="inline-action"
          aria-label={"Read the answer for " + title}
          onClick={() => open(entry)}
        >
          Read it
        </button>
      )}
    </p>
  );
}
