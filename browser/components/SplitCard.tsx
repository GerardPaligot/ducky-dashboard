import {
  ArrowRight,
  Check,
  FastForward,
  Play,
  Send,
  Square,
} from "lucide-react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { goalLimit, type ShownSplit } from "../../shared/schema/splits.ts";
import { isOpenSplit, progressOf, uncovered } from "../../shared/splits.ts";
import { advanceSplit } from "../demo/routes/splits.ts";
import { demoMode } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { useSplitChange } from "../lib/split-clicks.ts";
import { splitTitle } from "../../shared/state/splits.ts";
import { ago, offIn, type Entry } from "../../shared/state/work.ts";
import { ClickNote, ClickState } from "./ClickNotes.tsx";
import { LimitLink } from "./Limits.tsx";
import { Said } from "./PlanStep.tsx";
import { GoesOn } from "./Quotas.tsx";
import { SplitEditor } from "./SplitEditor.tsx";
import { RetryStart, SplitRows } from "./SplitRows.tsx";
import { ActButton, Reason, Status } from "./ui.tsx";
import { useKeptFocus } from "./useKeptFocus.ts";

type Props = {
  split: ShownSplit;
  // The panel that a dialog returns to. A task with an address needs none.
  source?: Entry;
};

// Where a big task is that becomes a few sub tasks, and what the owner decides about it.
// It takes the place of the card of the task until all of them are over.
export function SplitCard({ split, source }: Props) {
  const focus = useKeptFocus<HTMLDivElement>(".split-card");
  const { on } = useSplitChange(split);
  const { state } = split;
  const { title, tone } = splitTitle(split);
  return (
    <div {...focus}>
      <section
        className="task-now split-card"
        aria-label="Sub tasks of this task"
        tabIndex={-1}
      >
        <div className="now-head">
          <ClickState on={on}>
            <Status tone={tone}>{title}</Status>
          </ClickState>
          <small>
            {state.kind === "running" ? progressOf(split) : ago(state.at)}
          </small>
        </div>
        <ClickNote on={on} />
        <Body key={state.kind} {...{ split, source }} />
      </section>
    </div>
  );
}

function Body({ split, source }: Props) {
  switch (split.state.kind) {
    case "research":
      return (
        <Working {...{ source, split, step: split.research }}>
          The Assistant reads the task and the code, and changes nothing. Then
          it asks you what the code cannot answer.
        </Working>
      );
    case "questions":
      return <Questions {...{ source, split }} />;
    case "splitting":
      return (
        <Working {...{ source, split, step: split.propose }}>
          The Architect writes the sub tasks. Nothing starts before you approve
          them.
        </Working>
      );
    case "proposed":
      return split.parts.length ? (
        <Proposal {...{ source, split }} />
      ) : (
        <Whole {...{ source, split }} />
      );
    case "failed":
      return <Failed {...{ source, split }} />;
    case "whole":
      return <Starts {...{ source, split }} />;
    default:
      return <Running {...{ source, split }} />;
  }
}

// What the two agents found, and the criteria that they read.
function Found({ split }: Pick<Props, "split">) {
  const { criteria, found, parts } = split;
  return (
    <>
      {found && (
        <details className="more">
          <summary>What the Assistant found</summary>
          <Said name="Findings">{found.findings}</Said>
          {found.vague.map((text) => (
            <Said key={text} name="Not clear">
              {text}
            </Said>
          ))}
          {found.unknown.map((text) => (
            <Said key={text} name="Not known">
              {text}
            </Said>
          ))}
          {found.answers?.map((text, i) => (
            <Said key={i} name={found.questions[i]?.question ?? "Your answer"}>
              {text}
            </Said>
          ))}
        </details>
      )}
      {criteria.length > 0 && parts.length > 0 && (
        <details className="more">
          <summary>
            {criteria.length === 1
              ? "1 criterion of the whole task"
              : `${criteria.length} criteria of the whole task`}
          </summary>
          <ol className="split-criteria">
            {criteria.map(({ n, text }) => (
              <li key={n} value={n}>
                {text}
              </li>
            ))}
          </ol>
        </details>
      )}
    </>
  );
}

// The buttons that every state has, after its own ones.
function Buttons({
  children,
  source,
  split,
  whole = "Do not split",
}: Props & { children?: ReactNode; whole?: string | false }) {
  const { data, show } = useDucky();
  const { act, off } = useSplitChange(split);
  const { id, projectId, version } = split;
  const problem = offIn(projectId, data);
  return (
    <>
      <div className="now-buttons">
        {children}
        {whole && (
          <ActButton
            className="secondary"
            disabled={!!problem}
            {...{ off, title: off }}
            onClick={() => act({ type: "whole", id, version })}
          >
            <Play />
            {whole}
          </ActButton>
        )}
        {/* An item of a list brings its own panel back. */}
        <ActButton
          className="secondary"
          {...{ off, title: off }}
          onClick={() =>
            show({
              ...{ kind: "splitChange", split, from: source },
              change: { type: "stop" },
            })
          }
        >
          <Square />
          Stop
        </ActButton>
      </div>
      <Reason projectId={projectId}>{problem ?? (off || undefined)}</Reason>
    </>
  );
}

function Working({
  children,
  source,
  split,
  step,
}: Props & { children: ReactNode; step?: ShownSplit["build"] }) {
  const state = step?.state;
  const queue = state?.kind === "waiting" ? state.queue : undefined;
  return (
    <>
      <p className="now-text">{children}</p>
      {state?.kind === "waiting" && state.note && (
        <p className="waiting">{state.note}</p>
      )}
      {queue && (
        <p>
          <GoesOn queue={queue} />
          <LimitLink queue={queue} projectId={split.projectId} />
        </p>
      )}
      <Found split={split} />
      <Buttons {...{ source, split }} whole={false} />
    </>
  );
}

const own = "own";

function Questions({ source, split }: Props) {
  const { act, off } = useSplitChange(split);
  const name = useId();
  const questions = split.found?.questions ?? [];
  const [picked, pick] = useState(() => questions.map((q) => q.recommend));
  const [written, write] = useState(() => questions.map(() => ""));
  const answers = picked.map((p, i) => (p === own ? written[i].trim() : p));
  const { id, version } = split;
  return (
    <>
      <p className="now-text">
        The code cannot answer this. Your answers decide how the task is split.
      </p>
      {questions.map(({ choices, question, recommend }, i) => (
        <fieldset className="split-question" key={question}>
          <legend>{question}</legend>
          {choices.map((choice) => (
            <label key={choice}>
              <input
                type="radio"
                name={name + i}
                checked={picked[i] === choice}
                onChange={() => pick(picked.with(i, choice))}
              />
              {choice}
              {choice === recommend && <small>Recommended</small>}
            </label>
          ))}
          <label>
            <input
              type="radio"
              name={name + i}
              checked={picked[i] === own}
              onChange={() => pick(picked.with(i, own))}
            />
            Another answer
          </label>
          {picked[i] === own && (
            <input
              autoFocus
              aria-label={"Your answer: " + question}
              value={written[i]}
              maxLength={1000}
              onChange={(e) => write(written.with(i, e.target.value))}
            />
          )}
        </fieldset>
      ))}
      <Found split={split} />
      <Buttons {...{ source, split }}>
        <ActButton
          className="primary"
          disabled={answers.some((a) => !a)}
          {...{ off, title: off }}
          onClick={() => act({ type: "answer", id, version, answers })}
        >
          <Send />
          Send
        </ActButton>
      </Buttons>
    </>
  );
}

// The goal that every agent of a sub task reads.
function WholeGoal({ split }: Pick<Props, "split">) {
  const { act, off } = useSplitChange(split);
  const { goal = "", id, version } = split;
  // The version that the owner changes, so that Ducky refuses an older one.
  const [opened, setOpened] = useState<number>();
  const [text, write] = useState(goal);
  const [sent, setSent] = useState(false);
  useEffect(() => {
    if (sent && version !== opened) {
      setOpened(undefined);
      setSent(false);
    }
  }, [sent, version]);
  // The field took the place of this button.
  const button = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  useLayoutEffect(() => {
    if (opened === undefined && wasOpen.current)
      button.current?.querySelector("button")?.focus();
    wasOpen.current = opened !== undefined;
  }, [opened]);
  if (opened === undefined)
    return (
      <div className="split-goal" ref={button}>
        <Said name="Goal of the whole task">{goal}</Said>
        <ActButton
          className="secondary"
          off={off}
          onClick={() => {
            write(goal);
            setOpened(version);
          }}
        >
          Change the goal
        </ActButton>
      </div>
    );
  return (
    <div className="split-goal">
      <label>
        Goal of the whole task
        <textarea
          autoFocus
          value={text}
          maxLength={goalLimit}
          onChange={(e) => write(e.target.value)}
        />
      </label>
      <div className="now-buttons">
        <ActButton
          className="primary"
          disabled={!text.trim()}
          off={off}
          onClick={() =>
            setSent(
              act({
                ...{ type: "goal", id, goal: text.trim(), version: opened },
              }),
            )
          }
        >
          <Check />
          Save
        </ActButton>
        <button className="secondary" onClick={() => setOpened(undefined)}>
          Cancel
        </button>
      </div>
    </div>
  );
}

// What the owner wants instead of this proposal.
function Again({ split }: Pick<Props, "split">) {
  const { act, off } = useSplitChange(split);
  const [text, write] = useState("");
  const { id, version } = split;
  return (
    <details className="more ask-changes">
      <summary>Ask for another split</summary>
      <label>
        What should the Architect change?
        <textarea
          value={text}
          maxLength={2000}
          onChange={(e) => write(e.target.value)}
        />
      </label>
      <ActButton
        className="secondary"
        disabled={!text.trim()}
        off={off}
        onClick={() => act({ type: "again", id, version, text: text.trim() })}
      >
        <Send />
        Send to the Architect
      </ActButton>
    </details>
  );
}

function LeftOut({ split }: Pick<Props, "split">) {
  const missing = uncovered(split);
  if (!missing.length) return null;
  return (
    <div className="waiting">
      No sub task has these criteria, so Ducky asks you at the end:
      <ol className="split-criteria">
        {missing.map(({ n, text }) => (
          <li key={n} value={n}>
            {text}
          </li>
        ))}
      </ol>
    </div>
  );
}

function Proposal({ source, split }: Props) {
  const { data } = useDucky();
  const { act, off } = useSplitChange(split);
  const { id, parts, projectId, version } = split;
  return (
    <>
      <p className="now-text">
        The Architect proposes {parts.length} sub tasks. You approve all of them
        once. Then each one gets its own agent, review and pull request, and the
        next one starts after the merge.
      </p>
      <WholeGoal split={split} />
      <LeftOut split={split} />
      <SplitEditor split={split} />
      <Found split={split} />
      <Again split={split} />
      <Buttons {...{ source, split }}>
        <ActButton
          className="primary"
          disabled={!!offIn(projectId, data)}
          {...{ off, title: off }}
          onClick={() => act({ type: "approve", id, version })}
        >
          <Check />
          Approve
        </ActButton>
      </Buttons>
    </>
  );
}

// The Architect keeps the task whole, and the owner still decides.
function Whole({ source, split }: Props) {
  const { data } = useDucky();
  const { act, off } = useSplitChange(split);
  const { id, projectId, version, whyWhole } = split;
  return (
    <>
      <p className="now-text">
        The Architect does not split this task. {whyWhole}
      </p>
      <Found split={split} />
      <Again split={split} />
      <Buttons {...{ source, split }} whole={false}>
        <ActButton
          className="primary"
          disabled={!!offIn(projectId, data)}
          {...{ off, title: off }}
          onClick={() => act({ type: "whole", id, version })}
        >
          <Play />
          Start as one task
        </ActButton>
      </Buttons>
    </>
  );
}

function Failed({ source, split }: Props) {
  const { propose, research, state } = split;
  if (state.kind !== "failed") return null;
  const step = state.during === "research" ? research : propose;
  return (
    <>
      <p className="now-text">
        {state.during === "research"
          ? "The Assistant did not finish."
          : "The Architect did not finish."}
      </p>
      <p className="waiting">{state.reason}</p>
      <Found split={split} />
      <Buttons {...{ source, split }}>
        {step && (
          <RetryStart
            launchId={step.launchId}
            split={split}
            title={split.title}
          />
        )}
      </Buttons>
    </>
  );
}

function Starts({ source, split }: Props) {
  const { build, title } = split;
  const { state } = build;
  if (state.kind === "waiting")
    return (
      <Working {...{ source, split, step: build }}>
        One agent does the whole task, with what the Assistant found.
      </Working>
    );
  return (
    <>
      <p className="now-text">The whole task did not start.</p>
      {"reason" in state && <p className="waiting">{state.reason}</p>}
      <Buttons {...{ source, split }} whole={false}>
        <RetryStart launchId={build.launchId} split={split} title={title} />
      </Buttons>
    </>
  );
}

function Running({ source, split }: Props) {
  const { data } = useDucky();
  const { act, off } = useSplitChange(split);
  const { changed, goal, id, state, version } = split;
  const paused = data.plans?.paused;
  const isRunning = state.kind === "running";
  return (
    <>
      {changed && isRunning && (
        <div className="waiting">
          The task changed. Look at it before the next sub task starts. The sub
          tasks keep their text.
          <div className="now-buttons">
            <ActButton
              className="primary"
              {...{ off, title: off }}
              onClick={() =>
                act({ type: "goOn", id, version, digest: changed })
              }
            >
              <ArrowRight />
              Go on as planned
            </ActButton>
          </div>
        </div>
      )}
      {paused && isRunning && (
        <p className="waiting">
          Planned starts are paused, so no sub task starts.
        </p>
      )}
      {goal && <Said name="Goal of the whole task">{goal}</Said>}
      <LeftOut split={split} />
      <SplitRows {...{ source, split }} />
      <Found split={split} />
      {isRunning && (
        <Buttons {...{ source, split }} whole={false}>
          {demoMode && (
            <button className="secondary" onClick={() => advanceSplit(id)}>
              <FastForward />
              Simulate: work goes on
            </button>
          )}
        </Buttons>
      )}
    </>
  );
}

// Below the card of the task, once all of them are over. The sub tasks of a split that nobody
// used only have their text, because they never start.
export function SplitPast({ split, source }: Props) {
  const { state } = split;
  const rests = !isOpenSplit(split) || state.kind === "ending";
  if (!rests || !split.parts.length) return null;
  if (split.parts.every((p) => p.state.kind === "waiting"))
    return (
      <details className="more split-past">
        <summary>{splitTitle(split).title}</summary>
        {split.goal && <Said name="Goal of the whole task">{split.goal}</Said>}
        <SplitEditor split={split} />
        <Found split={split} />
      </details>
    );
  return (
    <details className="more split-past" open={state.kind === "ending"}>
      <summary>
        {splitTitle(split).title} · {progressOf(split)}
      </summary>
      <Running {...{ source, split }} />
    </details>
  );
}
