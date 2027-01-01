<img src="src/core/look/tot-icon.svg" width="72" alt="">

# Tokens On Trial

**See where your Claude Code tokens go, step by step. Trim what you don't need.**

A free plugin for [Claude Code](https://code.claude.com/docs). It changes nothing until you've seen the exact edit and said yes, and any trim can be undone for 90 days. More at [tokensontrial.com](https://tokensontrial.com).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/step-by-step-dark.png">
  <img src="docs/step-by-step-light.png" width="780" alt="The Your tokens tab. On the left, a stack of runs with the newest one open, step by step: the message you wrote, the total after step 5 of 7, and a graph with a bar for each step, split by color into what it went to, and a line for the total. On the right, the tokens of the last hour, split the same way.">
</picture>

*Your runs on the left, the newest one open step by step, and your use over time on the right. Sample data.*

## Install

Type these two lines in Claude Code, one at a time:

```
/plugin marketplace add tokensontrial/TokensOnTrial
/plugin install tokens-on-trial@tokensontrial
```

Then close Claude Code and open it again. You need [Node.js](https://nodejs.org) 20 or later.

It has been used on Windows, and its automated tests pass on Linux. It hasn't been tried on a Mac yet. If you try it on one, please [say how it went](https://github.com/tokensontrial/TokensOnTrial/issues).

### Get new versions

Type `/plugin marketplace update tokensontrial` in Claude Code.

To have new versions arrive by themselves, type `/plugin`, open **Marketplaces**, pick **tokensontrial** and choose **Turn on auto-update**. Then close Claude Code and open it again. It's off unless you turn it on.

A copy you added in the Claude app is separate. It updates from the app, not with these commands.

## Start here

Type `/tokens-on-trial:stats-page`. A page opens on your computer with your runs stacked up, the newest on top. The last one is open and goes step by step: what each step did, what came back, and the tokens it added. Beside it is your use over time, from the last 5 minutes to a year. Other tabs show a log of every run, and what you could trim.

To open the page without Claude Code next time, press **Add it** under Settings on the page. That adds a shortcut to your computer.

Two more commands to try first:

- `/tokens-on-trial:bloat-audit` lists what loads before Claude starts work, biggest first.
- `/tokens-on-trial:trim-suggester` shortens a `CLAUDE.md` or skill file, and shows you the exact edit.

The [plugin guide](plugin/README.md) lists all fifteen commands. They run only when you type them.

## You see every edit first

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/exact-edit-dark.png">
  <img src="docs/exact-edit-light.png" width="640" alt="The Check the changes window. It lists the lines that would go, says whether a rule would be lost, and shows the edit to CLAUDE.md with the removed lines struck out.">
</picture>

*Cutting an old section from a `CLAUDE.md` file. Sample data.*

The plugin's script reads the logs Claude Code already keeps on your computer. It sends nothing anywhere unless you set up a page on your own website. What Claude reads while it runs a command goes to Claude, as in any session. [How it treats your files](plugin/README.md#how-it-treats-your-files) has the details, including where copies for undo are kept.

## Ideas and feedback

Has an AI agent burned through your usage in a way that isn't covered here? [Open an issue](https://github.com/tokensontrial/TokensOnTrial/issues) and tell me what happened. Planned work is there too.

## Work on it

`src/core` holds the code, and `plugin/scripts/core` is a copy of it. After a change, run `npm run sync:plugin`, then `npm test`. There is nothing to install first.

## Related projects

- [claude-devtools](https://github.com/matt1398/claude-devtools) is a visual inspector for Claude Code sessions.

---

Built by [TheBigOso](https://github.com/TheBigOso). MIT license. This is an independent project and is not affiliated with or endorsed by Anthropic.
