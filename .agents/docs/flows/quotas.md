# A subscription that is almost used

Ducky starts nothing by itself with an account that reached the limit of the owner, 90% until they change it. The start waits, and goes on after the reset.

1. Every minute, before the planned starts and the workflows, `server/quotas.ts` asks each tool for `quotas`. `GET /api/quotas` asks too, if the last read is older than a minute. A tool that fails changes nothing: `server/storage/quotas.ts` keeps the last number of each account, with its time.
2. Each adapter says which account a number is about, or leaves the number out.
   - Orca: `rateLimits` of `orca account list`, by `usageMetadata.readingAccount`. An ID that is `null` is `system`. The accounts that Orca does not use now are in lists of their own, with the same shape and often an older time.
   - Paseo: `paseo usage`. The ID of a Claude report ends with the organization, and `paseo provider diagnostic` says the one of each provider. Without exactly one match, nothing is said. Codex does not say its account, so its number counts only if there is one report and `codex` is the only provider based on it. A diagnostic opens a login shell, which can leave a process behind. So Ducky asks again only when the accounts of the reports change, or after a day. Each launch asks too.
   - The windows of one model are left out.
3. `overQuota` in `shared/quotas.ts` says which window holds an account back, for the server, the page and the demo. An old number counts until its reset, because the use never goes down before it. After the reset it does not count, so the work goes on also when the tool is silent since. A window without a reset counts for as long as this kind of window lasts at most.
4. `held` in `server/slots.ts` is the only gate, and only for what starts without a click: first the switch of the planned starts, then the account, then [the limits](workflows.md#the-limits). `accountOf` finds the account: the one of the approved launch, or the default of the project. A message to an agent uses the account of that agent. An account that nobody knows holds nothing. A merge uses no account.
5. The state of the plan or of the run then has `queue.account`, without `queue.by`. A start that waits for its account takes no place from the others. It keeps `since`, so it has its rank again after the reset.
6. A reset can be a month away. That time does not count in the 14 days of a plan or a workflow, nor in the day that a final check waits for CI. A run keeps `heldUntil` for this. A plan counts its days until it was ready.
7. Several reviewers of one run can wait for different reasons. The run shows a limit first, then an account, then the rest.
8. `compare` in `server/activity.ts` reports `quota-waiting` once for each account until its reset, with the start that has waited the longest. If the account then waits for a longer window, that is no news. An older release cannot read this activity, so it raises the format of the database to 15. The tables and `queue.account` do not, because an older release ignores them.

`quotaNote` gives the reason. It has the tool and the percentage, never the name of the account, because that can be an email address. Only `/api/accounts` returns names. Ducky never takes another account by itself.
