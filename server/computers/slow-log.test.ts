import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { partOf, slowLine, type SlowQuestion } from "./slow-log.ts";

const late: SlowQuestion = {
  ...{ part: "agent tool", ms: 2500, connected: true, pulse: 100 },
  ...{ behind: 0, load: 20.31 },
};

test("The log says which part was slow, and nothing personal", () => {
  const rest = "Ducky 0.0 s behind · load 20.3";
  const cases: [Partial<SlowQuestion>, string][] = [
    [
      {},
      `agent tool · no answer after 2.5 s · SSH connected, answers in 0.1 s`,
    ],
    [
      { part: "Git", ms: 3000 },
      `Git · no answer after 3.0 s · SSH connected, answers in 0.1 s`,
    ],
    [
      { pulse: 1000 },
      `agent tool · no answer after 2.5 s · SSH connected, answers in 1.0 s`,
    ],
    [
      { pulse: 1200 },
      `the connection · no answer after 2.5 s · SSH connected, answers in 1.2 s`,
    ],
    [
      { pulse: undefined },
      `the connection · no answer after 2.5 s · SSH connected, answers in more than 5 s`,
    ],
    [
      { part: "files", connected: false, pulse: undefined },
      `files · no answer after 2.5 s · SSH not connected`,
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
  assert.equal(run("du"), "another command");
  assert.equal(partOf("hello", {}), "the connection");
  assert.equal(partOf("listen", {}), "the connection");
  assert.equal(partOf("info", { paths: ["/a"] }), "files");
});
