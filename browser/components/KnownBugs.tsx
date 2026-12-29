import { type KnownBug } from "../../shared/schema/bug-tests.ts";
import { counted } from "../lib/results.ts";
import { PullLink } from "./Results.tsx";
import { CostBot } from "./TaskCosts.tsx";
import { type BugTestChange } from "./useBugTests.ts";

// The bugs that a test looks for. The owner can take one out.
export function KnownBugs({
  projectId,
  bugs,
  change,
}: {
  projectId: string;
  bugs: KnownBug[];
  change: BugTestChange;
}) {
  const used = bugs.filter((b) => b.usable && !b.takenOut).length;
  return (
    <details className="known-bugs">
      <summary>
        Known bugs{" "}
        <span className="muted">
          {used === bugs.length ? used : `${used} of ${bugs.length} count`}
        </span>
      </summary>
      <p className="muted">
        A bug that a bot of this project found, that was judged a real bug and
        fixed. You can take out one that is no real bug, or that is there twice.
      </p>
      {!bugs.length && <p className="empty">No bug is known yet.</p>}
      <ul aria-label="Known bugs">
        {bugs.map(
          ({ findings, foundBy, pull, reason, takenOut, url, usable }) => (
            <li key={findings.join()} className={takenOut ? "out" : undefined}>
              <PullLink url={url} number={pull} />
              <span>
                {foundBy.length ? (
                  <>
                    Found by{" "}
                    {foundBy.map((id, i) => (
                      <span key={id}>
                        {i > 0 && ", "}
                        <CostBot botId={id} />
                      </span>
                    ))}
                  </>
                ) : (
                  "Ducky does not know who found it"
                )}
                <small>
                  {[
                    counted(findings.length, "finding"),
                    takenOut && "Taken out",
                    !usable && reason,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
              </span>
              <button
                className="textbtn"
                aria-label={`${takenOut ? "Put back" : "Take out"} the bug of #${pull}, ${counted(findings.length, "finding")}`}
                aria-disabled={change.isPending}
                onClick={() => {
                  if (!change.isPending)
                    change.mutate({
                      ...{ type: "bug", projectId, pull, findings },
                      out: !takenOut,
                    });
                }}
              >
                {takenOut ? "Put back" : "Take out"}
              </button>
            </li>
          ),
        )}
      </ul>
    </details>
  );
}
