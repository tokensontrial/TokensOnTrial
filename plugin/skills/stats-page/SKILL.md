---
name: stats-page
description: Use when the user wants to open the Tokens On Trial stats page, see what their last run used, pick trim suggestions on a page, switch the run breakdown on or off, or add a shortcut that opens the page without Claude Code.
argument-hint: "[stop | shortcut | shortcut off | online]"
disable-model-invocation: true
---

# Stats page

Open a web page that runs only on this computer. It has five tabs: Your tokens, with the runs on the left, newest on top, each opening to its steps, and use over time on the right (the last minutes and hours, the last run, then days to a year), a log of every run with what Claude did in it, trims to tick, tools (connectors, repeated rules, skill descriptions, tickets and trial results), and settings, including how long the history is kept.

## Steps

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" page`. If `$ARGUMENTS` is `stop`, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" page stop` instead and say it's closed.
   - If it's `shortcut` or `shortcut off`, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" page shortcut`, with `off` at the end to remove it. Then say in one or two short sentences where the icon is (`where`) and how to open it (`find`), or that it's gone. Stop there.
   - If it's `online`, follow **Online chats** below instead. Stop there.
2. Reply in one short sentence with the `version` that's running and the `link`, in case the browser didn't open by itself.

Don't repeat numbers from the page, or read it. It updates by itself after each run. Say that only if asked, along with these:

- Opening it takes this one short run. It stays in the page's list, but the page shows the run before it as the last run. After that the page uses no tokens.
- **Count newest session**, at the top of the page, reads the newest session at once, even while Claude is still working, and shows its last run, the whole session, and the project's total with it in. It uses no tokens, and the session is never counted twice.
- **Project** and **Session**, at the top, pick what the page shows. It starts with **All projects**, which adds up every project on this computer. The session list holds every session whose log is still there, with a search box. The page says what is picked, and **Back to all projects** undoes it. Projects that run online can be picked too, but have only totals.
- Each run shows its project, and the session's name if it has one. A session without a name goes by its first message. Under Settings, **Use the app’s session names, and count Cowork** reads the names and the Cowork logs from the Claude app's own files on this computer. It's off until the person turns it on, and nothing from there is sent anywhere.
- The runs on the Your tokens tab are stacked: blue while Claude is working, green with a check mark once finished. The newest finished run opens by itself, and the one before it folds. While the person reads another run, nothing moves and a sign says that a run finished. "Open a run by itself when it finishes" under Settings turns that off. The percentage beside Expand is the run's share of the tokens in the time the slider is set to, so it changes with the slider; a run that began earlier counts only for its part in that time, and one outside it has no percentage. The time slider moves a marker down the stack; the slider for days to a year doesn't. Claude Code writes a step's tokens to its log only when the step ends, so until then a run says that its numbers are coming.
- Each run is marked **Code** (Claude Code on this computer) or **App** (an online chat of a connected project, or Cowork).
- **How your tokens get to this page**, near the bottom of the first tab, has a flow diagram, and says why online chats need storage or a tunnel.
- Chats and calls in the Claude app run online and can't be seen from here, unless they send their counts (see **Online chats**). Voice calls never are.
- Each run opens to its steps, starting with the person's own message. Everything in it comes from Claude Code's log, except the reason for a step, which is worked out from the step before it. It uses no tokens. Passwords and keys it recognizes are hidden.
- Startup, sent again, new and written are each split into smaller rows, such as skills, connectors and command results. Those rows are estimates from the length of the texts in the log, and they add up to the part above them.
- The first slider under Over time shows the tokens of the last 5, 10, 20 or 30 minutes, 1, 2 or 6 hours, or day, for what is picked at the top. Each step counts at the time it happened. Online chats have no steps here, so they aren't in it.
- The program behind the page stays on until the person closes the page or presses Stop on it, or this command gets `stop`. A red dot on the browser tab, and “Live” at the top, show that it's on. After that it reads nothing, but a small part stays on so that **Start** on the page works, and Start also counts what Claude Code did in between. This command starts it at once, without pressing Start. **Turn off completely** on the page, or `stop` here, ends that part too, and then the page can't start it again by itself. Under Settings, **Live** can be turned off: then the page reads new numbers only when they press **Check the stats**, and the program turns itself off 30 minutes after it was last used, or after the time they pick there. If the page is still open then, it only pauses. They can also pick the hours it's on, which adds a daily job to the computer's own scheduler after they've agreed on the page; closing the page pauses it during those hours too. This command starts it again, and so does the shortcut, which needs no Claude Code and no tokens. Add it with `/tokens-on-trial:stats-page shortcut`, or under Settings on the page.
- The page counts Claude Code on this computer. Chats in the Claude app run online and aren't in it, unless they send their counts (see **Online chats**). A Claude that works in an app project can look up that project's token totals and add them as a separate part with `tot.js online --plan <file>`; they don't update by themselves. When a chat, call or task begins, that Claude can hand over a plan with only `project` and `working` (`chat`, `call` or `task`); the page then says that its numbers are coming, until they're handed over or two hours have passed. The plan can also hold `messages`: what the person wrote there, each with `id`, `item` (the id of its chat or task), `at`, `text`, `tokens` and `steps` of the reply. The page lists them for that project. When a Claude project works on this computer, its runs are marked, and the person's own last run is shown first unless it's over a day older.
- The version is under the name at the top of the page. If a session has started with a newer version than the page runs, the page says so and how to switch.
- The link holds a private key, so it shouldn't be shared. It works only on this computer.
- Trims change files only after the user has seen the exact edit on the page and pressed Make these changes. Undo is on the page too.
- It looks for trims by itself after each run, without using tokens. The page's settings can slow that down or stop it. Only the Ask Claude button uses tokens, or the setting that lets Claude look by itself, which is off unless they turn it on.
- Two tools can only be started in Claude Code, because Claude has to do the work: `description-tuner` and `trial-runner`. The page shows the command to copy.
- The switches are on the page. Off hides the breakdown. The daily summary is separate, in `/tokens-on-trial:history-settings`.

## Online chats

Chats of a project in the Claude app run in Claude's cloud and leave no log on this computer. Connected, each one sends its token counts, times, and the names of its project and task, never messages. There are six ways, and the person picks one on the page, under **Settings**, **Online chats**:

- **GitHub**: a private repository of theirs.
- **OneDrive**, **Google Drive** or **Dropbox**: a folder of its own in their storage. They first make a free app at that service, and sign in to it from the page.
- **Cloudflare Tunnel** or **Tailscale**: straight to this computer, with no online storage. This computer has to be on. A small program waits here for the counts, also when the page is closed, and ends when they press **Disconnect**.

1. Open the page as above, and point them to that setting. It lists the steps for each way. Never ask for a key, a secret or a code in the chat, and don't read the files named `online-*.json` in `.tokens-on-trial`, because they hold the sign-in.
2. GitHub can also be connected from here. Ask for a new, empty, private repository, which they make at https://github.com/new. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" online connect --repo <address>`. Nothing changes yet. Show them `adds`, `eachChatSends` and `never`, and ask for their yes. Then run it again with `--code <code>`.
3. The rest only they can do, in the Claude app. The page lists it under the way they connected: paste the copied settings into the project's cloud environment, allow the addresses it names, and have this plugin turned on for their account. For GitHub, they also add the repository to the project. The settings make Claude Code report its token counts to a small program inside the chat's own workspace. If the environment already sends its telemetry somewhere else, they'd replace that, so say so. Except for GitHub, one line holds a key that every chat in that environment can see, so it shouldn't be an environment they share.
4. It works for chats that start after that. `online fetch` gets the newest counts at once. `online disconnect` stops every way, or one with `--place <name>`; if a place can’t be reached, it says what is left to do. `online clear` forgets what was fetched, but while a way is connected, the next fetch brings it back. So disconnect first.
5. To change to another way, connect the new one and copy its settings. Keep the earlier one connected until the chats that use it are done. A chat that comes in both ways is counted once.
