import { FlaskConical } from "lucide-react";
import { linesAfter, resultWords } from "../../shared/compass.ts";
import { learnerOf } from "../../shared/lessons.ts";
import {
  compassLimits,
  type CompassView,
  type ShownTest,
} from "../../shared/schema/compass.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { useDucky } from "../lib/ducky.ts";
import { counted } from "../lib/results.ts";
import { ago, projectProblem } from "../lib/work.ts";
import { CompassFailed } from "./CompassLine.tsx";
import { Explain } from "./Explain.tsx";
import { Reason, Status } from "./ui.tsx";
import { type CompassChange } from "./useCompass.ts";

// Whether the bots choose as the owner does.
export function TestPart({
  change,
  project,
  view: { files, kept, projectId, proposal, test },
}: {
  change: CompassChange;
  project: DuckyProject;
  view: CompassView;
}) {
  const { data } = useDucky();
  const { act, busy, failed } = change;
  const isRunning =
    test?.state.kind === "writing" || test?.state.kind === "testing";
  const hasAccepted =
    proposal?.state.kind === "proposed" &&
    proposal.principles.some((l) => l.answer === "accepted") &&
    linesAfter(proposal.principles).length > 0;
  const isReady = files.principles.state === "ready";
  const problem = !learnerOf(data.bots, project.sourceId)
    ? "This project has no Assistant."
    : isRunning
      ? "A test runs already."
      : projectProblem(project, data);
  const button = (label: string, main: boolean, from?: string) => (
    <button
      className={main ? "primary" : "secondary"}
      disabled={!!problem}
      aria-disabled={busy || !!problem}
      onClick={() => act({ type: "test", projectId, proposal: from })}
    >
      <FlaskConical />
      {label}
    </button>
  );
  return (
    <section aria-label="Test">
      <div className="lesson-state">
        <h3>
          Do the bots choose like you?
          <Explain of="compassTest" />
        </h3>
        <State test={test} />
      </div>
      <div className="panel lesson-part">
        {test?.state.kind === "stopped" && (
          <p className="waiting">{test.state.reason}</p>
        )}
        {test?.state.kind === "done" && <Result {...{ change, test }} />}
        <p className="muted">
          {kept
            ? `${counted(kept, "decision")} ${kept === 1 ? "is" : "are"} kept aside for a test. No proposal has them.`
            : `Nothing is kept aside yet. A test needs ${compassLimits.tested} decisions, and Ducky keeps some when it proposes.`}
        </p>
        {isReady || hasAccepted ? (
          <div className="lesson-actions">
            {hasAccepted &&
              button("Test what you accepted", false, proposal!.id)}
            {isReady && button("Test the principles", false)}
          </div>
        ) : (
          <p>There are no principles to test yet.</p>
        )}
        {(isReady || hasAccepted) && (
          <Reason projectId={projectId}>{problem}</Reason>
        )}
        <CompassFailed failed={failed} of={(r) => r.type === "test"} />
      </div>
    </section>
  );
}

function State({ test }: { test?: ShownTest }) {
  switch (test?.state.kind) {
    case "writing":
      return <Status tone="running">An agent writes the situations</Status>;
    case "testing":
      return <Status tone="running">Another agent answers them</Status>;
    case "done":
      return (
        <Status tone={test.old ? "waiting" : "passed"}>
          {test.old
            ? "Old: the principles changed since"
            : `Tested ${ago(test.state.at).replace(/^now$/, "just now")}`}
        </Status>
      );
    case "stopped":
      return (
        <Status tone="waiting">
          {test.state.few ? "Not tested" : "The test stopped"}
        </Status>
      );
  }
  return <Status tone="idle">Not tested</Status>;
}

// The numbers of a test, and each situation where the agent chose something else.
function Result({
  change: { act, busy, failed },
  test,
}: {
  change: CompassChange;
  test: ShownTest;
}) {
  const { cases, from, id } = test;
  const judge = (one: string, wrong: "principle" | "answer") => () =>
    act({ type: "judge", test: id, case: one, wrong });
  return (
    <>
      <p>
        <b className="name">{resultWords(test)}</b>
        {from !== "file" && (
          <span className="muted"> · before the pull request</span>
        )}
      </p>
      {cases.length > 0 && (
        <ol className="compass-cases" aria-label="Different from you">
          {cases.map(
            ({ bot, id: one, judged, owner, principle, situation }) => (
              <li key={one}>
                <p>{situation}</p>
                <dl className="compass-text">
                  <div>
                    <dt>You</dt>
                    <dd>{owner}</dd>
                  </div>
                  <div>
                    <dt>The agent</dt>
                    <dd>
                      {bot}
                      {principle && (
                        <span className="muted"> · {principle}</span>
                      )}
                    </dd>
                  </div>
                </dl>
                {judged ? (
                  <small className="muted block">
                    {judged === "principle"
                      ? "The principle is wrong. The next proposals correct it."
                      : "Your old answer does not count any more."}
                  </small>
                ) : (
                  <div
                    className="lesson-actions"
                    role="group"
                    aria-label="What is wrong?"
                  >
                    <button
                      className="secondary"
                      aria-disabled={busy}
                      onClick={judge(one, "principle")}
                    >
                      The principle is wrong
                    </button>
                    <button
                      className="secondary"
                      aria-disabled={busy}
                      onClick={judge(one, "answer")}
                    >
                      My old answer is wrong
                    </button>
                  </div>
                )}
                <CompassFailed
                  failed={failed}
                  of={(r) => r.type === "judge" && r.case === one}
                />
              </li>
            ),
          )}
        </ol>
      )}
    </>
  );
}
