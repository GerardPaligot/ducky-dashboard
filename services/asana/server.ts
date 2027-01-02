import { createHash } from "node:crypto";
import { z } from "zod";
import { type FoundList, type Task } from "../../shared/schema/tasks.ts";
import { Refusal } from "../../server/refusal.ts";
import {
  atMost,
  byKey,
  cached,
  keeps,
  quietly,
  type Late,
} from "../../server/sources/cache.ts";
import { Paused, unlessPaused } from "../../server/sources/gate.ts";
import { explain } from "../../server/sources/problems.ts";
import {
  Withheld,
  type Adapter,
  type Home,
  type Linked,
  type Listed,
  type TasksReads,
  type Tools,
} from "../../server/sources/roles.ts";
import { type Read } from "../../server/sources/run.ts";
import {
  InvalidAsanaQuery,
  UnknownAsanaSource,
  asana,
  asanaReference,
  checkSensitivity,
  checkTask,
  gid,
  inMeta,
  isHidden,
  isMissing,
  namedResource,
  readMe,
  readRelated,
  readTree,
  taskFields,
  taskSchema,
  toListed,
  toTask,
  treeAnswer,
  withRelations,
  type AsanaRow,
} from "./api.ts";
import { command } from "./command.ts";
import { asanaTasks, listKey, type AsanaKind } from "./index.ts";
import { criteriaIn } from "./notes.ts";
import { openWorkspace } from "./workspace.ts";
import { wroteTask } from "./writers.ts";

const missing = {
  text: "Some subtasks could not be loaded. The list is incomplete.",
};

const digestOf = (...parts: (string | null | undefined)[]) =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex");

function createTasks({
  read,
  gate,
  watched,
  linked,
  repositories,
  workspace: saved,
}: Tools): TasksReads {
  const { choose, find, list } = openWorkspace({
    ...{ gate, read, workspace: saved },
  });
  const workspace = cached(
    watched("workspace", () => find()),
    300,
  );
  const keyOf = ({ tasks }: Home) => listKey(tasks);
  // For what a refresh asks about a task, whatever its list. The form of a project can
  // always ask Asana.
  const readAsana: Read = async (command, args, ...more) => {
    const flag = args.indexOf("--task");
    if (!gate.reads("asana") || (flag >= 0 && holds(args[flag + 1])))
      throw new Paused("tasks");
    return read(command, args, ...more);
  };
  // Only paused lists have this task.
  function holds(id: string) {
    const has = (key: string) => {
      const tree = trees.peek(key);
      return (
        !!tree &&
        !(tree instanceof Withheld) &&
        tree.rows.some((row) => row.gid === id)
      );
    };
    return (
      gate.lists("asana", true).some(has) &&
      !gate.lists("asana", false).some(has)
    );
  }
  const me = cached(
    watched("user", () => readMe(readAsana)),
    3600,
  );
  // Apart from the lists, so one that fails is read again without them. Every
  // refresh asks for all of them, so the limit must hold those of several lists.
  const related = byKey(
    watched("related", (id) => readRelated(readAsana, id)),
    300,
    undefined,
    1024,
  );

  async function fetchTask(id: string, workspaceId: string) {
    const readAt = Date.now();
    const { data } = z
      .object({ data: taskSchema })
      .parse(
        await readAsana(asana, [
          "tasks",
          "get",
          "--task",
          gid.parse(id),
          "--opt-fields",
          taskFields,
        ]),
      );
    if (
      data.gid !== id ||
      data.workspace?.gid !== workspaceId ||
      data.is_rendered_as_separator ||
      inMeta(data)
    )
      return undefined;
    return { ...data, readAt };
  }

  // The key is the task and its workspace, so the overview and each project share one read. No
  // part can contain a space.
  const beside = byKey(
    watched(
      "linked",
      linked(async (key): Promise<AsanaRow | undefined> => {
        const [id, workspaceId] = key.split(" ");
        const data = await fetchTask(id, workspaceId).catch(
          (error: unknown) => {
            if (!isMissing(error)) throw error;
          },
        );
        // One that is withheld is a failure of this read.
        if (!data) return;
        checkTask(data);
        return data;
      }),
    ),
    300,
    undefined,
    1024,
  );
  // `names` are the repositories whose pull requests count when a task links them.
  const besideIn = (workspaceId: string, names: string[]): Linked => {
    const key = (id: string) => [id, workspaceId].join(" ");
    const listed = (row?: AsanaRow): Listed | undefined => {
      if (!row) return;
      const { task, ...rest } = toListed(row, names);
      return { task: { ...task, linkedOnly: true }, ...rest };
    };
    return {
      due: (id, older) => beside.due(key(id), older),
      peek: (id) => listed(beside.peek(key(id))),
      read: async (id, late) => listed(await beside(key(id), late)),
    };
  };

  async function getList(id: string, kind: AsanaKind): Promise<FoundList> {
    const raw = await read(asana, [
      kind + "s",
      "get",
      "--" + kind,
      gid.parse(id),
      "--opt-fields",
      kind === "task" ? taskFields : "name,workspace.gid",
    ]).catch((error: unknown) => {
      if (isMissing(error)) throw new UnknownAsanaSource();
      throw error;
    });
    const { data } = z
      .object({
        data: taskSchema
          .pick({ gid: true, name: true, projects: true, parent: true })
          .extend({
            workspace: z.object({ gid }),
            html_notes: z.string().nullish(),
          }),
      })
      .parse(raw);
    checkTask(data);
    if (data.gid !== id || data.workspace.gid !== (await workspace()))
      throw new UnknownAsanaSource();
    return { id, name: data.name, kind };
  }

  // Every linked project is read at once, so they share this limit.
  const treeRead = atMost(8, read);
  const loadTree = watched("project", async (key: string) => {
    const [kind, id] = key.split(":");
    const list = asanaTasks.parse({ tracker: "asana", kind, id });
    gate.check("tasks", key);
    await getList(id, list.kind);
    return readTree(treeRead, list.kind, id, await workspace());
  });
  // A restricted project costs a whole read to find, so it is kept like a list. The key is
  // the one of `listKey`, so projects with the same list share it.
  const trees = byKey(
    (key) =>
      loadTree(key).catch((error: unknown) => {
        if (error instanceof Withheld) return error;
        throw error;
      }),
    300,
    (tree) => !(tree instanceof Withheld) && tree.partial,
  );
  // The tasks of one answer, by the repository whose pull requests they link.
  const listedFor = new WeakMap<object, Map<string, Listed[]>>();
  function listedIn(tree: { rows: AsanaRow[] }, repository: string) {
    const known = listedFor.get(tree) ?? new Map<string, Listed[]>();
    listedFor.set(tree, known);
    const name = repository.toLowerCase();
    const listed =
      known.get(name) ?? tree.rows.map((row) => toListed(row, [name]));
    known.set(name, listed);
    return listed;
  }
  async function readList(home: Home, late?: Late) {
    const tree = await trees(keyOf(home), late);
    if (tree instanceof Withheld) throw tree;
    return tree;
  }
  const kept = keeps(trees, treeAnswer);

  return {
    async list(home, late) {
      const tree = await readList(home, late);
      return {
        listed: listedIn(tree, home.repository),
        missing: tree.partial ? missing : undefined,
      };
    },
    async own(home, late) {
      const [tree, user] = await Promise.all([
        readList(home, late),
        me(late).catch(unlessPaused),
      ]);
      const mine = tree.rows.filter(
        (row) => !row.completed && user && row.assignee?.gid === user,
      );
      return {
        listed: listedIn(tree, home.repository),
        mine: new Set(mine.map((row) => row.gid)),
        whole: !tree.partial && !!user,
        missing: tree.partial ? missing : undefined,
      };
    },
    last(home) {
      const tree = trees.peek(keyOf(home));
      return tree && !(tree instanceof Withheld)
        ? listedIn(tree, home.repository).map(({ task }) => task)
        : undefined;
    },
    readAt: (home) => trees.readAt(keyOf(home)),
    forget: (home) => trees.forget(keyOf(home)),
    rests: (home) => gate.isPaused("tasks", keyOf(home)),
    // For the tasks of a paused project, nothing is asked.
    relate(listed, { isHeld, older, others }) {
      const wanted = new Set(
        listed
          .filter(({ task }) => !isHeld(task.id) && !holds(task.id))
          .flatMap(({ related }) => [
            ...(related?.blockedBy ?? []),
            ...(related?.blocking ?? []),
          ]),
      );
      return withRelations(
        async (id) =>
          wanted.has(id)
            ? related(id, older ? quietly : undefined)
            : related.peek(id),
        listed,
        others,
      );
    },
    async beside({ asks, failed, late }) {
      const workspaceId =
        asks && gate.reads("asana")
          ? await workspace(late).catch(failed)
          : workspace.peek();
      return workspaceId ? besideIn(workspaceId, repositories()) : undefined;
    },
    async besideList(home, older) {
      if (home.tasks.tracker !== "asana") return;
      return besideIn(
        // Without it, a paused list has only what it already knows.
        gate.isPaused("tasks", keyOf(home))
          ? (workspace.peek() ?? "")
          : await workspace(older ? quietly : undefined),
        [home.repository],
      );
    },
    explain: (error, what, readAt) => explain("Asana", error, { readAt, what }),
    async check({ tasks }) {
      const { id, kind } = asanaTasks.parse(tasks);
      return getList(id, kind);
    },
    async search(query) {
      const q = query.trim();
      const reference = asanaReference(q);
      if (reference) {
        const kinds: AsanaKind[] = reference.kind
          ? [reference.kind]
          : ["project", "task"];
        for (const kind of kinds) {
          try {
            return [await getList(reference.id, kind)];
          } catch (error) {
            if (!(error instanceof UnknownAsanaSource)) throw error;
          }
        }
        return [];
      }
      if (/^[-@]|[\x00-\x1f]/i.test(q) || q.length > 200)
        throw new InvalidAsanaQuery();
      const { data } = z
        .object({ data: z.array(namedResource) })
        .parse(
          await read(asana, [
            "typeahead",
            "search",
            "--workspace",
            await workspace(),
            "--resource-type",
            "project",
            "--count",
            "20",
            ...(q ? ["--query", q] : []),
          ]),
        );
      checkSensitivity(data.map((p) => p.name));
      return data.map((p) => ({ id: p.gid, name: p.name, kind: "project" }));
    },
    places: {
      async list() {
        const found = await list();
        // It replaces one that the account lost.
        if (found.chosen && found.chosen !== workspace.peek())
          workspace.forget();
        return found;
      },
      async choose(id) {
        await choose(id);
        workspace.forget();
      },
    },
    async detail(id, home): Promise<Task> {
      const row = await fetchTask(id, await workspace());
      if (!row) throw new UnknownAsanaSource();
      const source = asanaTasks.safeParse(home?.tasks).data;
      if (source && (await isHidden(readAsana, row, source)))
        throw new Refusal(
          404,
          "This task is in the Meta section, which Ducky does not show.",
        );
      return {
        ...toTask(row, home?.repository ? [home.repository] : []),
        digest: digestOf(row.name, row.html_notes, row.notes),
        criteria: criteriaIn(row),
      };
    },
    async state(id) {
      const task = await readRelated(readAsana, id);
      return (
        task && {
          title: task.title,
          state: task.completed ? "complete" : "open",
        }
      );
    },
    // Never cached, because a merge without a click can follow. It throws when it cannot
    // tell.
    wrote: async (id) => wroteTask(readAsana, id, await me()),
    // Only invited people can write there.
    origin: async () => "inside",
    hasOutside: async () => false,
    // Those that its notes link, also when it is completed.
    async linkedPulls(id) {
      const row = await fetchTask(id, await workspace());
      if (!row) throw new UnknownAsanaSource();
      return toTask(row, repositories()).prUrls ?? [];
    },
    kept: { ...kept, name: "tree", keyOf },
  };
}

export default {
  command,
  create: (tools) => ({ tasks: createTasks(tools) }),
} satisfies Adapter;
