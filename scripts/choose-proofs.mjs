// Chooses the proofs that a change concerns. A proof looks for texts and classes on the
// page, so a file that has them is a file of that proof. A wrong choice hides a failure
// until CI, so a file that says nothing about the proofs starts all of them.
import { basename, dirname, join } from "node:path/posix";

// A text that more files have says nothing about one of them.
const mostFiles = 8;
// A file that more files use is on most screens, also if a proof has a text of it.
const mostUsers = 20;
const isTest = (file) => /(\.test|[./]fixture)\.tsx?$/.test(file);
const isProof = (file) => /^proofs\/[^/]+\.mjs$/.test(file);
const isProofCode = (file) => /^proofs\/.*\.mjs$/.test(file);
const isPage = (file) =>
  /^(browser|shared|services)\/.*\.\w+$/.test(file) &&
  !isTest(file) &&
  !file.endsWith(".md") &&
  file !== "browser/index.html";
// They start each proof, or join the styles of each page.
const starters =
  /^(scripts\/(proof|prove|guard|guarded|processes)\.mjs|testing\/folder\.ts|browser\/styles\/index\.css)$/;
// No page shows them.
const unseen =
  /\.md$|^(docs|evals|\.agents|\.claude|\.github|deploy|command|relay|scripts|testing)\/|^(LICENSE|NOTICE|\.gitignore|\.prettier\w*)$/;
const styles = "browser/styles/index.css";
const page = "browser/main.tsx";
const isCode = (file) => /\.(m?tsx?|mjs|css)$/.test(file);
// The only proof that starts the real service.
const served = "proofs/away.mjs";

const flat = (text) => text.replace(/\s+/g, " ");
const nameOf = (proof) => basename(proof, ".mjs");

// Without those of types only, which change nothing on the page.
function importsOf(file, text) {
  const all = text.matchAll(
    /(?:import|export)\s+(type\s+)?(?:([^;"]*?)\s+from\s+)?"(\.[^"]+)"|import\("(\.[^"]+)"\)/g,
  );
  return [...all].flatMap(([, type, what, path, later]) => {
    const names = what
      ?.match(/^\{([^]*)\}$/)?.[1]
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean);
    return type || names?.every((name) => name.startsWith("type "))
      ? []
      : [join(dirname(file), path ?? later)];
  });
}

// The texts and the classes in the quotes and the patterns of a proof.
function looksFor(text) {
  const found = new Set();
  const quoted =
    /"((?:[^"\\\n]|\\.)*)"|`([^`]*)`|\/((?:[^/\\\n]|\\.)+)\/[a-z]*/g;
  const between = /\$\{[^}]*\}|\.\*|\\[dswb]\+?|\[[^\]]*\]|[()^$|*+?\\]/;
  for (const [, a, b, c] of text.matchAll(quoted))
    for (const part of (a ?? b ?? c).split(between)) {
      const one = flat(part).trim();
      if (one.length >= 6) found.add(one);
      for (const [, name] of one.matchAll(/\.([a-z][\w-]{3,})/g))
        found.add(name);
    }
  return found;
}

// `useNotices.ts` and `notice.ts` both have the word of `notices.mjs`.
const wordsOf = (file) =>
  basename(file)
    .replace(/\.\w+$/, "")
    .replace(/^use(?=[A-Z])/, "")
    .replace(/([a-z])([A-Z])/g, "$1-$2")
    .toLowerCase()
    .split("-")
    .map((word) => word.replace(/(ies|y)$/, "i").replace(/s$/, ""));
const within = (some, all) => some.every((word) => all.includes(word));

// `files` are the paths of the repository, and `read` gives the text of one.
export function prepare(files, read) {
  const pages = files.filter(isPage);
  const proofs = files.filter(isProof);
  const code = [...pages, ...files.filter(isProofCode)];
  const texts = new Map(
    code.map((file) => [file, isCode(file) ? read(file) : ""]),
  );
  const users = new Map(code.map((file) => [file, []]));
  for (const [file, text] of texts)
    for (const used of importsOf(file, text)) users.get(used)?.push(file);

  // For each file of the page, its proofs, each with what joins them.
  const seenBy = new Map(pages.map((file) => [file, new Map()]));
  const tie = (file, proof, why) => {
    if (!seenBy.get(file).has(proof)) seenBy.get(file).set(proof, why);
  };
  const flatTexts = pages.map((file) => [file, flat(texts.get(file))]);
  const having = new Map();
  for (const proof of proofs)
    for (const word of looksFor(texts.get(proof))) {
      if (!having.has(word))
        having.set(
          word,
          flatTexts.filter(([, text]) => text.includes(word)),
        );
      const found = having.get(word);
      if (found.length <= mostFiles)
        for (const [file] of found) tie(file, proof, `“${word}”`);
    }
  for (const file of pages) {
    const words = wordsOf(file);
    for (const proof of proofs) {
      const own = wordsOf(proof);
      if (within(own, words) || within(words, own))
        tie(file, proof, "its name");
    }
  }
  // The styles of every page are the first ones that `index.css` names, before the topics.
  const [first = ""] =
    texts.get(styles)?.match(/(?:@import "\.\/[^"]+";\n)+/) ?? [];
  const shared = new Set(
    [...first.matchAll(/"\.\/([^"]+)"/g)].map(([, name]) =>
      join(dirname(styles), name),
    ),
  );
  for (const [file, { length }] of users)
    if (isPage(file) && length > mostUsers) shared.add(file);
  return { proofs, pages, texts, users, seenBy, shared };
}

// Goes from the files to those that use them, level by level, and gives the first level
// with one that `stop` accepts. Without one, it gives nothing.
function firstUsers(files, users, stop) {
  const seen = new Set(files);
  for (let level = files; level.length;) {
    const found = level.filter(stop);
    if (found.length) return found;
    level = [...new Set(level.flatMap((file) => users.get(file)))].filter(
      (file) => !seen.has(file),
    );
    for (const file of level) seen.add(file);
  }
  return [];
}

function allUsers(file, users) {
  const seen = new Set([file]);
  for (const one of seen) for (const user of users.get(one)) seen.add(user);
  return seen;
}

// The components with a class of this style file.
function styledBy(file, { pages, texts }) {
  const names = [...texts.get(file).matchAll(/\.([a-z][\w-]*)/g)];
  const classes = [...new Set(names.map(([, name]) => name))].map(
    (name) => new RegExp(`["' \`]${name}["' \`]`),
  );
  return pages.filter(
    (one) =>
      one.endsWith(".tsx") && classes.some((c) => c.test(texts.get(one))),
  );
}

// Gives `chosen`, each name of a proof with its reason, or `all`, the file that says
// nothing about the proofs.
export function chooseProofs(changed, prepared) {
  const { proofs, users, seenBy, shared } = prepared;
  const chosen = new Map();
  const add = (proof, why) => {
    const name = nameOf(proof);
    if (!chosen.has(name)) chosen.set(name, why);
  };
  for (const file of changed) {
    if (isProof(file)) {
      // One that is gone has nothing to run.
      if (proofs.includes(file)) add(file, "it changed");
      continue;
    }
    if (starters.test(file)) return { all: file };
    if (unseen.test(file) || isTest(file)) continue;
    if (file.startsWith("server/")) {
      if (proofs.includes(served)) add(served, file);
      continue;
    }
    if (!users.has(file)) {
      // Nothing uses a deleted file, and the files that did have changed too.
      if (isPage(file)) continue;
      return { all: file };
    }
    // No import names an image or the worker of the page, so nothing says who shows it.
    if (isPage(file) && !isCode(file)) return { all: file };
    const using = proofsWith(file, users);
    for (const proof of using) add(proof, `it uses ${file}`);
    if (isProofCode(file)) {
      if (!using.length) return { all: file };
      continue;
    }
    const isStyle = file.endsWith(".css");
    if (!isStyle && !allUsers(file, users).has(page)) {
      // Only the service has it.
      if (proofs.includes(served)) add(served, file);
      continue;
    }
    const from =
      isStyle && !seenBy.get(file).size ? styledBy(file, prepared) : [file];
    const near = firstUsers(from, users, (one) => seenBy.get(one)?.size > 0);
    if (!near.length || [file, ...near].some((one) => shared.has(one)))
      return { all: file };
    for (const one of near)
      for (const [proof, why] of seenBy.get(one))
        add(proof, `${why} in ${one}${one === file ? "" : `, with ${file}`}`);
  }
  return { chosen };
}

// The proofs that import it, through files of `proofs/` only.
function proofsWith(file, users) {
  const seen = new Set([file]);
  for (const one of seen)
    for (const user of users.get(one)) if (isProofCode(user)) seen.add(user);
  return [...seen].filter(isProof);
}
