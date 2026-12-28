import { ArrowUpRight, Plus, X } from "lucide-react";
import { useRef, useState } from "react";
import { asksOnly, decidesAlone } from "../../shared/asking.ts";
import { chiefOf } from "../../shared/blocked.ts";
import { mergerNames, mergingOf } from "../../shared/final.ts";
import { type Answering } from "../../shared/schema/blocks.ts";
import {
  guarded,
  guardLimit,
  type CheckHistory,
} from "../../shared/schema/checks.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { runItem } from "../../shared/workflows.ts";
import { useDucky } from "../lib/ducky.ts";
import { useWorkflowChange } from "../lib/workflows.ts";
import { FinalCheck } from "./FinalChecks.tsx";

// Who merges the finished work of a project, and what helps the owner to decide it.
export function WhoMerges({
  project,
  checked,
}: {
  project: DuckyProject;
  // Whether a teammate does the final check.
  checked: boolean;
}) {
  const { data, show } = useDucky();
  const { act, busy, error } = useWorkflowChange();
  const { sourceId } = project;
  const { by } = mergingOf(data.workflows?.merging, sourceId);
  // The owner already chose who answers, whatever the choice was.
  const decided = data.workflows?.answering?.some(
    (a) => a.sourceId === sourceId,
  );
  const history = data.workflows?.history?.find((h) => h.sourceId === sourceId);
  return (
    <>
      <label>
        Who merges?
        <select
          value={by}
          // Without a final check, only the way back stays open.
          disabled={!checked && by === "you"}
          onChange={(e) => {
            if (busy) return;
            if (e.target.value === "lead") show({ kind: "merging", project });
            else act({ type: "merging", sourceId, by: "you" });
          }}
        >
          {Object.entries(mergerNames).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <small>
        {!checked
          ? "Ducky merges nothing without a final check. Choose its bot first."
          : by === "you"
            ? "The Chief of Staff decides if the work is finished. Then the task is ready to merge, and you choose Merge. Ducky merges nothing by itself."
            : "The Chief of Staff decides if the work is finished, and Ducky merges it. Choose You to stop this. No merge starts after that, also when the answer was already given."}
      </small>
      {checked && (
        <small>
          {decidesAlone} {asksOnly}
        </small>
      )}
      {by === "lead" && !decided && (
        <OfferAnswers
          chief={!!chiefOf(data.bots, sourceId)}
          sourceId={sourceId}
        />
      )}
      {error && (
        <p role="alert" className="failed">
          {error.message}
        </p>
      )}
      {history && <History history={history} />}
      {(checked || by === "lead") && <Guard sourceId={sourceId} />}
    </>
  );
}

// Once, for a project where the Chief of Staff already merges.
function OfferAnswers({
  chief,
  sourceId,
}: {
  // Without one, nobody could answer.
  chief: boolean;
  sourceId: string;
}) {
  const { act, busy, error } = useWorkflowChange();
  if (!chief) return null;
  const choose = (by: Answering["by"]) =>
    act({ type: "answering", sourceId, by });
  return (
    <section className="offer" aria-label="Answers to blocked agents">
      <p>
        The Chief of Staff merges here. Let it also answer an agent that is
        blocked or that failed twice? Without it, that agent waits for you.
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          className="primary"
          disabled={busy}
          onClick={() => choose("lead")}
        >
          Let it answer too
        </button>
        <button
          className="secondary"
          disabled={busy}
          onClick={() => choose("you")}
        >
          I answer them
        </button>
      </div>
      {error && (
        <p role="alert" className="failed">
          {error.message}
        </p>
      )}
    </section>
  );
}

function History({
  history: { agreed, alone, last, merge },
}: {
  history: CheckHistory;
}) {
  const { card, open } = useDucky();
  return (
    <section className="check-history" aria-label="Last answers">
      <h4>
        {last.length === 1
          ? "The last answer"
          : `The last ${last.length} answers`}
      </h4>
      <p>
        {alone} of {last.length} {alone === 1 ? "was" : "were"} decided without
        you.{" "}
        {merge
          ? `${merge} ${merge === 1 ? "answer was" : "answers were"} Merge until now. You merged ${agreed} of them without asking for a change.`
          : "No answer was Merge until now."}
      </p>
      {last.map(({ check, pull, runId, title }) => {
        const entry = card(runItem(runId));
        return (
          <FinalCheck key={check.requestId} check={check} title={title}>
            {entry ? (
              <button className="inline-action" onClick={() => open(entry)}>
                Open its task
              </button>
            ) : (
              <a href={pull.url} target="_blank" rel="noreferrer">
                Open #{pull.number} <ArrowUpRight />
              </a>
            )}
          </FinalCheck>
        );
      })}
    </section>
  );
}

// The files that Ducky never merges by itself.
function Guard({ sourceId }: { sourceId: string }) {
  const { data } = useDucky();
  const { act, busy, error } = useWorkflowChange({ done: () => setPath("") });
  const { guarded: paths } = mergingOf(data.workflows?.merging, sourceId);
  const [path, setPath] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const added = path.trim();
  const problem = !added
    ? undefined
    : paths.includes(added)
      ? "It is already in the list."
      : paths.length >= guardLimit
        ? `The list is full. It takes ${guardLimit} lines.`
        : guarded.safeParse([added]).success
          ? undefined
          : "Start at the root of the repository, without a / before it.";
  const save = (next: string[]) => {
    act({ type: "guard", sourceId, guarded: next });
    // The button that was used can go away.
    field.current?.focus();
  };
  return (
    <section className="guard" aria-label="Ducky always asks you">
      <h4>Ducky always asks you before it merges</h4>
      <p>
        A change in <code>.github/</code>, a deleted test, and a change of these
        files:
      </p>
      {paths.length > 0 && (
        <ul>
          {paths.map((p) => (
            <li key={p}>
              <code>{p}</code>
              <button
                className="secondary"
                aria-label={"Remove " + p}
                disabled={busy}
                onClick={() => save(paths.filter((x) => x !== p))}
              >
                <X />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (added && !problem && !busy) save([...paths, added]);
        }}
      >
        <input
          ref={field}
          aria-label="File or folder"
          placeholder="server/storage/"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={256}
          value={path}
          onChange={(e) => setPath(e.target.value)}
        />
        <button className="secondary" disabled={!added || !!problem || busy}>
          <Plus />
          Add
        </button>
      </form>
      {(problem ?? error) && (
        <p role="alert" className="failed">
          {problem ?? error!.message}
        </p>
      )}
      <small>
        <code>server/storage/</code> is everything in this folder.{" "}
        <code>*</code> is a part of a name, so <code>*.sql</code> is every SQL
        file. <code>**</code> is any folders.
      </small>
    </section>
  );
}
