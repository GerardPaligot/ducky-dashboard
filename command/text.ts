// What the terminal prints.
import { adviceText } from "../shared/asking.ts";
import {
  type Base,
  type Need,
  type NeedsAnswer,
  type Project,
  type TaskAnswer,
  type Work,
  type WorkAnswer,
} from "./answers.ts";

// One line without what a terminal obeys: control characters, and those that turn the
// direction of the text.
export const clean = (value: string) =>
  value
    .replace(/[\t\n\r\u2028\u2029]+/g, " ")
    .replace(/[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, "")
    .trim();

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

// Such as "2 hours".
function duration(seconds: number) {
  if (seconds < 3600) return count(Math.floor(seconds / 60), "minute");
  if (seconds < 86_400) return count(Math.floor(seconds / 3600), "hour");
  return count(Math.floor(seconds / 86_400), "day");
}

function lasting(since: string | undefined, now = Date.now()) {
  const seconds = (now - Date.parse(since ?? "")) / 1000;
  return seconds >= 60 ? `, for ${duration(seconds)}` : "";
}

// How old an answer is, and what it lacks.
function about({ age, behind, missing }: Base) {
  const read = age < 60 ? "Read just now." : `Read ${duration(age)} ago.`;
  return [
    read + (behind ? " Something changed since." : ""),
    // The page of a project can miss the same thing as the overview.
    ...new Set(
      missing.map(({ name, reason }) => `Missing: ${name}. ${reason}`),
    ),
  ];
}

const paragraphs = (...parts: string[][]) =>
  parts
    .filter((lines) => lines.length)
    .map((lines) => lines.join("\n"))
    .join("\n\n");

// The ID names what has no task number in another command.
const needLine = ({
  id,
  projects,
  reason,
  since,
  taskId,
  title,
  ...asks
}: Need) => {
  const { detail, recommend } = asks;
  const where = projects.map((p) => p.name).join(", ");
  return `  ${title}: ${reason}${lasting(since)}${where && ` (${where})`}${!taskId && id ? `, ID ${id}` : ""}${recommend ? `${detail ? `\n    ${detail}` : ""}\n    ${adviceText(recommend)}` : ""}`;
};

// The number is the one of the page, which does not count what is in no project.
const needParts = ({ complete, count, items, outside }: NeedsAnswer) => [
  items.length
    ? [`Needs you: ${count}`, ...items.map(needLine)]
    : [
        (outside.length ? "No project needs you" : "Nothing needs you") +
          (complete
            ? "."
            : " in what Ducky could read, which is not everything."),
      ],
  outside.length ? ["Needs you, in no project", ...outside.map(needLine)] : [],
];

export const needsText = (answer: NeedsAnswer) =>
  paragraphs(...needParts(answer), about(answer));

const taskLine = ({ name, state, title }: Work) =>
  `  ${name} ${title}: ${state.label}${lasting(state.since)}`;

const unlisted =
  "  Ducky never read the whole list of this project. Open its page once.";

export const tasksText = (answer: WorkAnswer) =>
  paragraphs(
    ...answer.projects.map(({ listed, name, tasks }) => [
      name,
      ...(tasks.length ? tasks.map(taskLine) : ["  No open task."]),
      ...(listed ? [] : [unlisted]),
    ]),
    answer.outside.length
      ? ["In no project", ...answer.outside.map(taskLine)]
      : [],
    about(answer),
  );

// A design has no part of the path yet.
export const isWorking = ({ path, state }: Work) =>
  state.tone === "running" || !!path?.some((p) => p.state === "now");

// A plan that did not start needs the owner, so it is said there.
export const isPlanned = ({ state }: Work) =>
  state.kind === "plan" && state.tone === "idle";

const running = (task: Work) =>
  taskLine(task) + (task.next ? `. Next: ${task.next.name}` : "");

export function statusText(needs: NeedsAnswer, work: WorkAnswer) {
  const outside = work.outside.filter(isWorking);
  const planned = (name: string, tasks: Work[]) => {
    const next = tasks.filter((task) => !isWorking(task) && isPlanned(task));
    return next.length ? [`Next in ${name}`, ...next.map(taskLine)] : [];
  };
  const said = new Set(about(needs));
  return paragraphs(
    ...needParts(needs),
    ...work.projects.flatMap(({ name, tasks }) => {
      const now = tasks.filter(isWorking);
      return [
        now.length
          ? [`Now in ${name}`, ...now.map(running)]
          : [`Nothing runs in ${name}.`],
        planned(name, tasks),
      ];
    }),
    outside.length ? ["Now in no project", ...outside.map(running)] : [],
    planned("no project", work.outside),
    [...said, ...about(work).filter((line) => !said.has(line))],
  );
}

export function taskText(task: TaskAnswer) {
  const { agents, needs, next, project, report, state, steps } = task;
  return paragraphs(
    [
      `${task.name} ${task.title}`,
      ...(project ? [`Project: ${project.name}`] : []),
      `State: ${state.label}${lasting(state.since)}`,
      ...(state.detail ? [state.detail] : []),
      ...needs.flatMap(({ reason, recommend }) => [
        `Needs you: ${reason}`,
        ...(recommend ? [adviceText(recommend)] : []),
      ]),
      ...(next ? [`Next: ${next.name}`] : []),
    ],
    steps.length
      ? [
          "Steps",
          ...steps.map(
            ({ bot, name, state }) =>
              `  ${name}: ${state}${bot ? ` (${bot})` : ""}`,
          ),
        ]
      : [],
    agents.length
      ? ["Agents", ...agents.map((a) => `  ${a.title}: ${a.state} (${a.tool})`)]
      : [],
    report
      ? [
          `Last report: ${report.use}${report.bot ? ` (${report.bot})` : ""}`,
          ...report.content.checked.map((c) => `  ${c.what}: ${c.result}`),
          ...report.content.notChecked.map(
            (c) => `  Not checked: ${c.what}. ${c.why}`,
          ),
        ]
      : [],
    about(task),
  );
}

// With the ID of those that have the same name, which --project accepts too.
export const projectList = (projects: Project[]) =>
  projects
    .map(({ id, name }) =>
      projects.some((p) => p.name === name && p.id !== id)
        ? `  ${name}, with the ID ${id}`
        : `  ${name}`,
    )
    .join("\n");
