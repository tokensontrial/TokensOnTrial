# Tokens On Trial

**Cut the bloat from your AI coding projects.**

A free plugin for [Claude Code](https://code.claude.com/docs). It shows where your tokens go, suggests what to trim, and changes nothing until you've seen the exact edit and said yes. Any trim can be undone.

> **Status: first public version (0.9.20).** The automated tests pass on Linux, and it has been used on Windows. It hasn't been tried on a Mac yet. Please [open an issue](https://github.com/tokensontrial/TokensOnTrial/issues) if something goes wrong.

## Install

Type these two lines in Claude Code, one at a time:

```
/plugin marketplace add tokensontrial/TokensOnTrial
/plugin install tokens-on-trial@tokensontrial
```

Then close Claude Code and open it again. You need [Node.js](https://nodejs.org) 20 or later.

## Start here

Type `/tokens-on-trial:stats-page`. A page opens on your computer that breaks down your last run, with tabs for use over time, trims and settings.

To open it without Claude Code next time, add a shortcut: type `/tokens-on-trial:stats-page shortcut`, or press **Add it** under Settings on the page.

Two more to try first:

- `/tokens-on-trial:bloat-audit` lists what loads before Claude starts work, biggest first.
- `/tokens-on-trial:trim-suggester` shortens a `CLAUDE.md` or skill file, and shows you the exact edit.

The [plugin guide](plugin/README.md) lists all fifteen commands. They run only when you type them.

## Your code stays yours

The plugin's script reads the logs Claude Code already keeps on your computer, and sends nothing anywhere unless you set up a page on your own website. What Claude reads while it runs a command goes to Claude, as in any session. [How it treats your files](plugin/README.md#how-it-treats-your-files) has the details, including where copies for undo are kept.

## Ideas and feedback

Has an AI agent burned through your usage in a way that isn't covered here? [Open an issue](https://github.com/tokensontrial/TokensOnTrial/issues) and tell me what happened. Planned work is there too.

## Work on it

`src/core` holds the code, and `plugin/scripts/core` is a copy of it. After a change, run `npm run sync:plugin`, then `npm test`. There is nothing to install first.

## Related projects

- [claude-devtools](https://github.com/matt1398/claude-devtools) is a visual inspector for Claude Code sessions.

---

Built by [TheBigOso](https://github.com/TheBigOso). MIT license. This is an independent project and is not affiliated with or endorsed by Anthropic.
