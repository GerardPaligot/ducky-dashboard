import { hasCode } from "../../shared/tasks.ts";
import { Dialog } from "@base-ui/react/dialog";
import { useIsFetching } from "@tanstack/react-query";
import { useId, useState, type ReactNode } from "react";
import { botsOf } from "../../shared/bots.ts";
import {
  botDifferences,
  firstStart,
  outcomeOf,
  staysIn,
} from "../../shared/follow.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { type SourceProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import {
  teamId,
  type Difference,
  type FollowStart,
} from "../../shared/schema/team.ts";
import { firstChoice, teamAt, teamName } from "../../shared/team.ts";
import { BesideName, BotPicture } from "../components/BotTag.tsx";
import { CommenterNote, useFolderCommenter } from "../components/Commenter.tsx";
import { Differences } from "../components/TeamEffects.tsx";
import { detailsOf } from "../lib/bots.ts";
import { useDucky } from "../lib/ducky.ts";
import { changesOf } from "../lib/effects.ts";
import { factsOf, folderName } from "../lib/follow.ts";
import { type Popup } from "../lib/popup.ts";
import { useAsk } from "../lib/team.ts";

type Props = { sourceIds: string[] };

// What the owner chose, when it is not the first choice.
type Choices = {
  // By the bot of My team. An empty ID is a new bot.
  bots: Record<string, { id?: string; keep?: true }>;
  ownWorkflow?: true;
};

const none: Choices = { bots: {} };

function startOf(
  sourceId: string,
  data: Snapshot,
  { bots, ownWorkflow }: Choices,
): FollowStart {
  const first = firstStart(sourceId, data);
  const own = botsOf(data.bots, sourceId);
  return {
    sourceId,
    bots: first.bots.map((line) => {
      const { id, keep } = bots[line.from] ?? {};
      // Another device can have deleted the one that was chosen.
      const isThere = id === "" || own.some((b) => b.id === id);
      return { from: line.from, id: isThere ? id || undefined : line.id, keep };
    }),
    ownWorkflow,
  };
}

// Makes projects follow My team, bot by bot. It shows what changes, so one click is enough.
function FollowTeam({ sourceIds }: Props) {
  const { close, data, finish, report } = useDucky();
  const { ask, busy } = useAsk();
  const checking = useIsFetching({ queryKey: ["commenter"] }) > 0;
  const [chosen, setChosen] = useState<Record<string, Choices>>({});
  // One can leave Ducky meanwhile.
  const sources = (data.sources ?? []).filter((s) => sourceIds.includes(s.id));
  const projects = sources.map(({ id }) =>
    startOf(id, data, chosen[id] ?? none),
  );
  const request = { type: "follow", projects } as const;
  const outcome = outcomeOf(request, data, factsOf(data));
  const several = sources.length > 1;
  const name = several
    ? `Follow in ${sources.length} projects`
    : "Follow My team";
  return (
    <>
      <Dialog.Title>Follow {teamName}</Dialog.Title>
      <p>
        {several ? "These projects get" : "This project gets"} the bots and the
        workflow of {teamName}. Each later change of {teamName} then changes{" "}
        {several ? "them" : "it"} too. A bot that becomes one of {teamName}{" "}
        keeps its history, its costs and its conversations.
      </p>
      <fieldset disabled={busy}>
        {sources.map((source, i) => (
          <Start
            key={source.id}
            {...{ source, start: projects[i] }}
            choose={(next) =>
              setChosen((old) => ({
                ...old,
                [source.id]: next(old[source.id] ?? none),
              }))
            }
          />
        ))}
      </fieldset>
      {"problem" in outcome && several && (
        <p role="alert" className="failed">
          {outcome.problem}
        </p>
      )}
      <div className="team-buttons">
        <button className="secondary" disabled={busy} onClick={close}>
          Cancel
        </button>
        <button
          className="primary"
          disabled={busy || checking || "problem" in outcome}
          onClick={() =>
            "seen" in outcome &&
            ask({
              ...{ title: `Follow ${teamName}?`, request, action: name },
              seen: outcome.seen,
              done() {
                finish();
                report(
                  several
                    ? `${sources.length} projects follow ${teamName}`
                    : `${sources[0].name} follows ${teamName}`,
                );
              },
            })
          }
        >
          {checking ? "Checking…" : name}
        </button>
      </div>
    </>
  );
}

function Start({
  source,
  start,
  choose,
}: {
  source: SourceProject;
  start: FollowStart;
  choose: (next: (old: Choices) => Choices) => void;
}) {
  const { data } = useDucky();
  const { id: sourceId, repository } = source;
  const team = teamAt(teamId, data);
  const project = teamAt(sourceId, data);
  const name = folderName(data, sourceId);
  const outcome = outcomeOf(
    { type: "follow", projects: [start] },
    data,
    factsOf(data),
  );
  const stays = staysIn(factsOf(data), sourceId);
  const effect = "projects" in outcome ? outcome.projects[0] : undefined;
  // What My team changes in the workflow, also while the project keeps its own.
  const used = outcomeOf(
    { type: "follow", projects: [{ ...start, ownWorkflow: undefined }] },
    data,
    factsOf(data),
  );
  // Those of a bot are beside it.
  const others = effect
    ? changesOf({ ...effect, bots: [], workflow: [] }, data)
    : [];
  const alone = project.bots.filter(
    (bot) => !start.bots.some((b) => b.id === bot.id),
  );
  const change = (from: string, next: Choices["bots"][string]) =>
    choose((old) => ({
      ...old,
      bots: { ...old.bots, [from]: { ...old.bots[from], ...next } },
    }));
  // Another bot of My team can have it, and then the two change places.
  function take(from: string, id: string) {
    const now = start.bots.find((b) => b.from === from)!.id;
    const other = id && start.bots.find((b) => b.id === id);
    if (other) change(other.from, { id: now ?? "" });
    change(from, { id });
  }
  return (
    <section className="follow-start" aria-label={name}>
      <h3>{name}</h3>
      {repository && hasCode({ repository }) && (
        <Readers source={source} repository={repository} />
      )}
      <ul>
        {team.bots.map((bot) => {
          const { id, keep } = start.bots.find((b) => b.from === bot.id)!;
          const same = project.bots.filter((b) => b.kind === bot.kind);
          const own = same.find((b) => b.id === id);
          const rivals = team.bots.filter((b) => b.kind === bot.kind);
          return (
            <Line
              key={bot.id}
              bot={bot}
              name={bot.name}
              keep={!!keep}
              other={own ? "Keep for this project" : "Leave it out"}
              text={
                own ? `Takes the place of ${own.name}` : "New in this project"
              }
              list={own ? botDifferences(own, bot, stays) : []}
              onKeep={(keep) => change(bot.id, { keep })}
            >
              {same.length > 0 && same.length + rivals.length > 2 && (
                <label>
                  Which bot is it here?
                  <select
                    value={id ?? ""}
                    onChange={(e) => take(bot.id, e.target.value)}
                  >
                    {same.map((b) => (
                      <option key={b.id} value={b.id}>
                        {[b.name, ...detailsOf(b)].join(" · ")}
                      </option>
                    ))}
                    <option value="">None, it is a new bot</option>
                  </select>
                </label>
              )}
            </Line>
          );
        })}
        <Line
          name="Workflow"
          keep={!!start.ownWorkflow}
          other="Keep for this project"
          text="Its steps, its rules, where the bots review and how many"
          list={"projects" in used ? used.projects[0].workflow : []}
          onKeep={(ownWorkflow) => choose((old) => ({ ...old, ownWorkflow }))}
        />
      </ul>
      {alone.length > 0 && (
        <p>
          Only in this project, as now:{" "}
          {new Intl.ListFormat("en").format(alone.map((b) => b.name))}.
        </p>
      )}
      {others.map(({ text }) => (
        <p key={text} className="waiting">
          {text}
        </p>
      ))}
      {"problem" in outcome && (
        <p role="alert" className="failed">
          {outcome.problem}
        </p>
      )}
    </section>
  );
}

// Who reads the reviews, when the repository is not of the owner.
function Readers({
  source: { id },
  repository,
}: {
  source: SourceProject;
  repository: string;
}) {
  const commenting = useFolderCommenter(id, true);
  const { data, isFetching } = commenting.poster;
  if (isFetching && !data)
    return <small role="status">Checking whose repository this is…</small>;
  const { reason, start } = firstChoice(repository, data);
  if (start) return null;
  return (
    <div className="waiting">
      <p>{reason} The bots can post reviews that other people read.</p>
      <CommenterNote {...commenting} short />
    </div>
  );
}

// One bot, or the workflow: the one of My team, or what the project has.
function Line({
  bot,
  name,
  keep,
  other,
  text,
  list,
  onKeep,
  children,
}: {
  bot?: Bot;
  name: string;
  keep: boolean;
  // The name of the second choice.
  other: string;
  text: string;
  // What My team changes.
  list: Difference[];
  onKeep: (keep?: true) => void;
  children?: ReactNode;
}) {
  const group = useId();
  return (
    <li className="panel">
      <fieldset>
        <legend>
          {bot && <BotPicture picture={bot.picture} />}
          <span className="named-bot">
            <b>{name}</b>
            {bot && <BesideName bot={bot} />}
          </span>
        </legend>
        <small>{text}</small>
        {children}
        <Differences list={list} />
        {!list.length && !text.startsWith("New") && (
          <small>No difference</small>
        )}
        <div className="follow-choice">
          {[undefined, true as const].map((value) => (
            <label key={String(value)}>
              <input
                type="radio"
                name={group}
                checked={keep === !!value}
                onChange={() => onKeep(value)}
              />
              {value ? other : `Use ${teamName}`}
            </label>
          ))}
        </div>
      </fieldset>
    </li>
  );
}

export const followTeam: Popup<Props> = {
  className: "project-form launch-form",
  Content: FollowTeam,
};
