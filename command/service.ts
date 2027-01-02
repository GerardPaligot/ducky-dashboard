// The one place that knows where Ducky is and with what this command may ask it, and the
// only code that calls it.
import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { request, type OutgoingHttpHeaders } from "node:http";
import { z } from "zod";
import {
  actionHeader,
  callerHeader,
  writeCaller,
  type Signs,
} from "../shared/caller.ts";
import { commandVersion, versionHeader } from "../shared/command-version.ts";
import { clean } from "./text.ts";

// The exit code: 1 for a refusal or no answer, 2 for wrong arguments.
export class Failed extends Error {
  readonly code: 1 | 2;
  constructor(code: 1 | 2, sentence: string) {
    super(sentence);
    this.code = code;
  }
}

// Ducky answered, and said no.
export class Refused extends Failed {
  readonly status: number;
  constructor(status: number, sentence: string) {
    super(1, sentence);
    this.status = status;
  }
}

// The request can have arrived, and nobody knows what it did.
export class Lost extends Failed {}

export type Env = Record<string, string | undefined>;

const longestKeyFile = 1024;

// A failure of Node has the path, so none leaves.
function firstBytes(path: string) {
  // A pipe would wait for its other end.
  const file = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const { size } = fstatSync(file);
    if (!fstatSync(file).isFile() || size > longestKeyFile) return "";
    const bytes = Buffer.alloc(longestKeyFile);
    return bytes.toString("utf8", 0, readSync(file, bytes));
  } finally {
    closeSync(file);
  }
}

function readKey(path: string, name: string) {
  let line = "";
  try {
    line = firstBytes(path);
  } catch {
    // It has no key either.
  }
  const key = /^Authorization: (Bearer [\x21-\x7e]+)\n?$/.exec(line)?.[1];
  if (!key) throw new Failed(1, `The file in ${name} has no key of Ducky.`);
  return key;
}

export function where(env: Env, keyFile?: string) {
  const address =
    env.DUCKY_ADDRESS || `http://127.0.0.1:${env.DUCKY_PORT || 4179}`;
  if (
    !URL.canParse(address) ||
    new URL(address).protocol !== "http:" ||
    new URL(address).origin !== address
  )
    throw new Failed(
      2,
      "DUCKY_ADDRESS must look like http://127.0.0.1:4179, without a path.",
    );
  const file = keyFile ?? (env.DUCKY_KEY_FILE || undefined);
  const name = keyFile === undefined ? "DUCKY_KEY_FILE" : "--key";
  let known: string | undefined;
  return {
    address,
    // The private one on a computer that Ducky reaches with SSH.
    socket: env.DUCKY_SOCKET || undefined,
    hasKey: file !== undefined,
    // Read only when something is sent, so that a wrong path never reads it.
    key: () =>
      file === undefined ? undefined : (known ??= readKey(file, name)),
  };
}

type Reply = { status: number; bytes: Buffer; version?: string };

// Who asks, and with what.
export type Asking = {
  keyFile?: string;
  // Only read when something is sent.
  signs: () => Promise<Signs>;
  // The name of the command.
  action: string;
};

const seconds = 1000;
const refusal = z.object({ error: z.string() });

export function openService(env: Env, { action, keyFile, signs }: Asking) {
  const { address, hasKey, key, socket } = where(env, keyFile);
  const silent = () =>
    new Failed(
      1,
      hasKey
        ? "Ducky does not answer. Wait one minute, then try again."
        : `Ducky does not answer at ${address}, so start it with npm run setup, or with npm start for a copy of your own, then try again.`,
    );

  // A key goes with every request, so that Ducky decides what it opens. No redirect is
  // followed, because the key would go with it.
  async function send(
    path: string,
    {
      body,
      headers,
      isRead,
      limit = 30 * seconds,
    }: {
      body?: string | Buffer;
      headers?: OutgoingHttpHeaders;
      // Everybody may read it, so nobody has to look for the agent. This costs time on a Mac.
      isRead?: true;
      limit?: number;
    } = {},
  ) {
    const authorization = key();
    const caller = isRead ? undefined : writeCaller(await signs());
    return new Promise<Reply>((resolve, reject) => {
      const sent = request(
        address + path,
        {
          socketPath: socket,
          method: body === undefined ? "GET" : "POST",
          headers: {
            // Ducky compares it with its own address, also behind a socket.
            host: new URL(address).host,
            [versionHeader]: commandVersion,
            ...(caller && { [callerHeader]: caller }),
            [actionHeader]: action,
            ...(authorization && { authorization }),
            ...(body !== undefined && { "content-type": "application/json" }),
            ...headers,
          },
          signal: AbortSignal.timeout(limit),
        },
        async (response) => {
          try {
            const parts: Buffer[] = [];
            for await (const part of response) parts.push(part);
            const said = response.headers[versionHeader.toLowerCase()];
            resolve({
              status: response.statusCode ?? 0,
              bytes: Buffer.concat(parts),
              version: typeof said === "string" ? said : undefined,
            });
          } catch {
            reject(silent());
          }
        },
      );
      sent.on("error", () => reject(silent()));
      sent.end(body);
    });
  }

  // Why an answer has another form: one of the two is older.
  function another(version?: string) {
    const theirs = Number(version ?? 0);
    if (theirs > commandVersion)
      return new Failed(
        1,
        "This command is older than Ducky. Run npm run setup in the folder of Ducky.",
      );
    return new Failed(
      1,
      theirs < commandVersion
        ? "This Ducky is older than the command. Update Ducky, then try again."
        : "Ducky answered something else. Use the command of its own version.",
    );
  }

  async function parsed<Schema extends z.ZodType>(
    reply: Reply,
    schema: Schema,
  ): Promise<{ value: z.infer<Schema>; raw: string }> {
    const raw = reply.bytes.toString("utf8");
    let answer: unknown;
    try {
      answer = JSON.parse(raw);
    } catch {
      throw silent();
    }
    if (reply.status !== 200) {
      const { data } = refusal.safeParse(answer);
      if (!data) throw silent();
      // Ducky says this about an address that it does not have.
      if (["Not found.", "Method not allowed."].includes(data.error))
        throw another(reply.version);
      throw new Refused(reply.status, clean(data.error));
    }
    const { data, success } = schema.safeParse(answer);
    if (!success) throw another(reply.version);
    return { value: data, raw };
  }

  // Rejects when an agent runs this that Ducky started. Gives the token for a change.
  const mayAct = async () =>
    (await parsed(await send("/api/command"), z.object({ csrf: z.string() })))
      .value.csrf;

  return {
    address,
    hasKey,
    mayAct,
    // What Ducky knows, and the same as it came.
    read: async <Schema extends z.ZodType>(path: string, schema: Schema) =>
      parsed(await send(path, { isRead: true }), schema),
    // What only the owner may read, so Ducky also gets who asks.
    readOwn: async <Schema extends z.ZodType>(path: string, schema: Schema) =>
      (await parsed(await send(path), schema)).value,
    // The answer as it came, also a refusal. `path` can be a whole link of Ducky.
    async ask(path: string, body?: Buffer) {
      const url = URL.canParse(path, address)
        ? new URL(path, address)
        : undefined;
      if (url?.origin !== address || !url.pathname.startsWith("/api/"))
        throw new Failed(
          2,
          "The path must begin with /api/, or be a link of this Ducky.",
        );
      return send(url.pathname + url.search, { body, limit: 300 * seconds });
    },
    // Changes something, as the page does when there is no key.
    async change<Schema extends z.ZodType>(
      path: string,
      body: unknown,
      schema: Schema,
      limit?: number,
    ): Promise<z.infer<Schema>> {
      const headers: OutgoingHttpHeaders = {};
      if (!hasKey) {
        headers["x-ducky-token"] = await mayAct();
        headers.origin = address;
      }
      const sent = { body: JSON.stringify(body), headers, limit };
      try {
        return (await parsed(await send(path, sent), schema)).value;
      } catch (error) {
        // Only a refusal says that nothing happened.
        const isRefusal = error instanceof Refused && error.status < 500;
        throw error instanceof Failed && !isRefusal
          ? new Lost(error.code, error.message)
          : error;
      }
    },
  };
}

export type Service = ReturnType<typeof openService>;
