import { type ConfigurationChange } from "../../../shared/schema/configurations.ts";
import { withChange } from "../../lib/configurations.ts";
import { type Call, type Route } from "../route.ts";
import { change } from "../state.ts";

export const configurations: Route[] = [
  {
    method: "POST",
    path: "/api/configurations",
    answer({ value }: Call<ConfigurationChange>) {
      change((old) => ({
        ...old,
        configurations: withChange(old.configurations ?? [], value),
      }));
    },
  },
];
