# My team

My team holds the usual bots of the owner, their workflow and the number of reviewers. A project gets a copy, and nothing links the two after that. With a live link, one change could change the workflow of every project while agents work.

My team is one more place in the tables of the bots, the workflows, the rules and the limits. Its `sourceId` is `teamId` in `shared/schema/team.ts`. No checkout has this ID, because a checkout has a path.

- Its data is in the snapshot with the data of the projects. A bot or a workflow must always be read by its `sourceId`, so nothing of My team starts, and the agent that [leads a project](roadmaps.md) does not see it.
- An older release opens the same database and does not show My team.
- `takesBots` in `server/team.ts` lets the usual requests change its bots, workflow, rules and number of reviewers. The requests for who merges, the guarded files, the limit of agents and the default account refuse it.

## A copy

`shared/team.ts` has every rule, for the page, the server and the demo. `POST /api/team/copy` goes from a project to My team, or from My team to a project.

1. The form chooses the IDs of the new bots, once. If all of them are there, the request was done already, and the answer is a success that changes nothing. A bot that was deleted since still counts, so an old request does not bring it back.
2. `seen` is the version of what the form showed of both places. Another version is refused, so of two different requests at the same time only one wins.
3. For a project, each tool must have it and answer, and each account must be signed in. The server chooses nothing in their place. The model is not checked here, because each launch checks it.
4. The checks of the tools wait, so another request can come meanwhile. The server then checks everything else again, and does not wait any more until the copy is saved.
5. `server/storage/team.ts` writes to the tables of four stores in one transaction, on its own connection. Each store gives it the function that writes one record.

A project that has bots gets only the kinds that it lacks, and keeps its workflow, its rules and its number of reviewers.

The old bots of My team are deleted, with their rows. A project keeps the row of a deleted bot for the names of its agents, and My team never had an agent.

## Who merges

This is never copied. A project whose bots were all deleted can still have "Chief of Staff" there. The copied workflow can have a final check, and Ducky would then merge without a choice of the owner. So the copy puts this project back to **You**. It keeps the guarded files, because they belong to the repository.

## Who answers a blocked agent

This is never copied either, for the same reason: a project that is empty can still have "Chief of Staff" in the table `answering`. The copy puts it back to **You**, and My team refuses the request.
