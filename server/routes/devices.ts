import { z } from "zod";
import { ok, refuse, type Routes } from "../route.ts";

// One device must not manage the others.
const access = { only: "mac", refusal: "Manage devices on your Mac." } as const;

const deviceName = (agent = "") =>
  ["iPhone", "iPad", "Android", "Macintosh", "Windows", "Linux"]
    .find((name) => agent.includes(name))
    ?.replace("Macintosh", "Mac or iPad") ?? "Unknown device";

export const devices: Routes = ({ devices, publicOrigin }) => [
  {
    method: "GET",
    path: "/api/devices",
    access,
    answer: () => ok({ origin: publicOrigin, devices: devices.list() }),
  },
  {
    method: "POST",
    path: "/api/devices/key",
    access,
    answer: () =>
      publicOrigin ? ok(devices.offer()) : refuse(409, "Remote access is off."),
  },
  {
    method: "POST",
    path: "/api/devices/remove",
    touches: "ducky",
    access,
    answer({ value }) {
      const parsed = z.object({ id: z.uuid() }).safeParse(value);
      if (!parsed.success) return refuse(400, "Choose a paired device.");
      devices.remove(parsed.data.id);
      return ok();
    },
  },
  {
    method: "POST",
    path: "/api/pair",
    touches: "ducky",
    access: { only: "newcomer" },
    answer({ value, userAgent, remember }) {
      const parsed = z.object({ key: z.string().max(64) }).safeParse(value);
      const token =
        parsed.success && devices.pair(parsed.data.key, deviceName(userAgent));
      if (!token)
        return refuse(
          403,
          "This key is wrong or expired. Create a new one on your Mac.",
        );
      remember(token);
      return ok();
    },
  },
];
