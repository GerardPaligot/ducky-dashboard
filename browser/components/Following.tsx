import { RefreshCw, Undo2, Unlink, Users } from "lucide-react";
import { choiceOf, letsChief } from "../../shared/blocked.ts";
import { answererNames } from "../../shared/state/blocked.ts";
import { standing } from "../../shared/follow.ts";
import { linkOf } from "../../shared/follow-sync.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type TeamRef } from "../../shared/schema/team.ts";
import { teamNameOf, teamsWithBots } from "../../shared/team.ts";
import { useDucky } from "../lib/ducky.ts";
import { factsOf } from "../../shared/state/follow.ts";
import { teamHash } from "../lib/navigation.ts";
import { counted } from "../../shared/state/stage-line.ts";
import { useAsk } from "../lib/team.ts";
import { BesideName } from "./BotTag.tsx";
import { Explain, Over } from "./Explain.tsx";
import { Differences, ProjectEffect } from "./TeamEffects.tsx";

// Absent for a project that follows no team.
export const standingOf = (data: Snapshot, sourceId: string) =>
  standing(sourceId, data, factsOf(data));

export type Standing = NonNullable<ReturnType<typeof standingOf>>;

// Gives every project of a team what it misses.
export function UpdateButton({
  name,
  team,
}: {
  name: "Update" | "Try again";
  team: TeamRef;
}) {
  const { data, report } = useDucky();
  const { ask, busy } = useAsk();
  return (
    <button
      className="secondary"
      disabled={busy}
      onClick={() =>
        ask({
          title: `Update the projects that follow ${teamNameOf(data, team)}?`,
          request: { type: "update", team },
          done: () => report("The projects are up to date where they can be"),
        })
      }
    >
      <RefreshCw />
      {name}
    </button>
  );
}

// Makes a bot, or the workflow, follow again.
export function FollowAgain({
  sourceId,
  bot,
}: {
  sourceId: string;
  // The one of its team. Absent for the workflow.
  bot?: { id: string; name: string };
}) {
  const { data, report } = useDucky();
  const { ask, busy } = useAsk();
  const team = teamNameOf(data, linkOf(data, sourceId)?.team ?? "");
  const what = bot?.name ?? "the workflow";
  return (
    <button
      className="secondary"
      aria-label={`Use ${team} again for ${what}`}
      disabled={busy}
      onClick={() =>
        ask({
          title: `Use ${team} again for ${what}?`,
          request: { type: "set", sourceId, bot: bot?.id, as: "team" },
          action: `Use ${team} again`,
          done: () => report(`${bot?.name ?? "The workflow"} follows ${team}`),
        })
      }
    >
      <Undo2 />
      Use {team} again
    </button>
  );
}

// What a project that follows does not take from its team, or misses. The list of its bots
// says it for each one.
export function Following({
  project: { name, sourceId },
  standing: { behind, bots, link, stuck },
}: {
  project: DuckyProject;
  standing: Standing;
}) {
  const { data, report, show } = useDucky();
  const { ask, busy } = useAsk();
  const { team } = link;
  const teamName = teamNameOf(data, team);
  // Only the team said it, so it ends with the team.
  const { answering } = data.workflows ?? {};
  const ofTeam = choiceOf(answering, team);
  const answers =
    !choiceOf(answering, sourceId) && letsChief(ofTeam) ? ofTeam : undefined;
  const missing = bots.filter((b) => !b.bot && b.link);
  const held = bots.some((b) => b.link?.held);
  return (
    <section className="panel following" aria-label={teamName}>
      <p>
        This project follows{" "}
        <a className="inline-link" href={teamHash(team)}>
          {teamName}
        </a>
        . A change there also changes this project.
      </p>
      {missing.length > 0 && (
        <ul className="missing-bots" aria-label="Bots that are not here">
          {missing.map(({ link, theirs }) => (
            <li key={theirs.id} aria-label={theirs.name}>
              <div>
                <b>{theirs.name}</b>
                <BesideName bot={theirs} />
                <small className={link!.held ? "waiting" : undefined}>
                  {link!.held
                    ? `Not here yet. ${link!.held}`
                    : "Left out of this project"}
                </small>
              </div>
              {link!.held ? (
                <button
                  className="secondary"
                  aria-label={`Leave ${theirs.name} out here`}
                  disabled={busy}
                  onClick={() =>
                    ask({
                      title: `Leave ${theirs.name} out of this project?`,
                      request: {
                        ...{ type: "set", sourceId },
                        ...{ bot: theirs.id, as: "left" },
                      },
                      done: () => report(`${name} goes without ${theirs.name}`),
                    })
                  }
                >
                  Leave it out here
                </button>
              ) : (
                <FollowAgain sourceId={sourceId} bot={theirs} />
              )}
            </li>
          ))}
        </ul>
      )}
      {stuck && (
        <p className="waiting">
          A change of {teamName} cannot arrive here. {stuck}
        </p>
      )}
      {behind && (
        <div>
          <p className="waiting">
            {teamName} changed, and this project did not get it yet. An older
            version of Ducky can cause this.
          </p>
          <ProjectEffect effect={behind} />
        </div>
      )}
      <div className="team-actions">
        {behind && <UpdateButton name="Update" team={team} />}
        {held && <UpdateButton name="Try again" team={team} />}
        {teamsWithBots(data).some((t) => t.id !== team) && (
          <button
            className="secondary"
            disabled={busy}
            onClick={() => show({ kind: "followTeam", sourceIds: [sourceId] })}
          >
            <Users />
            Choose another team
          </button>
        )}
        <button
          className="secondary"
          disabled={busy}
          onClick={() =>
            ask({
              title: `Stop following ${teamName}?`,
              text: `${name} keeps the bots and the workflow that it has now. A change of ${teamName} does not change it any more.${answers ? ` You then answer its blocked agents, because only the team says ${answererNames[answers]}.` : ""}`,
              request: { type: "stop", sourceId },
              action: "Stop following",
              done: () =>
                report(`${name} does not follow ${teamName} any more`),
            })
          }
        >
          <Unlink />
          Stop following
        </button>
      </div>
    </section>
  );
}

const listed = new Intl.ListFormat("en");

// How one bot of a project that follows is there. Nothing for one that only follows.
export function BotStanding({
  id,
  full,
  standing: { alone, bots, link },
}: {
  id: string;
  // With the values that are different, and not only their names.
  full?: true;
  standing: Standing;
}) {
  const { data } = useDucky();
  const teamName = teamNameOf(data, link.team);
  const known = bots.find((b) => b.bot?.id === id);
  const { as, held, more } = known?.link ?? {};
  const { differences = [] } = known ?? {};
  const names = listed.format(differences.map((d) => d.what));
  return (
    <>
      {alone.some((b) => b.id === id) && (
        <small className="block own">Only in this project</small>
      )}
      {as === "own" && (
        <small className="block own">
          Its own version.{" "}
          {!names
            ? `The same as in ${teamName} for now`
            : full
              ? `This is ${teamName}, then this bot:`
              : `Different from ${teamName}: ${names}`}
        </small>
      )}
      {full && <Differences list={differences} />}
      {more && !as && (
        <small className="block own">
          With more instructions for this project
        </small>
      )}
      {held && (
        <small className="block waiting">It keeps its last setup. {held}</small>
      )}
    </>
  );
}

// Whether the workflow of a project follows, and what is different.
export function WorkflowStanding({
  sourceId,
  standing: { link, workflow },
}: {
  sourceId: string;
  standing: Standing;
}) {
  const { data } = useDucky();
  const teamName = teamNameOf(data, link.team);
  return (
    <section className="workflow-standing" aria-label={teamName}>
      <b>{link.ownWorkflow ? "Changed here" : `Follows ${teamName}`}</b>
      {link.ownWorkflow ? (
        <>
          {workflow.length ? (
            <Over
              button={
                <button className="secondary">
                  {counted(workflow.length, "difference")}
                </button>
              }
            >
              <p>This is {teamName}, then this project:</p>
              <Differences list={workflow} />
            </Over>
          ) : (
            <span className="muted">The same for now</span>
          )}
          <FollowAgain sourceId={sourceId} />
        </>
      ) : (
        <>
          <Explain of="following" />
          <a className="secondary" href={teamHash(link.team)}>
            Open {teamName}
          </a>
        </>
      )}
    </section>
  );
}
