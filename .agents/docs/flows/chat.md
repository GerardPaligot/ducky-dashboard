# The conversation of a project

A project of Ducky has at most one, on an agent in its main folder. Ducky stores the link and never the content, not even the title.

1. `shared/chat.ts` holds the prompt and its rules. `chatRules` is also what the owner copies for a conversation that Ducky did not start. The rule against edits is only in the prompt, because no tool can block an edit.
2. The page sends each change to `POST /api/chats` with a new ID, and with `replaces`, the ID of the conversation that it showed. The same ID again gives the first answer. Another conversation in the meantime gives 409. So two clicks or two devices never start two.
3. `server/chats.ts` runs one change at a time for each project. A start uses the records of a [launch](launch.md). It goes into the main folder with `launchIn`, without a worktree. Uncommitted changes and other agents do not hold it back, because it only reads. Without an answer it stays `unconfirmed`, and the page repeats the same request.
4. `chats` in the snapshot says for each project if the conversation is open, starting, not confirmed, not checked or gone. A tool that does not answer never makes it gone, and nothing but the owner removes the link. A project without a page has no button, so its conversation is an agent like the others until the project is back. Another project can then link it, and the first one loses it.
5. The agent has the ID of the project in `chat`. A rule about work or attention reads this field: `decide`, `taskIds`, `agentPulls`, `canClear` and `eligibleAgents` in `shared/`, `events` in `browser/lib/work.ts`, and the activity and the publications on the server. After an unlink the field is gone, and the agent is like the others.
6. Only `ProjectChat` in `browser/components/` shows that it waits for the owner. `chatOf` in `browser/lib/chats.ts` says why it cannot be opened on this device.
7. The job `project-chat` is only for this conversation. The launch forms, the runs, the plans and the workflows do not offer it, and the server refuses it there.

`createsIssues` of a [bot](bots.md) counts only for a project with GitHub tasks. Two projects of one checkout share their bots, so `canCreateIssues` asks both.
