import { Dialog } from "@base-ui/react/dialog";
import { useMutation } from "@tanstack/react-query";
import { Check, X } from "lucide-react";
import { useId, useState } from "react";
import { botsOf } from "../../shared/bots.ts";
import {
  lessonLimit,
  type LessonMark,
  type ShownTeamLessons,
  type TeamLessonRequest,
} from "../../shared/schema/team-lessons.ts";
import { type NamedTeam } from "../../shared/schema/team.ts";
import {
  canLearn,
  notProven,
  teamLessonsPath,
} from "../../shared/team-lessons.ts";
import { keepLesson, useTeamLessons } from "../components/TeamLessons.tsx";
import { holding } from "../lib/client.ts";
import { send } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { useGone } from "../lib/gone.ts";
import { type Popup } from "../lib/popup.ts";
import { teamProject } from "../lib/team.ts";

type Props = { id: string; team: NamedTeam["id"] };

const marks: Record<LessonMark["why"], string> = {
  public: "Public",
  other: "Another owner",
  none: "No owner known",
};

// Where the owner decides about a lesson that several projects of a team learned.
function TeamLessonPanel({ id, team: teamId }: Props) {
  const { data: snapshot } = useDucky();
  const { data, error, refetch } = useTeamLessons(teamId);
  const team = snapshot.teams?.find((t) => t.id === teamId);
  const lesson = data?.lessons.find(
    (l) => l.id === id && l.state === "proposed",
  );
  return (
    <>
      <Dialog.Title>A lesson for {team?.name ?? "a team"}</Dialog.Title>
      {error ? (
        <p role="alert" className="failed">
          {error.message}{" "}
          <button className="inline-action" onClick={() => void refetch()}>
            Try again
          </button>
        </p>
      ) : !data ? (
        <p role="status">Ducky is reading the lesson…</p>
      ) : team && lesson ? (
        <Decision {...{ lesson, projects: data.projects, team }} />
      ) : (
        <p>Nothing to decide any more.</p>
      )}
    </>
  );
}

function Decision({
  lesson: { again, from, id, marks: marked, text: known, why },
  projects,
  team,
}: {
  lesson: ShownTeamLessons["lessons"][number];
  projects: ShownTeamLessons["projects"];
  team: NamedTeam;
}) {
  const { data, finish, refresh, report } = useDucky();
  const gone = useGone();
  const [text, setText] = useState(known);
  const bots = botsOf(data.bots, team.id).filter(canLearn);
  const bot = bots.find((b) => b.kind === "implementer") ?? bots[0];
  const change = useMutation({
    mutationKey: holding("lesson"),
    mutationFn: (request: TeamLessonRequest) =>
      send(teamLessonsPath, request, "Nothing was changed. Try again."),
    onSuccess(_, request) {
      if (request.type === "accept") keepLesson(team.id, id, request.text);
      if (gone.current) return;
      if (request.type === "accept")
        return finish({
          ...{ kind: "editBot", project: teamProject(team), bot },
          lesson: request.text,
        });
      finish();
      report("Lesson refused");
    },
    onSettled: () => void refresh(),
  });
  const noteId = useId();
  const said = text.trim();
  return (
    <fieldset className="team-lesson" disabled={change.isPending}>
      {again && (
        <p className="waiting">
          You refused it before, and more projects learned it now.
        </p>
      )}
      <label>
        Lesson
        <textarea
          value={text}
          aria-describedby={said ? undefined : noteId}
          maxLength={lessonLimit}
          // It is one line in the instructions of a bot.
          onChange={(e) => setText(e.target.value.replace(/\s*\n\s*/g, " "))}
        />
      </label>
      {!said && (
        <small id={noteId} className="waiting">
          Write the lesson first.
        </small>
      )}
      <h3>Where it comes from</h3>
      <ul aria-label="Where it comes from">
        {from.map(({ project, text: rule }, i) => (
          <li key={i}>
            <b>{project}</b>
            <p>{rule ?? "This rule is not there any more."}</p>
          </li>
        ))}
      </ul>
      <h3>Projects that would get it</h3>
      <ul aria-label="Projects that would get it">
        {projects.map(({ name, sourceId }) => {
          const mark = marked.find((m) => m.sourceId === sourceId);
          return (
            <li key={sourceId}>
              <b>{name}</b>{" "}
              {mark && <small className="waiting">{marks[mark.why]}</small>}
            </li>
          );
        })}
      </ul>
      <p className="muted">{notProven}</p>
      {why.map((reason) => (
        <p key={reason} className="waiting">
          {reason}
        </p>
      ))}
      {!bot && <p className="waiting">Add a bot to this team first.</p>}
      {change.error && (
        <p role="alert" className="failed">
          {change.error.message}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button
          className="primary"
          disabled={!bot || !said}
          onClick={() => change.mutate({ type: "accept", id, text: said })}
        >
          <Check />
          Accept
        </button>
        <button
          className="secondary"
          onClick={() => change.mutate({ type: "refuse", id })}
        >
          <X />
          Refuse
        </button>
      </div>
    </fieldset>
  );
}

export const teamLesson: Popup<Props> = {
  className: "launch-form",
  Content: TeamLessonPanel,
};
