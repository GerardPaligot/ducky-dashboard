---
name: write-spec
description: Write a spec for Ducky as a GitHub issue, always with the same template. Use when the owner asks for a spec or an issue, or wants an idea written down before building it.
---

# Write a spec

A spec is one GitHub issue of this repository. It says what to build and how to know that it works. Create or edit an issue only when the owner asks. Do not start the work.

1. Read `.github/ISSUE_TEMPLATE/spec.md`. Copy everything below its front matter. Keep its three headings, their order and the `*` bullets, and add no other heading.
2. Read the open issues with `gh issue list`, and search the closed ones with `gh issue list --state closed --search "<words>"`. If one covers the same subject, ask the owner whether to update it.
3. Check in the code what Ducky does today. Settle small choices yourself and list them in your reply. Ask only about a choice that changes the goal.
4. Replace the sample items:
   - **Goal**: one to three results for the owner, not a solution.
   - **Success criteria**: each item is one behaviour that someone can check on the page or with a test. Include failures and limits. Leave out "works well" and "is fast" without a number. Search in [Quality](../../docs/quality.md) for the rule before you decide how something is tested, as [Reading](../../../AGENTS.md#reading) says. Never set one total that every branch shares, such as a number of processes for all the tests, because each branch then changes the same line.
   - **Additional Context**: first `Blocked by:`, with the number of each issue that must be finished before this one and the reason, or `none`. Then what happens today, the decisions already made, and what is out of scope. Name a file only when it saves a search.
5. Write short, plain sentences. One idea for each bullet. Never include real task titles, names, IDs or secrets. Counts are fine.
6. Give it a short title that starts with a verb, without a prefix. Use the label `enhancement`, or `bug` for a defect. Put the body in a temporary file:

   ```sh
   gh issue create --title "<title>" --label enhancement --body-file "$file"
   ```

7. For each blocking issue, also set the relation on GitHub, which shows the order in the issue list. Check the other direction too: if the new issue must come before an open one, update that one.

   ```sh
   id=$(gh api "repos/{owner}/{repo}/issues/<blocking number>" --jq .id)
   gh api -X POST "repos/{owner}/{repo}/issues/<blocked number>/dependencies/blocked_by" -F issue_id="$id"
   ```

8. Read it back with `gh issue view <number>`. Give the owner the link, the choices you made and the order of the open issues.

An issue blocks another only when the other cannot be built or would work badly without it. A preference is not a blocker.

The commit that finishes the work says `Closes #<number>`.
