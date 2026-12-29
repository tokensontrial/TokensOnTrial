# Tokens On Trial, the Claude Code plugin

See what Claude Code loads before it starts work, trim what you don't need, check that Claude still works as well, and undo any trim.

## Install

Type these two lines in Claude Code, one at a time:

```
/plugin marketplace add tokensontrial/TokensOnTrial
/plugin install tokens-on-trial@tokensontrial
```

Then close Claude Code and open it again. It needs [Node.js](https://nodejs.org) 20 or later.

To update later, press **Check for updates** under Settings on the stats page, or type `/tokens-on-trial:update`. Then open Claude Code again. If you added the plugin through the Claude app, update it there: open Plugins, find the marketplace and pick **Check for updates**.

## Start here

Type `/tokens-on-trial:stats-page`. A page opens that shows what your last run used, with tabs for all your sessions side by side, use over time, trims and settings. Opening it takes one short run.

## All the commands

Type `/tokens-on-trial:` in Claude Code to see them:

| Command | What it does |
|---|---|
| `bloat-audit` | Shows what loads when a session opens, biggest first |
| `trim-suggester` | Shortens a CLAUDE.md or skill file, keeping every rule |
| `hide-or-cut` | Hides skills you never use, and cuts whole sections you pick |
| `duplicate-finder` | Finds rules that load twice |
| `description-tuner` | Shortens a skill's description, and tests that it still starts when it should |
| `connector-check` | Finds connectors that load but are never used, and switches them off for one project |
| `ticket-sorter` | Splits a long ticket file, so Claude reads only the current ones |
| `trial-runner` | Runs the same small tasks before and after a trim, once each check has been proved fair |
| `better-habits` | Finds habits that cost more than they need to, such as a big model on quick jobs, and offers a rule to add to `CLAUDE.md` or `AGENTS.md` |
| `try-settings` | Shows what past sessions would have cost with other limits on long chats, idle chats and helper agents, and changes one if you like |
| `usage-report` | Shows tokens over time, what trims saved, and what failed helper agents and silent retries cost |
| `stats-page` | Opens a page on your computer that breaks down your last run: startup, re-reading, new, and Claude's writing. Also shows use over time, trims you can tick and undo, failed helper agents, connectors, tickets, trial results and settings |
| `share-stats` | Keeps a page on your own website with your numbers, updated after your runs |
| `history-settings` | Sets how many days of token use and of saved originals to keep, and what time the numbers are collected |
| `undo` | Puts a trim back |
| `update` | Looks for a newer version of the plugin and installs it |

The commands run only when you type them, so the plugin adds no skill descriptions to your sessions.

## How it treats your files

- Nothing changes until you've seen the exact change and said yes.
- The original is saved in `.tokens-on-trial` in your home folder before a file is touched. These copies aren't encrypted, so anything private in the file is in its copy too. They're deleted when you undo the change, or after 90 days, and that change can't be undone after that. Pick another number, or delete them now, under Settings on the stats page or with `history-settings`.
- Settings files can hold passwords and keys, so no copy of them is kept, and only the setting that changes is shown. Undo puts that setting back.
- Uninstalling the plugin leaves the `.tokens-on-trial` folder in your home folder. Delete it yourself if you don't want it.
- The plugin's own script reads the logs on this computer and sends nothing anywhere, except to your own site if you set up `share-stats`, and to your own private repository if you connect one for cloud chats. What Claude reads while it runs a command goes to Claude, as in any session.
- Claude Code counts some use that its logs don’t explain. The usage report and the stats page show it as “Unknown”, with its share. A session without a saved total is marked “not checked”.
- Claude Code deletes its logs after 30 days by default, so the plugin saves a small daily summary in `.tokens-on-trial`. It runs quietly after every reply while **Live** is on in the stats page's settings, and when a session starts, at most twice a day. With Live off, the page also waits until you press “Check the stats”. It holds token counts, costs, session counts and project folders, never messages or file contents. It keeps a year unless you change that with `history-settings`, where 0 turns it off. You can also pick a time of day there. That adds one daily job to your computer's own scheduler, which uses no Claude tokens. Turn the time off before you uninstall the plugin, so the job goes too. If you don't open Claude Code for over a month, your last session may be missed.
- `stats-page` starts a small server that only your computer can reach, with a private key in its link. It reads Claude Code's logs, shows the first words of each message so you can tell runs apart, and saves its settings and the suggestions it found on your computer. It changes your files only after you've seen the exact edit, and any must, never, always or don't rule it would drop or reword, and pressed the button under it, and keeps a copy for undo. Opening it takes one short run. After that it uses no Claude tokens unless you press "Ask Claude to look" or turn on "Let Claude look by itself"; both send this project's instruction files and skill descriptions to Claude. It stops 30 minutes after you last had it open.
- Checking for updates happens only when you ask. It gets one small public file from GitHub and sends nothing about you. Updating runs Claude Code's own update commands.
- Cloud chats are off until you connect a private repository under Settings on the stats page. The plugin then puts one small marker file in it. When that repository is added to a cloud chat, the plugin there leaves a small file in it after every reply: an id, the project’s name, times, counts and costs, never messages. Your stats page pulls those files into `.tokens-on-trial/cloud` on your computer. It refuses a public GitHub repository. Disconnecting takes the marker away, so chats stop sending.
- `share-stats` is off until you set it up and approve what it sends. It then puts a small page in one folder of the git repository your site is in, and updates it after your runs, at most every 10 minutes. It sends token counts, costs and times, and never messages, project names or file names. It uses the git sign-in already on your computer and stores no passwords. Anyone who can open your site can see the page.
- When you reopen an old conversation that has to be paid for again, Claude Code shows you one line with the price. Only you see it, and it uses no tokens. Turn it off under Settings on the stats page.
- `trial-runner` starts extra Claude sessions, which use your plan or credit. It shows the number, and every command it will run, and asks first.

## What it needs

- Node.js 20 or later. `trial-runner` also needs git, and Claude Code signed in on the command line.

Token figures marked "estimated" use rates measured in real sessions on the newer models: about 3.5 characters a token for CLAUDE.md text, 3.0 for the skill list and 2.2 for connectors. For models before 4.7, which count about 30% fewer tokens, they are scaled to match. MIT license.
