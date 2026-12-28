import { ChevronRight, CopyPlus, Plus, Users } from "lucide-react";
import { useState } from "react";
import { botsOf } from "../../shared/bots.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { canReview, type KindId } from "../../shared/schema/kinds.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { teamId } from "../../shared/schema/team.ts";
import { offered } from "../../shared/team.ts";
import { firstLook, useBotChange } from "../lib/bots.ts";
import { useDucky } from "../lib/ducky.ts";
import { setupFor } from "../lib/setup.ts";
import { isTeam } from "../lib/team.ts";
import { toolsOf } from "../lib/work.ts";
import { AgentFields, SetupLine, useAgentChoice } from "./AgentFields.tsx";
import { detailsOf } from "./BotChoice.tsx";
import { concurrency, Uses } from "./BotForm.tsx";
import { BotState, setupKey } from "./BotState.tsx";
import { MergedBots } from "./MergedBots.tsx";
import { BotPicture, BotTag } from "./BotTag.tsx";
import { CommenterNote, useCommenter } from "./Commenter.tsx";
import { firstOrchestrator } from "./OrchestratorSelect.tsx";
import { Reviewers } from "./Reviewers.tsx";

export const ProjectBots = ({ project }: { project: DuckyProject }) => (
  <>
    <Bots project={project} />
    {!isTeam(project) && <Reviewers project={project} />}
  </>
);

function Bots({ project }: { project: DuckyProject }) {
  const { data, show } = useDucky();
  const { sourceId } = project;
  const bots = botsOf(data.bots, sourceId);
  const inTeam = isTeam(project);
  const ofTeam = inTeam ? [] : offered(teamId, sourceId, data);
  const addTeam = () => show({ kind: "addTeam", project });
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
            Use as my team
          </button>
          {ofTeam.length > 0 && (
            <button className="secondary" onClick={addTeam}>
              <Users />
              Add my team
            </button>
          )}
        </div>
      )}
      <MergedBots project={project} bots={bots} />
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
                {detailsOf(bot).map((kind) => (
                  <small key={kind} className="block">
                    {kind}
                  </small>
                ))}
                <BotState key={setupKey(bot)} bot={bot} project={project} />
              </span>
              <ChevronRight />
            </button>
          ))}
        </div>
      ) : (
        <>
          {ofTeam.length > 0 && (
            <div className="panel add-team">
              <p>
                Start with a copy of your usual bots and workflow:{" "}
                {new Intl.ListFormat("en").format(ofTeam.map((b) => b.name))}.
              </p>
              <button className="primary" onClick={addTeam}>
                <Users />
                Add my team
              </button>
            </div>
          )}
          <SuggestedBots project={project} />
        </>
      )}
    </section>
  );
}

// The two bots that most projects need, with the choices saved in this project.
function SuggestedBots({ project }: { project: DuckyProject }) {
  const { report } = useDucky();
  const implementer = useSuggested(project, "implementer");
  const reviewer = useSuggested(project, "reviewer");
  const commenting = useCommenter(project.id, true);
  const both = [implementer, reviewer];
  const change = useBotChange(() => report("Two bots created"));
  const bots = both.flatMap(({ bot }) => (bot ? [bot] : []));
  return (
    <>
      <p>This project has no bots yet. Ducky suggests these two.</p>
      <div className="suggested-bots launch-form">
        {both.map(({ look, kind, choice }) => (
          <fieldset
            key={kind}
            className="panel"
            aria-label={look.name}
            disabled={change.isPending}
          >
            <b>
              <BotTag bot={look} />
            </b>
            <Uses kind={kind} />
            <small className="block muted wrap-anywhere">
              <SetupLine choice={choice} />
            </small>
            {/* Ducky never guesses an account. */}
            {(choice.problem || choice.changed) && (
              <AgentFields choice={choice} />
            )}
            {canReview(kind) && <CommenterNote {...commenting} />}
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

function useSuggested(project: DuckyProject, kind: KindId) {
  const { data } = useDucky();
  const { sourceId } = project;
  const tools = toolsOf(data, sourceId);
  const [id] = useState(() => crypto.randomUUID());
  const choice = useAgentChoice({
    tools,
    place: { project: sourceId },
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
          comments: canReview(kind),
        }
      : undefined;
  return { kind, look, choice, bot };
}
