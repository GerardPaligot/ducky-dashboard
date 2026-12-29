import { services } from "../services/index.ts";
import { type Adapter } from "./sources/roles.ts";

// The half of each service that runs commands, by its folder. Only the server loads it.
export const adapters = new Map<string, Adapter>(
  await Promise.all(
    services.map(async ({ folder }): Promise<[string, Adapter]> => {
      const half: { default: Adapter } = await import(
        `../services/${folder}/server.ts`
      );
      return [folder, half.default];
    }),
  ),
);
