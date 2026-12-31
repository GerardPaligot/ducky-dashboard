import { pullAt } from "../../shared/links.ts";
import { codeOf } from "../../services/index.ts";
import { Check, Rocket, Save, Undo2, X } from "lucide-react";
import { useId, useState } from "react";
import {
  acceptedIn,
  applyProblem,
  howNames,
  pullsOf,
} from "../../shared/lessons.ts";
import { type Lesson, type LessonRule } from "../../shared/schema/lessons.ts";
import { ruleTextLimit, type RuleHow } from "../../shared/schema/rule-parts.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { useDucky } from "../lib/ducky.ts";
import { counted } from "../lib/results.ts";
import { ago, projectProblem } from "../lib/work.ts";
import { Discuss } from "./Discuss.tsx";
import { PullLink } from "./Results.tsx";
import { Reasons } from "./RuleParts.tsx";
import { Reason, Status } from "./ui.tsx";
import { useKeptFocus } from "./useKeptFocus.ts";
import { useTexts, type LessonChange } from "./useLessons.ts";

// What an agent proposes after it read the reviews, or why it stopped.
export function LessonCard({
  change,
  lesson,
  project,
  closed,
}: {
  change: LessonChange;
  lesson: Lesson;
  project: DuckyProject;
  // After the owner dropped it.
  closed: () => void;
}) {
  const { go } = useDucky();
  const focus = useKeptFocus<HTMLDivElement>(".lesson");
  const { rules, state } = lesson;
  const [tone, status] =
    state.kind === "stopped"
      ? ["waiting", `Stopped ${ago(state.at).replace(/^now$/, "just now")}`]
      : decisionOf(lesson);
  const drop = () => change.act({ type: "close", id: lesson.id }, closed);
  return (
    <div {...focus}>
      {/* It takes the focus of a button that goes. */}
      <div className="lesson" tabIndex={-1}>
        <p className="lesson-state">
          {rules.length > 0 && counted(rules.length, "rule")}
          <Status tone={tone}>{status}</Status>
        </p>
        <div className="panel">
          {state.kind === "stopped" ? (
            <Stopped
              {...{ change, drop }}
              reason={state.reason}
              restart={() => go("Projects", project.id, "workflow")}
            />
          ) : (
            <Proposals key={lesson.id} {...{ lesson, change, drop, project }} />
          )}
        </div>
      </div>
    </div>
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

// The panel has a cross named "Close", which drops nothing.
const closeName = "Close the proposals";

function Stopped({
  change: { busy, failed },
  drop,
  reason,
  restart,
}: {
  change: LessonChange;
  drop: () => void;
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
          aria-label={closeName}
          onClick={drop}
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
  drop,
  project,
}: {
  lesson: Lesson;
  change: LessonChange;
  drop: () => void;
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
        An agent read{" "}
        {pulls.length
          ? `the comments of ${counted(pulls.length, "merged pull request")}`
          : "your corrections"}
        . Nothing changes in the project before you merge the pull request that{" "}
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
            aria-label={closeName}
            onClick={drop}
          >
            <X />
            Close
          </button>
        </div>
        <Reason projectId={project?.id}>{problem}</Reason>
        <small className="muted block">
          <b className="name">Close</b> drops the proposals and applies nothing,
          and you cannot undo it. The rules that you refused stay refused. The
          cross only closes this panel.
        </small>
      </div>
    </>
  );
}

const titles: Record<RuleHow, string> = {
  structure: "Change the structure",
  type: "Add a type",
  check: "Add an automatic check",
  test: "Add a test",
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
        <>
          <p>
            <small>Way</small> {howNames[rule.how]}
          </p>
          <Reasons rule={rule} />
          {rule.comments.length > 0 && <Avoided {...{ rule, repository }} />}
          {!!rule.corrections?.length && (
            <p>
              It comes from {counted(rule.corrections.length, "correction")} of
              yours
              {rule.corrections.some((c) => c.never) &&
                ", with Never again on it"}
              .
            </p>
          )}
        </>
      ) : (
        <p>
          <small>Why</small> {rule.reason}
        </p>
      )}
      {rule.type === "add" && rule.again && (
        <p className="waiting">
          You refused it before, and there is more about it now.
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
        <Discuss
          name={`rule ${number}`}
          about={{ kind: "rule", value: rule }}
        />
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
                url={codeOf(repository).pull.comment(
                  pullAt(repository, pull),
                  id,
                )}
                number={pull}
              />
            ) : (
              // It is a finding of a review in Ducky, so the pull request has no comment.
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
