// The one way to an agent: a task from outside starts nothing before the owner confirmed its
// text, and its agent gets this text. Ducky never merges for such a task.
import {
  confirmedPrompt,
  fromOutside,
  givenPrompt,
  shownText,
  textLimit,
} from "../shared/outside.ts";
import {
  type ConfirmedText,
  type ConfirmRequest,
  type Origin,
  type OutsideText,
  type ShownOutside,
} from "../shared/schema/outside.ts";
import { projectHash } from "../shared/page-address.ts";
import { numberOf, repositoryOf } from "../shared/links.ts";
import { taskName } from "../shared/tasks.ts";
import { type OnPage } from "./confirmations.ts";
import { NotYet } from "./merge.ts";
import {
  NotConfirmed,
  type About,
  type GuardedTool,
} from "./orchestrators/guarded.ts";
import { type Orchestrator } from "./orchestrators/index.ts";
import { NotStarted, Refusal } from "./refusal.ts";
import { type Services } from "./services.ts";
import { type Stores } from "./storage/index.ts";

// Planned work tries again each minute, so what still waits is never this old.
const waitsFor = 10 * 60_000;

const isTooLong = ({ body, title }: { body: string; title: string }) =>
  shownText(title).length + shownText(body).length > textLimit;

export function createOutside({
  services,
  stores: { outside, projects, workflows, written },
}: {
  services: Pick<Services, "pullHasOutside" | "readOrigin" | "taskHasOutside">;
  stores: Pick<Stores, "outside" | "projects" | "workflows" | "written">;
}) {
  type Work = ReturnType<typeof written.get>;

  // What led to the work of a bot.
  const ledTo = (work: Work) => [
    ...(work?.about ? [work.about] : []),
    ...(work?.sources ?? []),
  ];

  // The tasks that this one comes from. Work that Ducky wrote can be about other work that it
  // wrote, and only the last ones can be from outside.
  function behind(id: string, next: (work: Work) => string[]) {
    const passed = new Set([id]);
    const last: string[] = [];
    let fork = false;
    for (const one of passed) {
      const work = written.get(one);
      const before = next(work);
      if (work?.fork) fork = true;
      if (!before.length) last.push(one);
      for (const other of before) passed.add(other);
    }
    return { fork, last };
  }

  // What wanted to start and waits for the confirmation. Planned work asks again after a
  // restart, so nothing keeps it.
  const asked = new Map<
    string,
    Omit<ShownOutside["asked"][number], "taskId">
  >();

  // The text of a task from outside as it is now. Undefined for any other task.
  async function read(taskId: string) {
    const origin: Origin = await services.readOrigin(taskId);
    return origin === "inside" || !fromOutside(origin) ? undefined : origin;
  }
  // Also the text of a task that the agent cannot read itself.
  async function readForAgent(taskId: string) {
    const origin: Origin = await services.readOrigin(taskId);
    return origin !== "inside" && (origin.given || fromOutside(origin))
      ? origin
      : undefined;
  }

  // Undefined when the owner did not confirm exactly this text.
  function confirmedOf(
    taskId: string,
    { digest, editedAt }: Exclude<Origin, "inside">,
  ): ConfirmedText | undefined {
    const known = outside.get(taskId);
    if (known?.digest !== digest) return;
    // A change that somebody took back leaves the same text. The page compares this time.
    if (known.editedAt !== editedAt) outside.save({ ...known, editedAt });
    return known;
  }

  const worksOn = (agentId: string, taskId: string) =>
    projects
      .allAssignments()
      .some(
        (record) =>
          record.status === "started" &&
          record.agentId === agentId &&
          (record.taskId ??
            workflows.run(record.workflow ?? record.requestId)?.taskId) ===
            taskId,
      );

  // The confirmed text of each task from outside, for the agent, and the text of each other
  // one that it cannot read itself. It throws when a task from outside has none.
  async function pass(about: About, agentId?: string, isLook?: true) {
    if ("none" in about) return [];
    const all = new Map(
      about.taskIds.flatMap((given) =>
        behind(given, ledTo).last.map((taskId) => [taskId, given] as const),
      ),
    );
    const found = await Promise.all(
      [...all].map(async ([taskId, given]) => {
        // A bot whose work is about a task needs its text too. One that only led to it is in
        // the reason of the work.
        const needs = [given, written.get(given)?.about].includes(taskId);
        const origin = await (needs ? readForAgent : read)(taskId).catch(() => {
          throw new NotStarted(
            "Ducky could not read who wrote this task. Nothing was started.",
            true,
          );
        });
        return { given, taskId, origin };
      }),
    );
    return found.flatMap(({ given, origin, taskId }) => {
      if (!origin || (agentId && worksOn(agentId, given))) return [];
      if (!fromOutside(origin)) {
        const { body, digest, title } = origin;
        const text = givenPrompt({ taskId, title, body });
        return [{ taskId, digest, text, isOutside: false }];
      }
      const confirmed = confirmedOf(taskId, origin);
      if (confirmed) {
        asked.delete(taskId);
        const { digest } = confirmed;
        const text = confirmedPrompt(confirmed);
        return [{ taskId, digest, text, isOutside: true }];
      }
      const { author, title } = origin;
      const at = new Date().toISOString();
      if (!isLook) asked.set(taskId, { title: shownText(title), author, at });
      throw new NotConfirmed(
        taskId,
        outside.get(taskId)
          ? "The text of this task changed. Read and confirm it again."
          : "This task is from outside. Read and confirm its text first.",
      );
    });
  }

  // What the raw tool gets: the prompt with the confirmed texts, and a last check just before
  // the agent starts. Not every tool calls `ready`, so the first check is needed too.
  async function prepare(
    about: About,
    prompt: string,
    ready?: () => Promise<void>,
    agentId?: string,
  ) {
    const first = await pass(about, agentId);
    return {
      prompt: [prompt, ...first.map(({ text }) => text)].join("\n"),
      async ready() {
        await ready?.();
        for (const { digest, isOutside, taskId } of await pass(about, agentId))
          if (
            isOutside &&
            !first.some(
              (t) => t.isOutside && t.taskId === taskId && t.digest === digest,
            )
          )
            throw new NotConfirmed(
              taskId,
              "The text of this task changed while the start waited. Nothing was started.",
            );
      },
    };
  }

  // Its methods look for the ones of the raw tool at each call, and a copy of it keeps them.
  function guard(tool: Orchestrator): GuardedTool {
    const guarded: Required<
      Pick<GuardedTool, "launch" | "launchIn" | "send" | "reply">
    > = {
      async launch(source, base, branch, request, ready, about) {
        const given = await prepare(about, request.prompt, ready);
        return tool.launch(
          ...([source, base, branch] as const),
          { ...request, prompt: given.prompt },
          given.ready,
        );
      },
      async launchIn(workspace, request, ready, about) {
        const given = await prepare(about, request.prompt, ready);
        return tool.launchIn(
          workspace,
          { ...request, prompt: given.prompt },
          given.ready,
        );
      },
      async send(agent, prompt, ready, about) {
        const given = await prepare(about, prompt, ready, agent.id);
        return tool.send(agent, given.prompt, given.ready);
      },
      async reply(agentId, id, answers, about) {
        await pass(about, agentId);
        return tool.reply!(agentId, id, answers);
      },
    };
    return new Proxy(tool, {
      get(target, name) {
        const own: unknown = Reflect.get(target, name);
        return own && name in guarded
          ? guarded[name as keyof typeof guarded]
          : own;
      },
    }) as unknown as GuardedTool;
  }

  async function readOutside(taskId: string) {
    const origin = await read(taskId).catch((error: unknown) => {
      throw error instanceof Refusal
        ? error
        : new Refusal(
            502,
            "Ducky could not read who wrote this task. Try again.",
          );
    });
    if (!origin)
      throw new Refusal(
        409,
        "This task is not from outside, so it needs no confirmation. Refresh the page.",
      );
    return origin;
  }

  // A sub task comes from the text of its whole task, and the work of a bot from the task that
  // it is about.
  const comesFrom = (id: string) =>
    behind(id, (work) => (work?.parent ? [work.parent] : ledTo(work)));

  return {
    guard,
    // The digest of each text from outside that an agent of this task gets. It throws when the
    // owner did not confirm one, and then only the page can go on.
    async digestsOf(taskId: string) {
      const found = await pass({ taskIds: [taskId] }, undefined, true);
      return found
        .filter((text) => text.isOutside)
        .map((text) => text.digest)
        .join();
    },
    // What the owner reads before the confirmation, with what it hides.
    async text(taskId: string): Promise<OutsideText> {
      const origin = await readOutside(taskId);
      const { author, body, digest, title } = origin;
      const known = outside.get(taskId);
      const state = confirmedOf(taskId, origin)
        ? "confirmed"
        : known
          ? "changed"
          : "unread";
      return {
        ...{ taskId, author, digest, state, tooLong: isTooLong(origin) },
        ...{ title: shownText(title), body: shownText(body) },
        ...(state === "changed" && {
          before: {
            title: shownText(known!.title),
            body: shownText(known!.body),
          },
        }),
      };
    },
    // Only for the text that the owner read. The same request twice changes nothing.
    async confirm({ digest, taskId }: ConfirmRequest) {
      const origin = await readOutside(taskId);
      if (origin.digest !== digest)
        throw new Refusal(409, "The text changed. Read it again.");
      if (isTooLong(origin))
        throw new Refusal(
          409,
          "This text is too long to confirm. Write a task of your own instead.",
        );
      if (!confirmedOf(taskId, origin)) {
        const { author, body, editedAt, title } = origin;
        outside.save({
          ...{ taskId, title, body, author, digest, editedAt },
          confirmedAt: new Date().toISOString(),
        });
      }
      asked.delete(taskId);
    },
    // Why only a click of the owner merges or closes these tasks, also after a confirmation.
    async whyClick(taskIds: string[]) {
      const all = taskIds.map(comesFrom);
      if (all.some(({ fork }) => fork))
        return "A pull request from a fork led to this work, so you confirm this merge yourself.";
      const ids = new Set(all.flatMap(({ last }) => last));
      const found = await Promise.all([...ids].map(read)).catch(() => {
        throw new NotYet(
          502,
          "Ducky could not read who wrote this task. Nothing was merged.",
        );
      });
      return found.some(Boolean)
        ? "Somebody who is not in the project wrote this task, so you confirm this merge yourself."
        : undefined;
    },
    // Why the command cannot end this work, because a bot can have read a text from outside
    // and then called it. What the owner confirmed does not count here, and a text that Ducky
    // cannot read counts as one from outside.
    async whyPage({
      projectId,
      pulls,
      taskIds,
    }: {
      projectId: string;
      pulls: string[];
      taskIds: string[];
    }): Promise<OnPage | undefined> {
      const onlyThere = ", so only a click on the page can do this.";
      const ask = async (
        what: string,
        page: string,
        read: () => Promise<boolean>,
      ): Promise<OnPage | undefined> => {
        const found = await read().catch(() => undefined);
        if (found === false) return;
        const why = found
          ? "Somebody who is not in the project wrote a part of "
          : "Ducky could not read who wrote ";
        return { page, says: why + what + onlyThere };
      };
      const found = await Promise.all([
        ...[...new Set(taskIds)].flatMap((taskId) => {
          const { fork, last } = comesFrom(taskId);
          const page = projectHash(projectId, { taskId });
          return [
            fork && {
              page,
              says: "A pull request from a fork led to this work" + onlyThere,
            },
            ...last.map((id) =>
              ask(taskName(id), page, () => services.taskHasOutside(id)),
            ),
          ];
        }),
        ...pulls.map((url) =>
          ask(
            "the pull request #" + numberOf(url),
            projectHash(projectId, { tab: "code" }),
            async () =>
              services.pullHasOutside(repositoryOf(url)!, numberOf(url)),
          ),
        ),
      ]);
      return found.find((one) => !!one) || undefined;
    },
    shown: (): ShownOutside => ({
      confirmed: outside
        .list()
        .map(({ confirmedAt, editedAt, taskId, title }) => ({
          ...{ taskId, title, editedAt, confirmedAt },
        })),
      asked: [...asked]
        .filter(([, { at }]) => Date.now() - Date.parse(at) < waitsFor)
        .map(([taskId, item]) => ({ taskId, ...item })),
    }),
  };
}

export type Outside = ReturnType<typeof createOutside>;
