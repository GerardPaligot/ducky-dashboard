// A whole Ducky with the dashboard in front of it, in one process. The tests ask the addresses
// of the service, which a browser cannot do.
import { type AddressInfo } from "node:net";
import { join } from "node:path";
import { findCall } from "../command/dashboard/addresses.ts";
import { createDashboard } from "../command/dashboard/serve.ts";
import { beside } from "../command/doors.ts";
import { folder } from "../testing/folder.ts";
import { createDucky } from "./server.ts";
import { type Services } from "./services.ts";

export function openPage(services: Services, publicOrigin?: string) {
  // A long path is no path of a socket.
  const doors = beside(join(folder("d"), "any"));
  const { local, remote, token } = createDashboard({
    ...{ publicOrigin, socket: doors.dashboard },
    find: (asked) =>
      findCall(asked) ?? {
        path: asked.url.pathname + asked.url.search,
        ...{
          isForAnyPage: true,
          isPairing: asked.url.pathname === "/api/pair",
        },
      },
    // `fetch` of Node.js does not say from where it asks.
    isUpdate: () => false,
    // Its own test asks the system.
    isOwn: async () => true,
  });
  const address = () =>
    "http://127.0.0.1:" + (local.address() as AddressInfo).port;
  const ducky = createDucky(services, { address, publicOrigin });
  ducky.command.listen(doors.command);
  ducky.dashboard.listen(doors.dashboard);
  local.once("close", () => {
    remote?.close();
    ducky.close();
  });
  return { ...ducky, local, remote, csrf: token, socket: doors.command };
}
