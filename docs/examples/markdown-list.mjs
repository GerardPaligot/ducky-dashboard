#!/usr/bin/env node
// Connects a list in a Markdown file to Ducky.
//
//   node markdown-list.mjs <file> list
//   node markdown-list.mjs <file> done <id>
//
// It reads each line such as `- [ ] a1 Fix the total`. The first word is the ID of the task,
// and it must stay the same. Copy this program out of the repository, read it, then change it
// as you like.
import {
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";

const form = /^(\s*[-*+] \[)([ xX])(\]\s+)(\S+)\s+(\S.*?)\s*$/;

function fail(text) {
  console.error(text);
  process.exit(1);
}

const [named, action, id] = process.argv.slice(2);
if (!named || (action !== "list" && !(action === "done" && id)))
  fail("Use: markdown-list.mjs <file> list, or <file> done <id>");

let file, text;
try {
  // The file itself and not a link to it, so that the link stays.
  file = realpathSync(named);
  text = readFileSync(file, "utf8");
} catch {
  fail("The file of the list cannot be read.");
}
const lines = text.split("\n");
const tasks = lines.flatMap((line, index) => {
  const [, before, box, after, id, title] = form.exec(line) ?? [];
  return id ? [{ index, before, box, after, id, title }] : [];
});

if (action === "list") {
  for (const { box, id, title } of tasks)
    console.log(
      JSON.stringify({ id, title, state: box === " " ? "open" : "done" }),
    );
} else {
  const found = tasks.filter((t) => t.id === id);
  if (!found.length) fail("The list does not have this task.");
  if (found.length > 1) fail("The list has this ID more than once.");
  const [{ after, before, box, index }] = found;
  if (box === " ") {
    const start = before + " " + after;
    lines[index] = before + "x" + after + lines[index].slice(start.length);
    // Another program never sees half of the file.
    const next = join(dirname(file), `.${basename(file)}.${process.pid}.tmp`);
    try {
      writeFileSync(next, lines.join("\n"), {
        flag: "wx",
        mode: statSync(file).mode,
      });
      renameSync(next, file);
    } catch {
      rmSync(next, { force: true });
      fail("The file of the list cannot be written.");
    }
  }
}
