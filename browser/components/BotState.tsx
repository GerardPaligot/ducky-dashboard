import { type Bot } from "../../shared/schema/bots.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { runsOnOf } from "../lib/computers.ts";
import { useDucky } from "../lib/ducky.ts";
import { toolsOf } from "../lib/work.ts";
import { placeOf } from "./Accounts.tsx";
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
    initial: bot.settings,
  });
  return (
    <>
      <small className="block muted">
        <SetupLine choice={choice} />
      </small>
      {choice.problem && (
        <small className="block waiting" role="status">
          {choice.problem}
        </small>
      )}
    </>
  );
}

// Another setup is another check.
export const setupKey = ({ settings }: Bot) => JSON.stringify(settings);
