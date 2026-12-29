---
name: share-stats
description: Use when the user wants their Tokens On Trial numbers on their own website, or wants to stop, update or take down that page.
argument-hint: "[site address | on | off | now | remove]"
disable-model-invocation: true
---

# Share stats

Keep a page on the user's own website that shows their token numbers and updates by itself after their runs. The site has to live in a git repository, as sites on GitHub Pages, Netlify, Cloudflare Pages and Vercel usually do.

## Setting it up

1. Get the repository's address and, if they care, the folder. The folder is `tokens` unless they say otherwise. Add `--branch <name>` only if the site isn't built from the main branch.
2. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" share --repo <address> --folder <folder>`. This sends nothing.
3. Show the plan in a few plain lines: the files it adds, one example run and one example day from `sends`, and the `link` if there is one. Say these three things too:
   - Anyone who can open the site can see the numbers and the times of the runs. No messages, project names or file names are sent.
   - The totals per day cover every project on this computer. Runs from sessions that are switched off on the stats page are left out.
   - It uses the git sign-in and git name already on this computer, and stores no passwords.
4. Ask for a yes. Only after it, run the same command with `--code <code>`.
5. Give the link. If there's none, say the page is in that folder of their site. A GitHub site also needs Pages turned on, under Settings, Pages in the repository. Don't turn it on for them.

If git can't sign in, tell the user what git said. Don't ask for a password or token, and don't put one in the address.

## Afterwards

- `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" share status` shows if updates are on, when the last one was sent, and any problem.
- `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" share off` stops updates and `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" share on` starts them again. What was already sent stays online.
- `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" share now` sends the numbers right away.
- `node "${CLAUDE_PLUGIN_ROOT}/scripts/tot.js" share remove` lists what it would delete. After a yes, run it again with the `code`. Tell the user older versions stay in the repository's history.

Updates go out in the background at most every 10 minutes, because hosts limit how often a site can change. If the computer is turned off first, the update goes out the next time Claude Code is opened.
