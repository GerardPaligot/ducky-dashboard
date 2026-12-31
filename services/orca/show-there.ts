import { execFile } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { createConnection } from "node:net";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { Refusal } from "../../server/refusal.ts";

// Shows an agent of another computer in the Orca of this Mac. It only shows: it starts, wakes
// and writes nothing.
//
// `terminal.reveal` is a request that Orca keeps for itself, because no public command does it:
// - `orca open` looks only among the workspaces of this Mac.
// - `orca worktree activate` asks the Orca of the other computer, which can have no window.
// - `orca terminal switch` sends this same request for a terminal, but it refuses a chat. When
//   it fails, it gives no reason and asks the other computer to show the terminal there.
// Only the button Open needs it. When Orca gets a public command for a chat of a paired
// computer, only `reveal` changes.

// What Ducky knows of the agent, with the ID that Orca gives it there.
export type Wanted = { id: string; title: string; workspace: string };

export type Desktop = {
  // A public command of the Orca of this Mac, or of a paired one.
  ask(args: string[], environment?: string): Promise<unknown>;
  // Where the Orca of this Mac keeps its data.
  folder: string;
  // Brings its window to the front.
  toFront?(): Promise<unknown>;
  // How long it can take to show something. It gives up by itself after 10 seconds.
  limit?: number;
};

const row = z.object({
  orcaSessionId: z.string().nullish(),
  paneKey: z.string(),
  worktreeId: z.string(),
});
const listed = z.object({
  truncated: z.literal(false),
  agents: z.array(z.unknown()),
});
const paired = z.object({
  environments: z.array(z.object({ id: z.string(), name: z.string() })),
});
const state = z.object({
  app: z.object({
    running: z.boolean(),
    desktopWindowStatus: z.string().optional(),
  }),
});

// Where the Orca of this Mac listens, and the key that it gives to programs of the same account.
const metadata = z.object({
  authToken: z.string().min(1),
  transports: z.array(z.object({ kind: z.string(), endpoint: z.string() })),
});
const answered = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    result: z.object({ reveal: z.object({ navigated: z.boolean() }) }),
  }),
  z.object({
    ok: z.literal(false),
    error: z.object({ code: z.string(), message: z.string().optional() }),
  }),
]);

type Shown =
  | "shown"
  // It does not have this workspace, has no window, or did not find the conversation in time.
  | "nowhere"
  | "closed"
  | "windowless"
  | "unsupported"
  | "late"
  | "unclear";

// Orca has a code for some reasons. For the others, the code is "runtime_error" and the reason is
// the message.
const codes = new Map<string, Shown>([
  ["method_not_found", "unsupported"],
  ["renderer_unavailable", "windowless"],
  ["terminal_reveal_timeout", "late"],
]);

function meaningOf(line: string): Shown | undefined {
  let frame: unknown;
  try {
    frame = JSON.parse(line);
  } catch {
    return "unclear";
  }
  // Orca sends these while it works.
  if (z.object({ _keepalive: z.unknown() }).safeParse(frame).data?._keepalive)
    return;
  const { data } = answered.safeParse(frame);
  if (!data) return "unclear";
  if (!data.ok) {
    const { code, message = "" } = data.error;
    return codes.get(code === "runtime_error" ? message : code) ?? "unclear";
  }
  return data.result.reveal.navigated ? "shown" : "nowhere";
}

// The request itself, and the only place that knows its form. Orca says "shown" for a chat that
// does not exist too, so somebody has to look for the chat first.
async function reveal(
  { folder, limit = 12_000 }: Desktop,
  pairing: string,
  { paneKey, worktreeId }: z.infer<typeof row>,
): Promise<Shown> {
  const [tabId, leafId, ...more] = paneKey.split(":");
  if (!tabId || !leafId || more.length) return "unclear";
  let text: string;
  try {
    text = await readFile(join(folder, "orca-runtime.json"), "utf8");
  } catch {
    return "closed";
  }
  let known: z.infer<typeof metadata>;
  try {
    known = metadata.parse(JSON.parse(text));
  } catch {
    return "unclear";
  }
  const endpoint = known.transports.find((t) => t.kind === "unix")?.endpoint;
  if (!endpoint) return "unclear";
  // Another account can take this place once Orca is closed, and must not get the key.
  const owner = await stat(endpoint).catch(() => undefined);
  if (owner?.uid !== process.getuid?.()) return "closed";
  return new Promise((resolve) => {
    const socket = createConnection(endpoint);
    let isSent = false;
    const end = (shown: Shown) => {
      clearTimeout(timer);
      socket.destroy();
      resolve(shown);
    };
    const timer = setTimeout(() => end("late"), limit);
    let text = "";
    socket.setEncoding("utf8");
    socket.on("connect", () => {
      isSent = true;
      const request = {
        id: crypto.randomUUID(),
        authToken: known.authToken,
        method: "terminal.reveal",
        params: {
          ...{ worktreeId, tabId, leafId },
          // The ID of a workspace does not say on which computer it is.
          executionHostId: "runtime:" + encodeURIComponent(pairing),
        },
      };
      socket.write(JSON.stringify(request) + "\n");
    });
    socket.on("data", (part: string) => {
      const lines = (text + part).split("\n");
      text = lines.pop()!;
      for (const line of lines.filter((l) => l.trim())) {
        const shown = meaningOf(line);
        if (shown) return end(shown);
      }
    });
    // Without a connection, the file is from an Orca that ended.
    // "close" always follows.
    socket.on("error", () => {});
    socket.on("close", () => end(isSent ? "unclear" : "closed"));
  });
}

// Orca can bring its window to the front by itself, and then this changes nothing. It runs only
// once Orca showed something, so it starts no Orca and makes no window.
const activate = async () => {
  if (process.platform === "darwin")
    await promisify(execFile)("/usr/bin/open", ["-a", "Orca"], {
      timeout: 5000,
    });
};

// Resolves once the conversation is on screen. Otherwise, it rejects with the reason and with
// where to look for the conversation. `computer` is what the owner calls the other one.
export async function showThere(
  desktop: Desktop,
  { computer, pairing }: { computer: string; pairing: string },
  { id, title, workspace }: Wanted,
): Promise<void> {
  const { ask, toFront = activate } = desktop;
  // Asked now, because Orca does not say when a conversation is gone. The other computer can be
  // slow, so what this Mac knows alone does not wait for it.
  const listing = ask(["agent", "list"], pairing).then(
    (v) => listed.safeParse(v).data?.agents,
    () => undefined,
  );
  const [app, pairings] = await Promise.all([
    ask(["status"]).then(
      (v) => state.safeParse(v).data?.app,
      () => undefined,
    ),
    ask(["environment", "list"]).then(
      (v) => paired.safeParse(v).data?.environments,
      () => undefined,
    ),
  ]);
  const there = pairings?.find((p) => p.id === pairing);
  const refuse = (reason: string) =>
    new Refusal(
      409,
      `${reason} Look for “${title}” in the workspace “${workspace}” in Orca on this Mac, below ${there?.name || computer}.`,
    );
  const closed = "Orca is closed on this Mac. Open it first.";
  const windowless = "Orca has no open window on this Mac. Open one first.";
  if (app?.running === false) throw refuse(closed);
  if (pairings && !there)
    throw refuse(
      `Orca on this Mac is not paired with ${computer} any more. Pair it again first.`,
    );
  const agents = await listing;
  if (!agents)
    throw refuse(
      `The Orca of ${computer} did not say if this conversation is still there.`,
    );
  // A row with another form must not hide the others, and is not a closed conversation.
  const rows = agents.map((agent) => row.safeParse(agent).data);
  const found = rows.find((a) => a?.orcaSessionId === id || a?.paneKey === id);
  if (!found && rows.every(Boolean))
    throw refuse("This conversation was closed in Orca.");
  const shown = found ? await reveal(desktop, pairing, found) : "unclear";
  switch (shown) {
    case "shown":
      // The conversation is on screen in Orca, also if its window stays behind another one.
      return void (await toFront().catch(() => {}));
    case "nowhere":
      throw refuse(
        app?.desktopWindowStatus && app.desktopWindowStatus !== "available"
          ? windowless
          : `Orca on this Mac does not have this workspace in its list of ${computer}, or could not load the conversation there.`,
      );
    case "closed":
      throw refuse(closed);
    case "windowless":
      throw refuse(windowless);
    case "unsupported":
      throw refuse(
        "This version of Orca on this Mac cannot show a conversation of another computer for Ducky.",
      );
    case "late":
      throw refuse(
        "Orca on this Mac did not answer in time. It can still show the conversation.",
      );
    case "unclear":
      throw refuse(
        "Orca on this Mac answered in a way that Ducky does not know, so the conversation is perhaps not on screen.",
      );
  }
}
