import { type Bot } from "../../shared/schema/bots.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { runsOnOf } from "../../shared/state/computers.ts";
import { useDucky } from "../lib/ducky.ts";
import { toolsOf } from "../../shared/state/work.ts";
import { AccountReason, placeOf } from "./Accounts.tsx";
import { SetupLine, useAgentChoice } from "./AgentFields.tsx";

// The setup of a bot, and what is not available any more.
export function BotState({
  bot,
  project,
}: {
  bot: Bot;
  project: Pick<DuckyProject, "sourceId">;
}) {
  const { data } = useDucky();
  const choice = useAgentChoice({
    tools: toolsOf(data, project.sourceId),
    place: placeOf(project.sourceId, runsOnOf(data, project.sourceId)),
    ...{ bot: bot.id, initial: bot.settings },
  });
  return (
    <>
      <small className="block muted">
        <SetupLine choice={choice} />
      </small>
      {choice.problem && (
        <small className="block waiting" role="status">
          <AccountReason
            wanted={
              choice.problem === choice.accountReason
                ? choice.accounts.wanted
                : undefined
            }
          >
            {choice.problem}
          </AccountReason>
        </small>
      )}
    </>
  );
}

// Another setup is another check.
export const setupKey = ({ settings }: Bot) => JSON.stringify(settings);
