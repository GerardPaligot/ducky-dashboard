import { FlaskConical, Square } from "lucide-react";
import { useState } from "react";
import {
  agentsOf,
  noMatcher,
  sameVersion,
  versionOf,
} from "../../shared/bug-tests.ts";
import { learnerOf } from "../../shared/lessons.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import {
  fewestBugs,
  mostCases,
  type ShownBugTest,
  type ShownBugTests,
} from "../../shared/schema/bug-tests.ts";
import { instructionLimit } from "../../shared/schema/launch.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { moneyText } from "../lib/costs.ts";
import { useDucky } from "../lib/ducky.ts";
import { counted } from "../../shared/state/stage-line.ts";
import { projectProblem, toolsOf } from "../../shared/state/work.ts";
import { placeOf } from "./Accounts.tsx";
import { AgentFields, useAgentChoice } from "./AgentFields.tsx";
import { setupKey } from "./BotState.tsx";
import { BugTestResult } from "./BugTestResult.tsx";
import { Choose } from "./Choose.tsx";
import { Explain } from "./Explain.tsx";
import { KnownBugs } from "./KnownBugs.tsx";
import { LimitLink } from "./Limits.tsx";
import { GoesOn } from "./Quotas.tsx";
import { CostState } from "./TaskCosts.tsx";
import { Reason, Status } from "./ui.tsx";
import {
  useBugTestChange,
  useBugTests,
  type BugTestChange,
} from "./useBugTests.ts";

type About = { project: DuckyProject; bot: Bot };

// What a reviewer finds of the bugs that its project knows, as it is or with a change.
export function BugTests({ project, bot }: About) {
  const { data, error, refetch } = useBugTests(project.id, bot.id);
  const change = useBugTestChange();
  if (!data)
    return (
      <CostState error={error} retry={() => void refetch()} what="known bugs" />
    );
  const running = data.tests.find((t) => t.state.kind === "running");
  const last = data.tests.find((t) => t.state.kind !== "running");
  return (
    <div className="bug-tests">
      {error && <CostState error={error} retry={() => void refetch()} />}
      {running && (
        <Running test={running} projectId={project.id} change={change} />
      )}
      {last && <BugTestResult {...{ project, bot, change }} test={last} />}
      {!running &&
        (data.missing > 0 ? (
          <p className="empty">
            A test needs {fewestBugs} known bugs.{" "}
            {data.missing === 1 ? "1 is" : `${data.missing} are`} missing.
          </p>
        ) : (
          // Another setup fills the form again.
          <NewTest
            key={setupKey(bot) + bot.instructions}
            {...{ project, bot, change, data }}
          />
        ))}
      {change.error && (
        <p role="alert" className="failed">
          {change.error.message}
        </p>
      )}
      <KnownBugs projectId={project.id} bugs={data.bugs} change={change} />
    </div>
  );
}

function Running({
  test: { compared, id, pulls, state, working },
  projectId,
  change,
}: {
  test: ShownBugTest;
  projectId: string;
  change: BugTestChange;
}) {
  const { note, queue } = state.kind === "running" ? state : {};
  return (
    <section className="bug-test" aria-label="Test that runs">
      <h3>Test that runs</h3>
      <p>
        <Status tone={working || !note ? "running" : "waiting"}>
          {compared} of {counted(pulls, "pull request")} compared
        </Status>
      </p>
      {note && (
        <p>
          {note} <GoesOn queue={queue} />
          <LimitLink queue={queue} projectId={projectId} />
        </p>
      )}
      <button
        className="secondary"
        aria-disabled={change.isPending}
        onClick={() => {
          if (!change.isPending) change.mutate({ type: "stop", id });
        }}
      >
        <Square />
        Stop
      </button>
    </section>
  );
}

// What the owner reads before the click that costs money.
function costOf(
  { price: { review, comparison } }: ShownBugTests,
  { reviews, comparisons }: ReturnType<typeof agentsOf>,
) {
  if (review === undefined) return "Ducky does not know yet what they cost.";
  const more =
    comparison === undefined
      ? ""
      : `, and similar comparisons about ${moneyText(comparison * comparisons)}`;
  return `Similar reviews cost about ${moneyText(review * reviews)}${more}.`;
}

function NewTest({
  project,
  bot,
  change,
  data,
}: About & { change: BugTestChange; data: ShownBugTests }) {
  const { data: page } = useDucky();
  const [mode, setMode] = useState<"now" | "change">("now");
  const [instructions, setInstructions] = useState(bot.instructions);
  const most = Math.min(
    mostCases,
    new Set(data.bugs.filter((b) => b.usable && !b.takenOut).map((b) => b.pull))
      .size,
  );
  const [chosen, setChosen] = useState(mostCases);
  const pulls = Math.min(chosen, most);
  // A retry after a lost answer is the same test.
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const choice = useAgentChoice({
    tools: toolsOf(page, project.sourceId),
    place: placeOf(project.sourceId),
    enabled: mode === "change",
    initial: bot.settings,
  });
  const { account } = choice.accounts;
  const settings = !choice.changed
    ? bot.settings
    : account && !choice.blocked && { ...choice.value, account: account.id };
  const next = mode === "change" && settings && { settings, instructions };
  const agents = agentsOf(pulls, mode === "change" ? 2 : 1);
  const reason =
    projectProblem(project, page) ??
    (!learnerOf(page.bots, project.sourceId)
      ? noMatcher
      : mode === "now"
        ? undefined
        : !next
          ? choice.blocked
          : sameVersion(versionOf(bot), next)
            ? "Change the instructions or the model first."
            : undefined);
  return (
    <section className="bug-test" aria-label="New test">
      <span className="name-about">
        <h3>New test</h3>
        <Explain of="bugTest" />
      </span>
      <fieldset className="launch-form" disabled={change.isPending}>
        <Choose
          name="What is tested?"
          options={[
            { value: "now", name: "As it is now" },
            { value: "change", name: "Compare with a change" },
          ]}
          value={mode}
          choose={setMode}
        />
        {mode === "change" && (
          <>
            <label>
              Instructions to test
              <textarea
                value={instructions}
                maxLength={instructionLimit.project}
                onChange={(e) => setInstructions(e.target.value)}
              />
            </label>
            <AgentFields choice={choice} />
          </>
        )}
        <label className="pull-count">
          Pull requests
          <select
            value={pulls}
            onChange={(e) => setChosen(Number(e.target.value))}
          >
            {Array.from({ length: most }, (_, i) => (
              <option key={i} value={i + 1}>
                {i + 1}
              </option>
            ))}
          </select>
        </label>
        <p>
          {counted(agents.reviews, "review")} and up to{" "}
          {counted(agents.comparisons, "comparison")} start.{" "}
          {costOf(data, agents)}
        </p>
        <button
          className="primary"
          disabled={!!reason}
          onClick={() =>
            change.mutate(
              {
                ...{ type: "start", projectId: project.id, botId: bot.id },
                ...{ requestId, pulls, change: next || undefined },
              },
              { onSuccess: () => setRequestId(crypto.randomUUID()) },
            )
          }
        >
          <FlaskConical />
          Start up to {agents.reviews + agents.comparisons} agents
        </button>
        <Reason>{reason}</Reason>
      </fieldset>
    </section>
  );
}
