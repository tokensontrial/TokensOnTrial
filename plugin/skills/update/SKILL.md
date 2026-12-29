---
name: update
description: Use when the user wants to know if a newer version of Tokens On Trial is out, or wants to install it.
argument-hint: "[check]"
disable-model-invocation: true
---

# Update

Look for a newer version of this plugin, and install it.

## Steps

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" update check`. It asks GitHub for the newest version number and changes nothing.
2. If `available` is false, say which version is installed and that it's the newest. Stop there.
3. If `by` is `app`, say that this copy came through the Claude app, so only the app can update it: open Plugins, find the tokensontrial marketplace and pick Check for updates. "Sync automatically" there does it by itself from then on. Stop there.
4. If `$ARGUMENTS` is `check`, give both version numbers and stop. Otherwise run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" update`.
5. Say which version is installed now, and that the commands and hooks use it after Claude Code is closed and opened again.

If it fails, say what the error was and show the two `commands` to type.
