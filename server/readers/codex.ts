import { basename, join } from "node:path";
import { z } from "zod";
import { type Disk } from "../computers/disk.ts";
import { inBatches } from "../sources/cache.ts";
import { count, type Format, readLines, time } from "./lines.ts";
import {
  type Means,
  namesIn,
  orNothing,
  type Reader,
  type RecordFile,
  UnknownFormat,
} from "./reader.ts";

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

const format: Format = {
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
    if (input < 0) throw new UnknownFormat();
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

export function codex({ disk }: Means): Reader {
  // The first line of a file never changes.
  const heads = new Map<string, Head>();

  // Each conversation of Codex, with its file. The name begins with the time of its start.
  async function codexThreads(folder: string) {
    const found = new Map<string, string>();
    for (const name of ["archived_sessions", "sessions"]) {
      const root = join(folder, name);
      const files = await namesIn(disk, root, true).catch(orNothing([]));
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

  return {
    folder: ".codex",
    find: async ([folder], wanted) =>
      codexFiles(wanted, await codexThreads(folder)),
    read: readLines(disk, format),
  };
}
