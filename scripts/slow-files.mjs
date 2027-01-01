// Says which test files are too slow. Only CI refuses one, because its machines do nothing
// else. The files that were already slow there are in `slow-files.json` with their time:
// they can get faster, but not slower.
const list = "scripts/slow-files.json";
const testRules = "See .agents/docs/quality.md#quick-tests-and-service-tests.";
const show = (seconds) => seconds.toFixed(1) + " s";

// `times` has the seconds of the files of this run, and `listed` is the list. Gives what
// every run says, what CI refuses, and the files that get a second try there.
export function judge({ times, limit, listed, exists, ci, rules = testRules }) {
  const all = Object.entries(times).sort(([, a], [, b]) => b - a);
  const slow = all
    .filter(([, seconds]) => seconds > limit)
    .map(
      ([file, seconds]) =>
        `${file} took ${show(seconds)}, and the limit is ${limit} s. ${rules}`,
    );
  const problems = [];
  const again = [];
  if (!ci) return { slow, problems, again };
  const most = 3 * limit;
  for (const [file, seconds] of all) {
    const known = listed[file];
    if (seconds <= (known?.seconds ?? most)) continue;
    again.push(file);
    problems.push(
      known
        ? `${file} took ${show(seconds)} in CI, and had ${known.seconds} s. It can only get faster.`
        : `${file} took ${show(seconds)} in CI, and the limit there is ${most} s. Divide it, or make it faster. ${rules}`,
    );
  }
  for (const [file, { why }] of Object.entries(listed))
    if (!exists(file) || times[file] <= limit)
      problems.push(
        `Remove ${file} from ${list}: it does not need it any more.`,
      );
    else if (!why?.trim()) problems.push(`Say in ${list} why ${file} is slow.`);
  return { slow, problems, again };
}

export const table = (times) =>
  Object.entries(times)
    .sort(([, a], [, b]) => b - a)
    .map(([file, seconds]) => `${show(seconds).padStart(8)}  ${file}`)
    .join("\n");
