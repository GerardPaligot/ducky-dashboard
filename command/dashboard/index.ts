// Starts the dashboard. It needs nothing of the service but the path of its socket.
import { isPublicOrigin, wrongOrigin } from "../../shared/public-origin.ts";
import { beside, inUse } from "../doors.ts";
import { Failed, where } from "../service.ts";
import { findCall } from "./addresses.ts";
import { openDevices } from "./devices.ts";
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
const publicOrigin = env.DUCKY_PUBLIC_ORIGIN || undefined;
if (publicOrigin && !isPublicOrigin(publicOrigin)) stop(wrongOrigin);

const socket = socketHere();
const { local, remote } = createDashboard({
  ...{ publicOrigin, socket },
  find: findCall,
});

local
  .on("error", () =>
    stop(`The dashboard cannot use the port ${port}. Another program has it.`),
  )
  .listen(port, "127.0.0.1", () =>
    process.stdout.write(`Ducky is running at http://127.0.0.1:${port}\n`),
  );
if (remote)
  openDevices(remote, socket).then(
    () => process.stdout.write(`Paired devices reach it at ${publicOrigin}\n`),
    (error) =>
      stop(
        error.message === inUse
          ? inUse
          : "The dashboard could not open its socket for the paired devices.",
      ),
  );

// As a child of the service, it ends with it, and gives the port back.
if (process.send) process.on("disconnect", () => process.exit(0));
