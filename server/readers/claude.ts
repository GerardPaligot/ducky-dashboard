import { basename, join } from "node:path";
import { z } from "zod";
import { inBatches } from "../sources/cache.ts";
import { count, type Format, readLines, time } from "./lines.ts";
import {
  type Means,
  namesIn,
  orNothing,
  type Reader,
  type RecordFile,
} from "./reader.ts";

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

const format: Format = {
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

export function claude({ disk }: Means): Reader {
  // Each conversation of Claude Code, with its folder.
  async function claudeSessions(folder: string) {
    const root = join(folder, "projects");
    const found = new Map<string, string>();
    await Promise.all(
      (await namesIn(disk, root).catch(orNothing([]))).map(async (name) => {
        const project = join(root, name);
        for (const file of await namesIn(disk, project).catch(orNothing([])))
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
    const inside = await namesIn(disk, join(own, "subagents"), true).catch(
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

  return {
    folder: ".claude",
    async find([folder], wanted) {
      const files = new Map<string, RecordFile[]>();
      const sessions = await claudeSessions(folder);
      await inBatches(
        wanted.filter((id) => sessions.has(id)),
        async (id) =>
          void files.set(id, await claudeFiles(id, sessions.get(id)!)),
      );
      return files;
    },
    read: readLines(disk, format),
  };
}
