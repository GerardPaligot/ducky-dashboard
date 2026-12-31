import { isDeepStrictEqual } from "node:util";
import { basename, dirname, join } from "node:path";
import { type SQLInputValue } from "node:sqlite";
import { z } from "zod";
import { codeOf, failure, isMissing } from "../computers/disk.ts";
import {
  type Fields,
  fieldsOf,
  messageIn,
  messagesIn,
  numberIn,
  textIn,
} from "./protobuf.ts";
import {
  type Means,
  namesIn,
  orNothing,
  type Reader,
  readState,
  type ReadState,
  type RecordFile,
  type RecordMessage,
  UnknownFormat,
} from "./reader.ts";

// Antigravity keeps each conversation in a SQLite file, whose numbers have no names. This
// format has no documentation. `.agents/docs/flows/costs.md` says what each field is.

// A step that has all its numbers.
const finished = 3;
// A step that asked a model for an answer, and one that asked it for something small, whose
// model Antigravity does not always write.
const answering = 15;
const small = 23;

const pageSize = 500;
// How long Antigravity can take to write the name of a model after the step.
const patience = 10 * 60_000;
const day = 86_400_000;
const unnamed = "unknown";

const stepRows = z.array(
  z.object({
    idx: z.int().min(0),
    step_type: z.int(),
    status: z.int(),
    metadata: z.string(),
  }),
);
type Step = z.infer<typeof stepRows>[number];

const dataRows = z.array(z.object({ data: z.string() }));

const optional = z.string().nullable();
const summaryRows = z.array(
  z.object({
    conversation_id: z.string(),
    parent_conversation_id: optional,
    spawner_conversation_id: optional,
    battle_id: optional,
  }),
);

const decoded = (hex: string) => fieldsOf(Buffer.from(hex, "hex"));

// What one request used.
function usageIn(fields: Fields) {
  const used = {
    id: textIn(fields, 11),
    model: numberIn(fields, 1),
    input: numberIn(fields, 2),
    output: numberIn(fields, 3),
    cacheWrite: numberIn(fields, 4),
    cacheRead: numberIn(fields, 5),
    thinking: numberIn(fields, 9),
    answer: numberIn(fields, 10),
  };
  if (!used.id || !used.model || used.output !== used.thinking + used.answer)
    throw new UnknownFormat();
  return used;
}
type Used = ReturnType<typeof usageIn>;

function timeIn(metadata: Fields, now: number) {
  const time = messageIn(metadata, 1) ?? new Map();
  const at = numberIn(time, 1) * 1000 + numberIn(time, 2) / 1_000_000;
  if (at < Date.UTC(2020) || at > now + day) throw new UnknownFormat();
  return at;
}

// The name that the prices have. The page of Antigravity shows how much a model thinks after
// its name.
function nameIn(request: Fields) {
  const shown = textIn(request, 21)
    .replace(/\([^()]*\)\s*$/, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-");
  // "Gemini Carbon" lacks its number. The internal name of others is wrong.
  const name = /\d/.test(shown) ? shown : textIn(request, 19) || shown;
  return name.startsWith("claude-")
    ? name.replaceAll(".", "-")
    : name || unnamed;
}

const isSame = (a: ReadState | undefined, b: ReadState) =>
  !!a && isDeepStrictEqual(a, b);

export function antigravity(
  { disk, note }: Means,
  now: () => number = Date.now,
): Reader {
  // The size and the time of each file, and the state after it was read whole.
  const whole = new Map<string, { stamp: string; state: ReadState }>();
  // The versions that the log has.
  const told = new Set<string>();

  async function rows<T>(
    schema: z.ZodType<T>,
    path: string,
    sql: string,
    ...values: SQLInputValue[]
  ): Promise<T> {
    const found = await disk.rows(path, sql, values).catch((error) => {
      throw codeOf(error) === "ESQLITE" ? new UnknownFormat() : error;
    });
    const { data, success } = schema.safeParse(found);
    if (!success) throw new UnknownFormat();
    return data;
  }

  // The size and the time of a file and of what is not in it yet. Undefined without it.
  async function stampOf(path: string) {
    const [file, log] = await disk.infos([path, path + "-wal"], {
      follow: true,
    });
    if ("code" in file) {
      if (isMissing(file)) return;
      throw failure(file.code);
    }
    const parts = "code" in log ? [file] : [file, log];
    return {
      stamp: parts.map((f) => `${f.size} ${f.mtime}`).join(),
      time: Math.max(...parts.map((f) => f.mtimeMs)),
    };
  }

  // `home` has the folder `conversations`.
  async function versionIn(home: string) {
    const folder = join(home, "log");
    const paths = (await namesIn(disk, folder))
      .filter((name) => name.endsWith(".log"))
      .map((name) => join(folder, name));
    const infos = await disk.infos(paths);
    const [newest] = infos
      .flatMap((info, i) =>
        "code" in info || info.kind !== "file"
          ? []
          : { path: paths[i], time: info.mtimeMs },
      )
      .sort((a, b) => b.time - a.time);
    if (!newest) return;
    const { bytes } = await disk.read(newest.path, { limit: 64 * 1024 });
    return /Language server version: (\d+(?:\.\d+)+)/.exec(
      bytes.toString("latin1"),
    )?.[1];
  }

  async function tell(home: string) {
    const version = await versionIn(home).catch(() => undefined);
    const which = version ?? "of an unknown version";
    if (told.has(which)) return;
    told.add(which);
    note(
      `Ducky does not know the format of the records of Antigravity ${which}.`,
    );
  }

  // The file of each conversation. Of several copies, the one that changed last.
  async function conversationsIn(folders: string[]) {
    const copies = new Map<string, string[]>();
    const look = async (folder: string) => {
      const names = await namesIn(disk, folder).catch(orNothing([]));
      for (const name of names.filter((n) => n.endsWith(".db"))) {
        const id = basename(name, ".db");
        copies.set(id, [...(copies.get(id) ?? []), join(folder, name)]);
      }
    };
    await Promise.all(
      folders.map(async (folder) => {
        const inside = await disk.list(folder).catch(orNothing([]));
        const homes = inside.filter(({ kind }) => kind !== "file");
        await Promise.all(
          ["", ...homes.map(({ name }) => name)].map((name) =>
            look(join(folder, name, "conversations")),
          ),
        );
      }),
    );
    return new Map(
      await Promise.all(
        [...copies].map(async ([id, paths]): Promise<[string, string]> => {
          if (paths.length === 1) return [id, paths[0]];
          const times = await Promise.all(
            paths.map(async (path) => (await stampOf(path))?.time ?? 0),
          );
          return [id, paths[times.indexOf(Math.max(...times))]];
        }),
      ),
    );
  }

  // The conversations that each one started, as the list beside their folder says.
  async function childrenIn(homes: Iterable<string>) {
    const children = new Map<string, string[]>();
    for (const home of homes)
      try {
        const found = await rows(
          summaryRows,
          join(home, "conversation_summaries.db"),
          `SELECT conversation_id, parent_conversation_id,
            spawner_conversation_id, battle_id FROM conversation_summaries`,
        ).catch(orNothing([]));
        for (const row of found) {
          const parent =
            row.spawner_conversation_id || row.parent_conversation_id;
          // Several models answered the same question there, to compare them.
          if (!parent || row.battle_id) continue;
          const known = children.get(parent) ?? [];
          children.set(parent, [...known, row.conversation_id]);
        }
      } catch (error) {
        if (error instanceof UnknownFormat) await tell(home);
        throw error;
      }
    return children;
  }

  // The name of the model of a request, once both copies of its numbers agree. Undefined
  // when Antigravity did not write the second one.
  async function checked(path: string, used: Used) {
    const [found] = await rows(
      dataRows,
      path,
      // Such a row has long private texts, so only one is read.
      `SELECT hex(data) AS data FROM gen_metadata
        WHERE instr(data, CAST(? AS BLOB)) > 0 ORDER BY idx LIMIT 1`,
      used.id,
    );
    if (!found) return;
    const request = messageIn(decoded(found.data), 1) ?? new Map();
    // One for each attempt. The sum of them all is elsewhere, and does not count.
    const own = messagesIn(request, 17)
      .map((attempt) => messageIn(attempt, 2))
      .find((usage) => usage && textIn(usage, 11) === used.id);
    if (!own || !isDeepStrictEqual(usageIn(own), used))
      throw new UnknownFormat();
    return nameIn(request);
  }

  // The requests of these steps. `end` is the first step that has to wait.
  async function requestsIn(
    { inside, path }: RecordFile,
    steps: Step[],
    models: Record<string, string>,
    // The numbers of small requests that have no name.
    nameless: Set<number>,
  ) {
    const found: { step: number; used: Used; message: RecordMessage }[] = [];
    let end: number | undefined;
    for (const { idx, metadata, status, step_type } of steps) {
      const fields = decoded(metadata);
      const usage = messageIn(fields, 9);
      if (!usage) {
        if (step_type === answering && status === finished)
          throw new UnknownFormat();
        continue;
      }
      const used = usageIn(usage);
      const at = timeIn(fields, now());
      const { cacheRead, cacheWrite, id, input, output } = used;
      if (!input && !output && !cacheRead && !cacheWrite) continue;
      let model = models[used.model];
      if (!model) {
        // Each search goes through the whole table.
        const isSmall = step_type === small;
        const name =
          isSmall && nameless.has(used.model)
            ? undefined
            : await checked(path, used);
        if (isSmall && !name) nameless.add(used.model);
        // Perhaps Antigravity did not write it yet.
        if (!name && !isSmall && now() - at < patience) {
          end = idx;
          break;
        }
        model = name ?? unnamed;
        if (model !== unnamed) models[used.model] = model;
      }
      const message = {
        ...{ id, inside, model, at: new Date(at).toISOString() },
        ...{ input, output, cacheRead, cacheWrite, cacheWriteLong: 0 },
      };
      found.push({ step: idx, used, message });
    }
    // This finds a format that changed in the middle of a conversation. It is a sample: the
    // other requests are only checked by their own numbers.
    for (const { used } of found.slice(-5).reverse())
      if (await checked(path, used)) break;
    return { end, found };
  }

  // Where the read begins, and with what is known. Without a state, from the start.
  async function resume(path: string, known?: ReadState) {
    const [copied] = await rows(
      dataRows,
      path,
      "SELECT hex(data) AS data FROM parent_references LIMIT 1",
    );
    // The steps before it are those of another conversation.
    const start = copied ? numberIn(decoded(copied.data), 2) : 0;
    const fresh = { state: { offset: start }, at: start };
    if (!known?.last) return fresh;
    const { id, step } = known.last;
    const [last] = await rows(
      stepRows,
      path,
      `SELECT idx, step_type, status, hex(metadata) AS metadata FROM steps
        WHERE idx=?`,
      step,
    );
    const usage = last && messageIn(decoded(last.metadata), 9);
    // The owner went back to an earlier step, and the conversation went on from there.
    if (!usage || textIn(usage, 11) !== id) return fresh;
    // The steps after the last request can be others too, also without a new request.
    const at = Math.max(start, Math.min(known.offset, step + 1));
    return { state: known, at };
  }

  const read: Reader["read"] = async (file, known, save) => {
    const { path } = file;
    // Before the first question, so that a later change is seen.
    const stamp = (await stampOf(path))?.stamp;
    if (!stamp) return;
    const before = whole.get(path);
    // The state is saved after the read, and that can fail.
    if (before?.stamp === stamp && isSame(known, before.state)) return;
    whole.delete(path);
    let state = known;
    const saveAs = (next: ReadState, messages: RecordMessage[] = []) => {
      // As the storage gives it back.
      state = readState.parse(JSON.parse(JSON.stringify(next)));
      if (messages.length || !isSame(known, state))
        save({ messages, compactions: [] }, state);
    };
    try {
      let { at, ...resumed } = await resume(path, known);
      state = resumed.state;
      let { last, models = {} } = resumed.state as ReadState;
      const nameless = new Set<number>();
      let unfinished: number | undefined;
      for (;;) {
        const steps = await rows(
          stepRows,
          path,
          `SELECT idx, step_type, status, hex(metadata) AS metadata FROM steps
            WHERE idx>=? ORDER BY idx LIMIT ${pageSize}`,
          at,
        );
        models = { ...models };
        const { end, found } = await requestsIn(
          ...([file, steps, models, nameless] as const),
        );
        const next = end ?? (steps.at(-1)?.idx ?? at - 1) + 1;
        unfinished ??= steps.find(
          (step) => step.idx < next && step.status !== finished,
        )?.idx;
        const newest = found.at(-1);
        if (newest) last = { step: newest.step, id: newest.used.id };
        saveAs(
          {
            ...{ offset: unfinished ?? next, last },
            ...(Object.keys(models).length && { models }),
          },
          found.map((f) => f.message),
        );
        // What this request used is not known yet, so the cost is not complete.
        if (end !== undefined) throw failure("EBUSY");
        if (steps.length < pageSize) break;
        at = next;
      }
      whole.set(path, { stamp, state: state! });
    } catch (error) {
      if (!(error instanceof UnknownFormat)) throw error;
      saveAs({ ...(state ?? { offset: 0 }), failed: true });
      await tell(dirname(dirname(path)));
    }
  };

  return {
    folder: ".gemini",
    async find(folders, wanted) {
      const paths = await conversationsIn(folders);
      const roots = wanted.filter((id) => paths.has(id));
      const children = await childrenIn(
        new Set(roots.map((id) => dirname(dirname(paths.get(id)!)))),
      );
      return new Map(
        roots.map((root) => {
          // A set also gives what is added to it meanwhile, and each one only once.
          const ids = new Set([root]);
          for (const id of ids)
            for (const child of children.get(id) ?? []) ids.add(child);
          return [
            root,
            [...ids].map((id) => ({
              ...{ key: id, path: paths.get(id) ?? "" },
              ...{ provider: "antigravity" },
              ...(!paths.has(id) && { gone: true as const }),
              ...(id !== root && { inside: id }),
            })),
          ];
        }),
      );
    },
    read,
  };
}
