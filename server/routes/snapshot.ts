import { ok, type Routes } from "../route.ts";

export const snapshot: Routes = ({ overview, view }) => [
  {
    method: "GET",
    path: "/api/snapshot",
    async answer({ device, remember }) {
      if (device) remember(device.token);
      return ok(await overview(await view()));
    },
  },
];
