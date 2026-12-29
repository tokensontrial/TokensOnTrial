---
name: history-settings
description: Use when the user wants to choose how many days of token use Tokens On Trial keeps on this computer, how much space that takes, what time of day it is collected, or how long saved originals are kept.
argument-hint: "[days] [time] [originals]"
disable-model-invocation: true
---

# History settings

Claude Code deletes its own logs, after 30 days by default. This plugin saves a small summary of each day on this computer, so the usage report can look further back. This command sets how many days to keep, and when the numbers are collected.

## Steps

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" summary`.
2. If `$ARGUMENTS` already names the days or the time, go straight to that change.
3. Otherwise show both settings, ask what they'd like to change, then end your turn and wait:
   - **Days kept:** `keepsDays`, and `choices` as a table of days and approximate megabytes. Say how the sizes were worked out (`sizeHow`). Any other number works too, and 0 stops saving.
   - **Time collected:** `collects`. They can pick a time of day, or leave it to when Claude Code starts.
4. Make the change, one setting at a time, as below.
5. Say the new setting. For days, add the approximate size. Mention that both settings are also on the page that `/tokens-on-trial:stats-page` opens.

## Changing the days

Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" summary --keep <days>`. If it answers with `wouldDelete`, tell the user how many saved days would be deleted for good, then end your turn and wait. After a yes, run it again with `--code <code>`.

If the user names a size instead, such as 5 MB, work out the days from `choices` and tell them the number you'd set.

## Changing the time

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" summary --at 21:00`, in 24-hour time. Nothing changes yet.
2. Say that this adds one daily job to the computer's own scheduler (`creates`), that it uses no Claude tokens, and that a missed time is caught up later. On Windows, a small window may flash open while it runs. End your turn and wait.
3. After a yes, run it again with `--code <code>`.

To remove the job, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" summary --at off`. The numbers are then collected when Claude Code starts. Tell the user to do this before they uninstall the plugin.

## Saved originals

Before it changes a file, the plugin keeps a copy, so the change can be undone. Copies and trial files are deleted after 90 days unless the user picks another number. They aren't encrypted. No copy is kept of a settings file, because it can hold passwords and keys: only the changed setting is noted.

- `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" copies` shows how many there are, their size and `deletedAfterDays` (null means they stay until deleted).
- `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" copies --keep <days>` changes the number of days, and `--keep off` keeps them until the user deletes them.
- `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" copies delete` deletes them all.

If it answers with `wouldDelete`, say how many, and that those changes can't be undone afterwards. End your turn and wait. After a yes, run it again with `--code <code>`.

## What is saved

For each project and day: the number of sessions, token counts, list-price cost and the usual opening size, with the project's folder. No messages, file contents or skill names. It stays in the file named in `file`, and nothing is sent anywhere.
