<!-- title: Questions about sitesignals -->
<!-- description: Cost, supported AI agents, sharing with a team, and why sitesignals runs in your own account. -->

# FAQ

**What does it cost?**
sitesignals is free and open source. It fits Cloudflare's free plan, and Google does not charge for the data it reads. Your AI agent may have its own cost.

**Do I need to be a developer?**
No. You paste one command, add one DNS record and fill in two forms. If someone else manages your DNS, ask them for that part.

**Why do I run it myself?**
So that your Google key and your data stay in your own accounts.

**Which AI agents work with it?**
Claude, on the web, desktop and phone, and Claude Code can use your hosted server. Cursor, Codex and other agents that support MCP can run it on your computer.

**Can my team share one?**
Not today. Each server lets in one person. A colleague can set up their own.

**Can it read more than one site?**
Yes. Add its service account to each Search Console or Analytics property you want it to read.

**Can it change my site?**
No. It cannot touch your site. In Search Console it can submit a sitemap, after a confirmation.

**Does Google have its own version?**
For Analytics, yes: [Google's Analytics MCP server](https://github.com/googleanalytics/google-analytics-mcp) runs on your computer. sitesignals puts Search Console, Analytics and speed data in one place.

**Can it ask Google to index a page?**
No. That button exists only in Search Console. sitesignals can tell you whether a page is indexed and why not.

**How far back does the data go?**
Search Console keeps about 16 months, and its newest two days are usually incomplete.

**Will it tell me if AI answers mention us?**
Only totals. Google reports clicks and impressions from AI Overviews and AI Mode together, not which questions or answers.
