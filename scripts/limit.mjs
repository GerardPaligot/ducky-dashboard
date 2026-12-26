// A reporter that prints nothing. It is in the process that runs the test files, so it
// knows which one does not end. `--test-timeout` waits for a file that ignores SIGTERM or
// that loops.
import { resolve } from "node:path";
import { limit, processes, stopTree, tooLong } from "./processes.mjs";

const stop = (name) => {
  console.error(tooLong(name));
  const file = processes().find(
    ({ parent, command }) =>
      parent === process.pid && command.endsWith(" " + name),
  );
  if (file) return stopTree(file.pid);
  // The file ended, but something that it started keeps its output open.
  console.error("A process that it started still runs, so every test stops.");
  stopTree(process.pid);
};

export default async function* (events) {
  const timers = new Map();
  for await (const { type, data } of events) {
    // The tests in a file have events too.
    if (!data.name || resolve(data.name) !== data.file) continue;
    if (type === "test:dequeue")
      timers.set(data.file, setTimeout(stop, limit * 1000, data.name));
    if (type === "test:complete") clearTimeout(timers.get(data.file));
  }
}
