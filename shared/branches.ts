import { codeOf, codeServices } from "../services/index.ts";
import { sendCall } from "./call.ts";
import { leadBlanks } from "./chat.ts";
import { launchBranch } from "./launch.ts";
import { hasSecret, leakIn, type HiddenTitle } from "./lessons.ts";
import { longLived } from "./links.ts";
import { hereIn, type ComputerId } from "./places.ts";
import { type SentName } from "./schema/branches.ts";
import { type PR } from "./schema/pulls.ts";

// The name of a branch on the code service, when the project has a rule for it. The branch on
// this Mac keeps the name that Ducky gave it.

export const branchPath = "/api/branch";

// These stand for what Ducky knows only when it starts or asks an agent.
export const nameBlanks = {
  address: leadBlanks.address,
  key: "<key of the branch>",
  remote: "<branch on the code service>",
};

export const fillName = (
  prompt: string,
  { address, key }: { address: string; key: string },
) =>
  prompt
    .replaceAll(nameBlanks.address, () => address)
    .replaceAll(nameBlanks.key, () => key);

// No work has one of these names, beside the default branch and `longLived`.
const neverNamed = [
  ...["trunk", "dev", "development", "staging", "production", "release"],
  "head",
  ...codeServices().flatMap((s) => s.published ?? []),
];

// The prompts put a name in a command, so it has no other sign.
const plainName = /^[A-Za-z0-9][A-Za-z0-9._/+#-]*$/;

const longestName = 100;

const isPlain = (name: string) =>
  plainName.test(name) &&
  !/\.\.|\/\/|[/.]$/.test(name) &&
  name
    .split("/")
    .every((part) => !part.startsWith(".") && !/\.lock$/i.test(part));

// Whether a part of a name looks random. Its signs can split a secret into short words, and a
// long name of real words has few places where letters and digits change inside one.
function isRandom(part: string) {
  const words = part.match(/[A-Za-z0-9]+/g) ?? [];
  const runs = part.match(/[A-Z]?[a-z]+|[A-Z]+|\d+/g) ?? [];
  return (
    part.length >= 32 &&
    runs.length - words.length >= 8 &&
    words.join("").length / runs.length < 3.5
  );
}

// A name without its spaces, signs and accents, because a branch cannot have them all.
const lettersOf = (name: string) =>
  name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");

type Refused = { why: string; instead: string };

const no = (why: string, instead: string): Refused => ({ why, instead });

// Why the branch of a task never has this name, also when it is there already. `fallback` is the
// default branch.
export function whyNever(name: string, fallback: string): Refused | undefined {
  const lower = name.toLowerCase();
  if (!isPlain(name) || name.length > longestName)
    return no(
      "The name is too long, or has a sign or a form that Ducky does not take.",
      `Use at most ${longestName} letters, digits and the signs . _ - + # and /, in a form that Git accepts.`,
    );
  if (lower.startsWith(launchBranch("")))
    return no(
      "The name begins like the ones that Ducky gives.",
      "Choose another beginning.",
    );
  if ([fallback.toLowerCase(), ...longLived, ...neverNamed].includes(lower))
    return no(
      "This is the name of a long-lived branch.",
      "Choose one that describes the change.",
    );
}

// Why a branch on the code service cannot have this name, and what the bot does instead. Neither
// repeats the name.
export function whyNotName(
  { author, name, taskId: withId }: SentName,
  known: {
    // The branches of origin.
    existing: string[];
    // The names of the other tasks of this repository.
    reserved: string[];
    // The default branch.
    fallback: string;
    // Those of private tasks.
    titles: HiddenTitle[];
    taskId?: string;
    // The names of the owner's bots.
    bots: string[];
  },
): Refused | undefined {
  const never = whyNever(name, known.fallback);
  if (never) return never;
  const lower = name.toLowerCase();
  const parts = lower.split("/");
  const clash = (other: string) => {
    const taken = other.toLowerCase();
    return (
      taken === lower ||
      taken.startsWith(lower + "/") ||
      lower.startsWith(taken + "/")
    );
  };
  if (known.existing.some(clash))
    return no(
      "This branch already exists on origin, or is a folder of another one.",
      "Choose another name.",
    );
  if (known.reserved.some(clash))
    return no("Another task has this name already.", "Choose another one.");
  const own = withId && known.taskId?.split(":").at(-1);
  const words = (own ? name.replaceAll(own, "") : name).replace(/[-_/]/g, " ");
  const leak =
    hasSecret(name) || name.split("/").some(isRandom)
      ? "something that looks like a secret"
      : leakIn(words, known.titles);
  if (leak)
    return no(
      `The name has ${leak}.`,
      "Describe the change in your own words.",
    );
  if (author !== undefined) {
    const by = author.toLowerCase();
    if (!lower.includes(by))
      return no(
        "The author that the bot gave is not in the name.",
        "Use the same words in both.",
      );
    if (known.bots.some((bot) => lettersOf(bot) === lettersOf(author)))
      return no("The author is a bot.", "Use the name of the owner.");
  }
  if (parts.some((part) => part === "claude" || part === "codex"))
    return no(
      "The name has the name of a bot.",
      "Use the one of the owner or none.",
    );
}

// The name that a pull request has on the code service.
export const remoteName = ({ branch, remote }: Pick<PR, "branch" | "remote">) =>
  remote ?? branch;

// For the agents that work on a pull request, in a line of its own.
export const bothNames = (
  local: string,
  remote: string,
  computer?: ComputerId,
) =>
  `Its branch is \`${local}\` on ${hereIn(computer)}, also in a shared worktree, and \`${remote}\` on origin.`;

// How to push to this branch, for the middle of a prompt. A person can have given any name
// there, and only a plain one goes in a command.
export const pushTo = (name: string) =>
  name === nameBlanks.remote || isPlain(name)
    ? `Push with \`git push origin HEAD:refs/heads/${name}\``
    : `Push your HEAD only to the branch \`${name}\` of origin`;

// How the agent that opens a pull request names its branch there.
export function nameRule(repository?: string) {
  const { commands, name } = codeOf(repository);
  return [
    `The name of the branch on ${name}. Look for a rule about the names of branches in AGENTS.md, CLAUDE.md, CONTRIBUTING and the files that they name. A rule about commits or titles is not one, and neither are the names of other branches.`,
    "- Without a rule, do not ask Ducky. Push with `git push origin HEAD`, which keeps the name of this branch.",
    `- With a rule, choose a name that follows it and describes the change in your own words. Never use a secret, or the title or the ID of a task. Only if the rule asks for the ID of the task, use it and add "taskId":true. Only if the rule asks for the author, add "author" with the name in the branch: the account that \`${commands.account}\` prints, or the name in \`git config user.name\`, as the rule says. Never use the name of a bot.`,
    `- Once your work is committed and its checks passed, and just before the first push, send the name: \`${sendCall(nameBlanks, branchPath, "around")}\` with {"name":"…"}.`,
    "- Ducky answers with `push`, the only branch that you may push to, and `command`. Run this command as it is: its option only makes Git refuse if the branch exists already. Before it succeeded, never use `git push` alone. Later, use `git push origin HEAD:refs/heads/<branch>`. If Ducky refuses the name, or Git says that the branch exists already, send another name. If the push is rejected for another reason, stop.",
    `- Open the pull request from the branch that you pushed: ${commands.openFrom("<branch>")}. <branch> is the name in \`push\`, or this branch if you did not ask Ducky.`,
    "- That key is only for this name. Never show it, write it in a file or give it to an agent.",
  ].join("\n");
}
