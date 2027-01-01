import { closedNames, codeName, codeServices } from "../../services/index.ts";
import { changeLimit } from "../../shared/approval.ts";
import { ownerHours } from "../../shared/schema/later.ts";
import { answererNames } from "../../shared/state/blocked.ts";
import { backIn, enoughToTell } from "../../shared/learned-rules.ts";
import { mostCleanups } from "../../shared/schema/garden.ts";
import {
  cameBack,
  correctedTwice,
  mostPulls,
  weeklyPulls,
} from "../../shared/schema/lessons.ts";
import { leastSteps, mostSteps } from "../../shared/step-times.ts";

export type Explanation = {
  // What it is about, for the name of its button.
  name: string;
  // At most 40 words. The guide has the rest.
  text: string;
  // Its chapter in the guide.
  chapter?: string;
};

const code = codeName();
const alone = `use-a-project-without-${code.toLowerCase()}`;
const testing = "test-a-reviewer-on-known-bugs";

// What the page says only behind an icon.
export const explanations = {
  workflow: {
    name: "the workflow",
    text: "When a bot finishes, the next one starts by itself. Off stops this for new work, and every conflict fix, final check and merge. A started task keeps its review and its fixes. Other changes apply to the next tasks.",
    chapter: "let-the-bots-continue-the-work-of-each-other",
  },
  teamWorkflow: {
    name: "the workflow",
    text: "The projects that follow this team have this workflow, and its switch. A change applies to their next tasks, after you confirm it.",
    chapter: "set-up-your-team-once",
  },
  following: {
    name: "following a team",
    text: "A change of the workflow in its team changes it here too. Who merges and who approves a design stay the choice of this project.",
    chapter: "set-up-your-team-once",
  },
  computers: {
    name: "other computers",
    text: "The agents of a project can work on another computer, which Ducky reaches with SSH or through your relay. Ducky stays on this Mac. The agents there use the accounts, the tools and the files of that computer.",
    chapter: "run-agents-on-another-computer",
  },
  relay: {
    name: "the relay",
    text: "A small program on a server of yours. Your computers and Ducky call it, and it passes what they say. It cannot read or change it. Ducky and the projects stay on this Mac.",
    chapter: "reach-your-computers-through-a-relay",
  },
  running: {
    name: "the limit of agents",
    text: "How many agents Ducky runs by itself in this project: its workflows and its planned agents, also when the workflow is off. An agent that you start does not count.",
    chapter: "choose-how-many-agents-run-at-the-same-time",
  },
  design: {
    name: "the design",
    text: "An Architect writes a design first. Once it is approved, the bot that writes the code follows it. Without an Architect here, each task starts with the code.",
    chapter: "start-each-task-with-a-design",
  },
  approval: {
    name: "the approval",
    text: `The Chief of Staff reads the task, the design and its code. It approves, asks for changes at most ${changeLimit} times, or asks you. You can always decide. With ${answererNames.later}, you have ${ownerHours} hours first.`,
    chapter: "choose-who-approves-a-design",
  },
  code: {
    name: "the code",
    text: "You choose this bot when you start a task. When it finishes without a failure, the next step starts.",
    chapter: "let-the-bots-continue-the-work-of-each-other",
  },
  localCode: {
    name: "the code",
    text: "You choose this bot when you start a task. When it finishes, Ducky asks it to run the checks of the project and to commit on its own branch. Nobody pushes it.",
    chapter: alone,
  },
  pull: {
    name: "the pull request",
    text: "By itself, the bot that wrote the code opens it when Ducky asks. Otherwise, the workflow waits until you choose Open PR.",
    chapter: "let-the-bots-continue-the-work-of-each-other",
  },
  earlyPull: {
    name: "the pull request of an early task",
    text: `On top, people review both at once. Ducky moves the commits of the upper branch after each change below and force pushes it, which can remove signatures. Merging the upper pull request on ${code} merges both.`,
    chapter: "a-pull-request-on-top-of-the-one-before",
  },
  summary: {
    name: "the summary",
    text: "The pull request says how many findings were fixed, and why the others were not. It names no bot.",
    chapter: "the-summary-in-the-pull-request",
  },
  review: {
    name: "the review",
    text: "The reviewers start together, or in groups when there is not enough room. Ducky waits for all of them. An Architect reviews the architecture, and also the simplicity and the documentation unless a Simplifier or a Documenter does.",
    chapter: "let-the-bots-continue-the-work-of-each-other",
  },
  place: {
    name: "where the bots review",
    text: `On ${code}, your team sees each comment of the bots. In Ducky first, they review and fix the work on this Mac. Your team then gets one finished pull request, and CI starts later.`,
    chapter: "review-in-ducky-before-the-pull-request",
  },
  rules: {
    name: "when each bot reviews",
    text: "A reviewer can start only when the change needs it. Select its rule to change it.",
    chapter: "skip-a-reviewer-that-the-change-does-not-need",
  },
  files: {
    name: "this list",
    text: "One file or folder on each line. server/ is everything in this folder. * is a part of a name, so *.sql is every SQL file. A ! in front takes files away.",
    chapter: "skip-a-reviewer-that-the-change-does-not-need",
  },
  lines: {
    name: "the changed lines",
    text: "Added and removed lines count together. With a list and a number, both must be true.",
  },
  reviewUse: {
    name: "what this bot reviews",
    text: "Each reviewer does one of them. To have both, add a second bot of this kind.",
    chapter: "check-the-tests-of-a-pull-request",
  },
  reviewers: {
    name: "the number of reviewers",
    text: "How many bots can review one task. A new number applies to the next tasks.",
    chapter: "choose-how-many-bots-review-a-pull-request",
  },
  findings: {
    name: "the findings",
    text: "When every reviewer has finished, this bot gets the findings in one message: all of them, or only the bugs and the missing tests. It fixes them, or says why not.",
    chapter: "let-the-bots-continue-the-work-of-each-other",
  },
  chooses: {
    name: "who chooses the reviewers",
    text: "Once the code is ready, the Chief of Staff says which reviewers the change needs. The first one always starts, and so does everyone if no answer comes in 5 minutes. It applies to the next tasks.",
    chapter: "let-the-chief-of-staff-choose-the-reviewers",
  },
  corrects: {
    name: "what it corrects",
    text: "A finding is a bug with a proof, a missing test or an improvement. With the second choice, you read the improvements on the task and send the ones that you want. It applies to the next tasks.",
    chapter: "choose-what-the-author-corrects",
  },
  final: {
    name: "the final check",
    text: "The Chief of Staff reads the task, the changes, CI and every comment, and changes nothing. Then the work is ready to merge, goes back to a bot, or waits for your answer.",
    chapter: "end-with-a-final-check",
  },
  localFinal: {
    name: "the final check",
    text: "The Chief of Staff reads the task, the changes and every finding, and changes nothing. Then the work is finished, goes back to a bot, or waits for your answer.",
    chapter: "end-with-a-final-check",
  },
  ci: {
    name: "a failed CI",
    text: "When the final check sends the work back because CI failed, this bot gets it.",
    chapter: "end-with-a-final-check",
  },
  merge: {
    name: "the merge",
    text: `With the Chief of Staff, Ducky merges after its final check, and completes a ${closedNames()} that needs no pull request. Choose You to stop this. No merge starts after that.`,
    chapter: "let-ducky-merge",
  },
  localMerge: {
    name: "the end of the work",
    text: "The work stays on this Mac, on its own branch. Ducky sees by itself when the default branch has it. After a squash, choose Done on the task.",
    chapter: alone,
  },
  guard: {
    name: "what always asks you",
    text: `A change in ${codeServices()
      .map((s) => s.guarded)
      .join(
        " or ",
      )} and a deleted test always ask you. In your list, server/storage/ is a folder, *.sql is every SQL file, and ** is any folders.`,
    chapter: "let-ducky-merge",
  },
  conflicts: {
    name: "the conflicts",
    text: "This bot starts when the pull request of a task gets conflicts, until it is merged. Ducky starts it at most three times for one pull request.",
    chapter: "let-the-bots-continue-the-work-of-each-other",
  },
  blocked: {
    name: "a blocked agent",
    text: `An agent can fail, or stop before its step is done. The Chief of Staff reads its work and answers it, or asks you. With ${answererNames.later}, you have ${ownerHours} hours to answer first.`,
    chapter: "let-the-chief-of-staff-answer-a-blocked-agent",
  },
  teamBlocked: {
    name: "a blocked agent",
    text: "This is for each project of this team that made no choice of its own. A project without a Chief of Staff stays on You.",
    chapter: "let-the-chief-of-staff-answer-a-blocked-agent",
  },
  harness: {
    name: "the harness",
    text: "What a bot starts with when it writes the code, designs, challenges or improves performance. Both tools use the same names of skills. Without a plugin or a skill, a bot has Ducky's instructions.",
    chapter: "choose-how-the-bots-work",
  },
  lessons: {
    name: "the rules from the reviews",
    text: `An agent reads the comments of the bots on the last ${mostPulls} merged pull requests, and your corrections. It proposes rules for mistakes in ${cameBack} pull requests or ${correctedTwice} corrections, or one with Never again. You decide about each one.`,
    chapter: "ask-an-agent-to-learn",
  },
  garden: {
    name: "the cleanups",
    text: `The Gardener reads the whole project and proposes ${mostCleanups} cleanups at most, each with a rule that prevents it from coming back. You decide about each one, and only you merge its pull request.`,
    chapter: "let-a-gardener-find-what-to-clean",
  },
  ownSkill: {
    name: "its job",
    text: "Write the job here, or choose a skill of the project. The bot follows the skill as it is in the default branch.",
    chapter: "give-a-bot-a-job-of-your-own",
  },
  ownWhen: {
    name: "when it starts",
    text: "The Chief of Staff compares this sentence with what happens. In a project that is not open, a new task, a broken main branch or a pull request without a task at work starts nothing.",
    chapter: "what-these-bots-see-and-when",
  },
  ownLimit: {
    name: "the starts in one day",
    text: "How many times it can start by itself in one day. The next ones wait until tomorrow. Your clicks do not count.",
    chapter: "how-a-bot-starts-by-itself",
  },
  gardenStarts: {
    name: "when the Gardener looks",
    text: "Ducky counts the pull requests that were merged since the last look began. It counts in the limits of agents, and waits for a free place, its account and your last decisions.",
    chapter: "let-a-gardener-find-what-to-clean",
  },
  never: {
    name: "your corrections",
    text: "What you write to change the work of a bot. Two about the same mistake are worth a rule. With Never again, one is enough. A second click takes it back.",
    chapter: "your-corrections-become-rules",
  },
  followed: {
    name: "the rules that Ducky follows",
    text: `Too early: fewer than ${enoughToTell} pull requests count since the rule. Comes back: its mistake was in at least ${backIn} of them, and more than half as often as before. Seen less: it came back, but less than that.`,
    chapter: "see-if-a-rule-worked",
  },
  compass: {
    name: "the principles and the goals",
    text: "A principle says what to choose between two good options. A goal says what success is, with a number. An agent proposes them from what you decided, you accept them, and every bot reads them before a choice that matters.",
    chapter: "principles-and-goals",
  },
  compassCounts: {
    name: "the counts",
    text: "In how many works a bot named the principle, and in how many of them you then wrote another answer about the same work. It is approximate, because your answer can be about something else.",
    chapter: "how-often-a-principle-is-used",
  },
  compassTest: {
    name: "the test",
    text: "Ducky keeps some of your decisions aside. One agent turns them into situations without your answer. Another one answers from the principles only, and Ducky compares. A good result gives no bot a right.",
    chapter: "test-the-principles",
  },
  weekly: {
    name: "every week",
    text: `Ducky starts it by itself, at most once a week, when ${weeklyPulls} pull requests were merged since the last time. It counts in the limits of agents, and waits for a free place and for its account.`,
    chapter: "ask-an-agent-to-learn",
  },
  outside: {
    name: "a task from outside",
    text: "Somebody who is not in the project wrote it, so it can hold a trap for an agent. Each agent gets only the text that you confirmed. If it changes, you confirm it again. Only you merge its pull request.",
    chapter: "what-an-agent-can-do-on-this-mac",
  },
  usual: {
    name: "the usual time",
    text: `From the last ${mostSteps} steps of the same work in this project that ended well, without the shortest and the longest 10%. It needs ${leastSteps} of them. Late means over twice the longest usual time and over 10 minutes.`,
    chapter: "see-how-long-a-step-takes",
  },
  sameModel: {
    name: "the same model",
    text: "Two bots with the same model can miss the same things. This bot still works, and Ducky holds nothing back. Ducky compares the models that their last agents used.",
    chapter: testing,
  },
  bugTest: {
    name: "this test",
    text: "Agents of this bot review old commits again, without knowing which bugs are there. Another agent compares what they found with the known bugs. Nothing is posted, and no result of the bot changes.",
    chapter: testing,
  },
} satisfies Record<string, Explanation>;

export type ExplanationId = keyof typeof explanations;
