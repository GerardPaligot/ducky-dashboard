// A service of a test that the command asks, on a socket of its own.
import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";
import { join } from "node:path";
import { type TestContext } from "node:test";
import { folder } from "../testing/folder.ts";

const named = (socket: string) => ({
  ...{ DUCKY_ADDRESS: "http://127.0.0.1:1", DUCKY_SOCKET: socket },
});

// The variables of a command that finds nobody.
export const silent = named(join(folder("s"), "none.sock"));

export async function answering(t: TestContext, answer: RequestListener) {
  const socket = join(folder("s"), "one.sock");
  const server = createServer(answer).listen(socket);
  t.after(() => server.close());
  await once(server, "listening");
  return named(socket);
}
