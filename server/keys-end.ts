// Removes the files of the keys that ended.
import { lstatSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { jobsOf } from "../shared/bug-tests.ts";
import { lastEvent } from "../shared/completions.ts";
import { type KeyKind, type ReviewKey } from "./access.ts";
import { type Context } from "./context.ts";
import { hashOf } from "./leads.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { workOf } from "./reports.ts";

const minute = 60_000;
const longest = 30 * 24 * 60 * minute;
const rest = 10 * minute;

const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const named = new RegExp(`^${uuid}\\.header$`);
const header = /^Authorization: Bearer ([\w-]{43})\n$/;

// What accepts the key of each kind. A new kind fails the types until somebody decides here.
function findersOf(ducky: Context): Record<KeyKind, (key: string) => unknown> {
  return {
    lead: ducky.findLead,
    talk: ducky.findTalk,
    name: ducky.findName,
    end: ducky.findEnd,
    judge: ducky.findJudge,
    check: ducky.findCheck,
    choice: ducky.findChoice,
    block: ducky.findBlock,
    design: ducky.findDesignCheck,
    review: ducky.findReview,
    compare: ducky.findComparison,
    fix: ducky.findFix,
    lesson: ducky.findLesson,
    garden: ducky.findGarden,
    compass: ducky.findCompass,
  };
}

// The keys that Ducky refuses now, and can accept again.
function countsAgain(
  ducky: Context,
): Record<KeyKind, (hash: string) => unknown> {
  const { branches, completions, projects, talks, workflows } = ducky;
  const last = (id: string) => {
    const value = completions.get(id);
    return value && lastEvent(value);
  };
  const never = () => false;
  // Their lookup asks for the project, which the owner can remove and add again.
  const working =
    (store: { get: (id: string) => { state: { kind: string } } | undefined }) =>
    (hash: string) => {
      const id = ducky.checks.ownerOf(hash);
      return id && store.get(id)?.state.kind === "working";
    };
  return {
    lesson: working(ducky.lessons),
    garden: working(ducky.garden.looks),
    compass: working(ducky.compass.proposals),
    end(hash) {
      const id = completions.ownerOf(hash);
      return id && completions.get(id) && last(id)?.kind !== "completed";
    },
    name(hash) {
      const { launch } = branches.ownerOf(hash) ?? {};
      if (!launch) return false;
      const record = projects.assignment(launch);
      const run = workflows.run(record?.workflow ?? launch);
      return (
        !run?.dismissed &&
        !talks.last(launch)?.merged &&
        (last(launch)?.kind === "over" ||
          (run?.state.kind === "stopped" && !!run.state.closed))
      );
    },
    talk(hash) {
      const talk = talks.ownerOf(hash);
      return talk && last(talk.work)?.kind === "over";
    },
    lead(hash) {
      const chatId = ducky.roadmaps.chatOf(hash);
      const chat = ducky.knownChats().find((c) => c.id === chatId);
      return ducky.bots.list().some((b) => b.id === chat?.botId && !b.deleted);
    },
    // For one answer, a refusal is final.
    ...{ judge: never, check: never, choice: never, block: never },
    ...{ design: never, review: never, compare: never, fix: never },
  };
}

// Whether Ducky has the answer that this key is for. `id` is what the key was saved with.
function hasAnswer(
  ducky: Context,
): Record<
  Exclude<KeyKind, "lead" | "talk" | "name" | "end">,
  (id: string, found: never) => unknown
> {
  const { bugTests, completions, designs, local, workflows } = ducky;
  const jobIn = (testId: string) => {
    const test = bugTests.get(testId);
    return test ? jobsOf(test) : [];
  };
  const sent = (testId: string, id: string) =>
    jobIn(testId).find((job) => job.id === id)?.state === "sent";
  // An answer here ends the state that `find` asks for, so it refuses the key.
  const never = () => false;
  return {
    review(id, { only, runId }: ReviewKey) {
      if (only === "test") return sent(runId, id);
      return only === "report"
        ? local.reportDigest(id)
        : local.reviewDigest(id);
    },
    compare: (id, { testId }: { testId: string }) => sent(testId, id),
    fix: (id) => local.fixDigest(id),
    check: (id, { runId }: { runId: string }) =>
      workflows.run(runId)?.checks?.find((c) => c.requestId === id)?.answer,
    choice: (id, { runId }: { runId: string }) =>
      workflows.run(runId)?.choices?.find((c) => c.id === id)?.answer,
    block: (id, { runId }: { runId: string }) =>
      (workflows.run(runId) ?? designs.get(runId))?.blocks?.find(
        (b) => b.id === id,
      )?.answer,
    design: (id, { designId }: { designId: string }) =>
      designs.get(designId)?.checks?.find((c) => c.id === id)?.answer,
    judge: (requestId, { id }: { id: string }) =>
      completions
        .get(id)
        ?.events.some((e) => e.kind === "judged" && e.requestId === requestId),
    lesson: never,
    garden: never,
    compass: never,
  };
}

// A file of one answer that still counts. `has` says that Ducky has that answer.
type Waiting = { path: string; id: string; has: boolean };

// The files of those whose agent rests. Only the agent says if they can go.
function atRest(ducky: Context, waiting: Waiting[]) {
  const { projects, workflows } = ducky;
  return waiting.flatMap(({ path, id, has }) => {
    const record = projects.assignment(id) ?? workOf(ducky, id)?.record;
    if (!record) return [];
    const dismissed = !!workflows.run(record.workflow ?? id)?.dismissed;
    return has || dismissed ? [{ path, record, has }] : [];
  });
}

function removeRested(found: ReturnType<typeof atRest>, { agents }: Catalog) {
  for (const { path, record, has } of found) {
    const id = record.agentId ?? record.existingAgentId;
    const agent = agents.find((a) => a.id === id);
    if (
      !agent ||
      ["running", "waiting"].includes(agent.status) ||
      agent.updatedAt === record.previousUpdate
    )
      continue;
    const since = Math.max(
      Date.parse(agent.updatedAt),
      Date.parse(record.createdAt),
    );
    // Without an answer, a failed agent of a dismissed workflow cannot send one.
    if (Date.now() - since >= rest && (has || agent.status === "failed"))
      rmSync(path, { force: true });
  }
}

// One for each context.
export function createKeyCleaner(): (
  ducky: Context,
  listed: () => Promise<Catalog>,
) => Promise<void> {
  let looked = 0;
  return async (ducky, listed) => {
    const { keyFiles, services } = ducky;
    const update = services.updates?.lastRun();
    // This version may not stay, and its database can be a copy without the newer keys.
    if (update?.active && update.step === "restart") return;
    const folder = keyFiles.folder();
    if (!folder) return;
    let names: string[];
    try {
      names = readdirSync(folder);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    const finders = findersOf(ducky);
    const again = countsAgain(ducky);
    const answered = hasAnswer(ducky);
    const waiting: Waiting[] = [];
    for (const name of names) {
      const path = join(folder, name);
      if (!named.test(name) || keyFiles.isHeld(path)) continue;
      let key: string | undefined;
      let age: number;
      try {
        age = Date.now() - lstatSync(path).mtimeMs;
        key = header.exec(readFileSync(path, "utf8"))?.[1];
      } catch {
        continue;
      }
      const remove = () => rmSync(path, { force: true });
      if (!key) {
        remove();
        continue;
      }
      let kind: KeyKind | undefined;
      let found: unknown;
      try {
        for (const [one, find] of Object.entries(finders)) {
          found = find(key);
          if (!found) continue;
          kind = one as KeyKind;
          break;
        }
        const hash = hashOf(key);
        if (!kind && !Object.values(again).some((counts) => counts(hash))) {
          remove();
          continue;
        }
        // A conversation with the Chief of Staff that is open has no end.
        if (age > longest && kind !== "lead" && kind !== "talk") {
          remove();
          continue;
        }
        if (!kind || age < rest) continue;
        // Only a key of one answer is saved there.
        const id = ducky.checks.ownerOf(hash);
        if (!id) continue;
        const has = answered[kind as keyof typeof answered];
        waiting.push({ path, id, has: !!has(id, found as never) });
      } catch {
        // It stays, because Ducky cannot tell.
      }
    }
    const found = atRest(ducky, waiting);
    // Not at each check, so that Ducky does not ask its tools when nothing happens.
    if (!found.length || Date.now() - looked < rest) return;
    looked = Date.now();
    removeRested(found, await listed());
  };
}
