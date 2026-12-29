// Makes the files of the gateway from the templates in `gateway/` and the values of the owner.
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

const template = (name) =>
  readFileSync(new URL("gateway/" + name, import.meta.url), "utf8");

export function gatewayFiles({ origin, listen, allow }) {
  const [address, port] = listen.split(":");
  const values = {
    GATEWAY_HOST: new URL(origin).host,
    GATEWAY_ADDRESS: address,
    GATEWAY_PORT: port,
  };
  const fill = (name) => {
    const text = template(name)
      // One line for each caller.
      .replace(/^.*GATEWAY_CALLER.*\n/gm, (line) =>
        allow.map((ip) => line.replace("GATEWAY_CALLER", () => ip)).join(""),
      )
      .replace(/GATEWAY_[A-Z]+/g, (key) => {
        if (!Object.hasOwn(values, key))
          throw Error(`Nothing fills ${key} in ${name}.`);
        return values[key];
      });
    return [name, text];
  };
  return Object.fromEntries(
    ["gateway.conf", "compose.yaml", "offline.html"].map(fill),
  );
}

// Whether the folder is outside every copy of Ducky, such as this one, a worktree or a
// release. It may not exist yet, and a link can lead into a copy.
export function checkFolder(folder) {
  let place = resolve(folder);
  while (!existsSync(place)) place = dirname(place);
  place = realpathSync(place);
  for (;;) {
    if (existsSync(join(place, "deploy/mac-services.mjs"))) return false;
    if (place === dirname(place)) return true;
    place = dirname(place);
  }
}

// The same place as in the project, so that the setup of the server fits both.
export function writeGateway(folder, values) {
  const files = gatewayFiles(values);
  const place = join(folder, "deploy/gateway");
  mkdirSync(place, { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    const path = join(place, name);
    const same = existsSync(path) && readFileSync(path, "utf8") === text;
    writeFileSync(path, text);
    console.log(`${same ? "same   " : "written"} ${path}`);
  }
}
