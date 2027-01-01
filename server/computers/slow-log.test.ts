import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Events } from "./link.ts";
import { openComputers } from "./index.ts";
import { linux, pretend } from "./pretend.fixture.ts";
import { openSettings } from "../storage/settings.ts";
import {
  partOf,
  type Pulse,
  reportSlow,
  slowLine,
  type SlowQuestion,
} from "./slow-log.ts";

const late: SlowQuestion = {
  ...{ part: "agent tool", ms: 2500, pulse: { ms: 100, busy: 0 } },
  ...{ behind: 0, load: 20.31 },
};

test("The log says which part was slow, and nothing personal", () => {
  const rest = "Ducky 0.0 s behind · load 20.3";
  const cases: [Partial<SlowQuestion>, string][] = [
    [{}, `agent tool · no answer after 2.5 s · connected, answers in 0.1 s`],
    [
      { part: "Git", ms: 3000 },
      `Git · no answer after 3.0 s · connected, answers in 0.1 s`,
    ],
    [
      { pulse: { ms: 5003, busy: 0, isOver: true } },
      `agent tool · no answer after 2.5 s · connected, answers in more than 5 s`,
    ],
    [
      { part: "files", pulse: undefined },
      `files · no answer after 2.5 s · not connected`,
    ],
  ];
  for (const [change, text] of cases)
    assert.equal(
      slowLine(1, { ...late, ...change }),
      `Another computer (1) · slow · ${text} · ${rest}`,
    );
  assert.match(slowLine(1, { ...late, behind: 1240 }), /Ducky 1\.2 s behind/);
  assert.equal(
    slowLine(2, { part: "agent tool", ms: 8400, answered: true }),
    "Another computer (2) · slow · agent tool · answered after 8.4 s",
  );
});

test("Each question to another computer is about one part", () => {
  const run = (program: string) => partOf("run", { argv: [program, "/a"] });
  assert.equal(run("git"), "Git");
  assert.equal(run("paseo"), "agent tool");
  assert.equal(run("/opt/orca/bin/orca"), "agent tool");
  assert.equal(run("du"), "another command");
  assert.equal(partOf("hello", {}), "the connection");
  assert.equal(partOf("listen", {}), "the connection");
  assert.equal(partOf("info", { paths: ["/a"] }), "files");
});

test("Both lines of a question name the same part, which can be the connection", async () => {
  const cases: [Pulse | undefined, string][] = [
    [{ ms: 1000, busy: 0 }, "Git"],
    [{ ms: 1001, busy: 0 }, "the connection"],
    [undefined, "Git"],
    // Ducky was busy until the limit of the small question.
    [{ ms: 10, busy: 5000, isOver: true }, "Git"],
  ];
  for (const [pulse, part] of cases) {
    const said: SlowQuestion[] = [];
    const question = { part: "Git", start: Date.now(), limit: 3000 } as const;
    const answered = reportSlow(
      (question) => said.push(question),
      question,
      async () => pulse,
    );
    answered();
    await new Promise(setImmediate);
    assert.deepEqual(
      said.map((s) => [s.part, s.answered]),
      [
        [part, undefined],
        [part, true],
      ],
    );
    assert.equal(said[0].behind, pulse?.busy ?? 0);
  }
});

test("A slow question of a connection reaches the log", (t) => {
  const there = pretend();
  const lines: string[] = [];
  let given!: Events;
  const computers = openComputers(
    openSettings(),
    (_, events) => there.open((given = events)),
    undefined,
    (line) => lines.push(line),
  );
  t.after(() => computers.close());
  computers.change(() => [{ ...linux, id: "computer-5e6f7a8b", on: false }]);
  computers.change((known) => [...known, linux]);
  given.slow!({ part: "Git", ms: 3000, answered: true });
  assert.deepEqual(lines, [
    "Another computer (2) · slow · Git · answered after 3.0 s",
  ]);
});
