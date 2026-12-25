import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { admit, signedIn } from "./access.ts";
import { createContext } from "./context.ts";
import { readPage } from "./files.ts";
import { unconfirmed } from "./messages.ts";
import { observe } from "./observe.ts";
import { Refusal } from "./refusal.ts";
import { refuse, type Answer, type Call } from "./route.ts";
import * as features from "./routes/index.ts";
import { type Services } from "./services.ts";

const headers = new Map([
  [
    "Content-Security-Policy",
    "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'",
  ],
  ["Cross-Origin-Resource-Policy", "same-origin"],
  ["X-Content-Type-Options", "nosniff"],
  ["Referrer-Policy", "no-referrer"],
  ["Cache-Control", "no-store"],
]);

// `local` serves this computer without a login. `remote` serves paired devices
// at the public origin.
export function createDucky(services: Services, publicOrigin?: string) {
  const ducky = createContext(services, publicOrigin);
  const routes = Object.values(features).flatMap((open) => open(ducky));
  const serve = async (
    req: IncomingMessage,
    res: ServerResponse,
    publicOrigin?: string,
  ) => {
    res.setHeaders(headers);
    const json = ({ status, body }: Answer) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    let call: Call | undefined;
    let release: (() => void) | undefined;
    try {
      const admitted = await admit(req, {
        publicOrigin,
        csrf: ducky.csrf,
        findDevice: ducky.devices.find,
        routes,
      });
      if ("status" in admitted) return json(admitted);
      const { url, route, params, device, value } = admitted;
      if (!route) {
        const file = await readPage(url.pathname);
        if (!file) return json(refuse(404, "Not found."));
        res.writeHead(200, { "Content-Type": file.type });
        return res.end(file.content);
      }
      if (route.method === "POST" && !route.duringUpdate && services.updates) {
        release = services.updates.hold();
        if (!release)
          return json(
            refuse(
              409,
              "Ducky is restarting for an update. Try again in a minute.",
            ),
          );
      }
      call = {
        params,
        query: url.searchParams,
        value,
        device,
        userAgent: req.headers["user-agent"],
        remember: (token) => res.setHeader("Set-Cookie", signedIn(token)),
      };
      json(await route.answer(call));
    } catch (error) {
      json(
        error instanceof Refusal
          ? refuse(error.status, error.message)
          : refuse(
              502,
              call?.failure ??
                (req.method === "POST"
                  ? unconfirmed()
                  : "Refresh the dashboard to retry."),
            ),
      );
    } finally {
      release?.();
    }
  };
  const remote = publicOrigin
    ? createServer((req, res) => serve(req, res, publicOrigin))
    : undefined;
  const local = createServer((req, res) => serve(req, res)).once(
    "close",
    () => {
      remote?.close();
      clearTimeout(timer);
      ducky.close();
    },
  );
  let timer: NodeJS.Timeout | undefined;
  // Runs without an open page, so that a phone hears about changes.
  function watch(seconds = 60) {
    timer = setTimeout(async () => {
      await observe(ducky).catch(() =>
        process.stderr.write("Ducky could not check for changes.\n"),
      );
      if (local.listening) watch(seconds);
    }, seconds * 1000);
  }
  return { local, remote, observe: () => observe(ducky), watch, routes };
}
