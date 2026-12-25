# A send of findings

1. `server/sources/findings.ts` reads the review threads that a robot comment started: its ID, if it is resolved, how many comments it has, and if a person wrote there. The text never leaves that file. The key of the cache has what changes with the threads, so a refresh rarely costs a call.
2. `shared/findings.ts` works out what the page says, from the threads, the launches and the agents. Only the overview does this. `/api/projects/:id/author` finds the author, with the rules of a [fix of conflicts](conflicts.md).
3. The send is a [launch](launch.md) with the profile `findings-fixer`, without a form. Its message names the ID of each comment. The server reads them again, rebuilds the message and refuses a mismatch.
4. The request ID comes from the commit, the open comments and the previous send, not from the page. So every device that shows the same comments sends the same request, and the second one gets the first answer.
5. A send has the turn of its pull request, then the one of the worktree. The server checks the review, the last send, the author and the comments again just before the message leaves, also after a wait for Orca. A send that is not confirmed blocks the next one until its agent works.
6. The launch keeps the comments that it sent, and how many answers each had. The page compares them with the threads of now. The agent can end before GitHub shows its answers, so Ducky waits two minutes before it says that nothing happened. It then saves `ended`, so later work of the agent does not look like the send.
