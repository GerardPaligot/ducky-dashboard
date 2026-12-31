// What Ducky, the other computers and the relay agree on. The relay runs alone in its
// container, so this file imports only Node.
import { createHash, randomBytes } from "node:crypto";

// The address of Ducky or the ID of a call follows the last two.
export const paths = {
  ducky: "/v1/ducky",
  answer: "/v1/answer/",
  call: "/v1/call/",
};

export const messageLimit = 65_536;
export const doorsLimit = 64;

export const hashOf = (text: string) =>
  createHash("sha256").update(text).digest("base64url");

export const random = (bytes: number) =>
  randomBytes(bytes).toString("base64url");

// 32 bytes in base64url: a key, a secret or a hash.
export const isLong = (value: unknown): value is string =>
  typeof value === "string" && /^[\w-]{43}$/.test(value);

// 16 bytes in base64url: a door or an ID.
export const isShort = (value: unknown): value is string =>
  typeof value === "string" && /^[\w-]{22}$/.test(value);

type Sender = {
  send(
    data: Buffer | string,
    options: { binary: boolean },
    done: (error?: Error) => void,
  ): void;
};

// The connection of a call has only binary messages, and that of a Ducky only text. `done`
// hears of a failure, which would else be thrown.
export const passTo = (
  ws: Sender,
  data: Buffer | string,
  done: (error?: Error) => void = () => {},
) => ws.send(data, { binary: typeof data !== "string" }, done);
