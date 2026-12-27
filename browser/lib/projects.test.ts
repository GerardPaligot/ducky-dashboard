import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  type LinkedProject,
  type SourceProject,
  type UnavailableProject,
} from "../../shared/schema/projects.ts";
import { hueOf, letterOf, projectCards } from "./projects.ts";

const source = (
  name: string,
  more: Partial<SourceProject> = {},
): SourceProject => ({
  id: "/work/" + name,
  name,
  repository: "example/" + name,
  orchestrators: ["paseo"],
  workspaceCount: 0,
  workspaces: [],
  canStart: false,
  ...more,
});

const project = (
  id: string,
  { id: sourceId, repository }: SourceProject,
  more: Partial<LinkedProject> = {},
): LinkedProject => ({
  ...{ id, name: id, sourceId, repository: repository! },
  ...{ workspaceId: "w-" + id, workspaceName: "Main" },
  tasks: { tracker: "github" },
  ...more,
});

const gone = (
  id: string,
  { id: sourceId, repository }: SourceProject,
  more: Partial<UnavailableProject> = {},
): UnavailableProject => ({
  ...{ id, name: id, sourceId, repository: repository! },
  reason: "workspace",
  detail: "The workspace is gone. Choose another one.",
  ...more,
});

test("an icon has the first letter or digit of the name", () => {
  for (const [name, letter] of [
    ["browser", "B"],
    ["  .dotfiles", "D"],
    ["#42 answers", "4"],
    ["🚀 Rocket", "R"],
    ["👩‍🚀 crew", "C"],
    ["(écran)", "É"],
    ["e\u0301cran", "É"],
    ["東京", "東"],
    ["🚀", "#"],
  ])
    assert.equal(letterOf(name), letter, name);
});

test("the color of an icon depends only on the ID", () => {
  // Written down, because it must stay the same in the next versions.
  assert.equal(hueOf("browser"), 40);
  assert.equal(hueOf("notes"), 206);
  const ids = Array.from({ length: 60 }, (_, i) => "project-" + i);
  const hues = ids.map(hueOf);
  assert(hues.every((h) => Number.isInteger(h) && h >= 0 && h < 360));
  assert(new Set(hues).size > 30);
});

test("a folder has a card for each project, and one without any", () => {
  const app = source("app");
  const empty = source("empty");
  const last = source("last");
  const cards = projectCards({
    sources: [empty, app, last],
    projects: [
      project("z", last),
      project("b", app, {
        tasks: { tracker: "asana", kind: "project", id: "1" },
      }),
      project("a", app),
    ],
  });
  assert.deepEqual(
    cards.map((c) => [c.name, c.hasPage, c.tracker, c.problem]),
    [
      ["b", true, "asana", undefined],
      ["a", true, "github", undefined],
      ["z", true, "github", undefined],
      ["empty", false, undefined, undefined],
    ],
  );
  assert.deepEqual(projectCards({}), []);
});

test("cards with the same name also show their repository", () => {
  const [one, two, three] = ["one", "two", "three"].map((n) => source(n));
  const cards = projectCards({
    sources: [one, two, three],
    projects: [
      project("p1", one, { name: "Notes" }),
      project("p2", two, { name: "notes" }),
      project("p3", three, { name: "Other" }),
    ],
  });
  assert.deepEqual(
    cards.map((c) => c.repository),
    ["example/one", "example/two", undefined],
  );
});

test("the repository of a project is the linked one", () => {
  // Git now names another one, or none.
  const [one, two, three] = ["one", "two", "three"].map((n) => source(n));
  const cards = projectCards({
    sources: [
      { ...one, repository: "example/moved" },
      { ...two, repository: "example/moved" },
      { ...three, repository: undefined },
    ],
    projects: [project("p1", one, { name: "Notes" })],
    unavailable: [
      gone("p2", two, { name: "Notes" }),
      gone("p3", three, { name: "Notes" }),
    ],
  });
  assert.deepEqual(
    cards.map((c) => c.repository),
    ["example/one", "example/two", "example/three"],
  );
});

test("a card says its problem, and its menu how to solve it", () => {
  const outage = { reason: "Paseo did not answer.", blocked: true };
  const doubt = {
    ...outage,
    ...{ since: new Date(0).toISOString(), reason: "Git says a long thing." },
  };
  const app = source("app");
  const lost = source("lost", { orchestrators: [] });
  const bare = source("bare", { orchestrators: [] });
  const silent = source("silent", { orchestrators: [], outage });
  const cards = projectCards({
    sources: [app, lost, bare, silent],
    projects: [
      project("quiet", app, { outage }),
      project("odd", app, { outage: doubt }),
      project("unsure", lost, { outage: doubt }),
    ],
    unavailable: [gone("old", app), gone("left", lost)],
  });
  const missing =
    "No agent tool has this folder any more. Nothing can start in this project.";
  assert.deepEqual(
    cards.map((c) => [c.name, c.problem, c.repair, c.detail]),
    [
      ["quiet", "No answer for now", undefined, undefined],
      ["odd", "Checking it again", undefined, undefined],
      // Its page tells why.
      ["old", "Not available", "Choose tasks", undefined],
      // The answer can still be wrong, so nothing says that it is certain.
      ["unsure", "Checking it again", "Add it again", undefined],
      ["left", "No agent tool has it", "Add it again", missing],
      ["bare", "No agent tool has it", "Add it again", missing],
      [
        ...["silent", "No answer for now", "Choose tasks"],
        "Paseo did not answer. Trying again.",
      ],
    ],
  );
});
