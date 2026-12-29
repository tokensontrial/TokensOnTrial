---
name: connector-check
description: Use when connectors or MCP servers may be loading in sessions that never use them.
argument-hint: "[project folder]"
disable-model-invocation: true
---

# Connector check

Find connectors (MCP servers) that load in this project but are rarely used.

## Steps

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" connectors`. For another folder, add `--project "<folder>"`. It counts each connector's calls in this project's local logs, and the text it adds at startup. A call is a use of one of its tools or prompts, or a read of its resources.
2. If `enough` is false, there are fewer than five sessions. Show the counts, call them early, and suggest nothing.
   Each connector has an `enough` of its own. False means fewer than five sessions loaded it (`sessionsLoaded`), so it may have been added only just now. Show it, say it's too early to tell, and don't suggest switching it off.
3. List connectors with no calls first, then the rarely used ones. Give each one's startup tokens and what Claude would lose without it, in plain words. `toolNames` shows what it can do, and `tokens` includes `instructionTokens`.
   Say what `covers` says once, beside the counts, and ask about any the user needs for this project but not for the other work done here.
   If `nameUnknown` is true, the logs hold only an id. Work out what it is from `toolNames` and `about`, call it "looks like Gmail", for example, and never state it as certain. Leave the id out, unless two look alike.
4. Ask which to switch off for this project, then end your turn and wait.
5. Switch off the chosen ones, as below.

## Switching off

`switchOff` says how, for each connector:

- **`connectorsOff`:** most connectors. Write `{ "title": "Docs switched off", "connectorsOff": ["Docs"], "connectorTokens": 850 }` to the path in `planFile`, with the names exactly as `switchOff` gives them, and run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" apply --plan <file>`. Show the settings change, and after a yes run it again with `--code <code>`. It applies to this project only: the connector stays set up, and other projects keep it. `/tokens-on-trial:undo` reverses it.
- **By hand, in the Claude app** (`viaApp`): the desktop app brings these in, so `/mcp` can't turn them off. Give one plain list of names, largest first, and the steps from `switchOff`. Say that disconnecting one removes it from every project and chat, so it's only worth it for a connector they need nowhere.
- **By hand, other:** tell the user to open Claude Code in a terminal in this project, type `/mcp`, and turn the listed names off. They turn them back on in the same place.
- **Part of the Claude app** (`appPart`): don't suggest these. Give their total in one line, and say we don't know a way to turn them off.

If the user picked a connector from claude.ai, whose name starts with `claude.ai`, say that this works for sessions in a terminal. Sessions inside the Claude desktop app get their connectors from the app, so there it may still load.

## Facts to get right

- The tokens are what the logs show at startup: tool names and the connector's own instructions. Full tool definitions usually load only when needed, so don't count them.
- `stillStarting` counts short sessions that ended before the connector was ready. It would probably have loaded in those too.
- The token figures are estimates, at about 2.2 characters a token. That rate comes from a few test sessions where the real drop was measured, so call the saving "about" and never exact.
- `joinedLate` means the connector started slowly and joined after the first reply. Its tokens count from then on, not in the startup size.
- If a connector has 0 tokens, the logs didn't show its text. Say the saving is unknown.
- `/tokens-on-trial:stats-page` lists the connectors on a page too, under Tools. Say so once, at the end.
- Unused is not the same as useless. A connector for rare jobs, such as releases, may be worth keeping.
