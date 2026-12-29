import { Plus, X } from "lucide-react";
import { useRef, useState } from "react";
import { chiefOf, choiceOf } from "../../shared/blocked.ts";
import { mergerNames, mergingOf } from "../../shared/final.ts";
import { guarded, guardLimit } from "../../shared/schema/checks.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { teamId } from "../../shared/schema/team.ts";
import { useDucky } from "../lib/ducky.ts";
import { useWorkflowChange } from "../lib/workflows.ts";
import { Choose } from "./Choose.tsx";
import { Explain } from "./Explain.tsx";

// Who merges the finished work of a project, and what always needs the owner.
export function WhoMerges({
  project,
  checked,
  seeAnswers,
}: {
  project: DuckyProject;
  // Whether a teammate does the final check.
  checked: boolean;
  // They are in the tab Results.
  seeAnswers?: () => void;
}) {
  const { data, show } = useDucky();
  const { act, busy, error } = useWorkflowChange();
  const { sourceId } = project;
  const { by } = mergingOf(data.workflows?.merging, sourceId);
  // The owner already chose who answers, here or in My team, whatever the choice was.
  const decided = [sourceId, teamId].some((id) =>
    choiceOf(data.workflows?.answering, id),
  );
  const hasAnswers = data.workflows?.history?.some(
    (h) => h.sourceId === sourceId,
  );
  return (
    <>
      <Choose
        name="Who merges?"
        options={[
          { value: "you", name: mergerNames.you },
          { value: "lead", name: mergerNames.lead, disabled: !checked },
        ]}
        value={by}
        choose={(by) => {
          if (busy) return;
          if (by === "lead") show({ kind: "merging", project });
          else act({ type: "merging", sourceId, by });
        }}
      />
      {/* Once, for a project where the Chief of Staff already merges. */}
      {by === "lead" && !decided && chiefOf(data.bots, sourceId) && (
        <section className="offer" aria-label="Answers to blocked agents">
          <p>
            The Chief of Staff merges here. Let it also answer an agent that is
            blocked or that failed twice? Without it, that agent waits for you.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              className="primary"
              disabled={busy}
              onClick={() => act({ type: "answering", sourceId, by: "lead" })}
            >
              Let it answer too
            </button>
            <button
              className="secondary"
              disabled={busy}
              onClick={() => act({ type: "answering", sourceId, by: "you" })}
            >
              I answer them
            </button>
          </div>
        </section>
      )}
      {error && (
        <p role="alert" className="failed">
          {error.message}
        </p>
      )}
      {hasAnswers && (
        <button className="inline-action" onClick={seeAnswers}>
          See the last answers of the final check
        </button>
      )}
      {(checked || by === "lead") && <Guard sourceId={sourceId} />}
    </>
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
      <span className="name-about">
        <h4>Ducky always asks you before it merges</h4>
        <Explain of="guard" />
      </span>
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
    </section>
  );
}
