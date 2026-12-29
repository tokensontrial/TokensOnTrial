---
name: try-settings
description: Use when the user asks what past sessions would have cost with other limits, or wants long or idle conversations shortened sooner, or fewer helper agents at once.
argument-hint: "[idle | long | helpers]=[number | default]"
disable-model-invocation: true
---

# Try other settings

Work out what the last 30 days here would have cost with other limits, then change one if the user wants it. It reads the logs on this computer and uses no tokens beyond this chat.

## Steps

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" limits`.
2. Show one short table for `idle` and one for `long`: the limit, `savesAtMost`, and how many more summaries. Say "at most" with every figure. If `costsMore` is there, say it would have cost more. For `helpers`, show `mostAtOnce` and say that nobody has measured the saving.
   Don't show the values in `leftOut`. Say in one line that they're too small here, from `leftOutWhy`. If a figure has `sessionsThatDidntFit`, say that it leaves those chats as they were.
3. Say what each one gives up. A summary drops detail, and Claude may read files again. Fewer helpers means the work takes longer.
4. Recommend one only if it saves something worth having. If nothing does, say so and stop. Otherwise ask, then end your turn and wait.
5. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" limits --set long=150000` with the chosen limit. Nothing changes yet. Show the diff, and the `warning` if there is one. After a yes, run it again with `--code <code>`.
6. Say that new sessions in this project use it, and that `/tokens-on-trial:undo` puts it back. `--set long=default` takes it out again.

## Facts to get right

- `idle`: Claude Code sums up a conversation after about an hour without the user, if it's at least this long. It does this only with the one-hour saved copy.
- `long`: Claude Code sums up a conversation when it reaches this size.
- `helpers`: above this number, Claude can't start another helper agent until one finishes.
- The change is for this project only, in `.claude/settings.local.json`. If a limit has a `note`, pass it on.
- The figures leave out files that Claude would have had to read again. In a test of a similar tool, 74% was promised and 49% was saved.
