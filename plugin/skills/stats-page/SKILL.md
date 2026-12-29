---
name: stats-page
description: Use when the user wants to open the Tokens On Trial stats page, see what their last run used, pick trim suggestions on a page, or switch the run breakdown on or off.
argument-hint: "[stop]"
disable-model-invocation: true
---

# Stats page

Open a web page that runs only on this computer. It has six tabs: the last run, live (every session side by side right now, where one project's cost went, or chats that ran in the cloud), use over time, trims to tick, tools (connectors, repeated rules, skill descriptions, tickets and trial results), and settings, including how long the history is kept.

## Steps

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" page`. If `$ARGUMENTS` is `stop`, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" page stop` instead and say it's closed.
2. Reply in one short sentence with the `link`, in case the browser didn't open by itself.

Don't repeat numbers from the page, or read it. It updates by itself after each run. Say that only if asked, along with these:

- Opening it takes this one short run. It stays in the page's list, but the page shows the run before it as the last run. After that the page uses no tokens.
- It stops by itself 30 minutes after it was last open. This command starts it again.
- The link holds a private key, so it shouldn't be shared. It works only on this computer.
- Trims change files only after the user has seen the exact edit on the page and pressed Make these changes. Undo is on the page too.
- It looks for trims by itself after each run, without using tokens. The page's settings can slow that down or stop it. Only the Ask Claude button uses tokens, or the setting that lets Claude look by itself, which is off unless they turn it on.
- Two tools can only be started in Claude Code, because Claude has to do the work: `description-tuner` and `trial-runner`. The page shows the command to copy.
- The switches are on the page. Off hides the breakdown. The daily summary is separate, in `/tokens-on-trial:history-settings`.
