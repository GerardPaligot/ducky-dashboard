// Finds a run of a pull request that passed with exactly the files of this commit.
// Without a certain answer it gives none, and every check runs.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";

const repository = process.env.GITHUB_REPOSITORY;
const read = (command, ...args) =>
  execFileSync(command, args, { encoding: "utf8" }).trim();
const github = (path) =>
  JSON.parse(read("gh", "api", `repos/${repository}/actions/${path}`));

function find() {
  const name = "tree-" + read("git", "rev-parse", "HEAD^{tree}");
  for (const artifact of github("artifacts?name=" + name).artifacts) {
    const { id } = artifact.workflow_run;
    const run = github("runs/" + id);
    const url = `https://github.com/${repository}/actions/runs/${id}`;
    if (
      artifact.name === name &&
      run.html_url === url &&
      run.event === "pull_request" &&
      run.status === "completed" &&
      run.conclusion === "success" &&
      run.path === ".github/workflows/ci.yml" &&
      Number.isInteger(run.repository?.id) &&
      // A fork can change what its run records.
      run.head_repository?.id === run.repository.id
    )
      return url;
  }
}

try {
  const url = find();
  if (url) {
    const text = "These files already passed every check in " + url;
    console.log("::notice::" + text);
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + "\n");
    appendFileSync(process.env.GITHUB_OUTPUT, `run=${url}\n`);
  } else
    console.log("No pull request passed with these files. Every check runs.");
} catch {
  console.log("GitHub gave no usable answer. Every check runs.");
}
