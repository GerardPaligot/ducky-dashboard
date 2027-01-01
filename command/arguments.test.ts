import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { readArguments, type Option } from "./arguments.ts";

const options: Option[] = ["all", "json", "project", "stdin"];
const read = (args: string[], text?: true) =>
  readArguments(args, { options, text });

test("Options stand anywhere, with a space or an equals sign", () => {
  for (const args of [
    ["42", "--project", "App", "--json"],
    ["--json", "--project=App", "42"],
  ])
    assert.deepEqual(read(args), {
      values: ["42"],
      project: "App",
      json: true,
    });
  assert.deepEqual(read(["--project=a=b"]), { values: [], project: "a=b" });
  assert.deepEqual(read(["--json", "--", "--all"]), {
    ...{ values: ["--all"], json: true },
  });
});

test("After the type of an event, everything is text", () => {
  assert.deepEqual(read(["--project", "App", "ci", "--project=other"], true), {
    ...{ values: ["ci", "--project=other"], project: "App" },
  });
  assert.deepEqual(read(["ci", "--key"], true).values, ["ci", "--key"]);
  assert.throws(() => read(["ci", "--stdin"], true), {
    ...{ code: 2, message: "Put --stdin before ci." },
  });
  assert.deepEqual(read(["--", "ci", "--stdin"], true).values, [
    ...["ci", "--stdin"],
  ]);
  assert.deepEqual(read(["ci", "--"], true).values, ["ci", "--"]);
});

test("An unknown, repeated or empty option is refused", () => {
  for (const [args, says] of [
    [["--send"], /does not have/],
    [["--unknown"], /does not have/],
    [["-j"], /does not have/],
    [["--constructor"], /does not have/],
    [["--json", "--json"], /only once/],
    [["--project=a", "--project=b"], /only once/],
    [["--json=yes"], /takes no value/],
    [["--project"], /value after --project/],
    [["--project="], /value after --project/],
    [["--project", "--json"], /value after --project/],
  ] as const)
    assert.throws(
      () => read([...args]),
      (error: Error & { code?: number }) =>
        error.code === 2 && says.test(error.message),
      args.join(" "),
    );
});
