---
name: usage-report
description: Use when the user asks where their Claude Code tokens went, or whether trims are lowering use over time.
argument-hint: "[days]"
disable-model-invocation: true
---

# Usage report

Show token use over time in this project, from the logs and the saved daily summary on this computer.

## Steps

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" usage --days <n>`, with the number in `$ARGUMENTS` or 7, the same as the stats page.
2. Compare `now` with `before`, the same number of days just before it. If `beforeIsWhole` is false, the records don't cover all of that earlier time, so don't call it up or down.
3. For each entry in `trims` without `tickets`, compare `openingBefore` with `openingAfter`. If `startsSince` is 0, say it's too soon to tell.

4. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" failures --days <n>` with the same number. It lists helper agents that failed and requests that were sent again.

## Answer with

1. One sentence: total tokens, and up or down from the period before.
2. How much was startup content (`startup`), and how much was the session re-reading itself (`reread`).
3. Unknown: `now.unknown`. Give its `tokens`, `percent` and `cost`, and say what `says` says. If `notChecked` has sessions or tokens, give them as “not checked”. If `percent` is null, say the unknown share hasn't been checked, never that it is 0.
4. Trims so far, leaving out entries with `tickets` or `other`. For each, put `savedAtEveryStep` next to what it used: `used.make` plus `used.test`. The saving is estimated, and what it used is `measured`, so say which is which. If `make` or `test` is null, say that part isn't known, never that it is 0. If `complete` is false, say “at least”. If `stepsMissing` is true, the saving is “at least” too. If `shared` is true, an earlier trim made in the same message carries the tokens for both. With no trims, skip this.
5. If `helpers.list` or `silentRetries.times` isn't empty or zero: how many helpers failed or were stopped, and what was `lost`, in dollars, tokens and weighted tokens. Explain weighted in one sentence, from `weighted`. Say if the same job was sent again. Skip this when nothing failed.
6. One suggestion, only if the numbers support it. To suggest a smaller opening, `opening.next` has to name a command: give that command, its item and size, and say that only about `opening.changeable` tokens of the opening can be changed, because the rest is mostly Claude Code's own. If `opening.next` is null, don't suggest trimming the opening, however large `startup` is.

Offer a table from `byDay`, or `byMonth` for a long period. Show it only if asked. Add that `/tokens-on-trial:stats-page` shows this as charts for any dates.

## Facts to get right

- `startup` counts the opening content again at every step, because each step sends it again. Say it that way.
- `unknown` is measured: Claude Code's own saved total minus the replies in its logs. It's already in `tokens` and `cost`, so never add it again. `percent` is a share of the part that could be checked. What the tokens were for isn't known, so any reason you give is a guess.
- Re-read tokens are billed at a much lower rate. Never present a token share as a cost share. The cost share of startup is `startupCost` out of `cost`.
- Dollar figures are list prices. On a subscription they are not a bill.
- Claude Code deletes old logs, after 30 days by default. This plugin saves a daily summary that goes back further. Name the first day known, `firstDay`.
- To keep a longer or shorter history, point to `/tokens-on-trial:history-settings`.
- These records cover this computer only, not cloud sessions or other machines.
- `savedAtEveryStep` counts the trimmed text once for every step since, because each step would have sent it again. What a trim used counts every step too, so only compare it with that number. `savedSoFar` counts it once per session, so never put it next to what a trim used.
- Say what a trim saved in tokens only. No test has shown that a trim makes a short session cheaper.
- Fewer tokens can just mean less work. Compare `perSession` as well as the total. It is null when no session began in those days, which is not zero.
- `mayHaveCostUpTo` is an estimate and not part of `lost`. Never add the two, and never add `sentAgain.cost`, which paid for work that was needed.
- An opening can change for other reasons, such as a new connector or a longer first message. Don't credit the whole change to a trim.
