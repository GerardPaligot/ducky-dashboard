import { z } from "zod";
import { type Disk, infoOf } from "../computers/disk.ts";
import {
  orNothing,
  type Reader,
  type ReadState,
  type RecordCompaction,
  type RecordFile,
  type RecordMessage,
} from "./reader.ts";

// Reads a file that has one JSON object on each line.

// Small enough that the other work of the server goes on between two of them.
const chunkSize = 1024 * 1024;

export const count = z.int().min(0);
export const time = z.iso
  .datetime({ offset: true })
  .transform((at) => new Date(at).toISOString());

type Line = {
  type?: unknown;
  subtype?: unknown;
  payload?: { type?: unknown } | null;
};

export interface Format {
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

export const readLines =
  (disk: Disk, { markers, read }: Format): Reader["read"] =>
  async (file, known, save) => {
    // One that was read before Ducky counted the compactions is read once more.
    const before = file.inside || known?.compactions ? known : undefined;
    const found = await infoOf(disk, file.path, { follow: true }).catch(
      orNothing(undefined),
    );
    if (!found || found.size === before?.offset) return;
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
      const isLast = state.offset + chunk.length >= found.size || !chunk.length;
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
  };
