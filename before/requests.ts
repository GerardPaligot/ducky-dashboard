// What an agent from before the two services still sends to the port of the page. See
// `README.md` for when it goes.
import { type IncomingMessage, type OutgoingHttpHeaders } from "node:http";

const passed = [
  ...["authorization", "content-type", "content-length"],
  ...["x-ducky-command", "x-ducky-caller", "x-ducky-action"],
];

// The headers for the socket of the command, when an agent calls with `curl` and its key. A
// browser always has one of the refused ones, or no key.
export function asAgent(
  { headers }: IncomingMessage,
  origin: string,
): OutgoingHttpHeaders | undefined {
  const { host } = new URL(origin);
  if (
    headers.host !== host ||
    !/^Bearer \S+$/i.test(headers.authorization ?? "") ||
    headers.origin !== undefined ||
    headers["sec-fetch-site"] !== undefined ||
    headers.cookie !== undefined
  )
    return;
  return {
    host,
    ...Object.fromEntries(
      passed.flatMap((name) => (headers[name] ? [[name, headers[name]]] : [])),
    ),
  };
}

// The update script of a version from before asks this to know if the new one works. A browser
// always says from which site a request comes.
export const isOldUpdate = ({ headers, method, url }: IncomingMessage) =>
  method === "GET" &&
  url === "/api/snapshot" &&
  ["sec-fetch-site", "origin", "cookie", "authorization"].every(
    (name) => headers[name] === undefined,
  );

// A page from before the calls had names asks this to know when to load itself again.
export const isOldPage = ({ method, url }: IncomingMessage) =>
  method === "GET" && url === "/api/update";
