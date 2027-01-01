import { ArrowLeft, ChevronRight, Pencil, Plus, Trash2 } from "lucide-react";
import { choiceOf, letsChief } from "../../shared/blocked.ts";
import { botsOf } from "../../shared/bots.ts";
import { followersOf } from "../../shared/follow-sync.ts";
import { type NamedTeam } from "../../shared/schema/team.ts";
import { runsOnOf } from "../../shared/state/computers.ts";
import { useDucky } from "../lib/ducky.ts";
import { factsOf } from "../../shared/state/follow.ts";
import { pageHash } from "../lib/navigation.ts";
import { counted } from "../../shared/state/stage-line.ts";
import { teamProject } from "../lib/team.ts";
import { setupKey } from "./BotState.tsx";
import { Explain } from "./Explain.tsx";
import { HarnessSetting } from "./Harness.tsx";
import { ProjectBots } from "./ProjectBots.tsx";
import { ProjectWorkflow } from "./ProjectWorkflow.tsx";
import { SetupsThere } from "./SetupsThere.tsx";
import { TeamLessons } from "./TeamLessons.tsx";
import { TeamFollowers } from "./TeamProjects.tsx";
import { WhoAnswers } from "./WhoAnswers.tsx";

const listed = new Intl.ListFormat("en");

// One team: its bots, its workflow and the projects that follow it.
export function TeamPage({ team }: { team: NamedTeam }) {
  const { data, show } = useDucky();
  const project = teamProject(team);
  return (
    <>
      <div className="team-actions">
        <a className="secondary" href={pageHash("Teams")}>
          <ArrowLeft />
          All teams
        </a>
        <button
          className="secondary"
          onClick={() => show({ kind: "renameTeam", team })}
        >
          <Pencil />
          Rename
        </button>
        <button
          className="secondary failed"
          onClick={() => show({ kind: "removeTeam", team })}
        >
          <Trash2 />
          Delete
        </button>
      </div>
      {botsOf(data.bots, team.id).length > 0 ? (
        <>
          <p>
            When you change these bots and this workflow, the projects that
            follow {team.name} change too, after you confirm it. Nothing starts
            from this page.
          </p>
          <ProjectBots project={project} />
          <HarnessSetting project={project} />
          <TeamLessons key={team.id} team={team} />
          <ProjectWorkflow project={project} />
          <OtherComputers team={team} />
        </>
      ) : (
        <>
          <NoBots team={team} />
          <HarnessSetting project={project} />
          <TeamLessons key={team.id} team={team} />
          {/* The choice stays when the last bot goes away, and so does the way back. */}
          {letsChief(choiceOf(data.workflows?.answering, team.id)) && (
            <section>
              <span className="name-about">
                <h2>Blocked agent</h2>
                <Explain of="teamBlocked" />
              </span>
              <div className="panel line-content alone">
                <WhoAnswers project={project} />
              </div>
            </section>
          )}
        </>
      )}
      <TeamFollowers team={team} />
    </>
  );
}

// Whether the bots of the team can start where its projects run.
function OtherComputers({ team }: { team: NamedTeam }) {
  const { data } = useDucky();
  const followers = followersOf(data, team.id, factsOf(data));
  const places = followers.map((f) => runsOnOf(data, f.sourceId));
  // Only those that are on, because nothing starts on another one.
  const computers = (data.computers ?? [])
    .map((c) => c.id)
    .filter((id) => !places.length || places.includes(id));
  if (!computers.length) return null;
  const setups = Map.groupBy(botsOf(data.bots, team.id), setupKey);
  return (
    <section aria-label="Other computers">
      <h2>Other computers</h2>
      <ul className="panel setups-there">
        {[...setups].map(([key, bots]) => (
          <li key={key}>
            <b>{listed.format(bots.map((b) => b.name))}</b>
            <SetupsThere
              {...{ settings: bots[0].settings, computers }}
              // The reason can name only one.
              bot={bots.length === 1 ? bots[0].id : undefined}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

function NoBots({ team }: { team: NamedTeam }) {
  const { data, show } = useDucky();
  const projects = (data.sources ?? []).flatMap((source) => {
    const { length } = botsOf(data.bots, source.id);
    return length ? [{ source, length }] : [];
  });
  return (
    <>
      <div className="empty panel">
        <p>
          Set up the bots and the workflow of this team once. Your projects can
          then follow {team.name}, so one change here changes all of them.
        </p>
        <button
          className="primary mx-auto mt-3"
          onClick={() => show({ kind: "editBot", project: teamProject(team) })}
        >
          <Plus />
          New bot
        </button>
      </div>
      {projects.length > 0 && (
        <section>
          <h2>Or start with the bots of a project</h2>
          <div className="panel">
            {projects.map(({ source, length }) => (
              <button
                key={source.id}
                className="row"
                onClick={() => show({ kind: "asTeam", source, to: team.id })}
              >
                <b>{source.name}</b>
                <small>{counted(length, "bot")}</small>
                <ChevronRight />
              </button>
            ))}
          </div>
        </section>
      )}
    </>
  );
}
