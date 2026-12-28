import { Check, Rocket, Save, Undo2, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import {
  acceptedIn,
  applyProblem,
  needsDecision,
  pullsOf,
} from "../../shared/lessons.ts";
import {
  ruleTextLimit,
  type Lesson,
  type LessonRule,
} from "../../shared/schema/lessons.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { useDucky } from "../lib/ducky.ts";
import { counted } from "../lib/results.ts";
import { ago, projectProblem } from "../lib/work.ts";
import { PullLink } from "./Results.tsx";
import { Reason, Status } from "./ui.tsx";
import { useKeptFocus } from "./useKeptFocus.ts";
import { useLessonChange, useTexts, type LessonChange } from "./useLessons.ts";

// What an agent proposes after it read the reviews, or why it stopped.
export function LessonCard({ project }: { project: DuckyProject }) {
  const { arrived, spot } = useDucky();
  const card = useRef<HTMLElement>(null);
  const change = useLessonChange(project.id);
  const { lesson } = change;
  const focus = useKeptFocus<HTMLDivElement>(".lesson-place");
  useEffect(() => {
    if (!lesson || spot !== lesson.id) return;
    card.current?.focus({ preventScroll: true });
    card.current?.scrollIntoView();
    arrived();
  }, [spot]);
  return (
    <div {...focus}>
      {/* It takes the focus when the card goes. */}
      <div className="lesson-place" tabIndex={-1}>
        {lesson && needsDecision(lesson) && (
          <Card {...{ card, change, lesson, project }} />
        )}
      </div>
    </div>
  );
}

function Card({
  card,
  change,
  lesson,
  project,
}: {
  card: RefObject<HTMLElement | null>;
  change: LessonChange;
  lesson: Lesson;
  project: DuckyProject;
}) {
  const { showWorkflow } = useDucky();
  const { rules, state } = lesson;
  const [tone, status] =
    state.kind === "stopped"
      ? ["waiting", `Stopped ${ago(state.at).replace(/^now$/, "just now")}`]
      : decisionOf(lesson);
  return (
    <section
      className="lesson"
      aria-label="Rules from the reviews"
      tabIndex={-1}
      ref={card}
    >
      <h2>
        Rules from the reviews
        {rules.length > 0 && <code>{rules.length}</code>}
        <Status tone={tone}>{status}</Status>
      </h2>
      <div className="panel">
        {state.kind === "stopped" ? (
          <Stopped
            {...{ lesson, change }}
            reason={state.reason}
            restart={() => showWorkflow(true)}
          />
        ) : (
          <Proposals key={lesson.id} {...{ lesson, change, project }} />
        )}
      </div>
    </section>
  );
}

function decisionOf({ rules }: Lesson) {
  const left = rules.filter((r) => !r.answer).length;
  if (left) return ["waiting", `${left} to decide`];
  return acceptedIn({ rules }).length
    ? ["passed", "Ready to apply"]
    : ["idle", "All refused"];
}

export const Failed = ({ failed }: Pick<LessonChange, "failed">) =>
  failed && (
    <p role="alert" className="failed">
      {failed.reason}
    </p>
  );

function Stopped({
  lesson,
  change: { act, busy, failed },
  reason,
  restart,
}: {
  lesson: Lesson;
  change: LessonChange;
  reason: string;
  restart: () => void;
}) {
  return (
    <div className="lesson-part">
      <p>
        The agent that reads the reviews gave no proposal.{" "}
        <span className="waiting">{reason}</span>
      </p>
      <div className="lesson-actions">
        <button
          className="secondary"
          aria-disabled={busy}
          onClick={() => act({ type: "close", id: lesson.id })}
        >
          <X />
          Close
        </button>
        <button className="secondary" onClick={restart}>
          Open Workflow
        </button>
      </div>
      <Failed failed={failed} />
    </div>
  );
}

function Proposals({
  lesson,
  change: { act, busy, failed },
  project,
}: {
  lesson: Lesson;
  change: LessonChange;
  project: DuckyProject;
}) {
  const { data, show } = useDucky();
  const { id, pulls, rules } = lesson;
  const texts = useTexts(lesson);
  const ofRule = failed?.request.type === "decide" && failed.request.rule;
  const [unsaved] = texts.unsaved;
  const problem =
    applyProblem(lesson) ??
    (unsaved
      ? `Save your text of rule ${unsaved} first.`
      : projectProblem(project, data));
  const decide = (rule: LessonRule, answer: LessonRule["answer"]) => {
    // Only new words, so an old page does not bring back an old text.
    const text = texts.isChanged(rule) ? texts.textOf(rule) : undefined;
    act({ type: "decide", id, rule: rule.id, answer, text }, () =>
      texts.saved(rule, text),
    );
  };
  return (
    <>
      <p className="lesson-part">
        An agent read the comments of{" "}
        {counted(pulls.length, "merged pull request")}. Nothing changes in the
        project before you merge the pull request that{" "}
        <b className="name">Apply</b> opens.
      </p>
      <ol>
        {rules.map((rule, i) => (
          <Rule
            key={rule.id}
            rule={rule}
            number={i + 1}
            repository={project.repository}
            text={texts.textOf(rule)}
            changed={texts.isChanged(rule)}
            write={(text) => texts.write(rule, text)}
            undo={() => texts.write(rule, rule.text)}
            decide={(answer) => decide(rule, answer)}
            failed={ofRule === rule.id ? failed : undefined}
          />
        ))}
      </ol>
      <div className="lesson-part">
        <Failed failed={ofRule ? undefined : failed} />
        <div className="lesson-actions">
          <button
            className="primary"
            disabled={!!problem}
            // A disabled button would lose the focus.
            aria-disabled={busy || !!problem}
            onClick={() => !busy && show({ kind: "launch", lessons: lesson })}
          >
            <Rocket />
            Apply
          </button>
          <button
            className="secondary"
            aria-disabled={busy}
            onClick={() => act({ type: "close", id })}
          >
            <X />
            Close
          </button>
        </div>
        <Reason>{problem}</Reason>
        <small className="muted block">
          <b className="name">Close</b> drops the proposals and applies nothing,
          and you cannot undo it. The rules that you refused stay refused.
        </small>
      </div>
    </>
  );
}

const titles = {
  test: "Add a test",
  check: "Add an automatic check",
  text: "Add a text",
};

const answers = {
  accepted: { tone: "passed", label: "Accepted" },
  refused: { tone: "idle", label: "Refused" },
};

function Rule({
  rule,
  number,
  repository,
  text,
  changed,
  write,
  undo,
  decide,
  failed,
}: {
  rule: LessonRule;
  number: number;
  repository: string;
  // In the words of the owner, also those that are not saved yet.
  text: string;
  changed: boolean;
  write: (text: string) => void;
  undo: () => void;
  decide: (answer: LessonRule["answer"]) => void;
} & Pick<LessonChange, "failed">) {
  const { answer, file } = rule;
  const noteId = useId();
  const blank = !text.trim();
  const { tone, label } = answer
    ? answers[answer]
    : { tone: "waiting", label: "To decide" };
  const choice = (value: "accepted" | "refused") => ({
    className: "secondary",
    disabled: blank,
    "aria-pressed": answer === value,
    // A second click takes the answer back.
    onClick: () => decide(answer === value && !changed ? undefined : value),
  });
  return (
    <li className="lesson-part">
      <div className="lesson-head">
        <h3>
          {number}.{" "}
          {rule.type === "add" ? titles[rule.how] : "Remove this rule"}
        </h3>
        <Status tone={tone}>{label}</Status>
      </div>
      <textarea
        aria-label={`Text of rule ${number}`}
        aria-describedby={changed || blank ? noteId : undefined}
        maxLength={ruleTextLimit}
        value={text}
        onChange={(e) => write(e.target.value)}
      />
      {(changed || blank) && (
        <div className="lesson-unsaved" id={noteId}>
          <small className="waiting">
            {blank
              ? "Write the rule first."
              : answer
                ? "Your text is not saved yet."
                : "Your text is saved when you accept or refuse."}
          </small>
          {answer && !blank && (
            <button
              className="secondary"
              aria-label={"Save the text of rule " + number}
              onClick={() => decide(answer)}
            >
              <Save />
              Save the text
            </button>
          )}
          <button
            className="textbtn"
            aria-label={"Undo the text of rule " + number}
            onClick={undo}
          >
            <Undo2 />
            Undo
          </button>
        </div>
      )}
      <p>
        <small>File</small> <code>{file}</code>
      </p>
      {rule.type === "add" ? (
        <Avoided {...{ rule, repository }} />
      ) : (
        <p>
          <small>Why</small> {rule.reason}
        </p>
      )}
      {rule.type === "add" && rule.again && (
        <p className="waiting">
          You refused it before, and twice as many comments are about it now.
        </p>
      )}
      <div className="lesson-actions">
        <button {...choice("accepted")} aria-label={"Accept rule " + number}>
          <Check />
          Accept
        </button>
        <button {...choice("refused")} aria-label={"Refuse rule " + number}>
          <X />
          Refuse
        </button>
      </div>
      <Failed failed={failed} />
    </li>
  );
}

const fewLinks = 8;

// The comments that would not have been needed. Ducky does not have their text.
function Avoided({
  rule,
  repository,
}: {
  rule: Extract<LessonRule, { type: "add" }>;
  repository: string;
}) {
  const [all, setAll] = useState(false);
  const comments = rule.comments.toSorted(
    (a, b) =>
      b.pull - a.pull ||
      String(a.id).localeCompare(String(b.id), "en", { numeric: true }),
  );
  const more = comments.length - fewLinks;
  return (
    <div className="lesson-comments">
      <p>
        It would have avoided {counted(comments.length, "comment")} in{" "}
        {counted(pullsOf(rule).length, "pull request")}.
      </p>
      <ul aria-label="Comments">
        {comments.slice(0, all ? undefined : fewLinks).map(({ id, pull }) => (
          <li key={id}>
            {typeof id === "number" ? (
              <PullLink
                url={`https://github.com/${repository}/pull/${pull}#discussion_r${id}`}
                number={pull}
              />
            ) : (
              // It is a finding of a review in Ducky, so GitHub has no comment.
              <span className="muted">#{pull}, in Ducky</span>
            )}
          </li>
        ))}
        {more > 0 && !all && (
          <li>
            <button className="textbtn" onClick={() => setAll(true)}>
              Show {more} more
            </button>
          </li>
        )}
      </ul>
    </div>
  );
}
