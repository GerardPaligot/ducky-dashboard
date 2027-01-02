import { followWords } from "../../shared/state/team-words.ts";
import { useState } from "react";
import { botsOf } from "../../shared/bots.ts";
import { outcomeOf } from "../../shared/follow.ts";
import { firstStart } from "../../shared/follow-start.ts";
import { linkOf, type Facts } from "../../shared/follow-sync.ts";
import { type FolderCheck } from "../../shared/schema/folders.ts";
import { teamId, type TeamRequest } from "../../shared/schema/team.ts";
import { type OrchestratorId } from "../../shared/schema/tools.ts";
import {
  proposedTeam,
  teamAt,
  teamNameOf,
  teamsWithBots,
} from "../../shared/team.ts";
import { nameOf } from "../../shared/state/computers.ts";
import { useDucky } from "../lib/ducky.ts";
import { computerOf } from "../../shared/places.ts";
import { changesOf } from "../../shared/state/effects.ts";
import { factsOf, lacksTool } from "../../shared/state/follow.ts";
import { Choice } from "./Choice.tsx";
import { useFolderCommenter } from "./Commenter.tsx";
import { TeamAccounts } from "./TeamAccounts.tsx";
import { PickedBots, TeamNotes } from "./PickedBots.tsx";

const noTeam = "none";

// Which team a new project follows, if any.
export function useTeamLine({
  folder,
  tools,
  home,
  code,
  idle,
}: {
  folder: FolderCheck;
  // The ones that the project will have.
  tools: OrchestratorId[];
  // The repository that the project will have, and whether a code service has it.
  home: string;
  code: boolean;
  // It will have no agent tool, so no bot can start.
  idle: boolean;
}) {
  const { data } = useDucky();
  // The team that the owner chose, or null for none.
  const [wanted, setWanted] = useState<string | null>();
  const [left, setLeft] = useState<string[]>([]);
  const teams = teamsWithBots(data);
  const kept = botsOf(data.bots, folder.id);
  const follows = linkOf(data, folder.id)?.team;
  const offered = teams.length > 0 && !kept.length && !follows && !idle;
  // For a project that is in Ducky, the answer decides nothing. It only says who posts.
  const commenting = useFolderCommenter(
    folder.id,
    offered && code && (!folder.added || !!wanted),
  );
  const { data: commenter, isFetching } = commenting.poster;
  // The owner already decided once about a project that is in Ducky.
  const first = folder.added
    ? { reason: "This project is in Ducky already." }
    : proposedTeam(home, data, commenter);
  // It must not change while the owner reaches for Add.
  const checking =
    offered &&
    wanted === undefined &&
    !folder.added &&
    // With several teams, only the earlier choices say which one.
    teams.length === 1 &&
    !first.team &&
    isFetching &&
    !commenter;
  const picked = teams.find(
    (t) => t.id === (wanted === undefined ? first.team?.id : wanted),
  );
  const team = teamAt(picked?.id ?? "", data);
  const following = offered && !!picked && !checking;
  // The project is not in Ducky yet, so only this form knows about it.
  const facts: Facts = {
    ...factsOf(data),
    isHere: () => true,
    nameOf: () => folder.name,
    repositoryOf: () => home,
    unusable: (_, bot) => lacksTool(bot, tools),
  };
  const bots = firstStart(folder.id, team.workflow.sourceId, data).bots.map(
    (line) => ({
      ...line,
      keep: left.includes(line.from) ? (true as const) : undefined,
    }),
  );
  const request: Extract<TeamRequest, { type: "follow" }> = {
    ...{ type: "follow", team: picked?.id ?? teamId },
    projects: [{ sourceId: folder.id, bots }],
  };
  const outcome = outcomeOf(request, data, facts);
  const problem =
    "problem" in outcome
      ? outcome.problem
      : bots.every((b) => b.keep)
        ? `Choose at least one bot, or ${nobodyIn(teams.length)}.`
        : undefined;
  return {
    ...{ checking, following, follows, kept, left, offered },
    // Who posts, for a project whose reviews can be posted.
    commenting: code ? commenting : undefined,
    ...{ picked, setLeft, stays: !code, team, teams },
    on: nameOf(data, computerOf(folder.id)),
    // It is about what Ducky proposes, and not about another choice of the owner.
    reason:
      wanted === undefined || wanted === (first.team?.id ?? null)
        ? first.reason
        : undefined,
    // The line is there when a team has bots.
    shown: !!follows || (teams.length > 0 && (!idle || kept.length > 0)),
    problem: following ? problem : undefined,
    follow:
      following && "after" in outcome
        ? { request, seen: outcome.seen, team: picked.name }
        : undefined,
    result:
      "after" in outcome
        ? {
            team: teamAt(folder.id, outcome.after),
            // Every bot is new here, so only the rest says something.
            notes: outcome.projects.flatMap((p) =>
              changesOf({ ...p, bots: [], workflow: [] }, data),
            ),
          }
        : undefined,
    choose: setWanted,
  };
}

type Line = ReturnType<typeof useTeamLine>;

// What a project without a team has. With one team, nothing speaks about the others.
const nobodyIn = (teams: number) => (teams > 1 ? "No team" : "No bots for now");

export function TeamLine({
  line,
  open,
  toggle,
  onChange,
}: {
  line: Line;
  open: boolean;
  toggle: () => void;
  onChange: () => void;
}) {
  const { data } = useDucky();
  const { checking, choose, commenting, following, kept, left } = line;
  const { picked, teams } = line;
  const none = nobodyIn(teams.length);
  if (!line.shown) return null;
  if (!line.offered)
    return (
      <Choice
        name="Bots"
        text={
          line.follows ? (
            <b>Follows {teamNameOf(data, line.follows)}</b>
          ) : (
            <>
              <b>
                Keeps its {kept.length} {kept.length === 1 ? "bot" : "bots"}
              </b>
              <small>
                This folder already has bots. {followWords.keptBots} To follow a
                team, open Team on the page of the project.
              </small>
            </>
          )
        }
      />
    );
  const poster = commenting?.poster;
  const taken = line.team.bots.filter((b) => !left.includes(b.id));
  return (
    <Choice
      name="Bots"
      open={open}
      change={toggle}
      text={
        checking ? (
          <span role="status">Checking whose repository this is…</span>
        ) : (
          <>
            <b>{picked ? `Follow ${picked.name}` : none}</b>
            {line.reason && (
              <small>
                {line.reason}{" "}
                {!picked && poster?.isError && !poster.isFetching && (
                  <button
                    className="inline-action"
                    onClick={() => poster.refetch()}
                  >
                    Retry
                  </button>
                )}
              </small>
            )}
            {following && (
              <>
                <small>
                  {new Intl.ListFormat("en").format(taken.map((b) => b.name))}
                </small>
                <small>
                  Each later change of {picked?.name} changes this project too.
                </small>
                <TeamAccounts bots={taken} />
                {line.result && (
                  <>
                    <TeamNotes
                      from={line.team}
                      left={left}
                      team={line.result.team}
                      commenting={commenting}
                      stays={line.stays}
                      on={line.on}
                      advice="Check that each list fits the folders of this repository. If not, give this project its own workflow later."
                    />
                    {line.result.notes.map(({ text }) => (
                      <small key={text} className="waiting">
                        {text}
                      </small>
                    ))}
                  </>
                )}
              </>
            )}
          </>
        )
      }
    >
      <div className="flex flex-wrap gap-3">
        {[...teams, undefined].map((team) => (
          <label key={team?.id ?? noTeam}>
            <input
              type="radio"
              name="bots"
              checked={!checking && picked?.id === team?.id}
              onChange={() => {
                choose(team?.id ?? null);
                onChange();
              }}
            />
            {team ? `Follow ${team.name}` : none}
          </label>
        ))}
      </div>
      {following && (
        <PickedBots
          bots={line.team.bots}
          left={left}
          onLeft={line.setLeft}
          inDucky={!commenting}
        >
          {() => null}
        </PickedBots>
      )}
    </Choice>
  );
}
