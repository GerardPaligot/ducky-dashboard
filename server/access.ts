import { type IncomingMessage } from "node:http";
import { versionHeader } from "../shared/command-version.ts";
import {
  deviceHeader,
  fromHeader,
  froms,
  rememberHeader,
} from "../shared/dashboard-headers.ts";
import { matchPath } from "../shared/paths.ts";
import { refuse, type Answer, type Route } from "./route.ts";

// An exception to the strict rules.
export type Access =
  // Only this Mac. A paired device gets the refusal.
  | { only: "mac"; refusal: string }
  // Only a paired device, because the route is about that device.
  | { only: "device" }
  // Only a device that is not paired yet, so it has no cookie and no token.
  | { only: "newcomer" }
  // Only the conversation that leads a project, on this Mac. Its key opens nothing else.
  | { only: "lead" }
  // Only the agent of a final check, on this Mac, in the same way.
  | { only: "check" }
  // Only the agent that learns from the reviews, on this Mac, in the same way.
  | { only: "lesson" }
  | { only: "garden" }
  // Only an agent that proposes principles or tests them, on this Mac, in the same way.
  | { only: "compass" }
  // Only the agent that looks at a blocked one, on this Mac, in the same way.
  | { only: "block" }
  // Only the agent that chooses the reviewers of a task, on this Mac, in the same way.
  | { only: "choice" }
  // Only the agent that says which bots of the owner start, on this Mac, in the same way.
  | { only: "starter" }
  // Only the agent that reads a design for its approval, on this Mac, in the same way.
  | { only: "design" }
  // Only the conversation of a task with the Chief of Staff, on this Mac, in the same way.
  | { only: "talk" }
  // Only a reviewer of a task that is reviewed in Ducky, or a bot that sends its report, on
  // this Mac, in the same way.
  | { only: "review" }
  // Only who fixes the findings of that review, on this Mac, in the same way.
  | { only: "fix" }
  // Only the bot that asks for the name of its branch, on this Mac, in the same way.
  | { only: "name" }
  // Only the agent of a task that says how it ended, on this Mac, in the same way.
  | { only: "end" }
  // Only who checks what that agent found, on this Mac, in the same way.
  | { only: "judge" }
  // Only the agent that compares the findings about one commit, on this Mac, in the same
  // way.
  | { only: "compare" }
  // Only the agents that prepare the split of a task, on this Mac, in the same way.
  | { only: "split" };

// The accesses that a key opens.
export type KeyKind = Exclude<Access["only"], "mac" | "device" | "newcomer">;

// The project of the conversation that a key belongs to.
export type Lead = { chatId: string; projectId: string };

// The final check that a key belongs to.
export type CheckKey = { runId: string; requestId: string };

// The blocked agent that a key belongs to.
export type BlockKey = { runId: string; blockId: string };

// The question about the reviewers that a key belongs to.
export type ChoiceKey = { runId: string; choiceId: string };

// The design that a key belongs to, and the look at it.
export type DesignKey = { designId: string; checkId: string };

// The conversation that a key belongs to, and the work that it is about.
export type TalkKey = { talkId: string; work: string };

// The review that a key belongs to. With "report", it takes nothing but the report of a bot of
// a workflow, which can also be one that writes code. With "test", `runId` is a test on known
// bugs.
export type ReviewKey = {
  runId: string;
  requestId: string;
  only?: "report" | "test";
};

// The message about the findings of a review that a key belongs to.
export type FixKey = { runId: string; send: string };

// The check of a result that a key belongs to.
export type JudgeKey = { id: string; requestId: string };

// The test on known bugs that a key belongs to, and the comparison in it.
export type CompareKey = { testId: string; requestId: string };

// The split that a key belongs to, and the launch that answers for it.
export type SplitKey = { splitId: string; requestId: string };

// The accesses that a key opens.
export const byKey = [
  ...["lead", "check", "lesson", "block", "design", "talk", "review", "fix"],
  ...["end", "judge", "compass", "compare", "garden", "name", "choice"],
  ...["split", "starter"],
];

// What no key opens and what a page on this Mac alone may read or change.
export const isForOwner = ({ access, method, owned }: Route) =>
  !byKey.includes(access?.only ?? "") &&
  (method === "POST" || access?.only === "mac" || !!owned);

// The only changes of the owner for which the command may ask. It shows what each action does
// before it does it, so it never uses an address of the page.
const ofCommand = [
  ...["/api/actions", "/api/confirmations/confirm"],
  ...["/api/confirmations/propose", "/api/events", "/api/relay/link"],
];

// Which listener got the request. It decides which rules apply, never a header.
export type Door =
  // The socket of the command, for the owner and for the agents on this computer.
  | "command"
  // The socket of the dashboard, which checked the browser.
  | "dashboard"
  // The connections of the agents on other computers, with the address that they have. Only
  // what a key opens is there.
  | { agents: string };

export interface Gate {
  door: Door;
  // The ID of the paired device that has this token.
  findDevice(token: string): string | undefined;
  // The conversation that has this key.
  findLead(key: string): Lead | undefined;
  // The final check that has this key.
  findCheck(key: string): CheckKey | undefined;
  // The ID of the proposals that this key can send.
  findLesson(key: string): string | undefined;
  // The ID of the look of the Gardener with this key.
  findGarden(key: string): string | undefined;
  // The proposal about principles, or the launch of a test of them, with this key.
  findCompass(key: string): string | undefined;
  // The blocked agent that this key can answer.
  findBlock(key: string): BlockKey | undefined;
  // The question about the reviewers that this key can answer.
  findChoice(key: string): ChoiceKey | undefined;
  // The design that this key can answer.
  findDesignCheck(key: string): DesignKey | undefined;
  // The conversation of a task that has this key.
  findTalk(key: string): TalkKey | undefined;
  // The review that this key can read about and send, or the report that it can send.
  findReview(key: string): ReviewKey | undefined;
  // The findings that this key can read and answer.
  findFix(key: string): FixKey | undefined;
  // The launch whose branch gets a name with this key.
  findName(key: string): string | undefined;
  // The launch of the agent that this key can answer for.
  findEnd(key: string): string | undefined;
  // The check of a result that has this key.
  findJudge(key: string): JudgeKey | undefined;
  // The comparison of findings that has this key.
  findComparison(key: string): CompareKey | undefined;
  // The split whose agent has this key.
  findSplit(key: string): SplitKey | undefined;
  // The question about the bots of the owner that this key can answer.
  findStarter(key: string): string | undefined;
  // Why who runs the command may not use what is for the owner.
  judge(req: IncomingMessage): Promise<Answer | undefined>;
  routes: Route[];
}

export interface Admitted {
  url: URL;
  // Absent when no route has this address and method.
  route?: Route;
  params: Record<string, string>;
  device?: { id: string; token: string };
  lead?: Lead;
  check?: CheckKey;
  lesson?: string;
  garden?: string;
  compass?: string;
  block?: BlockKey;
  choice?: ChoiceKey;
  design?: DesignKey;
  talk?: TalkKey;
  review?: ReviewKey;
  fix?: FixKey;
  name?: string;
  end?: string;
  judge?: JudgeKey;
  compare?: CompareKey;
  split?: SplitKey;
  starter?: string;
  value: unknown;
}

// How many characters the body of a change can have. A launch holds the prompts of its
// next steps, with ten reviewers and the instructions of each bot. The gateway accepts
// no more either.
const longestBody = 1_048_576;

// For a device that is not paired yet.
const longestFromNewcomer = 131_072;

// Every check of a request happens here, before its route runs.
export async function admit(
  req: IncomingMessage,
  {
    door,
    findDevice,
    findLead,
    findCheck,
    findLesson,
    findCompass,
    findGarden,
    findBlock,
    findChoice,
    findDesignCheck,
    findTalk,
    findReview,
    findFix,
    findName,
    findEnd,
    findJudge,
    findComparison,
    findSplit,
    findStarter,
    judge: refusalOf,
    routes,
  }: Gate,
): Promise<Admitted | Answer> {
  const given = (name: string) => req.headers[name.toLowerCase()];
  // No browser can reach a socket, so what only a browser sends is a mistake or a trick.
  if (given("Origin") !== undefined || given("Sec-Fetch-Site") !== undefined)
    return refuse(403, "A browser cannot use this address. Open the page.");
  const from =
    door === "dashboard"
      ? froms.find((one) => one === given(fromHeader))
      : undefined;
  if (
    door === "dashboard"
      ? !from
      : [fromHeader, deviceHeader, rememberHeader].some(
          (name) => given(name) !== undefined,
        )
  )
    return refuse(403, "Only the dashboard can say who asks.");
  if (
    typeof door === "object" &&
    req.headers.host !== new URL(door.agents).host
  )
    return refuse(403, "Ask Ducky at " + door.agents + ".");
  const isRemote = from === "device" || from === "newcomer";
  const url = new URL(req.url ?? "/", "http://ducky");
  const found = routes.flatMap((route) => {
    const params = matchPath(route.path, url.pathname);
    return params ? [{ route, params }] : [];
  });
  const match = found.find(({ route }) => route.method === req.method);
  // Before the other checks, so that a bot reads the same sentence with any key.
  if (match && !from && isForOwner(match.route)) {
    const refusal = await refusalOf(req);
    if (refusal) return refusal;
    if (
      match.route.method === "POST" &&
      given(versionHeader) !== undefined &&
      !ofCommand.includes(match.route.path)
    )
      return refuse(
        403,
        "The command cannot use this address. Use ducky help.",
      );
  }
  if (
    typeof door === "object" &&
    !byKey.includes(match?.route.access?.only ?? "")
  )
    return refuse(403, "Only an agent with its key reaches Ducky here.");
  // With another method nothing runs, and the address decides what to answer.
  const access = (match ?? found[0])?.route.access;
  let device: Admitted["device"];
  if (isRemote) {
    if (access?.only !== "newcomer") {
      const token = from === "device" && given(deviceHeader);
      const id = typeof token === "string" && findDevice(token);
      if (typeof token !== "string" || !id)
        return refuse(401, "Pair this device first.");
      device = { id, token };
    }
    if (access?.only === "mac") return refuse(403, access.refusal);
    if (byKey.includes(access?.only ?? ""))
      return refuse(403, "This address only works on your Mac.");
  }
  // A key never comes through the dashboard.
  const key = from
    ? undefined
    : /^Bearer (\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
  const leads = access?.only === "lead";
  const checks = access?.only === "check";
  const learns = access?.only === "lesson";
  const guides = access?.only === "compass";
  const cleans = access?.only === "garden";
  const unblocks = access?.only === "block";
  const chooses = access?.only === "choice";
  const approves = access?.only === "design";
  const talks = access?.only === "talk";
  const reviews = access?.only === "review";
  const fixes = access?.only === "fix";
  const names = access?.only === "name";
  const ends = access?.only === "end";
  const judges = access?.only === "judge";
  const compares = access?.only === "compare";
  const splits = access?.only === "split";
  const starts = access?.only === "starter";
  // Whatever else the request has, such as the page token.
  if (key && !byKey.includes(access?.only ?? ""))
    return refuse(
      403,
      findCheck(key)
        ? "This key can only read its final check and answer it. Only the owner can do the rest, on the page."
        : findLesson(key)
          ? "This key can only read the reviews and send proposals. Only the owner can do the rest, on the page."
          : findBlock(key)
            ? "This key can only read about its blocked agent and answer once. Only the owner can do the rest, on the page."
            : findDesignCheck(key)
              ? "This key can only read its design and answer once. Only the owner can do the rest, on the page."
              : findTalk(key)
                ? "This key can only read about its task, and do there what the owner asks. Only the owner can do the rest, on the page."
                : findReview(key)
                  ? "This key can only send its review or report. Only the owner can do the rest, on the page."
                  : findFix(key)
                    ? "This key can only read its findings and answer them. Only the owner can do the rest, on the page."
                    : findName(key)
                      ? "This key can only ask for the name of its branch. Only the owner can do the rest, on the page."
                      : findEnd(key)
                        ? "This key can only say how its task ended. Only the owner can do the rest, on the page."
                        : findCompass(key)
                          ? "This key can only read what its work needs and send its answer. Only the owner can do the rest, on the page."
                          : findJudge(key)
                            ? "This key can only read a result and answer once. Only the owner can do the rest, on the page."
                            : findGarden(key)
                              ? "This key can only read what its look needs and send proposals. Only the owner can do the rest, on the page."
                              : findComparison(key)
                                ? "This key can only read these findings and answer once. Only the owner can do the rest, on the page."
                                : findChoice(key)
                                  ? "This key can only say once which reviewers a task needs. Only the owner can do the rest, on the page."
                                  : findSplit(key)
                                    ? "This key can only read its task and answer once. Only the owner can do the rest, on the page."
                                    : findStarter(key)
                                      ? "This key can only say once which bots start. Only the owner can do the rest, on the page."
                                      : "This key can only read its project and send a plan. Only the owner can do the rest, on the page.",
    );
  const lead = leads && key ? findLead(key) : undefined;
  if (leads && !lead)
    return refuse(
      401,
      "This key is not valid any more. The owner can start a new conversation on the page of the project.",
    );
  const check = checks && key ? findCheck(key) : undefined;
  if (checks && !check)
    return refuse(
      401,
      "This key is not valid any more. This check is over, so stop here.",
    );
  const lesson = learns && key ? findLesson(key) : undefined;
  if (learns && !lesson)
    return refuse(
      401,
      "This key is not valid any more. This work is over, so stop here.",
    );
  const compass = guides && key ? findCompass(key) : undefined;
  if (guides && !compass)
    return refuse(
      401,
      "This key is not valid any more. This work is over, so stop here.",
    );
  const garden = cleans && key ? findGarden(key) : undefined;
  if (cleans && !garden)
    return refuse(
      401,
      "This key is not valid any more. This work is over, so stop here.",
    );
  const block = unblocks && key ? findBlock(key) : undefined;
  if (unblocks && !block)
    return refuse(
      401,
      "This key is not valid any more. This look is over, so stop here.",
    );
  const choice = chooses && key ? findChoice(key) : undefined;
  if (chooses && !choice)
    return refuse(
      401,
      "This key is not valid any more. This question is over, so stop here.",
    );
  const design = approves && key ? findDesignCheck(key) : undefined;
  if (approves && !design)
    return refuse(
      401,
      "This key is not valid any more. This look is over, so stop here.",
    );
  const talk = talks && key ? findTalk(key) : undefined;
  if (talks && !talk)
    return refuse(
      401,
      "This key is not valid any more. The task is over, or another conversation took the place of this one. Tell the owner.",
    );
  const review = reviews && key ? findReview(key) : undefined;
  if (reviews && !review)
    return refuse(
      401,
      "This key is not valid any more. This review or report is over, so stop here.",
    );
  const fix = fixes && key ? findFix(key) : undefined;
  if (fixes && !fix)
    return refuse(
      401,
      "This key is not valid any more. These findings are not yours any more, so stop here.",
    );
  const name = names && key ? findName(key) : undefined;
  if (names && !name)
    return refuse(
      401,
      "This key is not valid any more. Another one took its place, or this work is over, so push nothing.",
    );
  const end = ends && key ? findEnd(key) : undefined;
  if (ends && !end)
    return refuse(
      401,
      "This key is not valid any more. Ducky has the answer for this task, so end your turn.",
    );
  const judge = judges && key ? findJudge(key) : undefined;
  if (judges && !judge)
    return refuse(
      401,
      "This key is not valid any more. This check is over, so stop here.",
    );
  const compare = compares && key ? findComparison(key) : undefined;
  if (compares && !compare)
    return refuse(
      401,
      "This key is not valid any more. This work is over, so stop here.",
    );
  const split = splits && key ? findSplit(key) : undefined;
  if (splits && !split)
    return refuse(
      401,
      "This key is not valid any more. This work is over, so stop here.",
    );
  const starter = starts && key ? findStarter(key) : undefined;
  if (starts && !starter)
    return refuse(
      401,
      "This key is not valid any more. This question is over, so stop here.",
    );
  const allowed = {
    ...{ lead, check, lesson, block, design, talk, review, fix },
    ...{ end, judge, compass, compare, garden, name, choice },
    ...{ split, starter },
  };
  // Without this header, it is no command, and nothing can say who asks. Only a key then says it.
  if (
    door === "command" &&
    given(versionHeader) === undefined &&
    !byKey.includes(access?.only ?? "")
  )
    return refuse(
      403,
      "Use the command of Ducky. ducky help lists what it does.",
    );
  const exists = isRemote || !access || ["mac", ...byKey].includes(access.only);
  const { route, params = {} } = (exists && match) || {};
  if (req.method !== "GET" && !route) return refuse(405, "Method not allowed.");
  if (route?.method !== "POST")
    return { ...{ url, route, params, device, ...allowed }, value: undefined };
  if (req.headers["content-type"]?.split(";")[0] !== "application/json")
    return refuse(415, "Expected JSON.");
  const longest =
    access?.only === "newcomer" ? longestFromNewcomer : longestBody;
  let body = "";
  req.setEncoding("utf8");
  for await (const part of req) {
    body += part;
    if (body.length > longest) return refuse(413, "Shorten the instruction.");
  }
  try {
    return {
      ...{ url, route, params, device, ...allowed },
      value: JSON.parse(body),
    };
  } catch {
    return refuse(400, "Invalid JSON.");
  }
}
