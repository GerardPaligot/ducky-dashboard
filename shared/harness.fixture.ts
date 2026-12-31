import { setHarnesses } from "./harness.ts";
import { type Harness } from "./schema/harness.ts";
import { teamId } from "./schema/team.ts";

// An invented plugin, with a skill for each use.
export const workbench: Harness = {
  kind: "custom",
  plugins: { claude: "workbench", codex: "workbench" },
  uses: {
    build: { skill: "build" },
    design: { skill: "plan" },
    challenge: { skill: "question" },
    performance: {
      skill: "build",
      note: "Follow the part of workbench:build for slow code, with these rules.",
    },
  },
};

// Every project starts with it, for the tests of the prompts.
export const useWorkbench = () =>
  setHarnesses(() => ({ harnesses: [{ place: teamId, harness: workbench }] }));
