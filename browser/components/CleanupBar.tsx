import { toolNames } from "../../services/index.ts";
import { Check, Trash2 } from "lucide-react";
import { useEffect, useRef } from "react";
import {
  type Worktree,
  type WorktreeSizes,
} from "../../shared/schema/worktrees.ts";
import {
  are,
  plural,
  resultText,
  sizeText,
  type Result,
} from "../lib/worktrees.ts";
import { ClickNote } from "./ClickNotes.tsx";
import { Reason } from "./ui.tsx";

type Sizes = WorktreeSizes["sizes"];

// What the button deletes. It is the only confirmation.
function explain(selected: Worktree[], hidden: number, sizes: Sizes) {
  const folders = selected.filter((w) => w.group !== "missing");
  const missing = selected.length - folders.length;
  const recent = selected.filter((w) => w.group === "recent").length;
  const known = folders.flatMap((w) => sizes[w.id] ?? []);
  const unknown = folders.length - known.length;
  const talks = folders.flatMap((w) =>
    w.agents.filter((a) => a.talk !== undefined),
  ).length;
  const notes = [
    hidden > 0 && `The filter hides ${hidden} of them.`,
    recent > 0 &&
      (recent === 1
        ? "1 is from In use, because it was"
        : `${recent} are from In use, because they were`) +
        " used in the last 7 days.",
    unknown > 0 &&
      `The total is partial, because ${are(unknown, "size")} not known.`,
    folders.length > 0 &&
      `Everything in ${folders.length === 1 ? "this folder" : "these folders"} is deleted, with the files that Git ignores, such as local settings.`,
    folders.some((w) => w.manager) &&
      toolNames("and") + " close the agents and terminals there.",
    talks > 0 &&
      `${talks === 1 ? "A conversation" : `${talks} conversations`} with the Chief of Staff ${talks === 1 ? "goes" : "go"} away with ${folders.length === 1 ? "it" : "them"}, and nobody can read ${talks === 1 ? "it" : "them"} any more.`,
    missing > 0 &&
      `Git forgets the ${missing === 1 ? "one" : missing} whose folder is missing.`,
    "The branches stay.",
  ];
  return {
    size: known.length
      ? sizeText(known.reduce((sum, size) => sum + size, 0))
      : unknown
        ? "Size unknown"
        : "",
    notes: notes.filter(Boolean).join(" "),
  };
}

// Stays at the bottom of the screen while there is something to confirm, to wait for or
// to read.
export function CleanupBar({
  selected,
  hidden,
  sizes = {},
  results,
  running,
  busy,
  left,
  disabled,
  form,
  clear,
  confirm,
  dismiss,
}: {
  selected: Worktree[];
  // How many of them the filter hides.
  hidden: number;
  sizes?: Sizes;
  results: Result[];
  running: boolean;
  // Why nothing can be removed now.
  busy?: string;
  // The titles that a new check took out of the selection.
  left: string[];
  disabled: boolean;
  // Where the failure of a removal belongs.
  form: string;
  clear(): void;
  confirm(): void;
  dismiss(): void;
}) {
  const done = useRef<HTMLButtonElement>(null);
  // The button that had the focus is gone, unless the owner went on to something else.
  useEffect(() => {
    if (!running) return;
    return () => {
      if (document.activeElement === document.body) done.current?.focus();
    };
  }, [running]);
  const { size, notes } = explain(selected, hidden, sizes);
  const count = running ? results.length : selected.length;
  const removed = running ? [] : results.filter((r) => r.state === "removed");
  const step = results.filter((r) => r.state !== "waiting").length;
  return (
    <div className="cleanup">
      <div role="status">
        {left.length > 0 && (
          <p>
            {left.join(", ")} left the selection, because{" "}
            {left.length === 1
              ? "it changed since you selected it."
              : "they changed since you selected them."}
          </p>
        )}
        {results.length > 0 && !running && (
          <p>
            <span>{resultText(results)}</span>
            <button ref={done} className="textbtn" onClick={dismiss}>
              <Check /> Dismiss
            </button>
          </p>
        )}
        <Reason>{busy}</Reason>
      </div>
      {removed.length > 0 && (
        <details>
          <summary>Show the removed worktrees</summary>
          <ul>
            {removed.map(({ worktree: { id, title } }) => (
              <li key={id}>{title}</li>
            ))}
          </ul>
        </details>
      )}
      <ClickNote form={form} isHere />
      {count > 0 && (
        <div className="confirm">
          <div>
            <p role="status">
              <b>
                {running
                  ? `Removing ${step} of ${count}…`
                  : `${count} selected`}
              </b>
              {!running && size && " · " + size}
            </p>
            {!running && <small>{notes}</small>}
          </div>
          {!running && <button onClick={clear}>Clear</button>}
          {/* It stays during the removal, so a second click hits nothing else. */}
          <button className="primary" disabled={disabled} onClick={confirm}>
            <Trash2 />
            Clean up {plural(count, "worktree")}
          </button>
        </div>
      )}
    </div>
  );
}
