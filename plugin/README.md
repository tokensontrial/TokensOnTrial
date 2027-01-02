# Tokens On Trial, the Claude Code plugin

See what Claude Code loads before it starts work, trim what you don't need, check that Claude still works as well, and undo any trim.

## Install

Type these two lines in Claude Code, one at a time:

```
/plugin marketplace add tokensontrial/TokensOnTrial
/plugin install tokens-on-trial@tokensontrial
```

Then close Claude Code and open it again. It needs [Node.js](https://nodejs.org) 20 or later.

To update later, type `/plugin marketplace update tokensontrial`. To get updates by themselves, type `/plugin`, open Marketplaces, choose tokensontrial, then turn on auto-update, close Claude Code and open it again. It’s off unless you turn it on.

## Start here

Type `/tokens-on-trial:stats-page`. A page opens with your runs stacked on the left, the newest on top, and your use over time beside them. A run shows blue while Claude is working and green once it's finished, then opens by itself to its steps. You can turn that off under Settings. Other tabs show a log of what Claude did in every run, trims, tools and settings. Opening it takes one short run. Press **Count newest session** at the top to count the session you're in as it stands, even while Claude is working, and see the project's total with it in. It counts Claude Code on this computer only. Work that a project in the Claude app does on this computer is counted and marked, and your own last run is shown first unless it's over a day older. Pick a project and a session at the top to see just that one. Press **Expand** on a run under **Step by step** to go through it from the message you wrote: what each step did, why, what came back, the tokens it added next to the other steps, the total so far, and the lines of the log that say so. Drag the slider to see the tokens of the last 5 minutes, up to the last day. Times follow your computer's time zone, and you can pick another under Settings on the page.

To open it without Claude Code, type `/tokens-on-trial:stats-page shortcut`, or press **Add it** under Settings on the page. That puts an icon on the Windows desktop, in the Applications folder inside your home folder on a Mac, or in the apps menu on Linux. Opening the page that way uses no tokens.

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
| `better-habits` | Finds habits that cost more than they need to, such as a big model on quick jobs or reading the same file twice, and offers a rule to add to `CLAUDE.md` or `AGENTS.md` |
| `try-settings` | Shows what past sessions would have cost with other limits on long chats, idle chats and helper agents, and changes one if you like |
| `usage-report` | Shows tokens over time, what each trim saved next to what it took to make and test, and what failed helper agents and silent retries cost |
| `stats-page` | Opens a page on your computer that breaks down your last run: startup, re-reading, new, and Claude's writing. Also shows use over time, trims you can tick and undo, failed helper agents, connectors, tickets, trial results and settings |
| `share-stats` | Keeps a page on your own website with your numbers, updated after your runs |
| `history-settings` | Sets how many days of token use and of saved originals to keep, and what time the numbers are collected |
| `undo` | Puts a trim back |

The commands run only when you type them, so the plugin adds no skill descriptions to your sessions.

## How it treats your files

- Nothing changes until you've seen the exact change and said yes.
- The original is saved in `.tokens-on-trial` in your home folder before a file is touched. These copies aren't encrypted, so anything private in the file is in its copy too. They're deleted when you undo the change, or after 90 days, and that change can't be undone after that. Pick another number, or delete them now, under Settings on the stats page or with `history-settings`.
- Settings files can hold passwords and keys, so no copy of them is kept, and only the setting that changes is shown. Undo puts that setting back.
- Uninstalling the plugin leaves the `.tokens-on-trial` folder in your home folder. Delete it yourself if you don't want it.
- The plugin's own script reads the logs on this computer and sends nothing anywhere, except to your own site if you set up `share-stats`. What Claude reads while it runs a command goes to Claude, as in any session.
- Claude Code counts some use that its logs don’t explain. The usage report and the stats page show it as “Unknown”, with its share. A session without a saved total is marked “not checked”.
- Claude Code deletes its logs after 30 days by default, so the plugin saves a small daily summary in `.tokens-on-trial`. It runs quietly when a session starts, at most twice a day. It holds token counts, costs, session counts and project folders, never messages or file contents. It keeps a year unless you change that with `history-settings`, where 0 turns it off. You can also pick a time of day there. That adds one daily job to your computer's own scheduler, which uses no Claude tokens. Turn the time off before you uninstall the plugin, so the job goes too. If you don't open Claude Code for over a month, your last session may be missed. At the same times, a second small file, `trim-costs.json`, saves how many tokens each trim took to make and test. It stays for as long as the plugin's record of the trim does.
- `stats-page` starts a small server that only your computer can reach, with a private key in its link. It reads Claude Code's logs, shows the first words of each message so you can tell runs apart, lists the files, commands and helper agents of each run in the Log tab, shows one run's message, commands, results and log lines under Step by step (passwords and keys it recognizes are hidden), and saves its settings and the suggestions it found on your computer. If you turn on "Use the app’s session names, and count Cowork" under Settings, it also reads session names and the Cowork logs from the Claude app's own files. That's off at first, and nothing from there leaves your computer. Cowork's numbers aren't kept after the app deletes its logs. It changes your files only after you've seen the exact edit, and any must, never, always or don't rule it would drop or reword, and pressed the button under it, and keeps a copy for undo. Opening it takes one short run. After that it uses no Claude tokens unless you press "Ask Claude to look" or turn on "Let Claude look by itself"; both send this project's instruction files and skill descriptions to Claude. The program behind it stays on until you press **Stop** on the page or close the page, and a red dot on the browser tab shows that it’s on. Then it reads nothing, but a small part stays on so that **Start** on the page works. Claude Code keeps its own logs, so Start also counts what you did in between. **Turn off completely** ends that part too. Turn **Live** off under Settings to read the numbers only when you press **Check the stats**; it then turns itself off 30 minutes after you last used the page, or after a time you pick. If the page is still open then, it only pauses, so you can press Start. You can also pick hours, such as 8:00 to 20:00. Closing the page during them pauses it too. That adds one daily job to your computer's own scheduler, which turns the program on and uses no Claude tokens. Turn the hours off before you uninstall the plugin, so the job goes too.
- Under Settings you can have the page show how much of your plan's 5-hour and weekly limits is used. Claude Code tells that only to its status line, so this adds one to your own `settings.json`, after you've seen the change. It isn't offered if you already have a status line. The numbers are kept in `.tokens-on-trial/plan`. It needs a Pro, Max or Ultra plan and Claude Code in a terminal. Turn it off before you uninstall the plugin.
- **Make a verdict card**, under Over time, draws a picture of your numbers for the days you picked, to save and share. It's made on your computer and sent nowhere. The project's name is left out unless you tick it, and file names are never on it.
- The shortcut to the stats page is made only when you ask for it. It starts a copy of the plugin's script in `.tokens-on-trial`, which is renewed after an update the next time a Claude Code session starts. Nothing runs until you open it. Remove it with `/tokens-on-trial:stats-page shortcut off`, or under Settings, before you uninstall the plugin.
- A project in the Claude app runs online and leaves no logs on this computer. Claude in that project can look up its totals and hand them to the plugin. They show in a part of their own, with the time they were looked up, and are kept in `.tokens-on-trial/online.json`: the names of the project and its tasks, and their token counts. A chat that has just begun can also say so, and the page shows that its numbers are coming until they're handed over. Nothing is added by itself, and `share-stats` never sends it.
- Online chats can also send their counts themselves, if you choose a way for it under Settings on the stats page. It's off until you do. Then the plugin, in a chat's own online workspace, runs a small program that takes in Claude Code's usage reports, keeps the token counts, and drops the rest. It sends the ids of the chat and its runs, the names of the project and the task, times, steps and token counts. To find the two names it reads the chat's messages and keeps nothing else from them. Messages, replies, files, models and costs are never sent. What came in is kept in `.tokens-on-trial/online-chats`. On your own computer the hook for this ends at once.
- The ways are a private GitHub repository, a folder in your OneDrive, Google Drive or Dropbox, or a tunnel straight to your computer with Cloudflare Tunnel or Tailscale. A public GitHub repository is refused. GitHub uses the Git sign-in that's already on your computer. For the three storages you make an app of your own there, which can only open its own files, and the sign-in is saved in `.tokens-on-trial`, unencrypted, readable by your user only. The settings you copy into the cloud environment hold that sign-in too, or the tunnel's key, so every chat in that environment can see it. Whoever has the sign-in can read and delete what is in the app's own folder, which holds the counts and the names of your projects and tasks, and nothing else in your storage. With a tunnel, a small program on your computer waits for the counts, also when the page is closed. It starts with the page or a Claude Code session, and through the tunnel it can only be given counts. Disconnect ends it.
- `share-stats` is off until you set it up and approve what it sends. It then puts a small page in one folder of the git repository your site is in, and updates it after your runs, at most every 10 minutes. It sends token counts and times, and never messages, project names or file names. It uses the git sign-in already on your computer and stores no passwords. Anyone who can open your site can see the page.
- When you reopen an old conversation that has to be paid for again, Claude Code shows you one line with the price. Only you see it, and it uses no tokens. Turn it off under Settings on the stats page.
- `trial-runner` starts extra Claude sessions, which use your plan or credit. It shows the number, and every command it will run, and asks first.

## What it needs

- Node.js 20 or later. `trial-runner` also needs git, and Claude Code signed in on the command line.

Token figures marked "estimated" use rates measured in real sessions on the newer models: about 3.5 characters a token for CLAUDE.md text, 3.0 for the skill list and 2.2 for connectors. For models before 4.7, which count about 30% fewer tokens, they are scaled to match. MIT license.
