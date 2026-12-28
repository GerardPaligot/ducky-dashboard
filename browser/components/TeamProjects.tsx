import { ChevronRight, Users } from "lucide-react";
import { useState } from "react";
import { botsOf } from "../../shared/bots.ts";
import { type SourceProject } from "../../shared/schema/projects.ts";
import { teamId } from "../../shared/schema/team.ts";
import { teamName } from "../../shared/team.ts";
import { useDucky } from "../lib/ducky.ts";
import { folderName } from "../lib/follow.ts";
import { standingOf, UpdateButton, type Standing } from "./Following.tsx";

const listed = new Intl.ListFormat("en");

const count = (n: number) =>
  n === 0 ? "No bots" : n === 1 ? "1 bot" : `${n} bots`;

// Every folder of Ducky, and how it follows My team.
export function TeamProjects() {
  const { data, show } = useDucky();
  const [chosen, setChosen] = useState<string[]>([]);
  const { sources = [] } = data;
  const all = sources.map((source) => ({
    source,
    standing: standingOf(data, source.id),
  }));
  const following = all.flatMap(({ source, standing }) =>
    standing ? [{ source, standing }] : [],
  );
  const others = all.filter((p) => !p.standing).map((p) => p.source);
  const ready = others.map((s) => s.id).filter((id) => chosen.includes(id));
  const hasTeam = botsOf(data.bots, teamId).length > 0;
  const held = following.some(({ standing }) =>
    standing.link.bots.some((l) => l.held),
  );
  const behind = following.some(({ standing }) => standing.behind);
  if (!sources.length) return null;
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
        <p>No project follows {teamName} yet.</p>
      )}
      {(behind || held) && (
        <div className="team-actions">
          {behind && <UpdateButton name="Update" />}
          {held && <UpdateButton name="Try again" />}
        </div>
      )}
      {others.length > 0 && (
        <>
          <h2>
            Projects that do not follow<code>{others.length}</code>
          </h2>
          <ul className="panel" aria-label="Projects that do not follow">
            {others.map(({ id }) => {
              const text = (
                <span>
                  <b>{folderName(data, id)}</b>
                  <small>{count(botsOf(data.bots, id).length)}</small>
                </span>
              );
              return (
                <li key={id}>
                  {hasTeam ? (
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
          {hasTeam && (
            <div className="team-actions">
              <button
                className="primary"
                disabled={!ready.length}
                onClick={() => show({ kind: "followTeam", sourceIds: ready })}
              >
                <Users />
                Follow {teamName}
              </button>
              {!ready.length && <small>Select one project or several.</small>}
            </div>
          )}
        </>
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
      ...(behind ? [`It did not get the last change of ${teamName}.`] : []),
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
