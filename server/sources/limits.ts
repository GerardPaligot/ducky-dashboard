import { services } from "../../services/index.ts";
import { adapters } from "../adapters.ts";
import { levels, type Level } from "./pace.ts";
import { type Limits } from "./roles.ts";

type Of = { folder: string };

// The limits of every service, by its folder.
export function createLimits() {
  const all = new Map(
    [...adapters].flatMap(([folder, { limits }]): [string, Limits][] =>
      limits ? [[folder, limits()]] : [],
    ),
  );
  // Without a service, those of every one.
  const about = (service?: Of) =>
    [service ? (all.get(service.folder) ?? []) : [...all.values()]].flat();
  const nameOf = (folder: string) =>
    services.find((s) => s.folder === folder)!.name;
  return {
    all,
    // One line for each service whose hour ended.
    hourly: () =>
      [...all].flatMap(([folder, own]) => {
        const line = own.hourly();
        return line ? nameOf(folder) + " · " + line : [];
      }),
    status: () =>
      [...all].map(([folder, own]) => ({
        service: nameOf(folder),
        ...own.status(),
      })),
    held: (service?: Of) =>
      about(service).flatMap((own) => own.held() ?? [])[0],
    level: (service?: Of): Level =>
      levels[
        Math.max(0, ...about(service).map((own) => levels.indexOf(own.level())))
      ],
  };
}

export type AllLimits = ReturnType<typeof createLimits>;
