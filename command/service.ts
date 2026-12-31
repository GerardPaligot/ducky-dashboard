// The one place that knows where Ducky is and with what this command may ask it, and the
// only code that calls it.
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { z } from "zod";

// The exit code: 1 for a refusal or no answer, 2 for wrong arguments.
export class Failed extends Error {
  readonly code: 1 | 2;
  constructor(code: 1 | 2, sentence: string) {
    super(sentence);
    this.code = code;
  }
}

type Env = Record<string, string | undefined>;

export function where(env: Env): { address: string; key?: string } {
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
  if (!env.DUCKY_KEY_FILE) return { address };
  let line = "";
  try {
    line = readFileSync(env.DUCKY_KEY_FILE, "utf8");
  } catch {
    // It has no key either.
  }
  const key = /^Authorization: (Bearer \S+)\n?$/.exec(line)?.[1];
  if (!key)
    throw new Failed(1, "The file in DUCKY_KEY_FILE has no key of Ducky.");
  return { address, key };
}

export function openService(env: Env) {
  const { address, key } = where(env);
  const silent = () =>
    new Failed(
      1,
      `Ducky does not answer at ${address}, so start it with npm run setup, or with npm start for a copy of your own, then try again.`,
    );

  // A key goes with every request, so that Ducky decides what it opens.
  function ask(path: string, headers: Record<string, string>, body?: unknown) {
    return new Promise<unknown>((resolve, reject) => {
      const sent = request(
        address + path,
        {
          method: body === undefined ? "GET" : "POST",
          headers: {
            ...(key && { authorization: key }),
            ...(body !== undefined && { "content-type": "application/json" }),
            ...headers,
          },
          timeout: 30_000,
        },
        async (response) => {
          try {
            let text = "";
            for await (const part of response) text += part;
            const answer = JSON.parse(text);
            if (response.statusCode === 200) return resolve(answer);
            const { error } = z.object({ error: z.string() }).parse(answer);
            reject(new Failed(1, error));
          } catch {
            reject(silent());
          }
        },
      );
      sent.on("timeout", () => sent.destroy());
      sent.on("error", () => reject(silent()));
      sent.end(body === undefined ? undefined : JSON.stringify(body));
    });
  }

  return {
    // Changes something, as the page does when there is no key.
    async change<Schema extends z.ZodType>(
      path: string,
      body: unknown,
      schema: Schema,
    ): Promise<z.infer<Schema>> {
      const headers: Record<string, string> = {};
      if (!key) {
        const { csrf } = z
          .object({ csrf: z.string() })
          .catch({ csrf: "" })
          .parse(await ask("/api/relay", {}));
        headers.origin = address;
        headers["x-ducky-token"] = csrf;
      }
      const parsed = schema.safeParse(await ask(path, headers, body));
      if (parsed.success) return parsed.data;
      throw new Failed(
        1,
        "Ducky answered something else. Use the command of its own version.",
      );
    },
  };
}

export type Service = ReturnType<typeof openService>;
