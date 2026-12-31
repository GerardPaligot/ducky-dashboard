import { ArrowLeft, ChevronRight, Pencil, Plus, Trash2 } from "lucide-react";
import { choiceOf } from "../../shared/blocked.ts";
import { botsOf } from "../../shared/bots.ts";
import { type NamedTeam } from "../../shared/schema/team.ts";
import { useDucky } from "../lib/ducky.ts";
import { pageHash } from "../lib/navigation.ts";
import { counted } from "../lib/results.ts";
import { teamProject } from "../lib/team.ts";
import { Explain } from "./Explain.tsx";
import { ProjectBots } from "./ProjectBots.tsx";
import { ProjectWorkflow } from "./ProjectWorkflow.tsx";
import { TeamFollowers } from "./TeamProjects.tsx";
import { WhoAnswers } from "./WhoAnswers.tsx";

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
          <ProjectWorkflow project={project} />
        </>
      ) : (
        <>
          <NoBots team={team} />
          {/* The choice stays when the last bot goes away, and so does the way back. */}
          {choiceOf(data.workflows?.answering, team.id) === "lead" && (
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
