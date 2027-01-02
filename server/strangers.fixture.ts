// Where somebody outside of the project wrote, for the commands that end work.
import { type Services } from "./services.ts";
import { type World } from "./workflows.fixture.ts";

export function strangersIn(w: Pick<World, "services">) {
  const strangers = {
    // The tasks and the pull requests with such a text.
    at: [] as (string | number)[],
    // Each look, in its order. `looked` runs before its answer.
    looks: [] as (string | number)[],
    looked: undefined as (() => void) | undefined,
    // What the service links to the task, in any state.
    linked: [] as string[],
  };
  const isThere = async (what: string | number) => {
    strangers.looks.push(what);
    strangers.looked?.();
    return strangers.at.includes(what);
  };
  Object.assign(w.services, {
    taskHasOutside: isThere,
    pullHasOutside: (_, number) => isThere(number),
    linkedPulls: async () => [...strangers.linked],
  } satisfies Partial<Services>);
  return strangers;
}
