# A send of findings

This is about the comments on GitHub. The findings of a [review in Ducky](reviews.md) have their own message.

1. `services/github/findings.ts` reads the review threads that a robot comment started: its ID, if it is resolved, how many comments it has, and if a person wrote there. The text never leaves that file. The key of the cache has what changes with the threads, so a refresh rarely costs a call.
2. `shared/findings.ts` works out what the page says, from the threads, the launches and the agents. Only the overview does this. `/api/projects/:id/author` finds the author, with the rules of a [fix of conflicts](conflicts.md).
3. The send is a [launch](launch.md) with the use `findings-fixer`, without a form. Its message names the ID of each comment. The server reads them again, rebuilds the message and refuses a mismatch.
   - The agent resolves each comment that it fixed. A pushed secret is the only exception: it removes the secret, replies "Fixed in <commit> 🤖" and leaves the comment open. The owner resolves it on GitHub once the secret was replaced. The rule is in `robotRules` of `shared/launch.ts`, because the text of a comment is only data for this agent.
   - Nothing else knows about secrets. An open comment holds back every [merge without a click](merge.md#without-a-click), and `fixIn` in `services/github/findings.ts` still reads the commit, so the [results](results.md) count the finding as fixed.
4. The request ID comes from the commit, the open comments and the previous send, not from the page. So every device that shows the same comments sends the same request, and the second one gets the first answer.
5. A send has the turn of its pull request, then the one of the worktree. The server checks the review, the other agents that fix this pull request, the last send, the author and the comments again just before the message leaves, also after a wait for Orca. A send that is not confirmed blocks the next one until its agent works.
6. The launch keeps the comments that it sent, and how many answers each had. The page compares them with the threads of now. The agent can end before GitHub shows its answers, so Ducky waits two minutes before it says that nothing happened. It then saves `ended`, so later work of the agent does not look like the send.
