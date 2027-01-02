import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { actions } from "./actions/index.ts";
import { createCallerRule } from "./caller-rule.ts";
import { type ComputerId } from "../shared/places.ts";
import { admit, signedIn, type Gate } from "./access.ts";
import { compress, type Content } from "./compress.ts";
import { type AddressInfo } from "node:net";
import { isAway, isSlow } from "./computers/away.ts";
import { noAnswer } from "./computers/words.ts";
import { createContext } from "./context.ts";
import { nameIn } from "./elsewhere.ts";
import { readPage } from "./files.ts";
import { unconfirmed } from "./messages.ts";
import { observe } from "./observe.ts";
import { NotConfirmed } from "./orchestrators/guarded.ts";
import { Refusal } from "./refusal.ts";
import { refreshes, why } from "./refreshes.ts";
import { partOf } from "./ranges.ts";
import { refuse, type Answer, type Call, type Picture } from "./route.ts";
import { createSignals, type Work } from "./signals.ts";
import { createSmallLook } from "./small-look.ts";
import * as features from "./routes/index.ts";
import { commandVersion, versionHeader } from "../shared/command-version.ts";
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
  [versionHeader, String(commandVersion)],
]);

const longestConnection = 5 * 60_000;

// The work that this key of an agent is about.
function workOf({
  block,
  check,
  choice,
  design,
  end,
  fix,
  judge,
  review,
}: Call): Work | undefined {
  if (design) return { kind: "design", id: design.designId };
  // A test on known bugs is no workflow.
  const run = review?.only === "test" ? undefined : review;
  const id =
    (run ?? fix ?? check ?? block ?? choice)?.runId ?? end ?? judge?.id;
  return id ? { kind: "workflow", id } : undefined;
}

// `local` serves this computer without a login. `remote` serves paired devices
// at the public origin.
export function createDucky(services: Services, publicOrigin?: string) {
  const address = () =>
    "http://127.0.0.1:" + (local.address() as AddressInfo).port;
  const ducky = createContext(services, publicOrigin, address);
  const routes = Object.values(features).flatMap((open) => open(ducky));
  ducky.confirmations.open(ducky, actions, routes);
  // The computer of each connection that is not from this Mac.
  const comesFrom = new WeakMap<object, ComputerId>();
  const judgeCaller = createCallerRule(ducky);
  const signals = createSignals(ducky);
  const look = createSmallLook({ ...ducky, signals });
  const { shown } = ducky.workflowEngine;
  shown.use(signals.ask);
  signals.listen((event) => {
    if (event.type === "checked") look.wake();
  });
  const observed = async () => look.wake(await observe(ducky));
  const serve = async (
    req: IncomingMessage,
    res: ServerResponse,
    publicOrigin?: string,
    agentsOnly?: Gate["agentsOnly"],
  ) => {
    res.setHeaders(headers);
    const accepted = req.headers["accept-encoding"];
    const end = async (status: number, type: string, content: Content) => {
      const packed = await compress(accepted, type, content);
      res.writeHead(status, { "Content-Type": type, ...packed.headers });
      res.end(packed.content);
    };
    // Only a video is asked for in parts.
    const film = async ({ content, type }: Picture) => {
      res.setHeader("Accept-Ranges", "bytes");
      const { length } = content;
      const part = partOf(req.headers.range, length);
      if (part === "whole") return end(200, type, content);
      if (part === "wrong") {
        res.setHeader("Content-Range", `bytes */${length}`);
        return json(refuse(416, "This video has no such part."));
      }
      const { from, to } = part;
      res.setHeader("Content-Range", `bytes ${from}-${to}/${length}`);
      return end(206, type, content.subarray(from, to + 1));
    };
    const give = (picture: Picture) =>
      picture.type.startsWith("video/")
        ? film(picture)
        : end(200, picture.type, picture.content);
    const json = ({ status, body }: Answer) =>
      end(status, "application/json", JSON.stringify(body));
    let call: Call | undefined;
    let release: (() => void) | undefined;
    try {
      const admitted = await admit(req, {
        ...{ publicOrigin, agentsOnly },
        csrf: ducky.csrf,
        findDevice: ducky.devices.find,
        findLead: ducky.findLead,
        findCheck: ducky.findCheck,
        findLesson: ducky.findLesson,
        findCompass: ducky.findCompass,
        findGarden: ducky.findGarden,
        findBlock: ducky.findBlock,
        findChoice: ducky.findChoice,
        findDesignCheck: ducky.findDesignCheck,
        findEnd: ducky.findEnd,
        findJudge: ducky.findJudge,
        findComparison: ducky.findComparison,
        findSplit: ducky.findSplit,
        findStarter: ducky.findStarter,
        findTalk: ducky.findTalk,
        findReview: ducky.findReview,
        findFix: ducky.findFix,
        findName: ducky.findName,
        judge: (req) => judgeCaller(req.headers, comesFrom.get(req.socket)),
        routes,
      });
      if ("status" in admitted) return await json(admitted);
      const { url, route, params, device, value } = admitted;
      const { lead, check, lesson, block, design, talk, review, fix, judge } =
        admitted;
      if (!route) {
        const file = await readPage(url.pathname);
        if (!file) return await json(refuse(404, "Not found."));
        if (file.lasts)
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        return await give(file);
      }
      if (route.method === "POST" && !route.duringUpdate && services.updates) {
        release = services.updates.hold();
        if (!release)
          return await json(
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
        lead,
        check,
        lesson,
        compass: admitted.compass,
        garden: admitted.garden,
        block,
        choice: admitted.choice,
        design,
        talk,
        review,
        fix,
        name: admitted.name,
        end: admitted.end,
        judge,
        compare: admitted.compare,
        split: admitted.split,
        starter: admitted.starter,
        userAgent: req.headers["user-agent"],
        remember: (token) => res.setHeader("Set-Cookie", signedIn(token)),
      };
      let answer: Answer | Picture;
      // Before the answer, because it can remove the record that the request names.
      const touched =
        route.method === "POST" ? ducky.touchOf(route, call) : undefined;
      try {
        const asked = call;
        answer = await why.run({ kind: "click" }, () => route.answer(asked));
      } finally {
        if (route.method === "POST") {
          // Taken before the build that the change starts, so that build is not older.
          const at = Date.now();
          ducky.changed(touched);
          res.setHeader("X-Ducky-Changed", ducky.run + " " + at);
          look.wake();
        }
      }
      // An agent sent a report or an answer, which its workflow can wait for.
      const work = route.method === "POST" ? workOf(call) : undefined;
      if (work && "status" in answer && answer.status === 200)
        signals.ask(work);
      if ("content" in answer) await give(answer);
      else await json(answer);
    } catch (error) {
      if (!(error instanceof Refusal))
        return await json(
          refuse(
            502,
            req.method === "POST"
              ? // It can have done it.
                (isSlow(error)
                  ? noAnswer(nameIn(services, error.computer), error) + " "
                  : "") + (call?.failure ?? unconfirmed())
              : (call?.failure ??
                  (isAway(error)
                    ? `${noAnswer(nameIn(services, error.computer), error)} Try again.`
                    : "Refresh the dashboard to retry.")),
          ),
        );
      await json({
        status: error.status,
        body: {
          error: error.message,
          // The page opens the text of this task.
          confirm: error instanceof NotConfirmed ? error.taskId : undefined,
        },
      });
    } finally {
      release?.();
    }
  };
  const remote = publicOrigin
    ? createServer((req, res) => serve(req, res, publicOrigin))
    : undefined;
  // It never listens. Each connection comes from the socket of another computer, and this
  // server decides what it can reach, never a header.
  const agents = createServer((req, res) =>
    serve(req, res, undefined, { address: address() }),
  );
  services.computers?.listen("connected", (computer, stream) => {
    comesFrom.set(stream, computer);
    // A connection that says nothing would keep its place.
    const over = setTimeout(() => stream.destroy(), longestConnection).unref();
    stream.once("close", () => clearTimeout(over));
    agents.emit("connection", stream);
  });
  const local = createServer((req, res) => serve(req, res)).once(
    "close",
    () => {
      remote?.close();
      agents.closeAllConnections();
      clearTimeout(timer);
      look.close();
      signals.close();
      shown.close();
      ducky.close();
    },
  );
  let timer: NodeJS.Timeout | undefined;
  // Runs without an open page, so that a phone hears about changes.
  function watch(seconds: number = refreshes.work.without) {
    services.computers?.follow();
    ducky.reviewRequests.start();
    ducky.endEngine.follow();
    // The first page then waits less.
    ducky.work.recent().catch(() => {});
    look.start();
    repeat(seconds);
  }
  function repeat(seconds: number) {
    timer = setTimeout(async () => {
      await observed().catch(() =>
        process.stderr.write("Ducky could not check for changes.\n"),
      );
      if (local.listening) repeat(seconds);
    }, seconds * 1000);
  }
  return {
    ...{ local, remote, observe: observed, watch, routes },
    // For the tests of what the check of each minute does alone.
    byMinute: () => signals.close(),
    // One small look, and what it asked for. The tests call it by hand.
    async look() {
      shown.due();
      await look.look();
      await shown.settled();
      await signals.settled();
    },
    // Until what the last check notes about the bots and the merges is saved.
    noted: () =>
      Promise.all([ducky.resultEngine.noted(), ducky.aftermathEngine.noted()]),
  };
}
