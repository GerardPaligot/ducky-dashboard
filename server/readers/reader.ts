import { z } from "zod";
import { type Usage } from "../../shared/prices.ts";
import { type Provider } from "../../shared/schema/tools.ts";
import { type Disk, isMissing } from "../computers/disk.ts";

// What the reader of each tool gives. Only the numbers, the model, the time and the IDs of a
// conversation leave a reader.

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
  // Its tool names the conversation, and has no file for it.
  gone?: true;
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
  // read before Ducky counted them, for a helper agent, whose context is its own, and for
  // a file with rows, which does not say them.
  compactions: z.literal(true).optional(),
  // The next two are for a file with rows, whose `offset` is a row and not a byte. The last
  // request that was counted. When it is gone, the conversation was changed before it.
  last: z.object({ step: z.int().min(0), id: z.string() }).optional(),
  // The name of each model number of this conversation.
  models: z.record(z.string(), z.string()).optional(),
});

export type ReadState = z.infer<typeof readState>;

export interface Reader {
  // In the home, such as ".claude". Not always the name of the tool.
  folder: string;
  // The files of these conversations. `folders` has the usual one first.
  find(folders: string[], wanted: string[]): Promise<Map<string, RecordFile[]>>;
  // Reads what was added since `known`, and gives it in parts. Each part has the state
  // that follows it, so a read that stops goes on from there.
  read(
    file: RecordFile,
    known: ReadState | undefined,
    save: (found: Found, state: ReadState) => void,
  ): Promise<void>;
}

export interface Means {
  disk: Disk;
  // Writes a line in the log of Ducky.
  note: (text: string) => void;
}

// The records do not have the known format, so no later read of this version can help.
export class UnknownFormat extends Error {
  constructor() {
    super("Unknown format");
  }
}

export const orNothing =
  <T>(nothing: T) =>
  (error: unknown) => {
    if (isMissing(error)) return nothing;
    throw error;
  };

export const namesIn = async (disk: Disk, folder: string, recursive = false) =>
  (await disk.list(folder, { recursive })).map(({ name }) => name);
