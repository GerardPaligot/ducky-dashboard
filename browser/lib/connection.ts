import { type z } from "zod";
import { setWays } from "../../services/ways.ts";
import { setToolNames } from "../../shared/tool-names.ts";
import { pageHeader, tokenHeader } from "../../shared/dashboard-headers.ts";
import {
  addressOf,
  type PageCall,
  type PageChange,
  type PageRead,
  type Values,
} from "../../shared/page-calls.ts";
import { accountRef, type AccountRef } from "../../shared/schema/quotas.ts";
import { snapshot } from "../../shared/schema/snapshot.ts";
import { screenshotPath } from "../../shared/screenshots.ts";
import { answer } from "../demo/server.ts";

// Ducky listens on 127.0.0.1 for the Mac and on a public address for paired devices.
export const remote = location.hostname !== "127.0.0.1";

export const demoMode = new URLSearchParams(location.search).has("demo");

// Where this browser keeps a choice. The demo has its own.
export const stored = (name: string) =>
  `ducky.${demoMode ? "demo" : "live"}.${name}`;

// When Ducky changed something, by its own clock, and in which of its runs.
export type Changed = { run: string; at: number };

// Ducky answered that it did not do what the page asked.
export class Refused extends Error {
  status: number;
  changed?: Changed;
  // The task whose text the owner has to confirm first.
  confirm?: string;
  // The one of this Mac that is missing on another computer. The page adds its name.
  account?: AccountRef;
  constructor(
    status: number,
    message: string,
    {
      account,
      changed,
      confirm,
    }: { account?: AccountRef; changed?: Changed; confirm?: string } = {},
  ) {
    super(message);
    this.status = status;
    this.changed = changed;
    this.confirm = confirm;
    this.account = account;
  }
}

// Nothing happened. After another error of Ducky, only its real state can tell.
export const isRefusal = (error: unknown) =>
  error instanceof Refused && error.status < 500;

// What the error of a change says.
export const failureOf = (error: unknown) => ({
  refused: isRefusal(error),
  ...(error instanceof Refused && {
    reason: error.message || undefined,
    changed: error.changed,
    confirm: error.confirm,
    account: error.account,
  }),
});

// Nobody answered. The gateway answers 503 when the Mac does not.
export class Unreachable extends Error {}

// The page token, which comes with each answer to a read. Every change needs it.
let token = "";

// Whether each part on screen is from before the restart of Ducky.
const checking = { overview: false, project: false };

export function setChecking(part: keyof typeof checking, value?: boolean) {
  checking[part] = !!value;
}

// These change nothing that the page could show wrong.
const whileChecking: string[] = [
  ...["pair", "remove-device", "change-notifications", "install-update"],
  "/api/prompts",
] satisfies Change[];

// An address of the service, which the page still calls by itself.
type Direct = string & {};
export type Change = PageChange | Direct;
const whereIs = (call: string, values?: object) =>
  call.startsWith("/api/")
    ? call
    : addressOf(call as PageCall, values as never);

// Every request of the page passes here, so the demo needs no other switch.
const ask = (address: string, { headers, ...init }: RequestInit) =>
  demoMode
    ? answer(address, init)
    : fetch(address, { ...init, headers: { ...headers, ...version() } });

// The dashboard refuses a page that an update replaced.
function version(): Record<string, string> {
  const entry = globalThis.document
    ?.querySelector('script[type="module"][src]')
    ?.getAttribute("src");
  return entry ? { [pageHeader]: entry } : {};
}

// Absent in the demo, and when no route ran.
function changedOf({ headers }: Response): Changed | undefined {
  const [run, at] = headers.get("X-Ducky-Changed")?.split(" ") ?? [];
  return run && at ? { run, at: Number(at) } : undefined;
}

async function bodyOf(response: Response, failure: string) {
  const away = response.status === 503;
  const body = await response.json().catch((error) => {
    if (!away) throw error;
    return {};
  });
  if (response.ok) return body;
  const reason = typeof body.error === "string" ? body.error : failure;
  throw away
    ? new Unreachable(reason)
    : new Refused(response.status, reason, {
        changed: changedOf(response),
        confirm: body.confirm,
        account: accountRef.safeParse(body.account).data,
      });
}

export async function read<
  Schema extends z.ZodType,
  Name extends PageRead = never,
>(
  call: Name | Direct,
  schema: Schema,
  {
    values,
    signal,
    failure = "Cannot read this from Ducky.",
  }: { values?: Values<Name>; signal?: AbortSignal; failure?: string } = {},
): Promise<z.infer<Schema>> {
  const response = await ask(whereIs(call, values), { signal }).catch(
    (error) => {
      throw signal?.aborted ? error : new Unreachable(error.message);
    },
  );
  const body = await bodyOf(response, failure);
  token = response.headers.get(tokenHeader) ?? token;
  // The projects of the demo have names for IDs, which the schemas refuse.
  return demoMode ? body : schema.parse(body);
}

// With `now`, Ducky reads its sources again before it answers.
export async function readSnapshot(signal: AbortSignal, now: boolean) {
  const data = await read("overview", snapshot, { values: { now }, signal });
  setChecking("overview", data.refresh?.checking);
  // Before the page writes a prompt.
  setWays(data.ways ?? {});
  setToolNames(data.toolNames ?? {});
  return data;
}

// Sends a change, and says when Ducky made it. Nothing else in the page sends one.
export async function sendChange(
  call: Change,
  value: unknown,
  failure = "Could not save your changes.",
  signal?: AbortSignal,
) {
  if ((checking.overview || checking.project) && !whileChecking.includes(call))
    throw new Refused(
      409,
      "Ducky is still checking what changed. Try again in a moment.",
    );
  const response = await ask(whereIs(call), {
    method: "POST",
    headers: { "Content-Type": "application/json", [tokenHeader]: token },
    body: JSON.stringify(value),
    signal,
  });
  return {
    body: await bodyOf(response, failure),
    changed: changedOf(response),
  };
}

export const send = async (call: Change, value: unknown, failure?: string) =>
  (await sendChange(call, value, failure)).body;

// Where the browser loads an image or a video. Those of the demo are its own.
export const sourceOf = (src: string) =>
  src.startsWith(screenshotPath)
    ? addressOf("screenshot", { id: src.slice(screenshotPath.length) })
    : src;
