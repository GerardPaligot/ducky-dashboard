// The one place that knows where Ducky is and with what this command may ask it, and the
// only code that calls it.
import { once } from "node:events";
import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import {
  Agent,
  request,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type ServerResponse,
} from "node:http";
import { z } from "zod";
import {
  actionHeader,
  callerHeader,
  writeCaller,
  type Signs,
} from "../shared/caller.ts";
import {
  addressHeader,
  commandVersion,
  versionHeader,
} from "../shared/command-version.ts";
import { doorsOf, isOwn, isTaken } from "./doors.ts";
import { clean } from "./clean.ts";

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

export const noDatabase =
  "Set DUCKY_DB to the database of this Ducky, so that the command does not ask another one.";

// An empty variable counts as not set.
function socketOf(env: Env) {
  if (
    !env.DUCKY_SOCKET &&
    !env.DUCKY_DB &&
    (env.DUCKY_PORT || env.DUCKY_ADDRESS)
  )
    throw new Failed(2, noDatabase);
  const command =
    env.DUCKY_SOCKET ||
    doorsOf(env.DUCKY_DB || undefined, env.HOME || undefined).command;
  if (isTaken(command))
    throw new Failed(
      1,
      "Another account of this computer has the folder of the socket of Ducky, so nothing was sent.",
    );
  return command;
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
  const socket = socketOf(env);
  const file = keyFile ?? (env.DUCKY_KEY_FILE || undefined);
  const name = keyFile === undefined ? "DUCKY_KEY_FILE" : "--key";
  let known: string | undefined;
  return {
    address,
    // Without a variable that says it, only Ducky knows the address of its page.
    isGuess: !env.DUCKY_ADDRESS && !env.DUCKY_PORT,
    socket,
    hasKey: file !== undefined,
    // Read only when something is sent, so that a wrong path never reads it.
    key: () =>
      file === undefined ? undefined : (known ??= readKey(file, name)),
  };
}

type Reply = { status: number; bytes: Buffer; type: string; version?: string };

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
  const { address, hasKey, isGuess, key, socket } = where(env, keyFile);
  let page = address;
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
      isRead,
      limit = 30 * seconds,
    }: {
      body?: string | Buffer;
      // Everybody may read it, so nobody has to look for the agent. This costs time on a Mac.
      isRead?: true;
      limit?: number;
    } = {},
  ) {
    const authorization = key();
    const caller = isRead ? undefined : writeCaller(await signs());
    return new Promise<Reply>((resolve, reject) => {
      if (!isOwn(socket)) return reject(silent());
      const sent = request(
        address + path,
        {
          socketPath: socket,
          method: body === undefined ? "GET" : "POST",
          headers: {
            // The Ducky of another computer compares it with its own address.
            host: new URL(address).host,
            [versionHeader]: commandVersion,
            ...(caller && { [callerHeader]: caller }),
            [actionHeader]: action,
            ...(authorization && { authorization }),
            ...(body !== undefined && { "content-type": "application/json" }),
          },
          signal: AbortSignal.timeout(limit),
        },
        async (response) => {
          try {
            const parts: Buffer[] = [];
            for await (const part of response) parts.push(part);
            const said = response.headers[versionHeader.toLowerCase()];
            const own = response.headers[addressHeader.toLowerCase()];
            if (isGuess && typeof own === "string") page = own;
            resolve({
              status: response.statusCode ?? 0,
              bytes: Buffer.concat(parts),
              type: response.headers["content-type"] ?? "",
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

  // Rejects when an agent runs this that Ducky started.
  const mayAct = async () =>
    void (await parsed(await send("/api/command"), z.object({})));

  return {
    // Of the page, for a link.
    get address() {
      return page;
    },
    hasKey,
    mayAct,
    // What Ducky knows, and the same as it came.
    read: async <Schema extends z.ZodType>(path: string, schema: Schema) =>
      parsed(await send(path, { isRead: true }), schema),
    // What only the owner may read, so Ducky also gets who asks.
    readOwn: async <Schema extends z.ZodType>(path: string, schema: Schema) =>
      (await parsed(await send(path), schema)).value,
    // The same, with the answer as it came.
    readWhole: async <Schema extends z.ZodType>(path: string, schema: Schema) =>
      parsed(await send(path), schema),
    async picture(path: string) {
      const reply = await send(path);
      if (reply.status !== 200) await parsed(reply, z.never());
      return reply;
    },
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
    // Changes something.
    async change<Schema extends z.ZodType>(
      path: string,
      body: unknown,
      schema: Schema,
      limit?: number,
    ): Promise<z.infer<Schema>> {
      if (!hasKey) await mayAct();
      const sent = { body: JSON.stringify(body), limit };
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

// What only needs to know if the service answers, and with what. It waits for nothing else.
export async function askSocket({
  headers = {},
  path,
  signal,
  socket,
}: {
  headers?: OutgoingHttpHeaders;
  path: string;
  signal?: AbortSignal;
  socket: string;
}): Promise<{ ok: boolean; text: string }> {
  if (!isOwn(socket)) throw Error("No socket of this account is there.");
  const sent = request({
    ...{ socketPath: socket, path, signal },
    headers: { [versionHeader]: commandVersion, ...headers },
  }).end();
  try {
    const [answer] = (await once(sent, "response")) as [IncomingMessage];
    let text = "";
    for await (const part of answer.setEncoding("utf8")) text += part;
    return { ok: answer.statusCode === 200, text };
  } catch (error) {
    // Its own error hides that the time was over.
    throw signal?.aborted ? signal.reason : error;
  }
}

// How a request of the dashboard ended without an answer: it never left, or nobody knows.
export type Away = "not sent" | "lost";

// These are about one connection.
const ofConnection = ["connection", "keep-alive", "transfer-encoding"];

const open = new Agent({ keepAlive: true });

// Gives a request to the service as it came, and its answer back, without reading either. A
// change has a connection of its own, because one that was kept can close just as it is sent,
// and then nobody knows if it arrived.
export function pass(
  req: IncomingMessage,
  res: ServerResponse,
  {
    headers,
    path,
    receive = (given) => given,
    socket,
  }: {
    headers: OutgoingHttpHeaders;
    path: string;
    // What the answer says to the browser.
    receive?: (
      given: IncomingHttpHeaders,
      status: number,
    ) => OutgoingHttpHeaders;
    socket: string;
  },
): Promise<Away | undefined> {
  const isRead = req.method === "GET";
  const attempt = (again: boolean) =>
    new Promise<Away | undefined>((resolve) => {
      if (!isOwn(socket)) return resolve("not sent");
      let arrived = false;
      const sent = request({
        ...{ socketPath: socket, path, headers, method: req.method },
        agent: isRead ? open : false,
      });
      const stop = () => sent.destroy();
      sent.on("socket", (to) => {
        if (to.connecting) to.once("connect", () => (arrived = true));
        else arrived = true;
      });
      sent.on("response", (answer) => {
        const given = Object.fromEntries(
          Object.entries(answer.headers).filter(
            ([name]) => !ofConnection.includes(name),
          ),
        );
        const status = answer.statusCode ?? 502;
        res.writeHead(status, receive(given, status));
        answer.pipe(res);
        // A part of an answer must not look like a whole one.
        answer.on("error", () => res.destroy());
        answer.on("end", () => resolve(undefined));
        answer.on("close", () => resolve(undefined));
      });
      sent.on("error", () => {
        res.off("close", stop);
        if (res.headersSent) {
          res.destroy();
          resolve(undefined);
        } else if (again && sent.reusedSocket) resolve(attempt(false));
        else resolve(arrived ? "lost" : "not sent");
      });
      res.once("close", stop);
      if (isRead) sent.end();
      else req.pipe(sent);
    });
  return attempt(isRead);
}
