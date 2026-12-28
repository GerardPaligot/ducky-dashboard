# What needs the owner

The panel **Needs you** and the page of a project must show the same items. Both get them from the overview.

1. The overview lists only the pull requests and tasks of the owner. The page of a project lists those of everybody. So `heldBy` in `shared/held.ts` adds to the overview what each project has: the IDs of its agents, the URLs of its pull requests, the tasks that something is about, and the few pull requests of other people that can need the owner.
2. The server fills it from the lists that the overview just read. `lastListed` in `server/sources/index.ts` only looks into the caches, so the panel costs no request.
3. `projectView` in `browser/lib/held.ts` builds a project from it. `queue` in `browser/lib/work.ts` uses this view for the page of a project too, so a new rule in `queue` reaches both places. If the rule reads another field of the snapshot, add this field to `overviewOf` or to `projectView`. Without it, the item goes to **Not in a project**.
4. `needs` in `browser/lib/needs.ts` groups the items. An item of several projects is in one group that names them. What no project has goes to **Not in a project**. A pull request that a project has and that only waits for a review is in neither, because the page of the project does not list it.
5. `needs` also names the projects that can miss something: a service with a problem, an outage, comments or checks that could not be read, or a project that is not available. The panel never says that nothing needs the owner while there is one.
6. `waitsSince` uses the time that the item has, or the last change that `activity` has about its reason. It gives nothing when Ducky does not know.
