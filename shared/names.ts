import { bugTestUses } from "./bug-tests.ts";
import { profileOf, type ProfileId } from "./schema/profiles.ts";
import { tasksOf } from "../services/index.ts";

// A tool can put one space in place of these characters. Without this, a name that has
// them would never be equal to the one that it gives back.
export const plain = (name: string) =>
  name.replace(/(?:[\s\p{Cc}]|(?![\u200C\u200D])\p{Cf})+/gu, " ").trim();

const longest = 24;

const letters = new Intl.Segmenter("en", { granularity: "grapheme" });

function start(title: string) {
  const all = Array.from(letters.segment(title), (s) => s.segment);
  if (all.length <= longest) return title;
  const cut = all.slice(0, longest).join("");
  const end = all[longest] === " " ? cut.length : cut.lastIndexOf(" ");
  return (end > 0 ? cut.slice(0, end) : cut).trimEnd() + "…";
}

// The name of a conversation of a project in its tool.
export const chatName = (bot: { name: string }) => plain(bot.name);

export const isNamed = (agent: { title: string }, name: string) =>
  plain(agent.title) === plain(name);

// The work of an agent that repairs the default branch.
export const repairName = "Fix main";

// The work of an agent that learns from the reviews, and of the one that writes the rules.
export const lessonsName = "Project rules";

// The work of the Gardener, and of an agent that does an accepted cleanup.
export const cleanupsName = "Cleanups";

// The work of the agents that test a reviewer. They can see it, so it does not say why.
export const oldCommits = "Old commits";

// The question to the Chief of Staff about the bots with a job of the owner.
export const ownBotsName = "Which bots start";

// The name of every other agent. The task comes first, because a tab cuts the end.
export function agentName({
  taskId,
  repair,
  lessons,
  cleanup,
  title = "",
  prNumber,
  bot,
  profile,
}: {
  taskId?: string;
  // The broken commit of the default branch.
  repair?: string;
  // The proposals whose accepted rules it writes.
  lessons?: string;
  // Whether that is an accepted cleanup.
  cleanup?: true;
  // The title of the task. Only some services need it.
  title?: string;
  prNumber?: number;
  bot?: { name: string };
  profile: ProfileId;
}) {
  const work = taskId
    ? (tasksOf(taskId).words.short?.(taskId) ??
      (start(plain(title)) || tasksOf(taskId).words.untitled))
    : repair
      ? repairName
      : cleanup || profile === "cleanup-finder"
        ? cleanupsName
        : lessons || profile === "lesson-finder"
          ? lessonsName
          : bugTestUses.includes(profile)
            ? oldCommits
            : profile === "start-chooser"
              ? ownBotsName
              : prNumber && "PR #" + prNumber;
  return [work, plain(bot?.name ?? "") || profileOf(profile).use]
    .filter(Boolean)
    .join(" · ");
}
