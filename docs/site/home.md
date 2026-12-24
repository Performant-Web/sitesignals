<!-- title: sitesignals: ask your AI agent what Google knows about your site -->
<!-- description: Connect Search Console, Google Analytics and page speed data to Claude and other AI agents. Open source, and it runs in your own account. -->

# Ask your AI agent what Google knows about your site

sitesignals connects Claude and other AI agents to your Search Console, Google Analytics and page speed data. Ask a question in your own words and get your site's real numbers. It is open source, and it runs in your own account.

[Get started](get-started.md) · [GitHub](https://github.com/Performant-Web/sitesignals)

## The questions it answers

**Which searches bring people to our site, and what's rising or falling?**
Clicks, impressions and positions from Search Console, compared with the period before.

**How many visitors, from which campaigns and channels, and did they convert?**
Sessions, campaigns, landing pages and key events from Google Analytics.

**Is our site fast for real users, and what slows it?**
What real Chrome users experienced, and a Lighthouse run that shows what to fix.

**Is Gmail treating our email as spam?**
Coming, if Google allows it: we are testing whether this data can be read this way.

## Or ask something more specific

- Which pages lost the most clicks this month?
- Is this page indexed, and if not, why?
- How many clicks came from AI Overviews and AI Mode?
- Which landing pages convert best?
- Is a competitor's site faster than ours for real users?

## How it works

Your AI agent → your own sitesignals server → Google

You run the server in your own Cloudflare account; the free plan is enough. It signs in to Google with a key that you create and you keep. Your numbers go from Google, through your server, to your agent. We never see them.

Prefer not to host anything? Run it [on your own computer](get-started.md#run-it-on-your-own-computer) instead.

## Why it is safe to try

- **It reads.** The only change it can make by default is submitting a sitemap, and it asks you first.
- **Only you get in.** Your server accepts one GitHub account: yours.
- **You can read all of it.** The code is open source under the MIT license.
- **You can remove it.** Everything it creates is in your own accounts, with a list of what to delete.

## What it cannot tell you

- **Which AI answers mention you.** Google gives totals for AI Overviews and AI Mode, not the questions or the citations.
- **Your live ranking.** Search Console reports an average position, about two days behind.
- **Google Trends.** It is not included.

[Get started: about 15 minutes, once](get-started.md)

---

Built by [Performant](https://performantweb.com). MIT license. Google, Search Console, Google Analytics and Chrome are trademarks of Google LLC; this project is not affiliated with or endorsed by Google.
