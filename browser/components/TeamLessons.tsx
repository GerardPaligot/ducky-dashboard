import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronRight, X } from "lucide-react";
import { useId, useState } from "react";
import { asSaved, botsOf } from "../../shared/bots.ts";
import { longestOf } from "../../shared/follow-sync.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import {
  mostLessons,
  shownTeamLessons,
  type ShownTeamLessons,
} from "../../shared/schema/team-lessons.ts";
import { type NamedTeam } from "../../shared/schema/team.ts";
import { counted } from "../../shared/state/stage-line.ts";
import {
  canLearn,
  hasLesson,
  lessonsIn,
  notProven,
  teamLessonsPath,
  withOneMore,
} from "../../shared/team-lessons.ts";
import { client } from "../lib/client.ts";
import { read } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";

const listed = new Intl.ListFormat("en");

// One request can save so many.
const mostBots = 10;

const linesOf = (bot: Bot) => lessonsIn(bot.instructions).lessons;

// The lessons of a team, with the rules behind them and the projects that would get them.
export function useTeamLessons(team: string) {
  const { data } = useDucky();
  // It changes when there can be another answer.
  const stamp = JSON.stringify([
    data.lessons?.team?.filter((l) => l.team === team),
    botsOf(data.bots, team).map(linesOf),
    data.follows?.filter((f) => f.team === team).map((f) => f.sourceId),
  ]);
  return useQuery({
    queryKey: ["team-lessons", team, stamp],
    retry: false,
    // Each read asks the code service who owns the repositories.
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      read(
        `${teamLessonsPath}?` + new URLSearchParams({ team }),
        shownTeamLessons,
        { signal, failure: "Ducky could not read the lessons of the team." },
      ),
  });
}

// Keeps the words that Ducky saved, so that the panel starts with them when it opens again.
export const keepLesson = (team: string, id: string, text: string) =>
  client.setQueriesData<ShownTeamLessons>(
    { queryKey: ["team-lessons", team] },
    (shown) =>
      shown && {
        ...shown,
        lessons: shown.lessons.map((l) => (l.id === id ? { ...l, text } : l)),
      },
  );

// The lessons that wait for the owner, and those that the bots of the team have.
export function TeamLessons({ team }: { team: NamedTeam }) {
  const { data: snapshot, show } = useDucky();
  const { data, error, refetch } = useTeamLessons(team.id);
  const { lessons = [], why = [] } = data ?? {};
  const waiting = lessons.filter((l) => l.state === "proposed");
  const accepted = lessons.filter((l) => l.state === "accepted");
  if (!waiting.length && !accepted.length && !why.length && !error) return null;
  const bots = botsOf(snapshot.bots, team.id);
  return (
    <section aria-label="Lessons">
      <h2>Lessons</h2>
      <div className="panel team-lessons">
        {error && (
          <p role="alert" className="line-content alone failed">
            {error.message}{" "}
            <button className="inline-action" onClick={() => void refetch()}>
              Try again
            </button>
          </p>
        )}
        {waiting.map(({ from, id, text }) => (
          <button
            key={id}
            className="row"
            onClick={() => show({ kind: "teamLesson", id, team: team.id })}
          >
            <span>
              <small className="waiting">Lesson to decide</small>
              <b>{text}</b>
              <small>
                Learned in{" "}
                {listed.format([...new Set(from.map((f) => f.project))])}
              </small>
            </span>
            <ChevronRight />
          </button>
        ))}
        {accepted.length > 0 && (
          <ul aria-label="Accepted lessons">
            {accepted.map(({ id, text }) => (
              <li key={id} className="line-content alone">
                <p>{text}</p>
                <small>
                  {listed.format(
                    bots
                      .filter((b) => hasLesson(linesOf(b), text))
                      .map((b) => b.name),
                  )}
                </small>
              </li>
            ))}
          </ul>
        )}
        {why.map((reason) => (
          <p key={reason} className="line-content alone waiting">
            {reason}
          </p>
        ))}
      </div>
    </section>
  );
}

// The bots of the team that get an accepted lesson with one save. Without a lesson, it adds
// nothing.
export function useNewLesson({
  id,
  lesson,
  sourceId,
}: {
  id: string;
  lesson?: string;
  sourceId: string;
}) {
  const { data } = useDucky();
  const candidates = lesson
    ? botsOf(data.bots, sourceId).filter(
        (b) => b.id !== id && canLearn(b) && !hasLesson(linesOf(b), lesson),
      )
    : [];
  // By bot, the lesson that goes. Empty while nobody chose it.
  const [chosen, setChosen] = useState<Record<string, string>>(() => {
    const others = candidates.filter((b) => b.kind === "implementer");
    const first = [id, ...others.slice(0, mostBots - 1).map((b) => b.id)];
    return lesson ? Object.fromEntries(first.map((one) => [one, ""])) : {};
  });
  const into = (bot: string, instructions: string) =>
    lesson && chosen[bot] !== undefined
      ? withOneMore(instructions, lesson, chosen[bot])
      : instructions;
  const picked = candidates
    .filter((b) => chosen[b.id] !== undefined)
    .map((bot) => ({ bot, instructions: into(bot.id, bot.instructions) }));
  const tooLong = picked.filter(
    ({ bot, instructions = "" }) => instructions.length > longestOf(bot),
  );
  return {
    ...{ candidates, chosen, into, lesson },
    isFull: picked.length >= mostBots - 1,
    tooLong: tooLong.map(({ bot }) => bot.name),
    others: picked.map(({ bot, instructions = bot.instructions }) => ({
      ...asSaved(bot),
      instructions,
    })),
    // `instructions` are those of the bot of the form.
    blocked: (instructions: string) =>
      into(id, instructions) === undefined ||
      picked.some((p) => p.instructions === undefined) ||
      tooLong.length > 0,
    choose: (bot: string, replaced?: string) =>
      setChosen(({ [bot]: _, ...others }) =>
        replaced === undefined ? others : { ...others, [bot]: replaced },
      ),
  };
}

type NewLesson = ReturnType<typeof useNewLesson>;

// Asks a full bot which lesson goes.
function Replaced({
  adding: { choose, chosen, lesson },
  id,
  name,
  lessons,
}: {
  adding: NewLesson;
  id: string;
  name?: string;
  lessons: string[];
}) {
  const isAsked =
    lesson &&
    chosen[id] !== undefined &&
    lessons.length >= mostLessons &&
    !hasLesson(lessons, lesson);
  if (!isAsked) return null;
  return (
    <label>
      {name && `${name} has ${mostLessons} lessons, and no room for more. `}
      Which lesson does it replace?
      <select
        value={lessons.includes(chosen[id]) ? chosen[id] : ""}
        onChange={(e) => choose(id, e.target.value)}
      >
        <option value="">Choose one…</option>
        {lessons.map((text) => (
          <option key={text}>{text}</option>
        ))}
      </select>
    </label>
  );
}

// The lessons in the instructions of a bot, with the new one.
export function LessonsOfBot({
  adding,
  id,
  instructions,
  change,
}: {
  adding: NewLesson;
  id: string;
  instructions: string;
  change: (lessons: string[]) => void;
}) {
  const heading = useId();
  const { candidates, choose, chosen, into, lesson } = adding;
  const { lessons } = lessonsIn(instructions);
  const shown = lessonsIn(into(id, instructions) ?? instructions).lessons;
  if (!shown.length && !lesson) return null;
  const remove = (text: string) => {
    if (lessons.includes(text)) change(lessons.filter((l) => l !== text));
    // The new one is not in the instructions yet.
    else choose(id);
  };
  return (
    <section className="bot-lessons" aria-labelledby={heading}>
      <h3 id={heading}>Lessons</h3>
      <ul>
        {shown.map((text) => (
          <li key={text}>
            <span>{text}</span>
            <button
              className="secondary"
              aria-label={`Remove the lesson: ${text}`}
              onClick={() => remove(text)}
            >
              <X />
              Remove
            </button>
          </li>
        ))}
      </ul>
      <Replaced {...{ adding, id, lessons }} />
      <small>{notProven}</small>
      {lesson && candidates.length > 0 && (
        <fieldset>
          <legend>Also add it to</legend>
          {candidates.map((bot) => (
            <div key={bot.id}>
              <label className="related-option">
                <input
                  type="checkbox"
                  checked={chosen[bot.id] !== undefined}
                  disabled={chosen[bot.id] === undefined && adding.isFull}
                  onChange={(e) =>
                    choose(bot.id, e.target.checked ? "" : undefined)
                  }
                />
                {bot.name}
              </label>
              <Replaced
                {...{ adding, id: bot.id, name: bot.name }}
                lessons={linesOf(bot)}
              />
            </div>
          ))}
          {adding.isFull && (
            <small>One save changes {counted(mostBots, "bot")} at most.</small>
          )}
        </fieldset>
      )}
      {adding.tooLong.length > 0 && (
        <p role="alert" className="failed">
          With this lesson, the instructions of {listed.format(adding.tooLong)}{" "}
          are too long. Shorten them first, or leave this lesson out there.
        </p>
      )}
    </section>
  );
}
