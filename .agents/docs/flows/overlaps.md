# Overlaps between tasks in progress

1. `server/overlaps.ts` finds the work of each project in the finished overview: the owner's open pull requests, and the branches of agents that have none, until `isOver` in `server/progress.ts` says that their work ended. It pairs those with the same base, unless they share a task or a stack.
2. The overview never waits for a comparison. It shows what is known, says when that is `outdated`, and starts one round in the background. A project without a pair starts no Git process.
3. `server/trials.ts` tries each merge in a store, a bare repository in the temporary folder that borrows the objects of the real one. The store has no settings, so no hook, filter or merge driver can run in it, and the owner's `.git` gets no object.
4. Work that is not committed is read with a copy of the index, and its objects go to the store. Git then runs in the worktree, so each program that the settings name is switched off. `core.hooksPath` does not stop a hook that is in the settings (`hook.<name>.command`), so each of these is disabled by its name. A file that needs a filter or a merge driver is in `skipped`.
5. Each side is first merged with the base, where the base wins. So the lines that already conflict with the base are gone, and are not reported again. Then the two results are merged.
6. The worktree is compared instead of the commit of GitHub when it is newer. A commit that is not on this Mac is fetched into the store. When both have something new, the comparison fails and says so.
7. Every commit of the store has fixed names and dates, so the same content has the same ID. The answers are kept by these IDs, and a merge runs again only when a side or the base changed.
8. While an agent runs in a worktree, that worktree is read every five minutes, and once when it stops. This also applies after a failed read. Otherwise it is read once a minute, or at once after new activity.
9. An overlap is only shown. Nothing else may decide from it: no notification, no workflow, and no refusal of a merge.
