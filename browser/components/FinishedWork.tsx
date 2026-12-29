import { useMutation } from "@tanstack/react-query";
import { Check, Copy, FolderOpen } from "lucide-react";
import { lastCheck } from "../../shared/final.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { remote, send } from "../lib/connection.ts";
import { useCopy } from "../lib/copy.ts";
import { useDucky } from "../lib/ducky.ts";
import { type useWorkflowChange } from "../lib/workflows.ts";
import { useWrittenDone } from "../lib/written.ts";

// The work of a project without a code service. It ends on this Mac, and Ducky does not
// merge it.

export function DoneButton({
  run,
  change: { act, busy },
  main,
  label,
}: {
  run: ShownRun;
  change: ReturnType<typeof useWorkflowChange>;
  main?: boolean;
  // For a list, where the title is on another line.
  label?: string;
}) {
  return (
    <button
      className={main ? "primary" : "secondary"}
      aria-label={label}
      disabled={busy}
      onClick={() => act({ type: "done", id: run.id })}
    >
      <Check />
      Done
    </button>
  );
}

// What the owner needs to take the work: its branch, its last commit, its files and its
// folder.
export function FinishedWork({ run }: { run: ShownRun }) {
  const end = run.local?.end;
  if (!end) return null;
  const { branch, commit, count, files } = end;
  const toTry = lastCheck(run)?.answer?.toTry;
  return (
    <>
      <dl className="facts finished-work">
        <div>
          <dt>Branch</dt>
          <dd>
            <code>{branch}</code>
          </dd>
        </div>
        <div>
          <dt>Last commit</dt>
          <dd>
            <code title={commit}>{commit.slice(0, 7)}</code>
          </dd>
        </div>
      </dl>
      <details className="more">
        <summary>
          {count === 1 ? "1 changed file" : `${count} changed files`}
        </summary>
        <ul className="finished-files">
          {files.map((file) => (
            <li key={file}>
              <code>{file}</code>
            </li>
          ))}
        </ul>
        {count > files.length && <p>And {count - files.length} more.</p>}
      </details>
      {toTry && (
        <p>
          <b>To try yourself</b> {toTry}
        </p>
      )}
    </>
  );
}

// How the owner takes it.
export function TakeWork({ run }: { run: ShownRun }) {
  const { notify, report } = useDucky();
  const copy = useCopy("Branch name copied");
  const { mutate, isPending } = useMutation({
    mutationFn: () =>
      send(
        "/api/workflows/folder",
        { id: run.id },
        "The folder was not opened.",
      ),
    onSuccess: () => report("Folder opened on this Mac"),
    onError: (error) => notify(error.message, true),
  });
  const end = run.local?.end;
  if (!end) return null;
  return (
    <>
      {/* Only the Mac can show it. */}
      {end.path && !remote && (
        <button
          className="secondary"
          disabled={isPending}
          onClick={() => mutate()}
        >
          <FolderOpen />
          Open the folder
        </button>
      )}
      <button className="secondary" onClick={() => copy(end.branch)}>
        <Copy />
        Copy the branch name
      </button>
    </>
  );
}

// For work that the owner wrote in Ducky, when no workflow has its end.
export function WrittenDone({ id, main }: { id: string; main?: boolean }) {
  const { busy, done, error } = useWrittenDone();
  return (
    <>
      <button
        className={main ? "primary" : "secondary"}
        disabled={busy}
        onClick={() => done(id)}
      >
        <Check />
        Done
      </button>
      {error && (
        <span role="alert" className="failed">
          {error.message}
        </span>
      )}
    </>
  );
}
