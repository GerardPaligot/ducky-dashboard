import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Shown } from "../refresh.ts";
import { ok, type Routes } from "../route.ts";

// `now` is for the owner who asks for a new refresh.
export const isNow = (query: URLSearchParams) => query.has("now");

export const shown = ({ value, age, running }: Shown<Snapshot>) =>
  ok({ ...value, refresh: { age, running } });

export const snapshot: Routes = ({ overview, services }) => [
  {
    method: "GET",
    path: "/api/snapshot",
    async answer({ device, query, remember }) {
      if (device) remember(device.token);
      if (isNow(query)) services.pace.clicked();
      return shown(await overview.show(isNow(query)));
    },
  },
];
