---
name: bloat-audit
description: Use when sessions feel expensive or slow to start, or before trimming, to see what Claude Code loads before any work begins.
argument-hint: "[project folder]"
disable-model-invocation: true
---

# Bloat audit

Show what loads at the start of every session in this project, biggest first. Read only: change no files.

## Steps

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" audit`. For another folder, add `--project "<folder>"`.
2. Use `opening.tokens` as the measured total. If `opening` is null there are no logs here, so say the total is estimated and leaves out Claude Code's own share.
3. Take the five largest entries in `items`. One with a `command` can be changed with that command. One with `why` can't be changed here, and `why` gives the reason.
4. Read `next`. It's the largest item the user can act on, with the command that fits it.

## Answer with

1. One sentence: the total, and how much of it the user could change (`changeable`).
2. A table of the five items: what it is, tokens, measured or estimated, and whether the user can change it.
3. One suggested next command: the one in `next`, naming its item and size. Don't suggest another, even if a larger item has a `why`. For `/plugin`, say to switch that plugin off there if this project doesn't need it. If `next` is null, say that nothing here is large enough to be worth trimming, and suggest no command.

A whole section that nobody needs can go with `/tokens-on-trial:hide-or-cut`. Mention that only if the user asks for more.

Offer the full list. Show it only if asked. Add that `/tokens-on-trial:stats-page` shows the same on a page, with trims to tick.

## Facts to get right

- Pass on anything in `notes`. It covers cases where a trim may save nothing.
- A skill's full text loads only when the skill is used. At startup it costs its name and description.
- What is left over is Claude Code's own instructions and tools, plus the first message. Label it "can't be trimmed".
