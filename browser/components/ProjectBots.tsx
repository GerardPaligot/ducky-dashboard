import { ChevronRight, Plus } from "lucide-react";
import { useState } from "react";
import { botsOf } from "../../shared/bots.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { profileOf } from "../../shared/schema/profiles.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { firstLook, useBotChange } from "../lib/bots.ts";
import { useDucky } from "../lib/ducky.ts";
import { setupFor } from "../lib/setup.ts";
import { toolsOf } from "../lib/work.ts";
import { AgentFields, SetupLine, useAgentChoice } from "./AgentFields.tsx";
import { concurrency } from "./BotForm.tsx";
import { BotState, setupKey } from "./BotState.tsx";
import { BotPicture, BotTag } from "./BotTag.tsx";
import { CommenterNote, useCommenter } from "./Commenter.tsx";
import { firstOrchestrator } from "./OrchestratorSelect.tsx";

export function ProjectBots({ project }: { project: DuckyProject }) {
  const { data, show } = useDucky();
  const bots = botsOf(data.bots, project.sourceId);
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
      {bots.length ? (
        <div className="panel">
          {bots.map((bot) => (
            <button
              key={bot.id}
              className="row bot"
              onClick={() => show({ kind: "bot", project, id: bot.id })}
            >
              <BotPicture picture={bot.picture} />
              <span>
                <b>{bot.name}</b>
                <small className="block">{profileOf(bot.job).job}</small>
                <BotState key={setupKey(bot)} bot={bot} project={project} />
              </span>
              <ChevronRight />
            </button>
          ))}
        </div>
      ) : (
        <SuggestedBots project={project} />
      )}
    </section>
  );
}

// The two bots that most projects need, with the choices saved in this project.
function SuggestedBots({ project }: { project: DuckyProject }) {
  const { report } = useDucky();
  const implementer = useSuggested(project, "auto");
  const reviewer = useSuggested(project, "reviewer");
  const commenting = useCommenter(project.id, true);
  const both = [implementer, reviewer];
  const change = useBotChange(() => report("Two bots created"));
  const bots = both.flatMap(({ bot }) => (bot ? [bot] : []));
  return (
    <>
      <p>This project has no bots yet. Ducky suggests these two.</p>
      <div className="suggested-bots launch-form">
        {both.map(({ look, job, choice }) => (
          <fieldset
            key={job}
            className="panel"
            aria-label={look.name}
            disabled={change.isPending}
          >
            <b>
              <BotTag bot={look} />
            </b>
            <small className="block">{profileOf(job).job}</small>
            <small className="block muted wrap-anywhere">
              <SetupLine choice={choice} />
            </small>
            {/* Ducky never guesses an account. */}
            {(choice.problem || choice.changed) && (
              <AgentFields choice={choice} />
            )}
            {job === "reviewer" && <CommenterNote {...commenting} />}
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
        disabled={bots.length < both.length || change.isPending}
        onClick={() => change.mutate({ type: "save", bots })}
      >
        Create both
      </button>
    </>
  );
}

function useSuggested(project: DuckyProject, job: "auto" | "reviewer") {
  const { data } = useDucky();
  const { sourceId } = project;
  const tools = toolsOf(data, sourceId);
  const [id] = useState(() => crypto.randomUUID());
  const choice = useAgentChoice({
    tools,
    place: { project: sourceId },
    initial: () => setupFor(data, { sourceId, job }, firstOrchestrator(tools)),
  });
  const { account } = choice.accounts;
  const look = firstLook(data.bots ?? [], sourceId, job);
  const bot: Bot | undefined =
    account && !choice.blocked
      ? {
          id,
          sourceId,
          ...look,
          job,
          settings: { ...choice.value, account: account.id },
          instructions: "",
          comments: job === "reviewer",
        }
      : undefined;
  return { job, look, choice, bot };
}
