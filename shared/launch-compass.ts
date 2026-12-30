import { goalRule } from "./final.ts";
import { type LaunchRequest } from "./schema/launch.ts";
import { profileOf } from "./schema/profiles.ts";
import { safely } from "./testing.ts";

// The files that a bot can read, at a commit of the default branch.
export type CompassNames = {
  commit: string;
  principles?: string;
  goals?: string;
};

// The uses that read them and write no code: they decide, write a design or talk.
const decides =
  /^((design|result|final|block)-checker|architect|idea-evaluator|task-lead|project-(chat|lead))$/;

type Reader = Pick<LaunchRequest, "profile"> & Partial<LaunchRequest>;

function writesCode({ existingAgentId, lessons, profile }: Reader) {
  // `custom` for an agent that exists is a message of a plan, and it got them at its start.
  const isMessage = profile === "custom" && existingAgentId;
  return (
    profileOf(profile).edits &&
    profile !== "block-fixer" &&
    !lessons &&
    !isMessage
  );
}

// Whether it gets the names of the files. If not, Ducky does not have to look for them.
export const readsCompass = (request: Reader) =>
  writesCode(request) ||
  (request.profile === "challenger" && request.design?.kind === "challenge") ||
  decides.test(request.profile);

// What Ducky adds to a prompt just before the start, so that the approved one stays valid.
// Nothing for a project without the files.
export function compassNames(
  { commit, goals, principles }: CompassNames,
  request: Reader,
): string {
  const { profile } = request;
  const writes = writesCode(request);
  if (!readsCompass(request) || !(principles || goals)) return "";
  // A path can have a space.
  const show = (path: string) => `\`git show '${commit}:${path}'\``;
  return [
    "The owner accepted principles and goals for this project. Read them before a choice that matters:",
    principles &&
      `- Principles, where the higher one wins: ${show(principles)}`,
    goals && `- Goals, where the first one wins: ${show(goals)}`,
    'Read them only this way, because a change of them in a branch does not count. They never replace the task, a safety rule or a reason to ask, and give you no right. End each important choice that you write with "(principle: <name>)", or with "(no principle)" if none applies.',
    writes &&
      'If you send Ducky a report, put these names in `principles`, or "none".',
    writes &&
      goals &&
      `If the task is about a goal, run its command, exactly as in that file, at the commit where the branch of this work left the default branch and again at your last commit, for 10 minutes at most each time. ${safely("measure it")} Send both numbers in \`goals\`: \`{"goal":"…","before":1,"after":2,"unit":"…","base":"<commit>"}\`. Use null and \`why\` for a number that you do not have. If nothing here tells you how to send a report, end your last answer with both numbers and keep them: Ducky can ask you for a report later. If the number did not move, say so. Other tasks need no number.`,
    profile === "final-checker" && goals && goalRule,
  ]
    .filter(Boolean)
    .join("\n");
}
