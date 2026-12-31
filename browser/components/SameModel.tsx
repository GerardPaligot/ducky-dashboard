import { Popover } from "@base-ui/react/popover";
import { useQuery } from "@tanstack/react-query";
import { Copy } from "lucide-react";
import { type Bot } from "../../shared/schema/bots.ts";
import { launchModels } from "../../shared/schema/launch.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { read } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { toolsOf } from "../../shared/state/work.ts";
import { Explain } from "./Explain.tsx";

// Says that a bot which judges the code has the model of the bot that writes it.
export function SameModel({
  project,
  bot,
}: {
  project: DuckyProject;
  bot: Bot;
}) {
  const { data } = useDucky();
  const as = data.sameModel?.find((s) => s.botId === bot.id)?.as;
  const writer = data.bots?.find((b) => b.id === as);
  if (!writer) return null;
  return (
    <span className="same-model">
      <Copy aria-hidden />
      Same model as {writer.name}
      <Explain of="sameModel">
        <ChangeModel project={project} bot={bot} />
      </Explain>
    </span>
  );
}

// Only when there is another model to choose.
function ChangeModel({ project, bot }: { project: DuckyProject; bot: Bot }) {
  const { data, show } = useDucky();
  const { account, model, orchestrator, provider } = bot.settings;
  const tools = toolsOf(data, project.sourceId);
  // The same as in the form of the bot, so that both read it once.
  const { data: models = [] } = useQuery({
    queryKey: ["models", orchestrator, provider, account],
    staleTime: 60000,
    retry: false,
    queryFn: ({ signal }) =>
      read(
        "/api/models?" +
          new URLSearchParams({ orchestrator, provider, account }),
        launchModels,
        { signal },
      ),
  });
  const other =
    tools.some((tool) => tool !== orchestrator) ||
    models.filter((m) => m.id !== model).length > (model ? 0 : 1);
  if (!other) return null;
  return (
    <Popover.Close
      className="secondary"
      onClick={() => show({ kind: "editBot", project, bot })}
    >
      Change the model
    </Popover.Close>
  );
}
