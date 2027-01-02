import { hasCode } from "../../shared/tasks.ts";
import { Dialog } from "@base-ui/react/dialog";
import { useIsFetching } from "@tanstack/react-query";
import { useId, useState, type ReactNode } from "react";
import { botsOf } from "../../shared/bots.ts";
import { outcomeOf } from "../../shared/follow.ts";
import { botDifferences, staysIn } from "../../shared/follow-differences.ts";
import { firstStart, staying } from "../../shared/follow-start.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { linkOf } from "../../shared/follow-sync.ts";
import { type SourceProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import {
  type Difference,
  type FollowStart,
  type NamedTeam,
} from "../../shared/schema/team.ts";
import {
  firstChoice,
  teamAt,
  teamNameOf,
  teamsWithBots,
  whatStarts,
} from "../../shared/team.ts";
import { BesideName, BotPicture } from "../components/BotTag.tsx";
import { CommenterNote, useFolderCommenter } from "../components/Commenter.tsx";
import { TeamAccounts } from "../components/TeamAccounts.tsx";
import { Differences } from "../components/TeamEffects.tsx";
import { detailsOf } from "../lib/bots.ts";
import { placeName } from "../../shared/state/computers.ts";
import { useDucky } from "../lib/ducky.ts";
import { changesOf, whoMerges } from "../../shared/state/effects.ts";
import { factsOf, folderName } from "../../shared/state/follow.ts";
import { type Popup } from "../lib/popup.ts";
import { useAsk } from "../lib/team.ts";

type Props = {
  sourceIds: string[];
  // The team to show first.
  team?: string;
};

// What the owner chose, when it is not the first choice.
type Choices = {
  // By the bot of the team. An empty ID is a new bot.
  bots: Record<string, { id?: string; keep?: boolean }>;
  ownWorkflow?: boolean;
  // Without what the project has of its own since its earlier team.
  asIs?: boolean;
};

const none: Choices = { bots: {} };

// Whether a project has something else than its team says.
function hasOwn(sourceId: string, data: Snapshot) {
  const link = linkOf(data, sourceId);
  return !!link && (!!link.ownWorkflow || link.bots.some((l) => l.as));
}

function startOf(
  sourceId: string,
  team: string,
  data: Snapshot,
  { asIs, bots, ownWorkflow }: Choices,
): FollowStart {
  const first = firstStart(sourceId, team, data, !asIs);
  const own = botsOf(data.bots, sourceId);
  const lines = first.bots.map((line) => {
    const { id, keep = line.keep } = bots[line.from] ?? {};
    // Another device can have deleted the one that was chosen.
    const isThere = id === "" || own.some((b) => b.id === id);
    return {
      ...{ from: line.from, id: isThere ? id || undefined : line.id },
      keep: keep ? (true as const) : undefined,
    };
  });
  const stay = asIs ? [] : staying(sourceId, lines, data);
  return {
    ...{ sourceId, bots: lines },
    ownWorkflow: (ownWorkflow ?? first.ownWorkflow) || undefined,
    ...(stay.length && { stay }),
  };
}

// Makes projects follow a team, bot by bot. It shows what changes, so one click is enough.
function FollowTeam({ sourceIds, team: asked }: Props) {
  const { close, data, finish, report } = useDucky();
  const { ask, busy } = useAsk();
  const checking = useIsFetching({ queryKey: ["commenter"] }) > 0;
  const [chosen, setChosen] = useState<Record<string, Choices>>({});
  // One can leave Ducky meanwhile.
  const all = (data.sources ?? []).filter((s) => sourceIds.includes(s.id));
  const teams = teamsWithBots(data);
  const isIn = (team: NamedTeam, id: string) =>
    linkOf(data, id)?.team === team.id;
  const [wanted, setWanted] = useState(asked);
  const team =
    teams.find((t) => t.id === wanted) ??
    // One that changes something.
    teams.find((t) => all.some((s) => !isIn(t, s.id))) ??
    teams.at(0);
  if (!team) return <Dialog.Title>No team has bots yet</Dialog.Title>;
  const teamName = team.name;
  const sources = all.filter((s) => !isIn(team, s.id));
  const there = all.filter((s) => isIn(team, s.id));
  const projects = sources.map(({ id }) =>
    startOf(id, team.id, data, chosen[id] ?? none),
  );
  const request = { type: "follow", team: team.id, projects } as const;
  const { bots, workflow } = teamAt(team.id, data);
  const stays = sources.every((s) => staysIn(factsOf(data), s.id));
  const outcome = outcomeOf(request, data, factsOf(data));
  // Several projects can run on several computers.
  const places = new Set(
    sources.map(({ id }) => placeName(data, { sourceId: id })),
  );
  const where = places.size > 1 ? "their computers" : [...places][0];
  // Work that stays there is always merged by the owner. Without an outcome, nobody can say it.
  const merges =
    "after" in outcome
      ? whoMerges(
          sources.map((s) => s.id).filter((id) => !staysIn(factsOf(data), id)),
          outcome.after,
          data,
        )
      : "";
  const several = sources.length > 1;
  const name = several
    ? `Follow in ${sources.length} projects`
    : `Follow ${teamName}`;
  return (
    <>
      <Dialog.Title>
        {teams.length > 1 ? "Choose a team" : `Follow ${teamName}`}
      </Dialog.Title>
      <p>
        {several ? "These projects get" : "This project gets"} the bots and the
        workflow of {teamName}. Each later change of {teamName} then changes{" "}
        {several ? "them" : "it"} too. A bot that becomes one of {teamName}{" "}
        keeps its history, its costs and its conversations.
      </p>
      <fieldset disabled={busy}>
        {teams.length > 1 && (
          <label>
            Team
            <select
              value={team.id}
              onChange={(e) => {
                setWanted(e.target.value);
                // These were about the bots of the other one.
                setChosen({});
              }}
            >
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="team-notes" role="group" aria-label={teamName}>
          <TeamAccounts bots={bots} />
          <p>{whatStarts(workflow, bots, stays, where, merges)}</p>
        </div>
        {there.length > 0 && (
          <p>
            {new Intl.ListFormat("en").format(
              there.map((s) => folderName(data, s.id)),
            )}{" "}
            already {there.length > 1 ? "follow" : "follows"} {teamName}.
          </p>
        )}
        {sources.map((source, i) => (
          <Start
            key={source.id}
            {...{ source, team, start: projects[i] }}
            asIs={!!chosen[source.id]?.asIs}
            choose={(next) =>
              setChosen((old) => ({
                ...old,
                [source.id]: next(old[source.id] ?? none),
              }))
            }
          />
        ))}
      </fieldset>
      {several && "problem" in outcome && (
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
          disabled={busy || checking || !sources.length || "problem" in outcome}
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
  team: { id: teamId, name: teamName },
  start,
  asIs,
  choose,
}: {
  source: SourceProject;
  team: NamedTeam;
  start: FollowStart;
  // The project takes the team without its exceptions.
  asIs: boolean;
  choose: (next: (old: Choices) => Choices) => void;
}) {
  const { data } = useDucky();
  const { id: sourceId, repository } = source;
  const team = teamAt(teamId, data);
  const project = teamAt(sourceId, data);
  const name = folderName(data, sourceId);
  const outcome = outcomeOf(
    { type: "follow", team: teamId, projects: [start] },
    data,
    factsOf(data),
  );
  const stays = staysIn(factsOf(data), sourceId);
  const effect = "projects" in outcome ? outcome.projects[0] : undefined;
  // What the team changes in the workflow, also while the project keeps its own.
  const used = outcomeOf(
    {
      ...{ type: "follow", team: teamId },
      projects: [{ ...start, ownWorkflow: undefined }],
    },
    data,
    factsOf(data),
  );
  // Those that came only from the earlier team. The others are beside their bot.
  const leaving = effect?.bots.filter((b) => b.how === "removed") ?? [];
  const others = effect
    ? changesOf({ ...effect, bots: leaving, workflow: [] }, data)
    : [];
  const alone = project.bots.filter(
    (bot) =>
      ![...start.bots, ...leaving].some((b) => b.id === bot.id) && !!effect,
  );
  const earlier = linkOf(data, sourceId)?.team;
  const own = (data.projects ?? []).filter((p) => p.sourceId === sourceId);
  const group = useId();
  const change = (from: string, next: Choices["bots"][string]) =>
    choose((old) => ({
      ...old,
      bots: { ...old.bots, [from]: { ...old.bots[from], ...next } },
    }));
  // Another bot of the team can have it, and then the two change places.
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
        <Readers
          source={source}
          repository={repository}
          posts={team.bots.some((b) => b.comments)}
        />
      )}
      {own.length > 1 && (
        <p>These projects share their bots, so they get the same team.</p>
      )}
      {earlier && hasOwn(sourceId, data) && (
        <fieldset className="follow-choice">
          <legend>
            It has changes of its own since it follows{" "}
            {teamNameOf(data, earlier)}
          </legend>
          {[false, true].map((value) => (
            <label key={String(value)}>
              <input
                type="radio"
                name={group}
                checked={asIs === value}
                onChange={() => choose(() => ({ bots: {}, asIs: value }))}
              />
              {value ? "Use the team as it is" : "Keep them"}
            </label>
          ))}
        </fieldset>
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
              teamName={teamName}
              keep={!!keep}
              other={own ? "Keep for this project" : "Leave it out"}
              text={
                own ? `Takes the place of ${own.name}` : "New in this project"
              }
              list={own ? botDifferences(own, bot, stays) : []}
              onKeep={(keep) => change(bot.id, { keep })}
            >
              {/* Also for one that only this project has, when this one is new here. */}
              {same.length > 0 && (!id || same.length + rivals.length > 2) && (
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
          teamName={teamName}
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

// Who posts the reviews and who reads them, with a warning when the repository is not of the
// owner.
function Readers({
  source: { id },
  repository,
  posts,
}: {
  source: SourceProject;
  repository: string;
  // A bot of the team posts its reviews.
  posts: boolean;
}) {
  const commenting = useFolderCommenter(id, true);
  const { data, isFetching } = commenting.poster;
  if (isFetching && !data)
    return <small role="status">Checking whose repository this is…</small>;
  const { reason, start } = firstChoice(repository, data);
  if (start) return posts ? <CommenterNote {...commenting} short /> : null;
  return (
    <div className="waiting">
      <p>{reason} The bots can post reviews that other people read.</p>
      <CommenterNote {...commenting} short />
    </div>
  );
}

// One bot, or the workflow: the one of the team, or what the project has.
function Line({
  bot,
  name,
  teamName,
  keep,
  other,
  text,
  list,
  onKeep,
  children,
}: {
  bot?: Bot;
  name: string;
  teamName: string;
  keep: boolean;
  // The name of the second choice.
  other: string;
  text: string;
  // What the team changes.
  list: Difference[];
  onKeep: (keep: boolean) => void;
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
          {[false, true].map((value) => (
            <label key={String(value)}>
              <input
                type="radio"
                name={group}
                checked={keep === value}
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
