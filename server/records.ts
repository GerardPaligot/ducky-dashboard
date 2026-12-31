import { homedir } from "node:os";
import { join } from "node:path";
import { computerOf, type ComputerId, placeOn } from "../shared/places.ts";
import { type Provider } from "../shared/schema/tools.ts";
import { type Disk } from "./computers/disk.ts";
import { type AgentRecord } from "./orchestrators/index.ts";
import { antigravity } from "./readers/antigravity.ts";
import { claude } from "./readers/claude.ts";
import { codex } from "./readers/codex.ts";
import {
  type Means,
  type Reader,
  type RecordFile,
  UnknownFormat,
} from "./readers/reader.ts";

// Finds and reads what the agents used, with the reader of the tool that kept it.

export {
  readState,
  type Found,
  type ReadState,
  type RecordCompaction,
  type RecordFile,
  type RecordMessage,
} from "./readers/reader.ts";

export interface Located {
  files: RecordFile[];
  // The conversations without a file.
  missing: string[];
  // Their folder could not be listed, so there can be more to read.
  unlisted?: true;
  // Ducky cannot read the files of this tool.
  unknown?: true;
}

// Another tool has no entry, so what its agents used is unknown.
const readers = new Map<Provider, (means: Means) => Reader>([
  ["claude", claude],
  ["codex", codex],
  ["antigravity", antigravity],
]);

// Without it, no conversation of the tool has to be found.
export const hasFormat = (tool: Provider) => readers.has(tool);

// `home` has the usual folder of each provider, and `homeOn` says it for another computer.
export function openRecords(
  disk: Disk,
  home = homedir(),
  homeOn: (computer: ComputerId) => string | undefined = () => undefined,
  note: Means["note"] = () => {},
) {
  const opened = new Map(
    [...readers].map(([tool, open]) => [tool, open({ disk, note })] as const),
  );

  // Where the conversations of an agent can be, the usual folder first.
  function foldersOf({ agentId, also = [], home: own, provider }: AgentRecord) {
    const computer = computerOf(agentId);
    const base = computer ? homeOn(computer) : home;
    const usual = opened.get(provider)?.folder ?? "." + provider;
    const folder = own ?? (base && join(base, usual));
    // Nobody knows where to look before the first answer of that computer.
    if (!folder) return [];
    return [folder, ...also].map((path) => placeOn(computer, path));
  }

  const read: Reader["read"] = (file, known, save) =>
    opened.get(file.provider)!.read(file, known, save);

  return {
    // The files of each agent, with those of the agents that it started itself.
    async locate(records: AgentRecord[]): Promise<Map<AgentRecord, Located>> {
      const located = new Map<AgentRecord, Located>();
      const groups = Map.groupBy(records, (r) =>
        JSON.stringify([r.provider, ...foldersOf(r)]),
      );
      for (const records of groups.values()) {
        const [first] = records;
        const folders = foldersOf(first);
        const reader = opened.get(first.provider);
        let files = new Map<string, RecordFile[]>();
        let unlisted: true | undefined;
        let unknown = !reader || undefined;
        try {
          const wanted = records.flatMap((r) => r.sessions);
          if (!folders.length) unlisted = true;
          else if (reader) files = await reader.find(folders, wanted);
        } catch (error) {
          if (error instanceof UnknownFormat) unknown = true;
          else unlisted = true;
        }
        for (const record of records) {
          const named = record.sessions.flatMap((id) => files.get(id) ?? []);
          located.set(record, {
            files: named.filter((file) => !file.gone),
            missing: [
              ...record.sessions.filter((id) => !files.has(id)),
              ...named.flatMap((file) => (file.gone ? file.key : [])),
            ],
            ...{ unlisted, unknown },
          });
        }
      }
      return located;
    },
    read,
  };
}

export type Records = ReturnType<typeof openRecords>;
