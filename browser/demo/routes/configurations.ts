import { type ConfigurationChange } from "../../../shared/schema/configurations.ts";
import { configurationOf } from "../../lib/configurations.ts";
import { type Call, type Route } from "../route.ts";
import { change } from "../state.ts";

export const configurations: Route[] = [
  {
    method: "POST",
    path: "/api/configurations",
    answer({ value: { settings, ...key } }: Call<ConfigurationChange>) {
      change((old) => {
        const list = old.configurations ?? [];
        const previous = configurationOf(list, key);
        return {
          ...old,
          configurations: [
            ...list.filter((c) => c !== previous),
            ...(settings ? [{ ...key, settings }] : []),
          ],
        };
      });
    },
  },
];
