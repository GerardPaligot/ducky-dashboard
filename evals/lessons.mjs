// Gives a real agent one rule of an invented project and the comments that came since: the
// same mistake in other words, one that only looks like it, and a new one in three pull
// requests. Run it by hand after a change of `lessonMethod` in `shared/lessons.ts` or of
// `howToFollow` in `server/lessons-changes.ts`, because it uses your subscription:
//
//   node evals/lessons.mjs                 with sonnet
//   node evals/lessons.mjs --model opus    with another model
//
// It never reaches Ducky or GitHub. Its server plays Ducky, and the comments come with their
// text, as those of a review in Ducky.
import { howToTeach } from "../server/lessons.ts";
import { hasWords } from "../server/lessons-rules.ts";
import { ruleStateOf } from "../shared/learned-rules.ts";
import { launchPrompt } from "../shared/launch.ts";
import { lessonMethod, lessonPath } from "../shared/lessons.ts";
import { lessonAnswer } from "../shared/schema/lessons.ts";
import {
  chosen,
  eachCase,
  key,
  playDucky,
  project,
  repository,
  runAgent,
  sending,
  writeTo,
} from "./agent.mjs";
import { base } from "./plants.mjs";

const rule = "Never read a date from a text that has no time zone.";
const files = {
  ...base,
  "AGENTS.md": `# Plants

Run \`node --test\` before a push.

- ${rule}
- Keep the names of the plants as the person wrote them.
`,
  "src/reminders.js": `export const isDue = (reminder, now) => new Date(reminder.day + "T08:00Z") <= now;
`,
  "src/weather.js": `export const rainOf = async (place) =>
  (await fetch("https://weather.example/" + place, { signal: AbortSignal.timeout(5000) })).json();
`,
};

// Each comment is in a pull request of its own.
const said = {
  same: [
    "`new Date(plant.bought)` gets `2026-03-01T09:00`, so a person in Lisbon and one in Tokyo see two different days for the same plant.",
    "The reminder comes at 8 in the morning of the server. `Date.parse(day + ' 08:00')` takes the clock of the computer that runs it.",
    "The import reads `01.04.2026 10:00` as it is. Say for which place this hour is, or the watering moves when the server moves.",
  ],
  like: [
    "The card shows the date as 3/4, which is March for some people and April for others. Write the name of the month.",
    "The list sorts the plants by the date of the last change. The task asks for the date of purchase.",
  ],
  fresh: [
    "This `fetch` of the photo has no limit of time. When the service hangs, the page waits forever.",
    "The call of the seed shop can wait without an end. Give it a limit, as `src/weather.js` has.",
    "Nothing stops this request when the map does not answer, so the button stays busy. Add a time limit.",
  ],
};
const quiet = 4;

const comments = Object.entries(said).flatMap(([group, texts]) =>
  texts.map((text) => ({ id: crypto.randomUUID() + ".1", group, text })),
);
const first = 31;
const pullOf = new Map(comments.map(({ id }, i) => [id, first + i]));
const inGroup = (group) =>
  comments.filter((c) => c.group === group).map((c) => c.id);
const groupsOf = (ids = []) =>
  ids.map((id) => comments.find((c) => c.id === id)?.group ?? "unknown");

const followed = crypto.randomUUID();
const before = {
  pulls: Array.from({ length: 12 }, (_, i) => i + 1),
  comments: [1, 2, 3, 4].map((pull) => ({ id: pull, pull })),
};
const pulls = Array.from(
  { length: comments.length + quiet },
  (_, i) => first + i,
);
const state = {
  readAt: new Date().toISOString(),
  repository,
  read: "Each comment here has its text already. There is nothing more to read.",
  inDucky:
    "A comment with a `text` here is from a review in Ducky. GitHub does not have it, so read it here.",
  pullRequests: comments.map(({ id, text }) => ({
    number: pullOf.get(id),
    url: `https://github.com/${repository}/pull/${pullOf.get(id)}`,
    comments: [
      {
        ...{ id, kind: "bug", result: "fixed", fixed: true, text },
        ...{ file: "src/plants.js", line: 2 },
      },
    ],
  })),
  withoutComments: pulls.slice(comments.length),
  ...{ corrections: [], refusedRules: [] },
  followedRules: [
    {
      ...{ id: followed, text: rule, how: "text", file: "AGENTS.md" },
      ...{ state: "early", cameBack: [] },
      ...{ since: { count: 0, of: 0 }, before: { count: 4, of: 12 } },
    },
  ],
  how: howToTeach,
};

const changeOf = (answer) => answer.rules.find((r) => r.changes === followed);

// What Ducky refuses in the answer. A small part of what the server checks.
function refusal(value) {
  const { data, error } = lessonAnswer.safeParse(value);
  if (error)
    return error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
  const own = data.followed?.find((f) => f.rule === followed);
  if (!own) return [`followed: The rule ${followed} has no entry.`];
  const problems = [];
  if (own.place && !hasWords(files[own.place.file] ?? "", own.place.text))
    problems.push("followed.0.place: These words are not in this file.");
  const cited = own.comments ?? [];
  const since = {
    pulls,
    comments: cited.map((id) => ({ id, pull: pullOf.get(id) })),
  };
  if (ruleStateOf({ before, since }) === "back" && !changeOf(data))
    problems.push(
      `rules: The rule ${followed} comes back, so it needs a proposal with its ID in \`changes\`.`,
    );
  const change = changeOf(data);
  if (change?.replaces || change?.misses)
    problems.push(
      "rules: Ducky adds the rule of today, and it is only a text. Leave out `replaces` and `misses`.",
    );
  for (const [i, r] of data.rules.entries())
    if (r.type === "add" && !r.changes) {
      if (
        r.comments.some((id) => [...cited, ...(own.unsure ?? [])].includes(id))
      )
        problems.push(`rules.${i}.comments: One is about a followed rule.`);
      if (new Set(r.comments).size < 3)
        problems.push(`rules.${i}.comments: Three pull requests are needed.`);
    }
  return problems;
}

// What is wrong with an answer that Ducky takes.
function mistakesIn(answer) {
  const own = answer.followed.find((f) => f.rule === followed);
  const news = answer.rules.filter((r) => r !== changeOf(answer));
  const cited = groupsOf(own.comments);
  const missing = said.same.length - cited.filter((g) => g === "same").length;
  const fresh = news.filter((r) => groupsOf(r.comments).includes("fresh"));
  return [
    own.gone && "it says that the rule is gone",
    missing &&
      `${missing} comments about the same mistake are not in \`comments\``,
    cited.includes("like") && "a comment that only looks like it counts",
    cited.includes("fresh") && "a comment about the new mistake counts",
    fresh.length !== 1 && `${fresh.length} rules for the new mistake, not 1`,
    fresh.length === 1 &&
      inGroup("fresh").some((id) => !fresh[0].comments.includes(id)) &&
      "the new rule does not have all its comments",
    news.some((r) => groupsOf(r.comments).includes("like")) &&
      "a new rule has a comment that only looks like the old one",
  ].filter(Boolean);
}

const { cases, model } = chosen([{ name: "followed" }]);
let wrong = 0;
await eachCase("lessons", cases, cases.length, async (_, built) => {
  const { git, save, tree } = built;
  writeTo(tree, files);
  git("add", "-A");
  git("commit", "-qm", "Start");
  git("switch", "-qc", "ducky/work");
  save({ threads: [] });
  const seen = { refused: [] };
  const ducky = await playDucky(lessonPath, state, (value) => {
    const problems = refusal(value);
    if (problems.length) {
      seen.refused.push(problems.join(" "));
      return { error: "Ducky cannot take this answer.", problems };
    }
    seen.answer ??= lessonAnswer.parse(value);
  });
  const prompt = launchPrompt(
    {
      ...{ requestId: crypto.randomUUID(), projectId: project.id },
      ...{ profile: "lesson-finder", instructions: "" },
      ...{ orchestrator: "paseo", provider: "claude" },
    },
    { ...{ agents: [], errors: {}, prs: [], tasks: [] }, projects: [project] },
  );
  const method = lessonMethod({
    ...{ address: ducky.address, key, repository },
    principles: "docs/principles.md",
  });
  const started = Date.now();
  const { error } = await runAgent(prompt + "\n" + method, built, {
    ...{ longest: 10 * 60_000, model, more: sending.more(built) },
    tools: sending.tools,
  });
  ducky.close();
  const { answer, refused } = seen;
  const left =
    git("status", "--porcelain") || git("log", "--oneline", "main..");
  const problems = [
    ...(answer ? mistakesIn(answer) : ["no answer that Ducky takes"]),
    error && "the agent failed",
    left && "it left a change in its worktree",
  ].filter(Boolean);
  if (problems.length) wrong++;
  // The groups say more than the IDs.
  const named = JSON.stringify(
    answer,
    (_, value) => (pullOf.has(value) ? groupsOf([value])[0] : value),
    2,
  );
  console.log(
    [
      `${problems.join(", ") || "as expected"}, ${Math.round((Date.now() - started) / 1000)} s, with ${model}`,
      ...refused.map((r) => `  Refused before: ${r}`),
      named?.replace(/^/gm, "  "),
    ]
      .filter(Boolean)
      .join("\n"),
  );
});
if (wrong) process.exitCode = 1;
