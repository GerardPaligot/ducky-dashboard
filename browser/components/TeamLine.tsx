import { useState } from "react";
import { botsOf } from "../../shared/bots.ts";
import {
  firstStart,
  linkOf,
  outcomeOf,
  type Facts,
} from "../../shared/follow.ts";
import { type FolderCheck } from "../../shared/schema/folders.ts";
import { teamId, type TeamRequest } from "../../shared/schema/team.ts";
import { type OrchestratorId } from "../../shared/schema/tools.ts";
import { firstChoice, teamAt, teamName } from "../../shared/team.ts";
import { nameOf } from "../lib/computers.ts";
import { useDucky } from "../lib/ducky.ts";
import { computerOf } from "../../shared/places.ts";
import { changesOf } from "../lib/effects.ts";
import { factsOf, lacksTool } from "../lib/follow.ts";
import { Choice } from "./Choice.tsx";
import { useFolderCommenter } from "./Commenter.tsx";
import { PickedBots, TeamNotes } from "./PickedBots.tsx";

const followIt = `Follow ${teamName}`;

// Whether a new project follows My team.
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
  const [wanted, setWanted] = useState<boolean>();
  const [left, setLeft] = useState<string[]>([]);
  const team = teamAt(teamId, data);
  const kept = botsOf(data.bots, folder.id);
  const follows = !!linkOf(data, folder.id);
  const offered = team.bots.length > 0 && !kept.length && !follows && !idle;
  // For a project that is in Ducky, the answer decides nothing. It only says who posts.
  const commenting = useFolderCommenter(
    folder.id,
    offered && code && (!folder.added || !!wanted),
  );
  const { data: commenter, isFetching } = commenting.poster;
  // The owner already decided once about a project that is in Ducky.
  const first = folder.added
    ? { start: false, reason: "This project is in Ducky already." }
    : code
      ? firstChoice(home, commenter)
      : {
          start: true,
          reason:
            "This project has no code service, so its bots write only in Ducky.",
        };
  // It must not change while the owner reaches for Add.
  const checking =
    offered &&
    wanted === undefined &&
    !folder.added &&
    isFetching &&
    !commenter;
  const start = wanted ?? first.start;
  const following = offered && start && !checking;
  // The project is not in Ducky yet, so only this form knows about it.
  const facts: Facts = {
    ...factsOf(data),
    isHere: () => true,
    nameOf: () => folder.name,
    repositoryOf: () => home,
    unusable: (_, bot) => lacksTool(bot, tools),
  };
  const bots = firstStart(folder.id, data).bots.map((line) => ({
    ...line,
    keep: left.includes(line.from) ? (true as const) : undefined,
  }));
  const request: Extract<TeamRequest, { type: "follow" }> = {
    type: "follow",
    projects: [{ sourceId: folder.id, bots }],
  };
  const outcome = outcomeOf(request, data, facts);
  const problem =
    "problem" in outcome
      ? outcome.problem
      : left.length === team.bots.length
        ? "Choose at least one bot, or No bots for now."
        : undefined;
  return {
    ...{ checking, following, follows, kept, left, offered },
    // Who posts, for a project whose reviews can be posted.
    commenting: code ? commenting : undefined,
    ...{ setLeft, start, stays: !code, team },
    on: nameOf(data, computerOf(folder.id)),
    // It is no reason to follow.
    reason: folder.added && start ? undefined : first.reason,
    // The line is there when My team has bots.
    shown: follows || (team.bots.length > 0 && (!idle || kept.length > 0)),
    problem: following ? problem : undefined,
    follow:
      following && "after" in outcome
        ? { request, seen: outcome.seen }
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
  const { checking, choose, commenting, following, kept, left, start } = line;
  if (!line.shown) return null;
  if (!line.offered)
    return (
      <Choice
        name="Bots"
        text={
          line.follows ? (
            <b>Follows {teamName}</b>
          ) : (
            <>
              <b>
                Keeps its {kept.length} {kept.length === 1 ? "bot" : "bots"}
              </b>
              <small>
                This folder already has bots. They stay as they are, with their
                workflow. To follow {teamName}, open Team on the page of the
                project.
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
            <b>{start ? followIt : "No bots for now"}</b>
            <small>
              {line.reason}{" "}
              {!start && poster?.isError && !poster.isFetching && (
                <button
                  className="inline-action"
                  onClick={() => poster.refetch()}
                >
                  Retry
                </button>
              )}
            </small>
            {following && (
              <>
                <small>
                  {new Intl.ListFormat("en").format(taken.map((b) => b.name))}
                </small>
                <small>
                  Each later change of {teamName} changes this project too.
                </small>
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
        {[true, false].map((value) => (
          <label key={String(value)}>
            <input
              type="radio"
              name="bots"
              checked={!checking && start === value}
              onChange={() => {
                choose(value);
                onChange();
              }}
            />
            {value ? followIt : "No bots for now"}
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
