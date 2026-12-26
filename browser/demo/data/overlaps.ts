import { type Overlap, type Side } from "../../../shared/schema/overlaps.ts";
import { ago, notes } from "./basics.ts";
import { githubTasks } from "./tasks.ts";

const pull = (number: number, task: number): Side => ({
  item: "https://github.com/" + notes + "/pull/" + number,
  taskIds: [githubTasks[task].id],
});

const search = pull(17, 4);

const pair = (other: Side, result: Overlap["result"]): Overlap => ({
  projectId: "notes",
  sides: [search, other],
  at: ago(4),
  outdated: false,
  result,
});

// The search in a note overlaps two tasks, and could not be compared with a third one.
export const overlaps = [
  pair(
    { item: "demo-sync", taskIds: [githubTasks[0].id] },
    {
      kind: "compared",
      files: ["src/editor/NoteEditor.tsx", "src/editor/useOpenNote.ts"],
      skipped: ["package-lock.json"],
    },
  ),
  pair(pull(15, 1), {
    kind: "compared",
    files: [
      "src/editor/NoteEditor.tsx",
      "src/editor/toolbar/actions/keyboard/registerDefaultKeyboardShortcutsForTheEditorToolbar.ts",
    ],
    skipped: [],
  }),
  pair(pull(18, 5), {
    kind: "failed",
    reason: "Git did not answer in time.",
  }),
];
