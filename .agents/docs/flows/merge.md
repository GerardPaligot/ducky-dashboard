# A merge

1. `mergeRefusal` in `shared/merge.ts` says why a pull request cannot be merged, for the page and for the server. The lists hold what it needs, so a button costs no extra call. After the first pull request of a stack, GitHub can keep its branch. The next one is refused until its base branch changes, because its work would not reach the default branch. A branch that already received a merged pull request, such as `staging`, is not such a leftover.
2. `GET /api/merge` reads GitHub without a cache. It gives the commit, the base branch, the issues that close, and the ways to merge that the repository and its rules allow. The last way used in the repository comes first.
3. `POST /api/merge` holds the commit and the base branch that the confirmation showed. `server/merge.ts` reads everything again and refuses any difference. Then `gh pr merge` gets the commit too, so a push at the last moment stops the merge. It never gets `--admin`, `--auto` or `--delete-branch`.
4. GitHub owns the result, so Ducky stores no request. Requests for one pull request wait for each other. A repeated one finds the pull request merged at the same commit, and succeeds.
5. When `gh` fails, Ducky reads GitHub again before it answers. Without a clear answer it says that the merge is not confirmed, never that it failed.
6. The lists of GitHub still hold the pull request for some seconds, so `settleMerge` in `server/sources/index.ts` hides it. It also reads the issue lists again until GitHub closes the issues, for five minutes at most.
