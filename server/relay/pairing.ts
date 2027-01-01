// What Ducky and a new computer say to each other, over a connection whose key is the
// secret of a link: one line of JSON for each message.
import { type Duplex } from "node:stream";
import { z } from "zod";
import { isLong } from "../../relay/wire.ts";
import { computerName } from "../../shared/schema/computers.ts";
import { pairingId } from "../../shared/schema/basics.ts";
import { relayKind } from "../../shared/schema/relay.ts";

const longest = 4_096;

export const long = z.string().refine(isLong);

// 1. Ducky says who it is, and what the computer will do.
export const hello = z.object({
  ducky: z.string().min(1).max(300),
  kind: relayKind,
});

// 2. The computer gives the key that it made.
export const request = z.strictObject({
  id: pairingId,
  name: computerName,
  secret: long,
  doorHash: long,
});

// 3. Ducky saved it, or changed nothing.
export const verdict = z.object({ ok: z.boolean() });

export const writeLine = (stream: Duplex, value: unknown) =>
  void stream.write(JSON.stringify(value) + "\n");

// Rejects when the connection ends first, or when the line is too long or wrong.
export async function readLine<Schema extends z.ZodType>(
  stream: Duplex,
  schema: Schema,
): Promise<z.infer<Schema>> {
  const line = await new Promise<string>((resolve, reject) => {
    const parts: Buffer[] = [];
    let length = 0;
    const settle = (act: () => void) => {
      stream.off("data", read).off("close", failed).off("end", failed);
      stream.pause();
      act();
    };
    const failed = () => settle(() => reject(Error("There is no whole line.")));
    const read = (part: Buffer) => {
      const at = part.indexOf("\n");
      const own = at < 0 ? part : part.subarray(0, at);
      length += own.length;
      parts.push(own);
      if (length > longest) return failed();
      if (at < 0) return;
      const more = part.subarray(at + 1);
      settle(() => {
        if (more.length) stream.unshift(more);
        resolve(Buffer.concat(parts).toString());
      });
    };
    if (stream.destroyed || stream.readableEnded) return failed();
    stream.on("data", read).on("close", failed).on("end", failed);
    // The line before it paused the stream.
    stream.resume();
  });
  return schema.parse(JSON.parse(line));
}
