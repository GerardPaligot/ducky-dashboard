import { services } from "../../services/index.ts";
import { type Way } from "../../services/ways.ts";
import { adapters } from "../adapters.ts";
import { type Read, type Start } from "./run.ts";
import { type Variables } from "./variables.ts";

type Options = {
  start: Start;
  // The way of a service now, by its folder.
  way(folder: string): Way;
  variables(folder: string): Variables;
};

// Sends each command to the service that has its own way to run it, and starts the others.
export function createCommands({ start, variables, way }: Options): Read {
  const own = new Map(
    [...adapters].flatMap(([folder, { command }]): [string, Read][] =>
      command
        ? [
            [
              folder,
              command({
                start,
                way: () => way(folder),
                variables: () => variables(folder),
              }),
            ],
          ]
        : [],
    ),
  );
  return (command, args, heard) => {
    const service = services.find((s) => s.runs(command));
    return (own.get(service?.folder ?? "") ?? start)(command, args, heard);
  };
}
