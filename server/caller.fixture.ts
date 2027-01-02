import { once } from "node:events";
import { request } from "node:http";
import { duplexPair, type Duplex } from "node:stream";
import { callerHeader, actionHeader } from "../shared/caller.ts";
import { commandVersion, versionHeader } from "../shared/command-version.ts";

// A request as the command sends it, for the agent that `caller` names.
export type Sent = {
  method?: string;
  path: string;
  // What the header says. Null for a command that is older than the header.
  caller?: string | null;
  action?: string;
  key?: string;
  body?: object;
  // From another computer, whose connection Ducky gets.
  connect?: (near: Duplex) => void;
};

export async function command(
  { origin, socket }: { origin: string; socket?: string },
  {
    action = "pair",
    body = {},
    caller = "none",
    connect,
    key,
    method = "GET",
    path,
  }: Sent,
): Promise<{ status: number; body: any }> {
  const [far, near] = duplexPair();
  const sent = request(origin + path, {
    ...{ method, socketPath: connect ? undefined : socket },
    ...(connect ? { createConnection: () => far as never } : { agent: false }),
    headers: {
      [versionHeader]: commandVersion,
      [actionHeader]: action,
      ...(caller !== null && { [callerHeader]: caller }),
      ...(key && { authorization: "Bearer " + key }),
      ...(method === "POST" && { "content-type": "application/json" }),
    },
  });
  connect?.(near);
  sent.end(method === "POST" ? JSON.stringify(body) : undefined);
  const [response] = await once(sent, "response");
  let text = "";
  for await (const part of response) text += part;
  far.destroy();
  return { status: response.statusCode, body: JSON.parse(text) };
}
