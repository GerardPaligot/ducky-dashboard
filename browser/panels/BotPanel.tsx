import { testUseOf } from "../../shared/bug-tests.ts";
import { hasCode, hasList } from "../../shared/tasks.ts";
import { tasksIn } from "../../services/index.ts";
import { Dialog } from "@base-ui/react/dialog";
import { Tabs } from "@base-ui/react/tabs";
import { Copy, Pencil, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { concurrency, Uses } from "../components/BotForm.tsx";
import { BotSummary } from "../components/BotNumbers.tsx";
import { BotState, setupKey } from "../components/BotState.tsx";
import { BotResults } from "../components/BotResults.tsx";
import { BugTests } from "../components/BugTests.tsx";
import { BesideName, BotPicture, useBotOf } from "../components/BotTag.tsx";
import { CommenterNote, useCommenter } from "../components/Commenter.tsx";
import {
  BotStanding,
  FollowAgain,
  standingOf,
} from "../components/Following.tsx";
import { OwnBot, OwnStarts } from "../components/OwnBot.tsx";
import { Progress } from "../components/Progress.tsx";
import { useBotChange } from "../lib/bots.ts";
import { leftBehind } from "../lib/chats.ts";
import { useDucky } from "../lib/ducky.ts";
import { type Popup } from "../lib/popup.ts";
import { isTeam } from "../lib/team.ts";
import { factsOf } from "../../shared/state/follow.ts";
import { agentEntry } from "../../shared/state/work.ts";
import {
  canCreateIssues,
  leadJob,
  talkOf,
  noPlans,
} from "../../shared/chat.ts";
import { designs, hasSteps } from "../../shared/designs.ts";
import { wayOf } from "../../shared/follow.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { isOwnBot } from "../../shared/own-bots.ts";
import { usesOf } from "../../shared/schema/kinds.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { botsAt, triggers, workflowOf } from "../../shared/workflows-bots.ts";

type Props = {
  project: DuckyProject;
  id: string;
  // Asks at once whether to delete it.
  deleting?: true;
  // Opens its results first.
  results?: true;
};

function BotPanel({ project, id, deleting, results }: Props) {
  const { data } = useDucky();
  const resultsTab = useRef<HTMLButtonElement>(null);
  const [tab, setTab] = useState(results ? "results" : "details");
  const bot = data.bots?.find((b) => b.id === id);
  if (!bot) return <Dialog.Title>This bot was deleted</Dialog.Title>;
  const title = (
    <>
      <p className="label">{project.name} · Bot</p>
      <Dialog.Title className="bot-title">
        <BotPicture picture={bot.picture} />
        <span className="named-bot">
          {bot.name}
          <BesideName bot={bot} />
        </span>
      </Dialog.Title>
    </>
  );
  const numbers = <BotResults projectId={project.id} botId={id} />;
  if (bot.deleted)
    return (
      <>
        {title}
        <p>This bot was deleted. Its results stay.</p>
        {!isTeam(project) && numbers}
      </>
    );
  const details = <Details project={project} bot={bot} asked={!!deleting} />;
  // Nothing works with a bot of the team itself.
  if (isTeam(project))
    return (
      <>
        {title}
        {details}
      </>
    );
  // Its known bugs come from pull requests.
  const tested = hasCode(project) && testUseOf(bot);
  return (
    <>
      {title}
      <Tabs.Root className="bot-tabs" value={tab} onValueChange={setTab}>
        <Tabs.List
          activateOnFocus
          aria-label={"About " + bot.name}
          className="prompt-tabs"
        >
          <Tabs.Tab value="details">Details</Tabs.Tab>
          <Tabs.Tab value="results" ref={resultsTab}>
            Results
          </Tabs.Tab>
          {tested && <Tabs.Tab value="test">Test</Tabs.Tab>}
        </Tabs.List>
        <Tabs.Panel value="details">
          <BotSummary
            bot={bot}
            projectId={project.id}
            showAll={() => {
              setTab("results");
              // Its button goes away.
              resultsTab.current?.focus();
            }}
          />
          {details}
        </Tabs.Panel>
        <Tabs.Panel value="results">{numbers}</Tabs.Panel>
        {tested && (
          <Tabs.Panel value="test">
            <BugTests project={project} bot={bot} />
          </Tabs.Panel>
        )}
      </Tabs.Root>
    </>
  );
}

function plannedNote(count: number) {
  if (!count) return "No planned agent uses it.";
  return count === 1
    ? "1 planned agent uses it and keeps its settings."
    : `${count} planned agents use it and keep their settings.`;
}

function Details({
  project,
  bot,
  asked,
}: {
  project: DuckyProject;
  bot: Bot;
  asked: boolean;
}) {
  const { data, finish, open, report, show } = useDucky();
  const inTeam = isTeam(project);
  const standing = inTeam ? undefined : standingOf(data, bot.sourceId);
  const known = standing?.bots.find((b) => b.bot?.id === bot.id);
  const request = { type: "delete", id: bot.id } as const;
  // The question about its team then says all of it.
  const asks = wayOf({ on: "bots", request }, data, factsOf(data)) === "ask";
  const [deleting, setDeleting] = useState(asked && !asks);
  const stays = !inTeam && !hasCode(project);
  const posts = bot.comments && !inTeam && !stays;
  const commenting = useCommenter(project.id, posts);
  const botOf = useBotOf();
  const agents = data.agents.filter((a) => botOf(a)?.id === bot.id);
  const planned = (data.plans?.list ?? []).filter(
    (p) => p.request.bot?.id === bot.id,
  ).length;
  const workflow = workflowOf(data.workflows?.saved, bot.sourceId);
  const used = triggers
    .filter(({ id }) => botsAt(id, workflow, [bot]).length > 0)
    .map((trigger) => ({ id: trigger.id, title: trigger.title }));
  const change = useBotChange(() => {
    finish();
    report("Bot deleted");
  });
  return (
    <>
      {!isOwnBot(bot) && <Uses kind={bot.kind} stays={stays} />}
      <BotState key={setupKey(bot)} bot={bot} project={project} />
      {standing && (
        <>
          <BotStanding full id={bot.id} standing={standing} />
          {known?.link?.as === "own" && (
            <div className="team-actions">
              <FollowAgain sourceId={bot.sourceId} bot={known.theirs} />
            </div>
          )}
        </>
      )}
      {isOwnBot(bot) && <OwnBot {...{ bot, project }} />}
      {posts && <CommenterNote {...commenting} />}
      {!talkOf(bot) ? (
        <p className="muted">{concurrency}</p>
      ) : talkOf(bot) === leadJob ? (
        <p>
          {!inTeam && !hasList(project)
            ? noPlans
            : "It proposes who does what, and in which order. Nothing starts before you approve its plan on the page of the project."}
        </p>
      ) : (
        <p>
          {canCreateIssues(project, bot)
            ? `It can create an ${tasksIn(project.tasks).words.noun} on ${tasksIn(project.tasks).name}, each after you say yes to its text.`
            : hasList(project)
              ? "It creates no issue or task. It gives you the text."
              : "It writes the title and the text of an idea in the conversation. You start the work with them."}
        </p>
      )}
      <div className="flex flex-wrap gap-2 my-4">
        <button
          className="secondary"
          disabled={change.isPending}
          onClick={() => show({ kind: "editBot", project, bot })}
        >
          <Pencil />
          Change
        </button>
        {inTeam && data.teams?.some((t) => t.id !== project.sourceId) && (
          <button
            className="secondary"
            disabled={change.isPending}
            onClick={() => show({ kind: "copyBot", project, bot })}
          >
            <Copy />
            Copy to another team
          </button>
        )}
        {!deleting && (
          <button
            className="secondary failed"
            disabled={change.isPending}
            onClick={() => (asks ? change.mutate(request) : setDeleting(true))}
          >
            <Trash2 />
            Delete
          </button>
        )}
      </div>
      {deleting && (
        <div
          role="alertdialog"
          aria-label={"Delete " + bot.name}
          className="mb-4"
        >
          <p>
            Delete {bot.name}?{" "}
            {!inTeam &&
              plannedNote(planned) + " Its older agents keep its name."}
          </p>
          {data.chats
            ?.filter((c) => c.botId === bot.id)
            .map((chat) => (
              <p key={chat.id} className="waiting">
                {leftBehind(chat, "Its")} It stays on the page of{" "}
                {data.projects?.find((p) => p.id === chat.projectId)?.name}{" "}
                until you unlink it there.
              </p>
            ))}
          {used.map(({ id, title }) => (
            <p key={id} className="waiting">
              {botsAt(id, workflow, data.bots).length > 1
                ? `The trigger “${title}” of the workflow keeps only its other bots.`
                : `The trigger “${title}” of the workflow becomes empty and starts nothing.`}
            </p>
          ))}
          {workflow.ci === bot.id && workflow.final && (
            <p className="waiting">
              When the final check of the workflow sends work back because CI
              failed, the bot that wrote the code gets it.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              autoFocus
              className="secondary"
              disabled={change.isPending}
              onClick={() => setDeleting(false)}
            >
              Keep
            </button>
            <button
              className="secondary failed"
              disabled={change.isPending}
              onClick={() => change.mutate(request)}
            >
              Delete bot
            </button>
          </div>
        </div>
      )}
      {change.error && (
        <p role="alert" className="failed">
          {change.error.message}
        </p>
      )}
      {bot.instructions.trim() && (
        <>
          <h3>{isOwnBot(bot) ? "What it does" : "Instructions"}</h3>
          <pre>{bot.instructions}</pre>
        </>
      )}
      {isOwnBot(bot) && !inTeam && <OwnStarts bot={bot} />}
      {usesOf(bot.kind).some(designs) && (
        <>
          <h3>Format of the design</h3>
          {bot.format ? <pre>{bot.format}</pre> : <p>The default format.</p>}
          {bot.format && !hasSteps(bot.format) && (
            <p className="waiting">
              It has no steps for the bot that writes the code. Change the bot
              to add them.
            </p>
          )}
        </>
      )}
      {!inTeam && (
        <h3>
          Agents <code>{agents.length}</code>
        </h3>
      )}
      {agents.map((a) => (
        <button
          key={a.id}
          className="row neighbour"
          onClick={() => open(agentEntry(a))}
        >
          <b>{a.title}</b>
          <Progress agent={a} />
        </button>
      ))}
      {!inTeam && !agents.length && <p>No agent of this bot is listed.</p>}
    </>
  );
}

export const bot: Popup<Props> = {
  className: "drawer",
  Content: BotPanel,
};
