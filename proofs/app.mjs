import { once } from "node:events";
import { createDucky } from "../server/server.ts";

// Serves the built page with no data source, on a free port.
export async function serveApp() {
  const server = createDucky({}).local.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    base: "http://127.0.0.1:" + server.address().port,
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
