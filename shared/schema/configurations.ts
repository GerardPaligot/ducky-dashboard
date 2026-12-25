import { z } from "zod";
import { accountId } from "./accounts.ts";
import { resourceId } from "./basics.ts";
import { launchSettings } from "./launch.ts";
import { profiles } from "./profiles.ts";
import { orchestratorId } from "./tools.ts";

const key = {
  // The checkout, so two projects of the same one share it.
  sourceId: resourceId,
  // "second" is the second agent of a comparison.
  side: z.enum(["first", "second"]),
  profile: z.enum([...profiles.map((p) => p.id), "all"]),
};

const settings = z
  .strictObject({
    orchestrator: orchestratorId,
    account: accountId,
    ...launchSettings.shape,
  })
  .refine(({ model, reasoning }) => !reasoning || !!model);

export type ConfigurationSettings = z.infer<typeof settings>;

export const configuration = z.strictObject({ ...key, settings });

export type Configuration = z.infer<typeof configuration>;

export type ConfigurationKey = Omit<Configuration, "settings">;

export const configurationChange = z.strictObject({
  ...key,
  // null removes the configuration.
  settings: settings.nullable(),
});

export type ConfigurationChange = z.infer<typeof configurationChange>;
