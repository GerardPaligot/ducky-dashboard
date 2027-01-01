import { type ClickKind, type Requests } from "./click-kinds.ts";

// Every word of a click. "…" says that Ducky works on it, and no word says that something is
// done before Ducky confirmed it.
export type Words = {
  // Absent for a small choice, whose new value is on screen.
  doing?: string;
  done?: string;
  failed: string;
};

const words = (doing: string, done: string, failed: string): Words => ({
  ...{ doing, done, failed },
});

const starting = words("Starting…", "Started", "The agent did not start");
const sending = words("Sending…", "Sent", "It was not sent");
// Ducky only noted it. It goes to its agent later, and that can still fail.
const queued: Words = { ...sending, done: "Goes out soon" };
// Its answer is the same when the tool did not confirm the start.
const launching: Words = { ...starting, done: "The agent starts" };
const stopping = words("Stopping…", "Stopped", "It was not stopped");
const dismissing = words("Dismissing…", "Dismissed", "It was not dismissed");
const resuming = words("Resuming…", "Resumed", "It was not resumed");
const finishing = words("Finishing…", "Done", "It was not marked as done");
const asking = words("Asking…", "Asked", "It was not asked");
const saving = words("Saving…", "Saved", "Nothing was changed");
const talking = words(
  ...(["Starting…", "Started", "The conversation did not start"] as const),
);

const choice: Words = { failed: "It was not saved" };

type WordsOf<Request extends { type: string }> = Record<Request["type"], Words>;

const designs: WordsOf<Requests["design"]> = {
  start: words("Starting…", "Design started", "The design did not start"),
  approve: words("Approving…", "Approved", "The design was not approved"),
  skip: starting,
  challenge: starting,
  change: sending,
  send: sending,
  stop: stopping,
};

const plans: WordsOf<Requests["plan"]> = {
  create: words("Planning…", "Planned", "The agent was not planned"),
  start: starting,
  wait: words("Saving…", "Waits", "The plan was not changed"),
  cancel: words("Cancelling…", "Cancelled", "The plan was not cancelled"),
  pause: choice,
};

const workflows: WordsOf<Requests["workflow"]> = {
  answer: queued,
  reply: queued,
  improve: queued,
  resend: queued,
  stop: stopping,
  dismiss: dismissing,
  resume: resuming,
  done: finishing,
  recheck: asking,
  nothingLeft: asking,
  review: asking,
  anyway: words("Continuing…", "Goes on", "The workflow does not go on"),
  save: choice,
  merging: choice,
  answering: choice,
  approving: choice,
  guard: choice,
  place: choice,
  rule: choice,
  refining: choice,
  stacking: choice,
  tried: choice,
  replaced: choice,
};

const results: WordsOf<Requests["result"]> = {
  complete: words(
    ...([
      "Finishing…",
      "Completes soon",
      "The task was not completed",
    ] as const),
  ),
  send: queued,
  stop: stopping,
  resume: resuming,
  leave: words("Saving…", "Stays open", "It was not saved"),
};

const roadmaps: WordsOf<Requests["roadmap"]> = {
  approve: words("Approving…", "Approved", "The plan was not approved"),
  edit: words("Saving…", "Saved", "The plan was not changed"),
  refuse: words("Refusing…", "Refused", "The plan was not refused"),
  stop: stopping,
  dismiss: dismissing,
  retry: words("Starting…", "Starts soon", "The step did not start"),
  leave: words("Leaving it out…", "Left out", "The step was not left out"),
  without: words("Saving…", "Starts soon", "The step does not go on"),
  rename: words("Renaming…", "Renamed", "The plan was not renamed"),
};

const changing = words("Saving…", "Saved", "The split was not changed");

const splits: WordsOf<Requests["split"]> = {
  start: words("Starting…", "Starts soon", "The task was not started"),
  answer: words("Sending…", "Sent", "Your answers were not sent"),
  goal: changing,
  edit: changing,
  merge: changing,
  move: changing,
  remove: changing,
  again: words("Asking…", "Asked", "The Architect was not asked"),
  approve: words("Approving…", "Approved", "The split was not approved"),
  whole: words("Starting…", "Starts soon", "The whole task does not start"),
  stop: stopping,
  goOn: words("Saving…", "Goes on", "The split does not go on"),
  retry: words("Starting…", "Starts soon", "It did not start"),
  leave: words("Leaving it out…", "Left out", "It was not left out"),
};

const ends: WordsOf<Requests["taskEnd"]> = {
  mark: words("Saving…", "Marked soon", "The task was not marked as done"),
  try: words("Saving…", "Runs again soon", "Your command did not run"),
  closed: words("Saving…", "Closed", "Nothing was changed"),
};

const chats: WordsOf<Requests["chat"]> = {
  start: talking,
  ask: words("Sending…", "Sent", "Your message was not sent"),
  link: words("Linking…", "Linked", "The conversation was not linked"),
  unlink: words("Unlinking…", "Unlinked", "The conversation was not unlinked"),
  name: words("Renaming…", "Renamed", "The conversation was not renamed"),
};

const ownBots: WordsOf<Requests["ownBot"]> = {
  pause: choice,
  start: words("Starting…", "Starts soon", "The bot did not start"),
  allow: words("Starting…", "Starts soon", "The bot did not start"),
  refuse: words("Saving…", "Not started", "It was not saved"),
};

const all: { [Kind in ClickKind]: (request: Requests[Kind]) => Words } = {
  merge: () => words("Merging…", "Merged", "The merge failed"),
  action: ({ type }) =>
    type === "stop"
      ? words("Stopping…", "Stop requested", "The agent was not stopped")
      : starting,
  launch: ({ existingAgentId }) => (existingAgentId ? sending : starting),
  design: ({ type }) => designs[type],
  plan: ({ type }) => plans[type],
  workflow: ({ type }) => workflows[type],
  result: ({ type }) => results[type],
  roadmap: ({ type }) => roadmaps[type],
  split: ({ type }) => splits[type],
  taskEnd: ({ type }) => ends[type],
  publish: () => sending,
  finished: ({ finished }) =>
    finished
      ? words("Finishing…", "Finished", "It was not marked as finished")
      : words("Saving…", "Mark removed", "The mark was not removed"),
  written: () => finishing,
  goal: () => queued,
  rerun: () => words("Asking…", "Asked", "The checks were not started"),
  removeProject: () =>
    words("Removing…", "Removed", "The project was not removed"),
  star: () => choice,
  limit: () => choice,
  pause: () => choice,
  lesson: ({ type }) =>
    type === "learn"
      ? launching
      : type === "decide" || type === "weekly"
        ? choice
        : saving,
  garden: ({ type }) =>
    type === "look" ? launching : type === "starts" ? choice : saving,
  ownBot: ({ type }) => ownBots[type],
  refusal: () => words("Saving…", "Seen", "It was not saved"),
  chat: ({ type }) => chats[type],
  // Its answer also comes when its tool did not confirm the start.
  talk: () => ({ ...talking, done: "The conversation starts" }),
  // The bar of the page says its steps and its end.
  removal: () => ({
    ...{ doing: "Removing…", failed: "The worktrees were not removed" },
  }),
  notices: ({ choices, isChange }) =>
    isChange
      ? choice
      : choices
        ? words(
            ...([
              "Turning on…",
              "Notifications are on",
              "Notifications are not on",
            ] as const),
          )
        : words(
            ...([
              "Turning off…",
              "Notifications are off",
              "Notifications are still on",
            ] as const),
          ),
  computer: ({ id }) =>
    id ? choice : words("Adding…", "Added", "The computer was not added"),
  checkComputer: () =>
    words("Checking…", "Checked", "The computer was not checked"),
  clone: () => words("Cloning…", "Cloned", "The project was not cloned"),
  runsOn: () => choice,
  account: () => choice,
  standIn: () => choice,
  taskPlace: () => choice,
  verdict: () => choice,
};

export const wordsFor = <Kind extends ClickKind>(
  kind: Kind,
  request: Requests[Kind],
): Words => all[kind](request);

export const checkingWords = "Checking…";

export const unsureLabel = "Not confirmed";

export const againLabel = "Try again";

// In its place when Ducky refused because of a text from outside.
export const readLabel = "Read and confirm";

export const closeLabel = "Close";

export const offReason = (title: string, doing = "Saving…") =>
  `${title}: ${doing} Wait for its end.`;

export const offAfter = (title: string) =>
  `Ducky reads the new state of ${title}.`;

export const unsureText = (title: string, reason?: string) =>
  reason
    ? `${title}: ${reason} The page shows the state that Ducky knows now.`
    : `Ducky gave no answer about ${title}, so this is not confirmed. The page shows the state that Ducky knows now.`;

// What had to come first got no answer.
export const lateFirst = "There was no answer in time, so nothing was sent.";
