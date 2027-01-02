// Starts the dashboard. It needs nothing of the service but the path of its socket.
import { type Server } from "node:http";
import { isPublicOrigin, wrongOrigin } from "../../shared/public-origin.ts";
import { beside } from "../doors.ts";
import { Failed, where } from "../service.ts";
import { findCall } from "./addresses.ts";
import { findDirect } from "./direct.ts";
import { createDashboard } from "./serve.ts";

const { env } = process;

function stop(sentence: string): never {
  process.stderr.write(sentence + "\n");
  process.exit(1);
}

// The command finds its own socket, and this one is beside it.
function socketHere() {
  if (env.DUCKY_DASHBOARD_SOCKET) return env.DUCKY_DASHBOARD_SOCKET;
  try {
    return beside(where(env).socket).dashboard;
  } catch (error) {
    if (error instanceof Failed) stop(error.message);
    throw error;
  }
}

const port = Number(env.DUCKY_PORT || 4179);
const remotePort = Number(env.DUCKY_REMOTE_PORT || 4180);
const publicOrigin = env.DUCKY_PUBLIC_ORIGIN || undefined;
if (publicOrigin && !isPublicOrigin(publicOrigin)) stop(wrongOrigin);

const { local, remote } = createDashboard({
  ...{ publicOrigin, socket: socketHere() },
  find: (asked) => findCall(asked) ?? findDirect(asked),
});

const listen = (server: Server, at: number, says: string) =>
  server
    .on("error", () =>
      stop(`The dashboard cannot use the port ${at}. Another program has it.`),
    )
    .listen(at, "127.0.0.1", () => process.stdout.write(says + "\n"));

listen(local, port, `Ducky is running at http://127.0.0.1:${port}`);
if (remote)
  listen(
    remote,
    remotePort,
    `Paired devices reach it at ${publicOrigin} through port ${remotePort}`,
  );

// As a child of the service, it ends with it, and gives the ports back.
if (process.send) process.on("disconnect", () => process.exit(0));
