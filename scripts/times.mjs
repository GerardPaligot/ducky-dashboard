// A reporter that prints nothing. It writes the seconds of each test file to DUCKY_TIMES.
import { writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { root } from "./git.mjs";

export default async function* (events) {
  const times = {};
  for await (const { type, data } of events)
    // The tests in a file have events too.
    if (
      type === "test:complete" &&
      data.name &&
      resolve(data.name) === data.file
    )
      times[relative(root, data.file)] = data.details.duration_ms / 1000;
  writeFileSync(process.env.DUCKY_TIMES, JSON.stringify(times));
}
