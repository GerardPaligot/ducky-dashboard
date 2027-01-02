import { hasCode } from "../../shared/tasks.ts";
import { ChevronRight, CopyPlus, Plus, Users } from "lucide-react";
import { useId, useState } from "react";
import { byCost } from "../../shared/costs.ts";
import { botsOf } from "../../shared/bots.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { canReview, type KindId } from "../../shared/schema/kinds.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { teamsWithBots } from "../../shared/team.ts";
import { firstLook } from "../../shared/first-bot.ts";
import { useBotChange } from "../lib/bots.ts";
import { useDucky } from "../lib/ducky.ts";
import { dayText } from "../lib/results.ts";
import { setupFor } from "../lib/setup.ts";
import { isTeam } from "../lib/team.ts";
import { toolsOf } from "../../shared/state/work.ts";
import { placeOf } from "./Accounts.tsx";
import { AgentFields, SetupLine, useAgentChoice } from "./AgentFields.tsx";
import { concurrency, Uses } from "./BotForm.tsx";
import {
  BotCost,
  BotResult,
  forEach,
  useBotNumbers,
  type BotNumbers,
} from "./BotNumbers.tsx";
import { BotState, setupKey } from "./BotState.tsx";
import { HarnessSetting } from "./Harness.tsx";
import { MergedBots } from "./MergedBots.tsx";
import { NewNames } from "./NewNames.tsx";
import { BesideName, BotPicture, BotTag } from "./BotTag.tsx";
import { firstOrchestrator } from "./OrchestratorSelect.tsx";
import { Reviewers } from "./Reviewers.tsx";
import { estimate } from "./TaskCosts.tsx";
import { BotStanding, Following, standingOf } from "./Following.tsx";

export const ProjectBots = ({ project }: { project: DuckyProject }) =>
  // Nothing works with a bot of the team itself.
  isTeam(project) ? (
    <Bots project={project} />
  ) : (
    <>
      <CountedBots project={project} />
      <HarnessSetting project={project} />
      {hasCode(project) && <Reviewers project={project} />}
    </>
  );

const CountedBots = ({ project }: { project: DuckyProject }) => (
  <Bots project={project} numbers={useBotNumbers(project.id)} />
);

const orders = { name: "Name", cost: "Cost" };

type Order = keyof typeof orders;

// Those that did not work come last in the order of the costs.
function sorted(bots: Bot[], order: Order, numbers?: BotNumbers) {
  const byName = bots.toSorted((a, b) => a.name.localeCompare(b.name));
  if (order === "name" || !numbers) return byName;
  const costOf = (bot: Bot) => numbers.of(bot)?.cost;
  const isUsed = (bot: Bot) => Number(!!numbers.of(bot));
  return byName.sort(
    (a, b) => isUsed(b) - isUsed(a) || byCost(costOf(a), costOf(b)),
  );
}

function Bots({
  project,
  numbers,
}: {
  project: DuckyProject;
  numbers?: BotNumbers;
}) {
  const sortId = useId();
  const [order, setOrder] = useState<Order>("name");
  const { data, show } = useDucky();
  const { sourceId } = project;
  const bots = botsOf(data.bots, sourceId);
  const inTeam = isTeam(project);
  const standing = inTeam ? undefined : standingOf(data, sourceId);
  const teams = inTeam || standing ? [] : teamsWithBots(data);
  const [only] = teams.length === 1 ? teams : [];
  const followIt = only ? `Follow ${only.name}` : "Choose a team";
  const names = only ? botsOf(data.bots, only.id) : teams;
  const follow = () => show({ kind: "followTeam", sourceIds: [sourceId] });
  return (
    <section>
      <h2>
        Bots<code>{bots.length}</code>
        <button
          className="secondary ml-auto"
          onClick={() => show({ kind: "editBot", project })}
        >
          <Plus />
          New bot
        </button>
      </h2>
      <p className="muted">{concurrency}</p>
      {!inTeam && bots.length > 0 && (
        <div className="team-actions">
          <button
            className="secondary"
            onClick={() =>
              show({
                kind: "asTeam",
                source: { id: sourceId, name: project.name },
              })
            }
          >
            <CopyPlus />
            Use as a team
          </button>
          {teams.length > 0 && (
            <button className="secondary" onClick={follow}>
              <Users />
              {followIt}
            </button>
          )}
        </div>
      )}
      {standing && <Following {...{ project, standing }} />}
      <NewNames project={project} />
      <MergedBots project={project} bots={bots} />
      {numbers && bots.length > 0 && (
        <div className="bot-order">
          <p className="muted">
            Each cost and result is from the last 30 days.{" "}
            {!numbers.isWhole && (
              <>
                But Ducky counts the results only since{" "}
                {dayText(numbers.since!)}, and the costs are older.{" "}
              </>
            )}
            {forEach} {estimate}
          </p>
          <span className="scope" role="group" aria-labelledby={sortId}>
            <small id={sortId}>Sort by</small>
            {(Object.keys(orders) as Order[]).map((id) => (
              <button
                key={id}
                aria-pressed={id === order}
                onClick={() => setOrder(id)}
              >
                {orders[id]}
              </button>
            ))}
          </span>
          {numbers.state}
        </div>
      )}
      {bots.length ? (
        <div className="panel">
          {(numbers ? sorted(bots, order, numbers) : bots).map((bot) => (
            <button
              key={bot.id}
              className="row bot"
              onClick={() => show({ kind: "bot", project, id: bot.id })}
            >
              <BotPicture picture={bot.picture} />
              <span>
                <b>{bot.name}</b>
                <BesideName bot={bot} />
                {standing && <BotStanding id={bot.id} standing={standing} />}
                {numbers && <BotResult bot={bot} numbers={numbers} />}
                <BotState key={setupKey(bot)} bot={bot} project={project} />
              </span>
              {numbers && <BotCost bot={bot} numbers={numbers} />}
              <ChevronRight />
            </button>
          ))}
        </div>
      ) : (
        <>
          {teams.length > 0 && (
            <div className="panel add-team">
              <p>
                {only
                  ? "Use your usual bots and workflow, and get each later change of them:"
                  : "Use the bots and the workflow of one of your teams, and get each later change of them:"}{" "}
                {new Intl.ListFormat("en").format(names.map((n) => n.name))}.
              </p>
              <button className="primary" onClick={follow}>
                <Users />
                {followIt}
              </button>
            </div>
          )}
          <SuggestedBots project={project} />
        </>
      )}
    </section>
  );
}

// The three bots that most projects need, with the choices saved in this project.
function SuggestedBots({ project }: { project: DuckyProject }) {
  const { report } = useDucky();
  const implementer = useSuggested(project, "implementer");
  const reviewer = useSuggested(project, "reviewer");
  const architect = useSuggested(project, "architect");
  const posts = hasCode(project);
  const all = [implementer, reviewer, architect];
  const change = useBotChange(() => report("Three bots created"));
  const bots = all.flatMap(({ bot }) => (bot ? [bot] : []));
  return (
    <>
      <p>This project has no bots yet. Ducky suggests these three.</p>
      <div className="suggested-bots launch-form">
        {all.map(({ look, kind, choice }) => (
          <fieldset
            key={kind}
            className="panel"
            aria-label={look.name}
            disabled={change.isPending}
          >
            <b>
              <BotTag bot={look} />
              <BesideName bot={{ ...look, kind }} />
            </b>
            <Uses kind={kind} stays={!posts} />
            <small className="block muted wrap-anywhere">
              <SetupLine choice={choice} />
            </small>
            {/* Ducky never guesses an account. */}
            {(choice.problem || choice.changed) && (
              <AgentFields choice={choice} />
            )}
            {posts && canReview(kind) && (
              <small className="block">
                It posts no comment. You can change that in its settings.
              </small>
            )}
          </fieldset>
        ))}
      </div>
      {change.error && (
        <p role="alert" className="failed">
          {change.error.message}
        </p>
      )}
      <button
        className="primary"
        disabled={bots.length < all.length || change.isPending}
        onClick={() => change.mutate({ type: "save", bots })}
      >
        Create all three
      </button>
    </>
  );
}

function useSuggested(project: DuckyProject, kind: KindId) {
  const { data } = useDucky();
  const { sourceId } = project;
  const tools = toolsOf(data, sourceId);
  const [id] = useState(() => crypto.randomUUID());
  const choice = useAgentChoice({
    tools,
    place: placeOf(sourceId),
    initial: () => setupFor(data, { sourceId, kind }, firstOrchestrator(tools)),
  });
  const { account } = choice.accounts;
  const look = firstLook(data.bots ?? [], sourceId, kind);
  const bot: Bot | undefined =
    account && !choice.blocked
      ? {
          id,
          sourceId,
          ...look,
          kind,
          settings: { ...choice.value, account: account.id },
          // Others can read them, so the owner turns them on.
          comments: false,
        }
      : undefined;
  return { kind, look, choice, bot };
}
