import { type CompassView } from "../../../shared/schema/compass.ts";
import { commitId, days } from "./basics.ts";
import { project } from "./roadmaps.ts";

// The principles and the goals of the plants, with one test.

const { id: projectId, repository } = project;
const url = (path: string) =>
  `https://github.com/${repository}/blob/HEAD/${path}`;

const old = {
  name: "Ask less of the reader",
  fields: {
    when: "A screen could ask the reader to set something",
    choose: "A good value that nobody has to set",
    over: "A setting for each case",
    cost: "Some readers cannot change how it works",
  },
};

const offline = {
  name: "Work without a network",
  fields: {
    when: "A feature could need the network",
    choose: "The one that works in the garden, with what the phone has",
    over: "The newest data",
    cost: "What the reader sees can be a day old",
  },
};

const start = {
  name: "Start quickly",
  fields: {
    for: "Somebody with wet hands opens the app and sees what to water",
    measure: "Time from the tap to the list of plants",
    command: "npm run measure:start",
    today: "1.9 seconds",
    target: "1 second",
    guard: "The photos in the list stay sharp",
  },
};

export const views: Record<string, CompassView> = {
  [projectId]: {
    projectId,
    files: {
      principles: {
        ...{ path: "docs/principles.md", state: "ready" },
        ...{ lines: [offline, old], url: url("docs/principles.md") },
      },
      goals: {
        ...{ path: "docs/goals.md", state: "ready" },
        ...{ lines: [start], url: url("docs/goals.md") },
      },
    },
    counts: {
      principles: [
        { name: offline.name, named: 7, otherwise: 1 },
        { name: old.name, named: 4, otherwise: 2 },
      ],
      none: 3,
    },
    ...{ kept: 6, testable: false },
    decisions: {},
    test: {
      id: crypto.randomUUID(),
      createdAt: days(6),
      state: { kind: "done", at: days(6), launch: crypto.randomUUID() },
      from: "file",
      old: false,
      ...{ like: 4, different: 1, none: 1 },
      cases: [
        {
          id: crypto.randomUUID(),
          situation:
            "The reminder to water has a fixed hour. Some readers work at night and water in the evening.",
          owner: "Let the reader choose the hour",
          bot: "Keep one good hour for everybody",
          principle: old.name,
        },
      ],
    },
  },
};

const choices = {
  units: "check:" + crypto.randomUUID() + ":merged",
  hour: "design:" + crypto.randomUUID(),
  photo: "block:" + crypto.randomUUID(),
};

// What the agent of the demo proposes.
export function proposed(
  id: string,
): Pick<CompassView, "decisions" | "proposal"> {
  const line = () => ({ id: crypto.randomUUID(), sources: [], single: false });
  const pull = (number: number) => ({
    ...{ pull: number, url: `https://github.com/${repository}/pull/${number}` },
  });
  return {
    decisions: {
      [choices.units]: {
        asked:
          "Is one unit for each country enough?\n\nRecommended: add a setting.",
        ...{ said: "No setting. Use the unit of the phone.", at: days(20) },
      },
      [choices.hour]: {
        asked: "What has to change in this design?",
        said: "Let the reader choose the hour. A garden has no fixed hour.",
        at: days(9),
      },
      [choices.photo]: {
        asked: "Can the app delete old photos to save space?",
        said: "Never delete one without a question, also when space is low.",
        at: days(4),
      },
    },
    proposal: {
      ...{ id, projectId, createdAt: days(0) },
      base: {
        commit: commitId("c0"),
        principles: "a".repeat(64),
        goals: "b".repeat(64),
        starts: { principles: 100, goals: 100 },
      },
      principles: [
        { ...line(), ...offline, change: "kept", place: 0 },
        {
          ...line(),
          ...{ name: old.name, change: "changed", place: 1 },
          before: old.fields,
          fields: {
            ...old.fields,
            choose:
              "A good value that nobody has to set, unless it depends on the day of the reader",
          },
          sources: [
            { choice: choices.units, ...pull(86) },
            { choice: choices.hour, ...pull(87) },
          ],
        },
        {
          ...line(),
          ...{ name: "Never lose what the reader made", change: "new" },
          fields: {
            when: "Something could delete or replace what the reader made",
            choose: "Ask first, and keep a copy",
            over: "Less space and fewer steps",
            cost: "The app uses more space",
          },
          ...{ sources: [{ choice: choices.photo, ...pull(88) }] },
          single: true,
        },
      ],
      goals: [
        { ...line(), ...start, change: "kept", place: 0 },
        {
          ...line(),
          ...{ name: "Keep the app small", change: "new" },
          fields: {
            for: "Somebody with an old phone can install the app",
            measure: "Size of the package",
            command: "npm run measure:size",
            today: "48 MB",
            guard: "The photos in the list stay sharp",
          },
          printed: "> measure:size\n48 MB",
        },
      ],
      questions: [
        {
          id: crypto.randomUUID(),
          situation:
            "Two plants need water on the same day, and only one reminder can be on the first screen.",
          options: [
            "The plant that is late the longest",
            "The plant that the reader opened last",
          ],
        },
      ],
      state: { kind: "proposed", at: days(0) },
    },
  };
}

// What another test finds, once the principle has the evening.
export const laterResult = { like: 5, different: 0, none: 1, cases: [] };
