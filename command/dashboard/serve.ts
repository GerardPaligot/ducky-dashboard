// The dashboard: it serves the page, and passes what the page asks to the service.
import { randomBytes } from "node:crypto";
import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { type AddressInfo } from "node:net";
import { asAgent, isOldPage, isOldUpdate } from "../../before/requests.ts";
import { addressHeader } from "../../shared/command-version.ts";
import {
  deviceHeader,
  fromHeader,
  pageHeader,
  rememberHeader,
  tokenHeader,
} from "../../shared/dashboard-headers.ts";
import { callsPath } from "../../shared/page-calls.ts";
import { giver } from "../../shared/give.ts";
import { beside } from "../doors.ts";
import { askSocket, pass, type Away } from "../service.ts";
import { createAccount, type IsOwn } from "./account.ts";
import {
  askerOf,
  fromElsewhere,
  mayChange,
  refuse,
  signedIn,
  type Listener,
} from "./guard.ts";
import { builtPage, entryIn, pageHeaders, readPage } from "./pages.ts";

// The address of the service for a request of the page, or nothing when there is none.
export type Find = (asked: { method: string; url: URL }) => Found | undefined;
type Found = {
  path: string;
  isPairing?: boolean;
  // Also for a page of another version.
  isForAnyPage?: boolean;
};

// All that a browser can say to the service. The name of the browser is only for the name of a
// device that pairs.
const fromBrowser = [
  ...["accept-encoding", "content-type", "content-length"],
  ...["if-none-match", "range"],
];

const notForPage = [rememberHeader, addressHeader].map((name) =>
  name.toLowerCase(),
);

const notHere = refuse(503, "The service of Ducky does not answer.");

const isOlder = refuse(409, "Ducky was updated. Load this page again.");

const away = (kind: Away, isRead: boolean) =>
  isRead
    ? notHere
    : kind === "not sent"
      ? refuse(409, "Nothing was sent. Try again.")
      : refuse(502, "Ducky did not confirm it. Look before you try again.");

export function createDashboard({
  find,
  isOwn = createAccount(),
  isUpdate = isOldUpdate,
  pages = builtPage,
  publicOrigin,
  socket,
}: {
  find: Find;
  isOwn?: IsOwn;
  // A question of the script of an older version, which gets no more than a yes.
  isUpdate?: (req: IncomingMessage) => boolean;
  pages?: string;
  publicOrigin?: string;
  // The one of the service for the dashboard.
  socket: string;
}) {
  const token = randomBytes(32).toString("hex");
  const entryNow = entryIn(pages);

  async function serve(
    req: IncomingMessage,
    res: ServerResponse,
    listener: Listener,
  ) {
    const { isRemote, origin } = listener;
    res.setHeaders(pageHeaders);
    const { give, json } = giver(req, res);
    if (!isRemote && !(await isOwn(req.socket))) {
      res.setHeader("Connection", "close");
      return json(
        refuse(
          403,
          "Open Ducky with the account of this computer that runs it.",
        ),
      );
    }
    const refused = fromElsewhere(req, origin);
    if (refused) return json(refused);
    const isRead = req.method === "GET";
    const url = new URL(req.url ?? "/", origin);
    const isCall = url.pathname.startsWith("/api/");
    if (!isRemote && isUpdate(req)) {
      const { ok } = await askSocket({
        ...{ path: url.pathname, socket },
        headers: { [fromHeader]: "mac" },
      }).catch(() => ({ ok: false }));
      return json(ok ? { status: 200, body: { ok } } : notHere);
    }
    const agent = isCall && !isRemote ? asAgent(req, origin) : undefined;
    if (agent) {
      const lost = await pass(req, res, {
        headers: agent,
        path: url.pathname + url.search,
        socket: beside(socket).command,
      });
      return lost && json(away(lost, isRead));
    }
    if (req.headers.authorization !== undefined)
      return json(
        refuse(
          403,
          "This key can only be used by its agent, with the command of Ducky.",
        ),
      );
    if (!isRead && req.method !== "POST")
      return json(refuse(405, "Method not allowed."));
    if (!isCall) {
      const file = isRead ? await readPage(pages, url.pathname) : undefined;
      if (!file) return json(refuse(404, "Not found."));
      if (file.lasts)
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      return give(file);
    }
    const asker = askerOf(req, listener);
    const found: Found | undefined = isOldPage(req)
      ? { path: url.pathname, isForAnyPage: true }
      : find({ method: req.method!, url });
    if (!found)
      return json(
        url.pathname.startsWith(callsPath)
          ? refuse(404, "Not found.")
          : isOlder,
      );
    const { isForAnyPage, isPairing = false, path } = found;
    // An image, or a script that only reads, does not say from which page it asks.
    const entry = req.headers[pageHeader.toLowerCase()];
    if (
      !isForAnyPage &&
      !(isRead && entry === undefined) &&
      entry !== (await entryNow())
    )
      return json(isOlder);
    if (!isRead) {
      const wrong = mayChange(req, {
        ...{ from: asker.from, isPairing, origin, token },
      });
      if (wrong) return json(wrong);
    }
    const names = isPairing ? [...fromBrowser, "user-agent"] : fromBrowser;
    // The service says which device may read, so only its answer can have the token.
    const receive = (given: IncomingHttpHeaders, status: number) => {
      const remember = given[rememberHeader.toLowerCase()];
      return {
        ...Object.fromEntries(
          Object.entries(given).filter(([name]) => !notForPage.includes(name)),
        ),
        ...(typeof remember === "string" && {
          "set-cookie": signedIn(remember),
        }),
        ...(isRead && status < 300 && { [tokenHeader]: token }),
      };
    };
    const lost = await pass(req, res, {
      ...{ path, receive, socket },
      headers: {
        ...Object.fromEntries(
          names.flatMap((name) =>
            req.headers[name] === undefined ? [] : [[name, req.headers[name]]],
          ),
        ),
        [fromHeader]: asker.from,
        ...(asker.device && { [deviceHeader]: asker.device }),
      },
    });
    return lost && json(away(lost, isRead));
  }

  const open = (listenerOf: () => Listener) => {
    const server = createServer((req, res) => {
      serve(req, res, listenerOf()).catch(() => res.destroy());
    });
    return server;
  };
  const local = open(() => ({
    origin: "http://127.0.0.1:" + (local.address() as AddressInfo).port,
    isRemote: false,
  }));
  // A browser then asks for its account only once in a while.
  local.keepAliveTimeout = 75_000;
  local.on("connection", (socket) => void isOwn(socket));
  const remote = publicOrigin
    ? open(() => ({ origin: publicOrigin, isRemote: true }))
    : undefined;
  return { local, remote, token };
}
