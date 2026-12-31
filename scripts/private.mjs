// Refuses what says something about one owner: a home folder, an address of a private
// network, a domain that is not in the list below, and the private words of this Mac. It
// gives the place, and never what it found, because CI and a pull request show its output.
import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const homes = /(?<![\w.])\/(?:Users|home)\/([\w.-]+)/g;
const addresses =
  /(?<![\d.])(?:10(?:\.\d{1,3}){3}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}|192\.168(?:\.\d{1,3}){2}|169\.254(?:\.\d{1,3}){2}|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])(?:\.\d{1,3}){2})(?![\d.]*\d)/g;
const privateIPv6 =
  /(?<![\w:])(?:f[cd][\da-f]{2}|fe[89ab][\da-f])(?::[\da-f]{0,4}){2,7}(?![\w:])/gi;

// After a scheme or a user, any ending counts. Alone, only these do, and those that are also
// the name of a property in the code only after a quote. The private words find the others.
const endings =
  "com|net|org|fr|eu|io|dev|cloud|ai|co|me|uk|de|be|ch|es|it|nl|us|ca|lu|xyz|tech|blog|systems|lan";
const alsoProperties =
  "app|info|site|link|host|home|page|online|network|internal";
const domains = new RegExp(
  [
    String.raw`(?:[a-z][a-z\d+.-]*:\/\/|[\w.+-]@)([a-z\d-]+(?:\.[a-z\d-]+)+)`,
    String.raw`(?<![\w.\/@-])((?:[a-z\d-]+\.)+(?:${endings}))(?![\w(-]|\.\w)`,
    String.raw`(?<=["'\x60])((?:[a-z\d-]+\.)+(?:${alsoProperties}))(?![\w(-]|\.\w)`,
  ].join("|"),
  "gi",
);

// Nobody has these home folders.
const invented = ["me", "sample", "somebody", "someone"];

// Reserved for examples, also with any name in front. The ID of an app has them reversed.
const examples =
  /(^|\.)(example\.com|example\.org|example|test|invalid)$|^com\.example\./;

// The others that the project may name, and why.
const allowed = {
  "127.0.0.1": "This Mac.",
  "github.com": "The code, and the addresses of its pull requests.",
  "api.github.com": "The commands of gh.",
  "app.asana.com": "The addresses of the tasks.",
  "hooks.slack.com": "The start of a secret that is never kept.",
  "fcm.googleapis.com": "The notifications of Chrome.",
  "web.push.apple.com": "The notifications of Safari.",
  "www.apple.com": "The document type of a macOS service.",
  "www.apache.org": "The text of the licence.",
  "www.w3.org": "The namespace of SVG.",
  "schemas.android.com": "The namespace of an Android layout.",
  "developer.android.com": "The documentation of Android.",
  "developers.openai.com": "The documentation of Codex.",
  "platform.claude.com": "The documentation of Claude.",
  "ai.google.dev": "The prices of Gemini.",
  "registry.npmjs.org": "The packages.",
  "nodejs.org": "Where setup says to get Node.js.",
  "cli.github.com": "Where setup says to get gh.",
  "paseo.sh": "Where setup says to get Paseo.",
  "onorca.dev": "Where setup says to get Orca.",
  "claude.com": "Where setup says to get Claude Code.",
};

// What Git does not have, or what Ducky wrote for one agent, by its name or its path.
const left = [".git", "specs", ".claude/settings.local.json"];

// Without Git, because a release has none. A pattern of `.gitignore` that is no plain name
// leaves nothing out, so its files are read too.
function* filesIn(root) {
  const ignored = readFileSync(join(root, ".gitignore"), "utf8")
    .split("\n")
    .map((line) => line.trim().replace(/\/$/, ""));
  const skipped = new Set([...left, ...ignored]);
  function* walk(folder) {
    for (const entry of readdirSync(join(root, folder), {
      withFileTypes: true,
    })) {
      const name = folder + entry.name;
      if (skipped.has(name) || skipped.has(entry.name)) continue;
      if (entry.isDirectory()) yield* walk(name + "/");
      // Not a link, whose file is somewhere else.
      else if (entry.isFile()) yield name;
    }
  }
  yield* walk("");
}

const some = (line, pattern, isWrong) =>
  [...line.matchAll(pattern)].some((match) =>
    isWrong(match.slice(1).find((found) => found)),
  );

const rules = [
  ["a home folder", (line) => some(line, homes, (n) => !invented.includes(n))],
  [
    "a private network address",
    (line) => [addresses, privateIPv6].some((p) => some(line, p, () => true)),
  ],
  [
    "a domain that is not in the list of scripts/private.mjs",
    (line) =>
      some(line, domains, (found) => {
        const name = found.toLowerCase();
        return !examples.test(name) && !Object.hasOwn(allowed, name);
      }),
  ],
];

// The problems of a folder, one line for each.
export function problemsIn(root, words = []) {
  const wanted = words.map((word) => word.toLowerCase());
  const isPrivate = (text) =>
    wanted.some((word) => text.toLowerCase().includes(word));
  const all = [...rules, ["a private word", isPrivate]];
  return [...filesIn(root)].flatMap((name) => {
    // The path would show the word.
    if (isPrivate(name)) return ["The name of a file has a private word."];
    const content = readFileSync(join(root, name));
    if (content.includes(0)) return [];
    // The other lines have the names and the licences of the packages.
    const isRead = (line) =>
      name !== "package-lock.json" || line.includes('"resolved"');
    return content
      .toString("utf8")
      .split("\n")
      .flatMap((line, i) =>
        isRead(line)
          ? all
              .filter(([, has]) => has(line))
              .map(([what]) => `${name}:${i + 1} has ${what}`)
          : [],
      );
  });
}

// One word for each line. Without the file there are none, and one that cannot be read
// throws.
export function wordsIn(file) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
}

function run() {
  let words;
  try {
    words = wordsIn(join(homedir(), ".ducky/private-words"));
  } catch {
    console.error("Ducky cannot read ~/.ducky/private-words.");
    process.exitCode = 1;
    return;
  }
  const problems = problemsIn(
    fileURLToPath(new URL("..", import.meta.url)),
    words,
  );
  if (!problems.length) return;
  console.error(problems.join("\n"));
  process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) run();
