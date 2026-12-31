// What Ducky does when the owner does not answer, with a blocked agent and with a question
// about finished work.
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { lastCheck } from "../shared/final.ts";
import { finalAdvice, wentLate } from "../shared/later.ts";
import { type Block, type BlockEvent } from "../shared/schema/blocks.ts";
import { ownerHours, type Later } from "../shared/schema/later.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { checkedAgain, isRead, waitsFirst, whyOwner } from "./blocks.ts";
import { askWhyClick } from "./merge.ts";
import { createOwnerTime } from "./overdue.ts";
import { type Services } from "./services.ts";
import { type Stores } from "./storage/index.ts";
import { type Here } from "./workflows-here.ts";
import { changeBlock } from "./works.ts";

// Whether something can happen to this task without the owner. Not when somebody else wrote
// it, or when nobody can read who did.
export const mayPass = async (
  services: Pick<Services, "whyClick">,
  taskId?: string,
) => {
  if (!taskId) return false;
  try {
    return (await askWhyClick(services, [taskId])) === undefined;
  } catch {
    return false;
  }
};

const askedFirst = `You answer first. After ${ownerHours} hours, the Chief of Staff does.`;

// The time that the owner has to answer a blocked agent, before the Chief of Staff looks.
export function createFirstAnswers(
  services: Pick<Services, "whyClick">,
  stores: Stores,
) {
  const clock = createOwnerTime();
  return {
    // Whether a new block of this work asks the owner first.
    begins: async (run: Run) =>
      waitsFirst(stores, run) && (await mayPass(services, run.taskId)),
    // How such a block begins.
    first(id: string): { later: Later; events: BlockEvent[] } {
      const now = Date.now();
      return {
        later: clock.look(id, undefined, now).later,
        events: [
          {
            ...{ kind: "asked", at: new Date(now).toISOString() },
            reason: askedFirst,
          },
        ],
      };
    },
    // Whether the Chief of Staff looks at this block from now on. The block is then as if it
    // had just begun.
    async takes(run: Run, block: Block) {
      const { later: known } = block;
      if (!known || known.passed) return false;
      const { later, over } = clock.look(block.id, known, Date.now());
      const isLead = !run.restored && !whyOwner(stores, run);
      const isOver = isLead || (over && waitsFirst(stores, run));
      const stays =
        (isLead || waitsFirst(stores, run)) &&
        (!isOver || (await mayPass(services, run.taskId)));
      const next: Block = {
        ...block,
        later:
          stays && isOver
            ? { ...later, passed: new Date().toISOString() }
            : stays
              ? later
              : undefined,
        events: stays && isOver ? block.events.slice(0, -1) : block.events,
      };
      return (
        !isDeepStrictEqual(next, block) &&
        changeBlock(stores, run.id, block, next) &&
        stays &&
        isOver
      );
    },
  };
}

// Sends the work back with the advice of a final check, when the owner does not answer its
// question.
export function createLate(
  services: Pick<Services, "readMergeFacts" | "whyClick">,
  stores: Stores,
) {
  const clock = createOwnerTime();
  const { designs, projects, workflows } = stores;
  const started = (id: string) => !!projects.assignment(id);

  // What goes to the author, if nothing but the time is missing.
  const adviceFor = (run: Run) =>
    !run.restored && isRead(stores, run) && !wentLate(run, designs, started)
      ? finalAdvice(run)
      : undefined;

  // The commit of the work now, because a push is only read once the workflow goes on.
  // Undefined when nobody can tell.
  async function headNow(
    run: Run,
    lookHere: ReturnType<Here["lookingHere"]>,
  ): Promise<{ head: string } | "closed" | undefined> {
    if (run.next.local?.stays) {
      const found = await lookHere(run);
      if (found?.merged) return "closed";
      return found?.pull.head ? { head: found.pull.head } : undefined;
    }
    const project = projects.list().find((p) => p.id === run.projectId);
    if (!project) return;
    const { head, state } = await services.readMergeFacts(
      project.repository,
      run.pull!.number,
    );
    return state === "OPEN" ? { head } : "closed";
  }

  // An older release does not know `late`, so it reads that the owner merges.
  function mergedByYou(run: Run) {
    const { final } = run.next;
    const checks = run.checks?.filter((c) =>
      c.events.some((e) => e.kind === "sent" && e.late && started(e.requestId)),
    );
    if (final && !final.byYou && wentLate({ ...run, checks }, designs, started))
      workflows.change(run.id, {
        next: { ...run.next, final: { ...final, byYou: true } },
      });
  }

  return {
    // `moved` when the work has another commit than the question is about.
    async follow(
      { id }: Run,
      lookHere: ReturnType<Here["lookingHere"]>,
    ): Promise<"moved" | undefined> {
      mergedByYou(workflows.run(id)!);
      const run = workflows.run(id)!;
      const last = lastCheck(run);
      if (!last) return;
      const { later: known, requestId } = last;
      const forget = (): undefined => {
        if (known) workflows.setLater(id, requestId);
      };
      if (adviceFor(run) === undefined) return forget();
      if (!known && !(await mayPass(services, run.taskId))) return;
      const { later, over } = clock.look(requestId, known, Date.now());
      if (!isDeepStrictEqual(later, known))
        workflows.setLater(id, requestId, later);
      if (!over) return;
      if (!(await mayPass(services, run.taskId))) return forget();
      const found = await headNow(run, lookHere).catch(() => undefined);
      if (!found) return;
      if (found === "closed") return forget();
      if (found.head !== last.head) {
        forget();
        return "moved";
      }
      // The owner can have answered or changed something since. Nothing waits from here.
      const now = workflows.run(id);
      const text = now && adviceFor(now);
      const check = now && lastCheck(now);
      if (text === undefined || check?.requestId !== requestId) return;
      workflows.note(
        ...([id, check] as const),
        {
          ...{ kind: "sent", to: "author", requestId: randomUUID() },
          ...{ text, late: true, at: new Date().toISOString() },
        },
        checkedAgain(now!),
      );
    },
  };
}
