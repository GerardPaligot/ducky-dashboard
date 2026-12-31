import { ChevronRight, Users } from "lucide-react";
import { useState } from "react";
import { botsOf } from "../../shared/bots.ts";
import { type SourceProject } from "../../shared/schema/projects.ts";
import { linkOf } from "../../shared/follow-sync.ts";
import { type NamedTeam } from "../../shared/schema/team.ts";
import { teamNameOf, teamsWithBots } from "../../shared/team.ts";
import { useDucky } from "../lib/ducky.ts";
import { folderName } from "../../shared/state/follow.ts";
import { pageHash } from "../lib/navigation.ts";
import { standingOf, UpdateButton, type Standing } from "./Following.tsx";

const listed = new Intl.ListFormat("en");

const count = (n: number) =>
  n === 0 ? "No bots" : n === 1 ? "1 bot" : `${n} bots`;

// The projects that follow a team, and what each one has of its own.
export function TeamFollowers({ team: { id, name } }: { team: NamedTeam }) {
  const { data } = useDucky();
  const following = (data.sources ?? []).flatMap((source) => {
    const standing = standingOf(data, source.id);
    return standing?.link.team === id ? [{ source, standing }] : [];
  });
  const held = following.some(({ standing }) =>
    standing.link.bots.some((l) => l.held),
  );
  const behind = following.some(({ standing }) => standing.behind);
  return (
    <section className="team-projects" aria-label="Projects">
      <h2>
        Projects that follow<code>{following.length}</code>
      </h2>
      {following.length ? (
        <ul className="panel" aria-label="Projects that follow">
          {following.map(({ source, standing }) => (
            <Follower key={source.id} {...{ source, standing }} />
          ))}
        </ul>
      ) : (
        <p>
          No project follows {name} yet.{" "}
          {botsOf(data.bots, id).length
            ? "Choose them on the page"
            : "Add a bot first. Then choose them on the page"}{" "}
          <a className="inline-link" href={pageHash("Teams")}>
            Teams
          </a>
          .
        </p>
      )}
      {(behind || held) && (
        <div className="team-actions">
          {behind && <UpdateButton name="Update" team={id} />}
          {held && <UpdateButton name="Try again" team={id} />}
        </div>
      )}
    </section>
  );
}

// Every folder of Ducky with its team, to give several of them a team at once.
export function AllProjects() {
  const { data, show } = useDucky();
  const [chosen, setChosen] = useState<string[]>([]);
  const { sources = [] } = data;
  const teams = teamsWithBots(data);
  const teamOf = (id: string) => linkOf(data, id)?.team;
  const ready = sources.map((s) => s.id).filter((id) => chosen.includes(id));
  // With one team, those that follow it already have nothing to choose.
  const some = ready.some((id) => teams.some((t) => t.id !== teamOf(id)));
  if (!sources.length) return null;
  return (
    <section className="team-projects" aria-label="Projects">
      <h2>
        Projects<code>{sources.length}</code>
      </h2>
      <ul className="panel" aria-label="All projects">
        {sources.map(({ id }) => {
          const team = teamOf(id);
          const text = (
            <span>
              <b>{folderName(data, id)}</b>
              <small>
                {team
                  ? teamNameOf(data, team)
                  : `No team · ${count(botsOf(data.bots, id).length)}`}
              </small>
            </span>
          );
          return (
            <li key={id}>
              {teams.length ? (
                <label className="select-project">
                  <input
                    type="checkbox"
                    checked={ready.includes(id)}
                    onChange={(e) =>
                      setChosen(
                        e.target.checked
                          ? [...ready, id]
                          : ready.filter((one) => one !== id),
                      )
                    }
                  />
                  {text}
                </label>
              ) : (
                <div className="select-project">{text}</div>
              )}
            </li>
          );
        })}
      </ul>
      {teams.length > 0 && (
        <div className="team-actions">
          <button
            className="primary"
            disabled={!some}
            onClick={() => show({ kind: "followTeam", sourceIds: ready })}
          >
            <Users />
            {teams.length > 1 ? "Choose a team" : `Follow ${teams[0].name}`}
          </button>
          {!some && (
            <small>
              {ready.length
                ? `Already with ${teams[0].name}.`
                : "Select one project or several."}
            </small>
          )}
        </div>
      )}
    </section>
  );
}

// What a project has of its own, and what it waits for.
function notesOf({ alone, behind, bots, link, stuck }: Standing) {
  const names = (as: "own" | "left") =>
    bots.filter((b) => b.link?.as === as).map((b) => b.theirs.name);
  const own = [...names("own"), ...(link.ownWorkflow ? ["workflow"] : [])];
  const more = bots
    .filter((b) => b.link?.more && !b.link.as)
    .map((b) => b.theirs.name);
  const only = alone.map((b) => b.name);
  const notes = (title: string, list: string[]) =>
    list.length ? [`${title}: ${listed.format(list)}`] : [];
  return {
    notes: [
      ...notes("Its own", own),
      ...notes("Left out", names("left")),
      ...notes("Only there", only),
      ...notes("More instructions", more),
    ],
    waits: [
      ...bots.flatMap(({ link }) => link?.held ?? []),
      ...(stuck ? [stuck] : []),
      ...(behind ? ["It did not get the last change of its team."] : []),
    ],
  };
}

function Follower({
  source: { id },
  standing,
}: {
  source: SourceProject;
  standing: Standing;
}) {
  const { data, go } = useDucky();
  const { notes, waits } = notesOf(standing);
  const project = data.projects?.find((p) => p.sourceId === id);
  const text = (
    <span>
      <b>{folderName(data, id)}</b>
      {notes.map((note) => (
        <small key={note}>{note}</small>
      ))}
      {waits.map((note) => (
        <small key={note} className="waiting">
          {note}
        </small>
      ))}
      {!notes.length && !waits.length && (
        <small>The same bots and the same workflow</small>
      )}
    </span>
  );
  return (
    <li>
      {/* A folder without tasks has no page. */}
      {project ? (
        <button
          className="select-project"
          onClick={() => go("Projects", project.id, "team")}
        >
          {text}
          <ChevronRight />
        </button>
      ) : (
        <div className="select-project">{text}</div>
      )}
    </li>
  );
}
