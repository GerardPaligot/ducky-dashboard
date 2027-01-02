import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { actions } from "./actions/index.ts";
import { createCallerRule } from "./caller-rule.ts";
import { type ComputerId } from "../shared/places.ts";
import { admit, type Gate } from "./access.ts";
import { isAway, isSlow } from "./computers/away.ts";
import { noAnswer } from "./computers/words.ts";
import { createContext } from "./context.ts";
import { nameIn } from "./elsewhere.ts";
import { unconfirmed } from "./messages.ts";
import { observe } from "./observe.ts";
import { NotConfirmed } from "./orchestrators/guarded.ts";
import { Refusal } from "./refusal.ts";
import { refreshes, why } from "./refreshes.ts";
import { refuse, type Answer, type Call, type Picture } from "./route.ts";
import { createSignals, type Work } from "./signals.ts";
import { createSmallLook } from "./small-look.ts";
import * as features from "./routes/index.ts";
import {
  addressHeader,
  commandVersion,
  versionHeader,
} from "../shared/command-version.ts";
import { rememberHeader } from "../shared/dashboard-headers.ts";
import { giver } from "../shared/give.ts";
import { type Services } from "./services.ts";

const headers = new Map([
  ["X-Content-Type-Options", "nosniff"],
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

// Three servers, which `openDoors` and the other computers give their connections. None has a
// port, and none serves a page.
export function createDucky(
  services: Services,
  {
    address = () => "",
    publicOrigin,
  }: {
    // Where the page is, and where an agent on another computer finds Ducky.
    address?: () => string;
    publicOrigin?: string;
  } = {},
) {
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
    door: Gate["door"],
  ) => {
    res.setHeaders(headers);
    if (door === "command") res.setHeader(addressHeader, address());
    const { give, json } = giver(req, res);
    let call: Call | undefined;
    let release: (() => void) | undefined;
    try {
      const admitted = await admit(req, {
        door,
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
      if (!route) return await json(refuse(404, "Not found."));
      if (
        route.method === "POST" &&
        !route.reads &&
        !route.duringUpdate &&
        services.updates
      ) {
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
        remember: (token) => res.setHeader(rememberHeader, token),
      };
      let answer: Answer | Picture;
      // Before the answer, because it can remove the record that the request names.
      const changes = route.method === "POST" && !route.reads;
      const touched = changes ? ducky.touchOf(route, call) : undefined;
      try {
        const asked = call;
        answer = await why.run({ kind: "click" }, () => route.answer(asked));
      } finally {
        if (changes) {
          // Taken before the build that the change starts, so that build is not older.
          const at = Date.now();
          ducky.changed(touched);
          res.setHeader("X-Ducky-Changed", ducky.run + " " + at);
          look.wake();
        }
      }
      // An agent sent a report or an answer, which its workflow can wait for.
      const work = changes ? workOf(call) : undefined;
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
  const command = createServer((req, res) => serve(req, res, "command"));
  const dashboard = createServer((req, res) => serve(req, res, "dashboard"));
  // It never listens. Each connection comes from the socket of another computer.
  const agents = createServer((req, res) =>
    serve(req, res, { agents: address() }),
  );
  services.computers?.listen("connected", (computer, stream) => {
    comesFrom.set(stream, computer);
    // A connection that says nothing would keep its place.
    const over = setTimeout(() => stream.destroy(), longestConnection).unref();
    stream.once("close", () => clearTimeout(over));
    agents.emit("connection", stream);
  });
  let over = false;
  function close() {
    if (over) return;
    over = true;
    for (const server of [command, dashboard]) {
      if (server.listening) server.close();
      server.closeAllConnections();
    }
    agents.closeAllConnections();
    clearTimeout(timer);
    look.close();
    signals.close();
    shown.close();
    ducky.close();
  }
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
      if (!over) repeat(seconds);
    }, seconds * 1000);
  }
  return {
    ...{ command, dashboard, close, observe: observed, watch, routes },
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
