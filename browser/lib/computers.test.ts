import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { withServices } from "../../shared/services.ts";
import {
  accountsOf,
  agentProblem,
  folderQuery,
  formProblem,
  nameOf,
  placesOf,
  placeText,
  runsOnOf,
  toolsAt,
  whereName,
} from "./computers.ts";

const [ready, away, off] = [
  "computer-1a2b3c4d",
  "computer-5e6f7a8b",
  "computer-9c0d1e2f",
];

const place = { workspaceId: "main", root: "computer-1a2b3c4d:/work/plants" };

const data = {
  ...{ agents: [], prs: [], tasks: [] },
  errors: { paseo: "Sample reason." },
  computers: [
    { id: ready, name: "Shed", state: "ready", tools: ["paseo"] },
    { id: away, name: "Attic", state: "away", tools: ["paseo"] },
  ],
  checkouts: [
    {
      ...place,
      home: "/work/plants",
      computer: ready,
      name: "Shed",
      runs: true,
    },
    {
      ...place,
      home: "/work/plants",
      computer: off,
      name: "Cellar",
      runs: false,
    },
  ],
  sources: [
    {
      ...{ id: "/work/plants", name: "Plants", orchestrators: ["paseo"] },
      ...{ workspaceCount: 0, workspaces: [] },
    },
  ],
} as unknown as Snapshot;

test("An agent says where it is, and that its computer is slow", () => {
  const readAt = new Date(Date.now() - 3 * 60_000).toISOString();
  const slowly = (slow: { readAt?: string }) => ({
    ...data,
    computers: data.computers!.map((c) => ({ ...c, slow })),
  });
  assert.deepEqual(
    [
      placeText(data, undefined),
      placeText(data, ready),
      placeText(slowly({ readAt }), ready),
      placeText(slowly({}), ready),
    ],
    [
      ...[undefined, "On Shed"],
      ...["On Shed · slow, list from 3m ago", "On Shed · slow"],
    ],
  );
});

test("A computer has its name, also when it is off, and this Mac has none", () => {
  assert.deepEqual(
    [ready, off, undefined].map((id) => nameOf(data, id)),
    ["Shed", "Cellar", undefined],
  );
  assert.equal(whereName(data, undefined), "this Mac");
});

test("A project is on this Mac first, unless its folder is only elsewhere", () => {
  assert.deepEqual(placesOf(data, "/work/plants"), [undefined, ready, off]);
  assert.deepEqual(placesOf(data, ready + ":/work/trees"), []);
  assert.equal(runsOnOf(data, "/work/plants"), ready);
  assert.equal(runsOnOf(data, "/work/trees"), undefined);
});

test("The tools of a start are those of its computer, never those of this Mac", () => {
  const project = withServices({
    ...{ id: "plants", sourceId: "/work/plants", name: "plants" },
    ...{ workspaceId: "main", workspaceName: "Main" },
    ...{ tasks: { tracker: "github" }, repository: "example/plants" },
  });
  assert.deepEqual(toolsAt(data, project, ready), ["paseo"]);
  assert.deepEqual(toolsAt(data, project, undefined), ["orca"]);
  assert.deepEqual(toolsAt(data, project, away), []);
  assert.deepEqual(toolsAt(data, project, off), []);
});

test("A form opens while the usual computer is silent, if another one can do the work", () => {
  const project = withServices({
    ...{ id: "plants", sourceId: "/work/plants", name: "plants" },
    ...{ workspaceId: "main", workspaceName: "Main" },
    ...{ tasks: { tracker: "github" }, repository: "example/plants" },
  });
  const outage = { reason: "Shed does not answer.", blocked: true };
  const without = (state: string, more = {}) =>
    ({
      ...data,
      projects: [{ ...project, outage }],
      computers: [{ id: ready, name: "Shed", state, tools: ["paseo"] }],
      ...more,
    }) as unknown as Snapshot;
  assert.equal(formProblem(project, without("away")), undefined);
  // This Mac has no tool that answers, or its folder is not there.
  const errors = { paseo: "Sample.", orca: "Sample." };
  assert.equal(
    formProblem(project, without("away", { errors })),
    outage.reason,
  );
  // The computer answers, and something else is wrong.
  assert.equal(formProblem(project, without("ready")), outage.reason);
});

test("A tool that is silent on this Mac says nothing about an agent elsewhere", () => {
  const problem = (id: string) =>
    agentProblem({ id, orchestrator: "paseo" }, data);
  assert.equal(problem("sample"), "Paseo does not answer now.");
  assert.equal(problem(ready + "_sample"), undefined);
  assert.equal(problem(away + "_sample"), "Attic does not answer now.");
  assert.equal(problem(off + "_sample"), "Its computer does not answer now.");
});

test("An address names the computer only when it is not this Mac", () => {
  assert.equal(folderQuery({}), "");
  assert.equal(folderQuery({ path: "/work/a b" }), "?path=%2Fwork%2Fa+b");
  assert.equal(
    folderQuery({ path: "~", computer: ready }),
    "?path=%7E&computer=" + ready,
  );
});

test("a bot has an account of another computer only when its tool is not here", () => {
  const team = "my-team";
  const at = (notHere: Snapshot["notHere"], sourceId: string, tool = "paseo") =>
    accountsOf({ ...data, notHere }, sourceId, tool as "paseo" | "orca");
  assert.equal(at([], "/work/plants"), undefined);
  assert.equal(at(undefined, "/work/plants"), undefined);
  assert.equal(at(["orca"], "/work/plants"), undefined);
  assert.equal(at(["paseo"], "/work/plants"), ready);
  // A project that runs on this Mac has no other computer.
  assert.equal(at(["paseo"], "/work/other"), undefined);
  assert.equal(at(["paseo"], team), ready);
  assert.equal(at(["orca"], team, "orca"), undefined);
});
