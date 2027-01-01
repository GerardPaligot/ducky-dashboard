import { Check, Pause, Play, X } from "lucide-react";
import { useState } from "react";
import { tasksIn } from "../../services/index.ts";
import { chiefOf } from "../../shared/blocked.ts";
import { placeNames, startKey } from "../../shared/own-bots.ts";
import { pausedNote } from "../../shared/plans.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { type OwnStart } from "../../shared/schema/own-bots.ts";
import { type OwnJob } from "../../shared/schema/own-job.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import {
  answersOf,
  botKey,
  ownBotsOf,
  startStatus,
  subjectText,
} from "../../shared/state/own-bots.ts";
import { ago, projectProblem } from "../../shared/state/work.ts";
import { counted } from "../../shared/state/stage-line.ts";
import {
  hasList,
  isRepositoryList,
  taskReferences,
} from "../../shared/tasks.ts";
import { useDucky } from "../lib/ducky.ts";
import { useTask } from "../lib/task.ts";
import { isTeam } from "../lib/team.ts";
import { ClickNote, ClickState } from "./ClickNotes.tsx";
import { NoReader } from "./OwnJob.tsx";
import { TryIt } from "./TryIt.tsx";
import { ActButton, Reason, Status } from "./ui.tsx";
import { useBotStart, useOwnHistory, useStartChange } from "./useOwnBots.ts";

// What the owner answers to a start that did not begin.
export function StartAnswer({
  allow,
  id,
  refuse,
  title,
}: {
  allow: boolean;
  id: string;
  refuse: string;
  title: string;
}) {
  const { act, off } = useStartChange(id, title);
  return (
    <div className="run-actions">
      {allow && (
        <ActButton
          className="secondary"
          {...{ off, title: off, "aria-label": "Start: " + title }}
          onClick={() => act({ type: "allow", id })}
        >
          <Check />
          Start
        </ActButton>
      )}
      <ActButton
        className="secondary"
        {...{ off, title: off, "aria-label": `${refuse}: ${title}` }}
        onClick={() => act({ type: "refuse", id })}
      >
        <X />
        {refuse}
      </ActButton>
    </div>
  );
}

type Owned = Bot & { job: OwnJob };

// The job of a bot, and what the owner can do with it.
export function OwnBot({
  bot,
  project,
}: {
  bot: Owned;
  project: DuckyProject;
}) {
  const { data, show } = useDucky();
  const { asks, on, perDay, skill, when, writes } = bot.job;
  const inTeam = isTeam(project);
  const hasReader = inTeam || !!chiefOf(data.bots, bot.sourceId);
  return (
    <>
      <h3>When it starts</h3>
      {when ? (
        <blockquote className="own-sentence">{when}</blockquote>
      ) : (
        <p className="own-sentence">Only by click.</p>
      )}
      {when && !hasReader && (
        <NoReader
          create={() => show({ kind: "editBot", project, kinds: ["chief"] })}
        />
      )}
      <p className="muted">
        {[
          `Works on: ${placeNames[on].toLowerCase()}`,
          writes ? "Can change code" : "Only reads",
          ...(when
            ? [
                asks ? "Asks you before each start" : "Starts without asking",
                `${counted(perDay, "start")} in one day at most`,
              ]
            : []),
          ...(skill ? [`Follows the skill ${skill}`] : []),
        ].join(" · ")}
      </p>
      {!inTeam && (
        <>
          <Switch bot={bot} />
          <StartIt {...{ bot, project }} />
          <TryIt
            {...{ project, job: bot.job, name: bot.name }}
            problem={
              hasReader ? undefined : "This project has no Chief of Staff."
            }
          />
        </>
      )}
    </>
  );
}

function Switch({ bot }: { bot: Owned }) {
  const { data } = useDucky();
  const { act } = useBotStart(bot);
  const paused = ownBotsOf(data).paused.includes(bot.id);
  return (
    <div className="own-switch">
      <button
        className="secondary"
        onClick={() => act({ type: "pause", bot: bot.id, paused: !paused })}
      >
        {paused ? <Play /> : <Pause />}
        {paused ? "Resume" : "Pause"}
      </button>
      <small>
        {paused
          ? "Paused. It starts nothing until you resume it."
          : "A pause stops new starts. It stops no agent that works."}
      </small>
    </div>
  );
}

const another = "another";

// Starts it now, on what the owner chooses.
function StartIt({ bot, project }: { bot: Owned; project: DuckyProject }) {
  const { data, shown } = useDucky();
  const { act, off } = useBotStart(bot);
  const [picked, setPicked] = useState("");
  const [typed, setTyped] = useState("");
  const { on } = bot.job;
  const listed =
    on === "task"
      ? shown.tasks
          .filter((t) => !t.linkedOnly)
          .map(({ completed, id, title }) => ({
            id: "task:" + id,
            title: completed ? `${title} (closed)` : title,
          }))
      : on === "pull"
        ? shown.prs.map(({ number }) => ({
            id: "pull:" + number,
            title: subjectText("pull:" + number, shown),
          }))
        : [];
  // The lists have only what is open.
  const canType = on === "pull" || (on === "task" && hasList(project));
  const number = Number(/^#?([1-9]\d{0,8})$/.exec(typed.trim())?.[1]);
  const byNumber = on === "pull" || isRepositoryList(project.tasks);
  const own = !number
    ? on === "task"
      ? taskReferences(typed)[0]
      : undefined
    : on === "pull"
      ? String(number)
      : tasksIn(project.tasks).idIn?.(project.repository, number);
  const subject =
    on === "project"
      ? "project"
      : picked !== another
        ? picked
        : own
          ? `${on}:${own}`
          : "";
  const taskId = subject.startsWith("task:") ? subject.slice(5) : undefined;
  const known = shown.tasks.find((t) => t.id === taskId);
  const read = useTask(project, known ? undefined : taskId, false, true);
  const task = known ?? read.data?.task;
  const missing = !subject
    ? "Choose what it works on."
    : taskId && !task
      ? read.isError
        ? "Ducky could not read this task."
        : "Reading the task…"
      : undefined;
  const problem = projectProblem(project, data);
  return (
    <section className="own-start" aria-label="Start it now">
      {on !== "project" && (
        <label>
          {placeNames[on]}
          <select value={picked} onChange={(e) => setPicked(e.target.value)}>
            <option value="">Choose…</option>
            {listed.map(({ id, title }) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
            {canType && <option value={another}>Another one…</option>}
          </select>
        </label>
      )}
      {picked === another && (
        <label>
          {byNumber
            ? on === "pull"
              ? "Its number"
              : "Its number or its link"
            : "Its link"}
          <input value={typed} onChange={(e) => setTyped(e.target.value)} />
        </label>
      )}
      {picked === another && task && <p>{task.title}</p>}
      {task?.completed && (
        <p className="waiting" role="status">
          This task is closed. The bot starts anyway, and does not open it
          again.
        </p>
      )}
      <ActButton
        className="primary"
        off={problem ?? off ?? missing}
        onClick={() => act({ type: "start", bot: bot.id, on: subject })}
      >
        <Play />
        Start
      </ActButton>
      <Reason projectId={project.id}>{problem ?? off ?? missing}</Reason>
      {data.plans?.paused && <small className="waiting">{pausedNote}</small>}
      <ClickNote on={[botKey(bot.id)]} />
    </section>
  );
}

// What it started, and when it did not. It grows, so it comes last.
export function OwnStarts({ bot }: { bot: Owned }) {
  const { data } = useDucky();
  const mine = ownBotsOf(data).waiting.filter((s) => s.botId === bot.id);
  const { data: history, error } = useOwnHistory(
    bot.id,
    mine.map((s) => s.id + s.state.kind).join(" "),
  );
  const { refusals = [], starts = [] } = history ?? {};
  return (
    <>
      <h3>
        Last starts <code>{starts.length}</code>
      </h3>
      {error && (
        <p role="alert" className="failed">
          {error.message}
        </p>
      )}
      {history && !starts.length && <p>It did not start yet.</p>}
      <ul className="own-starts" aria-label="Last starts">
        {starts.map((start) => (
          <StartRow key={start.id} bot={bot} start={start} />
        ))}
      </ul>
      {bot.job.when && history && (
        <>
          <h3>
            When it did not start <code>{refusals.length}</code>
          </h3>
          {!refusals.length && <p>The Chief of Staff refused nothing yet.</p>}
          <ul className="own-starts" aria-label="When it did not start">
            {refusals.map(({ at, why }) => (
              <li key={at + why}>
                <span>{why}</span>
                <small>{ago(at)}</small>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function StartRow({
  bot,
  start,
}: {
  bot: Bot;
  start: Omit<OwnStart, "request">;
}) {
  const { data, shown } = useDucky();
  const { detail, label, tone } = startStatus(start, !!data.plans?.paused);
  const answers = answersOf(start);
  const subject = subjectText(start.on, shown);
  const on = [startKey(start.id)];
  return (
    <li>
      <span className="own-head">
        <b>{subject}</b>
        <ClickState on={on}>
          <Status tone={tone}>{label}</Status>
        </ClickState>
      </span>
      <span>{start.why}</span>
      {detail && detail !== start.why && (
        <span className="muted">{detail}</span>
      )}
      <small>{ago(start.startedAt ?? start.createdAt)}</small>
      {answers && (
        <StartAnswer
          {...{ ...answers, id: start.id }}
          title={`${bot.name} · ${subject}`}
        />
      )}
      <ClickNote on={on} small />
    </li>
  );
}
