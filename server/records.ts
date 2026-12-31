import { homedir } from "node:os";
import { basename, join } from "node:path";
import { z } from "zod";
import { type Usage } from "../shared/prices.ts";
import { computerOf, type ComputerId, placeOn } from "../shared/places.ts";
import { type Provider } from "../shared/schema/tools.ts";
import { type Disk, infoOf, isMissing } from "./computers/disk.ts";
import { type AgentRecord } from "./orchestrators/index.ts";
import { inBatches } from "./sources/cache.ts";

// Reads what the agents used in the files where Claude Code and Codex keep their
// conversations. Only the numbers, the model, the time and the IDs leave this file.

export type RecordMessage = Usage & {
  id: string;
  // The agent that wrote it, when the agent of the conversation started it.
  inside?: string;
};

// A moment where the tool made a conversation shorter, by itself or when it was asked.
export type RecordCompaction = { id: string; at: string };

// What one part of a file says.
export type Found = {
  messages: RecordMessage[];
  compactions: RecordCompaction[];
};

export interface RecordFile {
  // The ID of the conversation, and of the agent inside it. The name of the folder can
  // say more, so it is not a part of it.
  key: string;
  path: string;
  provider: Provider;
  inside?: string;
  // The first line that is not a copy of the conversation it continues.
  start?: number;
}

// Where the last read of a file ended.
export const readState = z.object({
  offset: z.int().min(0),
  // The model of the lines that follow. Only Codex writes it apart.
  model: z.string().optional(),
  // Codex works at another speed than the standard one, which has another price.
  fast: z.literal(true).optional(),
  // A line does not have the known format, so what the file says is not complete.
  failed: z.literal(true).optional(),
  // The compactions are counted since the start of the file. Absent for one that was
  // read before Ducky counted them, and for a helper agent, whose context is its own.
  compactions: z.literal(true).optional(),
});

export type ReadState = z.infer<typeof readState>;

export interface Located {
  files: RecordFile[];
  // The conversations without a file.
  missing: string[];
  // Their folder could not be listed, so there can be more to read.
  unlisted?: true;
  // Ducky cannot read the files of this tool.
  unknown?: true;
}

// Small enough that the other work of the server goes on between two of them.
const chunkSize = 1024 * 1024;

const count = z.int().min(0);
const time = z.iso
  .datetime({ offset: true })
  .transform((at) => new Date(at).toISOString());

const claudeLine = z.object({
  timestamp: time,
  message: z.object({
    id: z.string().min(1),
    model: z.string().min(1),
    usage: z.object({
      input_tokens: count,
      output_tokens: count,
      cache_read_input_tokens: count.nullable(),
      cache_creation_input_tokens: count.nullable(),
      cache_creation: z
        .object({ ephemeral_1h_input_tokens: count.nullish() })
        .nullish(),
      speed: z.string().nullish(),
    }),
  }),
});

const claudeCompaction = z.object({
  uuid: z.string().min(1),
  timestamp: time,
});

const codexCompaction = z.object({ timestamp: time });

const codexModel = z.object({ model: z.string().min(1) });

const codexSettings = z.object({
  payload: z.object({
    thread_settings: z.object({ service_tier: z.string().nullish() }),
  }),
});

const codexCount = z.object({
  timestamp: time,
  ordinal: z.number().optional(),
  payload: z.object({
    // Absent before the first request.
    info: z
      .object({
        total_token_usage: z.object({ total_tokens: count }),
        // `input_tokens` has the next two in it.
        last_token_usage: z.object({
          input_tokens: count,
          cached_input_tokens: count,
          cache_write_input_tokens: count.default(0),
          output_tokens: count,
        }),
      })
      .nullish(),
  }),
});

const codexHead = z.object({
  type: z.literal("session_meta"),
  payload: z.object({
    parent_thread_id: z.string().nullish(),
    subagent_history_start_ordinal: z.number().nullish(),
  }),
});

type Head = { parent?: string; start?: number };

type Line = {
  type?: unknown;
  subtype?: unknown;
  payload?: { type?: unknown } | null;
};

interface Format {
  // A line without one of them says nothing about the use. They have quotes, and a quote
  // in the text of a conversation is escaped, so no text can look like one.
  markers: Buffer[];
  // Throws for a line that should say it, and does not have the known format.
  read(
    line: Line,
    file: RecordFile,
    state: ReadState,
  ): RecordMessage | RecordCompaction | undefined;
}

const claude: Format = {
  markers: [
    Buffer.from('"type":"assistant"'),
    Buffer.from('"subtype":"compact_boundary"'),
  ],
  read(line, { inside }) {
    if (line.type === "system" && line.subtype === "compact_boundary") {
      if (inside) return;
      const { uuid: id, timestamp: at } = claudeCompaction.parse(line);
      return { id, at };
    }
    if (line.type !== "assistant") return;
    const { timestamp: at, message } = claudeLine.parse(line);
    const { id, model, usage } = message;
    // Claude Code wrote this one itself, such as an error.
    if (model === "<synthetic>") return;
    const written = usage.cache_creation_input_tokens ?? 0;
    const cacheWriteLong = Math.min(
      usage.cache_creation?.ephemeral_1h_input_tokens ?? 0,
      written,
    );
    return {
      ...{ id, inside, model, at },
      input: usage.input_tokens,
      output: usage.output_tokens,
      cacheRead: usage.cache_read_input_tokens ?? 0,
      cacheWrite: written - cacheWriteLong,
      cacheWriteLong,
      fast: usage.speed === "fast" || undefined,
    };
  },
};

const codex: Format = {
  markers: [
    Buffer.from('"type":"turn_context"'),
    Buffer.from('"type":"thread_settings_applied"'),
    Buffer.from('"type":"token_count"'),
    // Codex also writes an event about it, which would count it twice.
    Buffer.from('"type":"compacted"'),
  ],
  read(line, { key, inside, start = 0 }, state) {
    if (line.type === "turn_context") {
      state.model = codexModel.parse(line.payload).model;
      return;
    }
    if (line.type === "compacted") {
      if (inside) return;
      const { timestamp: at } = codexCompaction.parse(line);
      return { id: `${key}:${at}`, at };
    }
    if (line.type !== "event_msg") return;
    if (line.payload?.type === "thread_settings_applied") {
      const { thread_settings } = codexSettings.parse(line).payload;
      const { service_tier: tier } = thread_settings;
      state.fast = (!!tier && tier !== "default") || undefined;
      return;
    }
    if (line.payload?.type !== "token_count") return;
    const { timestamp: at, ordinal = start, payload } = codexCount.parse(line);
    if (!payload.info || ordinal < start) return;
    const { last_token_usage: last, total_token_usage: total } = payload.info;
    const cacheRead = last.cached_input_tokens;
    const cacheWrite = last.cache_write_input_tokens;
    const input = last.input_tokens - cacheRead - cacheWrite;
    if (input < 0) throw Error("Unknown format");
    // Codex can write the same total again, and then with nothing used.
    if (!last.input_tokens && !last.output_tokens) return;
    return {
      // The total only grows, so it names the request.
      id: `${key}:${total.total_tokens}`,
      ...{ inside, at, input, cacheRead, cacheWrite, cacheWriteLong: 0 },
      // Without a name, it has no price.
      model: state.model ?? "unknown",
      output: last.output_tokens,
      fast: state.fast,
    };
  },
};

// Another tool has no entry, so what its agents used is unknown.
const formats = new Map<Provider, Format>([
  ["claude", claude],
  ["codex", codex],
]);

// Without it, no conversation of the tool has to be found.
export const hasFormat = (tool: Provider) => formats.has(tool);

// The lines that have one of the markers, in their order. The chunk ends with a line.
function* linesWith(chunk: Buffer, markers: Buffer[]) {
  const next = markers.map((marker) => chunk.indexOf(marker));
  for (;;) {
    const found = next.filter((at) => at >= 0);
    if (!found.length) return;
    const at = Math.min(...found);
    const end = chunk.indexOf(10, at);
    yield chunk.toString("utf8", chunk.lastIndexOf(10, at) + 1, end);
    for (const [i, marker] of markers.entries())
      if (next[i] >= 0 && next[i] < end) next[i] = chunk.indexOf(marker, end);
  }
}

const orNothing =
  <T>(nothing: T) =>
  (error: unknown) => {
    if (isMissing(error)) return nothing;
    throw error;
  };

async function readHead(disk: Disk, link: string): Promise<Head | undefined> {
  const path = await disk.real(link);
  for (let size = 64 * 1024; ; size *= 4) {
    const { bytes } = await disk.read(path, { limit: size });
    const end = bytes.indexOf(10);
    if (end < 0 && bytes.length === size) continue;
    if (end < 0) return;
    const { payload } = codexHead.parse(
      JSON.parse(bytes.toString("utf8", 0, end)),
    );
    return {
      parent: payload.parent_thread_id ?? undefined,
      start: payload.subagent_history_start_ordinal ?? undefined,
    };
  }
}

// `home` has the usual folder of each provider, and `homeOn` says it for another computer.
export function openRecords(
  disk: Disk,
  home = homedir(),
  homeOn: (computer: ComputerId) => string | undefined = () => undefined,
) {
  const namesIn = async (folder: string, recursive = false) =>
    (await disk.list(folder, { recursive })).map(({ name }) => name);
  // The first line of a file never changes.
  const heads = new Map<string, Head>();

  // Each conversation of Claude Code, with its folder.
  async function claudeSessions(folder: string) {
    const root = join(folder, "projects");
    const found = new Map<string, string>();
    await Promise.all(
      (await namesIn(root).catch(orNothing([]))).map(async (name) => {
        const project = join(root, name);
        for (const file of await namesIn(project).catch(orNothing([])))
          if (file.endsWith(".jsonl"))
            found.set(basename(file, ".jsonl"), project);
      }),
    );
    return found;
  }

  async function claudeFiles(
    session: string,
    folder: string,
  ): Promise<RecordFile[]> {
    const own = join(folder, session);
    const inside = await namesIn(join(own, "subagents"), true).catch(
      orNothing([]),
    );
    return [
      { key: session, path: own + ".jsonl", provider: "claude" },
      ...inside.flatMap((file): RecordFile[] => {
        const id = basename(file).match(/^(agent-.+)\.jsonl$/)?.[1];
        const path = join(own, "subagents", file);
        const key = `${session}/${id}`;
        return id ? [{ key, path, provider: "claude", inside: id }] : [];
      }),
    ];
  }

  // Each conversation of Codex, with its file. The name begins with the time of its start.
  async function codexThreads(folder: string) {
    const found = new Map<string, string>();
    for (const name of ["archived_sessions", "sessions"]) {
      const root = join(folder, name);
      const files = await namesIn(root, true).catch(orNothing([]));
      for (const file of files) {
        const id = basename(file).match(/^rollout-.*?([\da-f-]{36})\.jsonl$/);
        if (id) found.set(id[1], join(root, file));
      }
    }
    return found;
  }

  async function codexFiles(
    wanted: string[],
    threads: Map<string, string>,
  ): Promise<Map<string, RecordFile[]>> {
    const roots = wanted.filter((id) => threads.has(id));
    const nameOf = (id: string) => basename(threads.get(id)!);
    const first = roots.map(nameOf).sort().at(0);
    // An agent starts after the one that started it.
    const later = [...threads.keys()].filter(
      (id) => first !== undefined && nameOf(id) >= first,
    );
    await inBatches(
      later.filter((id) => !heads.has(id)),
      async (id) => {
        const head = await readHead(disk, threads.get(id)!).catch(
          () => undefined,
        );
        if (head) heads.set(id, head);
      },
    );
    const children = Map.groupBy(later, (id) => heads.get(id)?.parent);
    const filesOf = (id: string, inside?: string): RecordFile[] => [
      {
        ...{ key: id, path: threads.get(id)!, provider: "codex", inside },
        start: heads.get(id)?.start,
      },
      ...(children.get(id) ?? []).flatMap((child) => filesOf(child, child)),
    ];
    // Without its first line, nobody knows which lines are its own.
    return new Map(
      roots.filter((id) => heads.has(id)).map((id) => [id, filesOf(id)]),
    );
  }

  // The files of these conversations, by the tool that wrote them.
  const searches = new Map<
    Provider,
    (folder: string, wanted: string[]) => Promise<Map<string, RecordFile[]>>
  >([
    [
      "claude",
      async (folder, wanted) => {
        const files = new Map<string, RecordFile[]>();
        const sessions = await claudeSessions(folder);
        await inBatches(
          wanted.filter((id) => sessions.has(id)),
          async (id) =>
            void files.set(id, await claudeFiles(id, sessions.get(id)!)),
        );
        return files;
      },
    ],
    [
      "codex",
      async (folder, wanted) => codexFiles(wanted, await codexThreads(folder)),
    ],
  ]);

  return {
    // The files of each agent, with those of the agents that it started itself.
    async locate(records: AgentRecord[]): Promise<Map<AgentRecord, Located>> {
      const located = new Map<AgentRecord, Located>();
      const folderOf = ({ agentId, home: own, provider }: AgentRecord) => {
        const computer = computerOf(agentId);
        const base = computer ? homeOn(computer) : home;
        const folder = own ?? (base && join(base, "." + provider));
        // Nobody knows where to look before the first answer of that computer.
        return folder ? placeOn(computer, folder) : "";
      };
      const groups = Map.groupBy(
        records,
        (r) => r.provider + " " + folderOf(r),
      );
      for (const [group, records] of groups) {
        const [{ provider }] = records;
        const folder = group.slice(provider.length + 1);
        const search = searches.get(provider);
        let files = new Map<string, RecordFile[]>();
        let unlisted: true | undefined;
        try {
          const wanted = records.flatMap((r) => r.sessions);
          if (!folder) unlisted = true;
          else if (search) files = await search(folder, wanted);
        } catch {
          unlisted = true;
        }
        for (const record of records)
          located.set(record, {
            files: record.sessions.flatMap((id) => files.get(id) ?? []),
            missing: record.sessions.filter((id) => !files.has(id)),
            unlisted,
            unknown: !search || undefined,
          });
      }
      return located;
    },
    // Reads what was added since `known`, and gives it in parts. Each part has the state
    // that follows it, so a read that stops goes on from there.
    async read(
      file: RecordFile,
      known: ReadState | undefined,
      save: (found: Found, state: ReadState) => void,
    ) {
      // One that was read before Ducky counted the compactions is read once more.
      const before = file.inside || known?.compactions ? known : undefined;
      const found = await infoOf(disk, file.path, { follow: true }).catch(
        orNothing(undefined),
      );
      if (!found || found.size === before?.offset) return;
      const { markers, read } = formats.get(file.provider)!;
      // One that is smaller was cut or written again.
      const state: ReadState =
        before && before.offset < found.size
          ? { ...before }
          : { offset: 0, ...(!file.inside && { compactions: true }) };
      const path = await disk.real(file.path);
      let size = chunkSize;
      while (state.offset < found.size) {
        const length = Math.min(size, found.size - state.offset);
        const { bytes: chunk } = await disk.read(path, {
          ...{ start: state.offset, limit: length },
        });
        const end = chunk.lastIndexOf(10) + 1;
        const isLast =
          state.offset + chunk.length >= found.size || !chunk.length;
        if (!end && !isLast) {
          size *= 2;
          continue;
        }
        const messages: RecordMessage[] = [];
        const compactions: RecordCompaction[] = [];
        for (const line of linesWith(chunk.subarray(0, end), markers))
          try {
            const item = read(JSON.parse(line) as Line, file, state);
            if (!item) continue;
            if ("model" in item) messages.push(item);
            else compactions.push(item);
          } catch {
            state.failed = true;
          }
        state.offset += end;
        if (end) save({ messages, compactions }, { ...state });
        // The end of the last line is not written yet.
        if (isLast) break;
      }
    },
  };
}

export type Records = ReturnType<typeof openRecords>;
