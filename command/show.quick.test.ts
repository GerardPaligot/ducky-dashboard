import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { type z } from "zod";
import { run, type Tools } from "./commands.ts";
import { addresses } from "./dashboard/addresses.ts";
import { type Service } from "./service.ts";

// What Ducky answers to the searches. Every other address says only that it was asked.
const answers: Record<string, unknown> = {
  "/api/here": { projects: [{ id: "p1", name: "App", here: true }] },
  "/api/work": {
    ...{ readAt: "", age: 0, complete: true, missing: [], unplaced: [] },
    projects: [{ tasks: [{ id: "owner/app#1" }] }],
  },
  "/api/snapshot": {
    bots: [
      { id: "b1", name: "Reviewer" },
      { id: "b2", name: "Writer" },
      { id: "b3", name: "Writer" },
    ],
    completions: [
      { id: "old", taskId: "owner/app#1" },
      { id: "new", taskId: "owner/app#1" },
    ],
  },
  // The newest comes first, as in the history of a task.
  "/api/history": { runs: [{ id: "newest" }, { id: "oldest" }] },
  "/api/answer": { text: "One.\u001b[2J\nTwo.", whole: false, working: true },
  "/api/changes": { patch: "+ One\n- Two", cut: true },
};

const pathOf = (address: string) => address.split("?")[0];

async function show(...args: string[]) {
  const asked: string[] = [];
  const find = async (address: string, _: z.ZodType) => {
    asked.push(decodeURIComponent(address));
    const value = answers[pathOf(address)] ?? { asked: "yes" };
    return { value, raw: JSON.stringify(value) };
  };
  const service = {
    ...{ read: find, readWhole: find },
    readOwn: async (address: string, schema: z.ZodType) =>
      (await find(address, schema)).value,
    async picture(address: string) {
      asked.push(address);
      return { bytes: Buffer.from("image"), type: "image/png" };
    },
  } as unknown as Service;
  const tools = {
    ...{ service: () => service, folder: "/app", git: async () => undefined },
    signs: async () => ({ agents: [], unclear: false }),
  } as unknown as Tools;
  const text = String(await run(["show", ...args], tools));
  return { asked: asked.at(-1)!, text, all: asked };
}

// What the owner writes, and the last thing that it asks.
const rows: [args: string[], asks: string][] = [
  [["costs"], "/api/costs/project?project=p1"],
  [["costs", "#1"], "/api/costs/task?project=p1&task=owner/app#1"],
  [["history", "1"], "/api/history?of=owner/app#1"],
  [["results"], "/api/results?project=p1"],
  [["suspects", "#7"], "/api/results/suspects?project=p1&pull=7"],
  // The last one of the task, or the one with this ID.
  [["result", "1"], "/api/completions?id=new"],
  [["result", "gone"], "/api/completions?id=gone"],
  [["events"], "/api/events?project=p1"],
  [["refusals"], "/api/refusals?project=p1"],
  [["corrections"], "/api/lessons/corrections?project=p1"],
  [["own", "reviewer"], "/api/own-bots?bot=b1"],
  [["own", "b2"], "/api/own-bots?bot=b2"],
  [["trial", "t1"], "/api/own-bots/try?id=t1"],
  [["skills"], "/api/own-bots/skills?project=p1"],
  [["findings", "1"], "/api/workflows/newest/findings"],
  [["merged"], "/api/projects/p1/merged"],
  [["image", "i1"], "/api/screenshots/i1"],
  [["lists", "asana"], "/api/task-lists?tracker=asana"],
  [["lists", "asana", "Web"], "/api/task-lists?tracker=asana&q=Web"],
  [["answer", "a1"], "/api/answer?id=a1"],
  [["changes", "a1"], "/api/changes?id=a1"],
  [["changes", "a1", "b.ts"], "/api/changes?id=a1&file=b.ts"],
];

test("Each thing to show asks its address, for what the owner named", async () => {
  for (const [args, asks] of rows)
    assert.equal((await show(...args)).asked, asks, args.join(" "));
  await assert.rejects(show("own", "Writer"), /give the ID: b2, b3\./);
  await assert.rejects(show("own", "Nobody"), /no bot with this name/);
});

test("What the page reads is in the thing to show that its address names", async () => {
  const reads = Object.entries(addresses).flatMap(([call, address]) =>
    "command" in address && address.command.startsWith("show ")
      ? [{ call, name: address.command.slice(5), path: address.path }]
      : [],
  );
  for (const { call, name, path } of reads) {
    const mine = rows.filter(([[first]]) => first === name);
    const asked = (
      await Promise.all(
        (name === "worktrees" ? [[name]] : mine.map(([args]) => args)).map(
          async (args) => (await show(...args)).all,
        ),
      )
    ).flat();
    const form = new RegExp(`^${path.replace(/:\w+/g, "[^/]+")}$`);
    assert.ok(
      asked.some((one) => form.test(pathOf(one))),
      `${call} is not in show ${name}`,
    );
  }
});

test("An answer, a change and an image are shown as the owner reads them", async () => {
  assert.equal(
    (await show("answer", "a1")).text,
    "One.[2J\nTwo.\nIts tool left a part out.\nIt still works.",
  );
  assert.equal(
    (await show("changes", "a1", "b.ts")).text,
    "+ One\n- Two\nDucky left the rest out.",
  );
  assert.equal((await show("image", "i1")).text, "image/png, 5 bytes, ID i1");
  assert.deepEqual(JSON.parse((await show("image", "i1", "--json")).text), {
    ...{ id: "i1", type: "image/png" },
    data: Buffer.from("image").toString("base64"),
  });
});
