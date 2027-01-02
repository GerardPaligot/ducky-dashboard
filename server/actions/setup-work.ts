// What opens something on the computer of Ducky.
import { doing, quoted, wrong } from "./doing.ts";
import { taskRef } from "./common.ts";
import { runOf, workLine } from "./marks.ts";

export const openWork = doing<{ id: string }>("/api/workflows/folder")({
  name: "folder",
  about:
    "Opens the folder of finished work that stays on the computer of Ducky.",
  input: { task: taskRef },
  needsCode: false,
  async make({ ducky, input, ...place }) {
    const { about, run } = await runOf(ducky, place, input.task);
    const path = run.local?.end?.path;
    if (!path)
      throw wrong(
        "Ducky keeps no folder of this work. It has one only when the work stays on the computer and is finished.",
      );
    return {
      request: { id: run.id },
      title: `Opens the folder of ${quoted(run.title)}.`,
      lines: [workLine(run), "Folder: " + path],
      ...{ ...about, done: "The folder is open on the computer of Ducky." },
    };
  },
});
