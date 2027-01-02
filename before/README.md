# What is here for what came before

Until this version, one service gave both the page and the answers on one port, and an agent called it with `curl`. Agents, plans, pages and installed versions from then still need the code of this folder.

| File          | Who needs it                                                                                                                                                                      |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `requests.ts` | An agent that started before, which calls the port of the page with `curl` and its key. The update script of a version from before, which asks that port if the new version works |
| `prompts.ts`  | A plan or a planned agent whose approved prompt has `curl`. Its saved text stays as it was approved                                                                               |
| `return.ts`   | A return to a version from before, which only knows prompts with `curl`                                                                                                           |
| `left.ts`     | The line of the log below                                                                                                                                                         |

## When it goes

Delete the whole folder, and what imports it, when all of this is true:

- The update to the first version with a dashboard is 30 days old.
- No agent has a key from before it.
- No saved prompt that can still start has `curl`.
- The installed previous version has a dashboard too.

At each start, the installed service writes one line about them in `~/.ducky/server.log`. It has only numbers:

`From before the dashboard: days since the update: 3, keys of agents from before: 1, saved prompts with curl: 2, previous versions from before: 1`
