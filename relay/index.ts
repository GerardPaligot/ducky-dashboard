import { type AddressInfo } from "node:net";
import { createRelay } from "./relay.ts";
import { readSettings, type Settings } from "./settings.ts";

const say = (line: string) =>
  process.stdout.write(`${new Date().toISOString()} ${line}\n`);

function stop(text: string): never {
  process.stderr.write(text + "\n");
  process.exit(1);
}

function settingsHere(): Settings {
  try {
    return readSettings(process.env);
  } catch (error) {
    return stop((error as Error).message);
  }
}

const settings = settingsHere();
const { server, close } = createRelay(settings, say);
server.on("error", (error: NodeJS.ErrnoException) =>
  stop(`The relay cannot listen: ${error.code}.`),
);
server.listen(settings.port, settings.host, () =>
  say(`The relay listens on port ${(server.address() as AddressInfo).port}.`),
);
for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.on(signal, () => void close().then(() => process.exit(0)));
