import { z } from "zod";
import { Refusal } from "../../server/refusal.ts";
import { cached } from "../../server/sources/cache.ts";
import { type TasksReads, type Tools } from "../../server/sources/roles.ts";
import { asana, gid, isMissing, namedResource } from "./api.ts";

// Which workspace of the account Ducky reads. The owner can have several, and only the lists
// in Ducky or the owner can tell which one.

const list = z.object({ data: z.array(namedResource) });
const inWorkspace = z.object({
  data: z.object({ workspace: z.object({ gid }) }),
});

class UnknownWorkspace extends Refusal {
  constructor() {
    super(
      409,
      "Ducky cannot tell which Asana workspace to read. Add a project or change the tasks of one, then choose the workspace.",
    );
  }
}

type Places = NonNullable<TasksReads["places"]>;

export function openWorkspace({
  gate,
  read,
  workspace,
}: Pick<Tools, "gate" | "read" | "workspace">): Places & {
  find(): Promise<string>;
} {
  const given = () => process.env.DUCKY_ASANA_WORKSPACE;
  // The form asks just before its search, which can need them too.
  const readPlaces = cached(
    async () =>
      list
        .parse(
          await read(asana, ["workspaces", "list", "--opt-fields", "name"]),
        )
        .data.map(({ gid, name }) => ({ id: gid, name })),
    300,
  );

  // Undefined for a list that is gone. Without an answer, Ducky cannot tell.
  async function workspaceOf(key: string) {
    const [kind, id] = key.split(":");
    const command = [kind + "s", "get", "--" + kind, id];
    const answer = await read(asana, [
      ...command,
      "--opt-fields",
      "workspace.gid",
    ]).catch((error: unknown) => {
      if (!isMissing(error)) throw error;
    });
    return answer === undefined
      ? undefined
      : inWorkspace.parse(answer).data.workspace.gid;
  }

  const listsInDucky = () => {
    const open = gate.lists("asana", false);
    return new Set(open.length ? open : gate.lists("asana", true));
  };

  async function search(places: Awaited<ReturnType<typeof readPlaces>>) {
    const has = (id?: string) => places.some((place) => place.id === id);
    const saved = workspace.get();
    if (has(saved)) return saved;
    // The only one is not saved, except over one that the account lost.
    if (places.length === 1) {
      if (saved) workspace.save(places[0].id);
      return places[0].id;
    }
    const found = new Set(
      (await Promise.all([...listsInDucky()].map(workspaceOf))).filter(
        (id) => id !== undefined,
      ),
    );
    const [id] = found;
    if (found.size !== 1 || !has(id)) return;
    workspace.save(id);
    return id;
  }

  async function all() {
    if (given()) return { places: [], fixed: true };
    const places = await readPlaces();
    const chosen = await search(places);
    return { places, chosen, fixed: !!chosen && listsInDucky().size > 0 };
  }

  return {
    async find() {
      const known = given() || workspace.get();
      const id = known || (await search(await readPlaces()));
      if (!id) throw new UnknownWorkspace();
      return gid.parse(id);
    },
    list: all,
    async choose(id) {
      const { fixed, places } = await all();
      if (fixed)
        throw new Refusal(
          409,
          "The Asana workspace cannot change while a project uses it.",
        );
      if (!places.some((place) => place.id === id))
        throw new Refusal(400, "Choose one of the Asana workspaces.");
      workspace.save(id);
    },
  };
}
