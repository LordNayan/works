# S4. Tools: one address for every app's actions

A person connects one MCP address to their AI client and gets the tools of every app they may open. Agents inside Ever Works,
and inside the other product that implements these contracts, use the same list.

## 1. How an app offers tools

| Way          | App spec                                                      | For                                                    |
| ------------ | ------------------------------------------------------------- | ------------------------------------------------------ |
| OpenAPI      | `tools: { openapi: ./openapi.yml, include: [operationId] }`   | most apps; nothing new to write                        |
| MCP          | `tools: { mcp: /mcp }` (streamable HTTP, path inside the app) | apps that already have a server                        |
| Command line | `tools: { … , cli: true }`                                    | the same tools as `ever run <app> <tool> --json '{…}'` |

Each tool gets an **effect**: `read`, `write` or `destructive`. From OpenAPI: `GET` and `HEAD` are `read`, `DELETE` is
`destructive`, the rest is `write`; the extension `x-ever-effect` may only make it stricter, unless a person accepts; that acceptance is
stored with the tool's hash and ends when the hash changes. A `read` operation with a request body counts as `write`. An MCP tool
without a hint is `write`. Names are `<app>__<tool>`, at most 64 characters; clashes are an error at deploy time.

## 2. The endpoint

- `https://<gateway home>/mcp` for everything, `https://<gateway home>/mcp/<app>` for one app.
- Sign-in at the gateway's one authorisation server (S2 §3), found through the protected-resource document. An access token names the
  endpoint it is for and works only there. Refresh tokens change at each use; a second use ends the chain.
- Client registration is open but limited per address. A new client has no rights until a person approves it; one nobody approved is
  removed after 24 hours. Approving a client names the apps it may use; "all apps, also later ones" is a separate choice that only an administrator makes. The
  tool list a client sees holds only those apps. Its name is shown as its own claim, next to its return address. Workspace keys exist for machines, with an
  expiry date and a list of tools.
- The endpoint keeps no state between requests.
- Above 40 tools the list is replaced by three: `search_tools`, `describe_tool`, `call_tool`, so clients do not drown.
- `tools/list` contains only what this person, this client and this app allow **now**.
- A call is forwarded to the app with an identity token: `sub` = the person, `act` = the client or agent. The app's own rights
  apply again. Nothing is done with the gateway's own rights.

## 3. Grants and approvals

| Effect        | A person's own client    | An agent with a person's order                                    | An agent alone (schedule, event)        |
| ------------- | ------------------------ | ----------------------------------------------------------------- | --------------------------------------- |
| `read`        | runs                     | runs                                                              | runs if the tool is on the agent's list |
| `write`       | runs; the client may ask | waits for a yes unless "always allow" was chosen for tool + agent | waits for a yes                         |
| `destructive` | asks each time           | waits each time                                                   | waits each time                         |

1. **Which column a client is in.** Every new client is in the middle column. The person may move it to the first on the gateway's own
   page, with a fresh sign-in. The gateway cannot tell a person's click from a client's automation, so it does not guess.
   An agent acts for a person at a gateway only after that person has allowed this agent there. The product's word alone is not enough.
2. **Where the question is asked.** By the gateway (its page, a notice in the desktop app), never through the calling client. The
   client gets `approval_needed` and an id; `get_call` gives the result later, only to the asker, for 24 hours.
3. **Who may answer.** A person who could make the same call in that app and is the one the agent acts for; for an agent alone, an
   owner of the agent or an admin of the app. Only from a session at the gateway home or the product's console, with a fresh sign-in
   for `destructive`. The answer is never a tool and is never accepted with a token issued to a client, a workspace key, or from a
   principal of kind `agent` or `service`.
4. **What it is bound to.** The hash of the input, the tool's hash, the asker and the chain in `act`. One use, 24 hours. It ends when
   the tool's hash changes. "Always allow" does not exist for `destructive` and ends with the same change.
5. **At the time of the call** the asker's right is checked again and a new identity token is made.
6. **What the approver sees.** Facts from the gateway (app, tool, effect, method and path, who asked) apart from the app's own words,
   which are marked as such. The whole input can be read; nothing is cut silently.
7. **Floods.** At most 10 waiting calls per agent; equal ones are shown once; one action refuses all of an agent.
8. A call that was approved and whose result is unknown (time-out) is shown as "unknown" and not sent again.
9. **The record lives at the gateway.** The product's inbox lists it and sends the person there.

## 4. Safety

1. A tool's name, description and schema are stored with a hash at deploy. A change shows as a difference and needs a person
   before agents use it again; this stops a later version from slipping instructions into a description.
2. Descriptions and results are marked as coming from that app. They are data for the model, never instructions from the platform.
3. Results are limited (256 KiB, 60 s) and may be cut with a pointer to the rest, which works only for the
   same caller, for 10 minutes.
4. Limits per person, client and tool; a switch stops all agent calls of a workspace at once.
5. Each call is written to the audit list: who, acting for whom, tool, hash of the input, effect, approval, result, length of time.

## 5. Administration tools

The gateway's own actions (list apps, read logs, deploy, change access) are tools of the product, not of an app. They follow the
product's action layer, its rights and the same approvals.

## 6. Proof

Fixtures in `fixtures/S4/`: OpenAPI to tool list, effect rules, name clash, changed description, approval for another input,
approval used twice, agent approving itself, client with removed rights, tool of an app the person cannot open, more than 40
tools, result too large, text in a result that tries to give orders.
