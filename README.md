# sitesignals

Every signal Google has about your site, in your AI agent.

Search Console today; Google Analytics 4, CrUX and PageSpeed next; Merchant Center and Postmaster when someone needs them. One MCP server, hosted by you, that runs anywhere JavaScript runs.

> The local servers die when you close the terminal. The hosted ones hold your data. This one is yours and always on.

## Why another one

There is no official Search Console MCP server from Google, and the community ones come in two kinds. Local servers (`uvx` or `npx` on your laptop) stop when the terminal closes, so they don't work from claude.ai, your phone or a scheduled agent. Hosted services keep running but route your traffic data through someone else's server and someone else's Google app.

sitesignals is the third option: deploy it once under your own account with your own credentials. Nothing passes through a third party. It is always on, it works from every client, and it costs nothing on the free tiers.

## Try it

Local, for Claude Desktop, Claude Code, Cursor or Codex:

```
npx sitesignals
```

It is not on npm yet. Until it is, the same program runs straight from this repo: `npx github:Performant-Web/sitesignals`. Your client starts it, with the key's path in its environment:

```json
{
  "mcpServers": {
    "sitesignals": {
      "command": "npx",
      "args": ["-y", "github:Performant-Web/sitesignals"],
      "env": { "GOOGLE_SERVICE_ACCOUNT_KEY": "/path/to/service-account-key.json" }
    }
  }
}
```

Hosted, on Cloudflare Workers (free tier is plenty):

```
git clone https://github.com/Performant-Web/sitesignals
cd sitesignals && npm ci
npx wrangler secret put GOOGLE_SERVICE_ACCOUNT_KEY < path/to/key.json   # from the file, not pasted
npx wrangler secret put ALLOWED_GITHUB_LOGIN         # your GitHub login
npx wrangler deploy
```

Then open the Worker's address. Its page gives the last step, the sign-in, with the exact values to use; once that is done it shows the address to paste into your client as a remote MCP server.

The hosted steps in full (about 15 minutes, once). Nothing secret goes into the repo or a chat: each value goes into your own terminal.

1. **Google.** Do [Setup in Google](#setup-in-google-five-minutes-once) below. You end with a JSON key file and the service account added to each property.
2. **The two secrets.** `npx wrangler login`, then the two `secret put` lines above. The first one offers to create the Worker: say yes. The key is read from its file (`< path/to/key.json`): the prompt takes one line, so a pasted key file is cut to its first line, `{`. `ALLOWED_GITHUB_LOGIN` is the one GitHub login that may sign in. It is not secret; it is set this way so the repo is the same for everyone, and a deploy fails until someone is named.
3. **Deploy.** `npx wrangler deploy`. It prints the Worker's address, `https://sitesignals.<your-subdomain>.workers.dev`. The first deploy creates the KV namespace that holds sign-ins; later deploys keep it.
4. **Sign-in.** Open the Worker's address. Nobody can sign in yet, and the page says what is left: a GitHub OAuth App of your own. It gives the three values for GitHub's form with your Worker's address already in them. Create the app, generate a client secret, and set the two values it names (`npx wrangler secret put GITHUB_CLIENT_ID`, then `GITHUB_CLIENT_SECRET`; one line each, pasted). The app asks GitHub for no permission.
5. **Reload the page.** It now shows the address to add, your Worker's address followed by `/mcp`.
6. **Add it to your client.** In Claude: Settings → Connectors → Add custom connector, with your Worker's address followed by `/mcp`. In Claude Code: `claude mcp add --transport http sitesignals https://<your-worker>/mcp`. The client opens the sign-in page; continue with GitHub. If GitHub answers in another browser than the one the sign-in started in (an app's own window, then your default browser), that browser shows what you approved and asks you to finish. If a setting is wrong, the sign-in page says which.
7. **Check it.** Ask "what can sitesignals read?" It should call `access` and list your properties. Then delete the JSON key file from your computer, or store it somewhere safe.

Sign-in is built for Claude (claude.ai, the apps, Claude Code) and for clients on your own computer. Turning it off, the logs and other hosts are in [docs/HOSTING.md](docs/HOSTING.md).

## Setup in Google (five minutes, once)

1. Create a service account in a Google Cloud project and download its JSON key.
2. Enable the APIs you will use (Search Console API now; Analytics Data API, Chrome UX Report API and PageSpeed Insights API when you turn those modules on).
3. Add the service account's email (it ends in `iam.gserviceaccount.com`) as a user on each Search Console property (Settings → Users and permissions, permission **Restricted**) and each GA4 property.

   **If Search Console answers "Failed to add user: email not found":** a Google-side bug with new service accounts (seen since April 2026; it sometimes clears after some hours). Skip "Add user" and let the account verify the site itself:

   ```
   node bin/verify.mjs --key ~/Downloads/service-account-key.json --domain example.com
   ```

   It prints a DNS TXT record; add it at your DNS host, wait a few minutes, run the same command again, and the account becomes a verified owner of the domain property (`--url https://example.com/` gives a meta tag for a URL-prefix property instead). Enable the **Site Verification API** in the Cloud project first. Owner is more than Restricted, but the key never leaves your deployment and the server is read-only unless `ALLOW_WRITES=true`.

The key is the only Google credential. It never leaves your deployment. One deployment reads every property the service account has been added to, and refuses any other.

## Modules

Enable with `MODULES=search-console,ga4,crux` (default: `search-console`).

| Module | What your agent can ask | Status |
|---|---|---|
| `search-console` | queries, pages, countries, devices, dates; index status of any URL; sitemaps (list, submit) | v1 |
| `ga4` | sessions, users, conversions, landing pages, any GA4 report | planned |
| `crux` | real-user Core Web Vitals for a URL or origin | planned |
| `pagespeed` | Lighthouse scores and field data for a URL | planned |
| `merchant` | product status and disapprovals in Merchant Center (for shops) | when needed |
| `postmaster` | domain email reputation and spam rate (for sites that send mail) | when needed |

Every tool passes the API's own parameters through, so the agent decides at run time what it wants (dimensions, filters, date range, search type, fresh vs final data). A few conveniences sit on top: `compare_periods`, `page_history`, `top_movers`.

The `search-console` tools. Every one but `sites` and `access` takes `siteUrl`, written as `sites` lists it:

| Tool | What it does |
|---|---|
| `sites` | The properties this deployment can read, and its permission on each |
| `search_analytics` | Clicks, impressions, CTR and position by date, hour, query, page, country, device, search appearance or branded against non-branded; for web, image, video, news, Discover, Google News and multimodal (Lens, Circle to Search); overall or only from AI Overviews and AI Mode (`scope`); with filters, multi-value filter lists and paging |
| `compare_periods` | Two periods side by side, with the change per row |
| `page_history` | One page day by day, with its totals and top queries |
| `top_movers` | The pages or queries that gained and lost the most |
| `inspect_url` | Index status, canonical, last crawl and rich results of one URL |
| `sitemaps_list`, `sitemaps_get` | The submitted sitemaps and their status |
| `sitemaps_submit` | Submits a sitemap. Refused without `confirm: true` |
| `sitemaps_delete` | Removes a sitemap from the list. Off unless `ALLOW_WRITES=true` |
| `site_info` | One property and the permission level on it |
| `access` | What this deployment can read right now, per module, and the exact step (which email, on which page) where it can read nothing |

The tools that are one API method (`search_analytics`, `inspect_url`, `sitemaps_list`, `sitemaps_get`, `site_info`) also take `fields`, Google's [partial response](https://developers.google.com/webmaster-tools/v1/how-tos/performance#partial): the agent names the parts of the answer it wants, for example `rows(keys,clicks)`, and only those come back.

Values (a dimension, a search type, an operator, a scope) are sent exactly as given and are not checked against a list, so one Google adds later works without a new version; Google's own error says when one is wrong.

What the API cannot do is in the tool descriptions, so the agent knows: about 16 months of data, rare queries withheld, hourly data for about the last ten days, about 2,000 URL inspections a day per property, and no "Request indexing" (that button exists only in Search Console itself). The AI Overviews and AI Mode figures (`scope: "generativeAi"`, from 2026-05-18) are clicks, impressions and CTR as one total per row: no position and no breakdown by query. No Google API gives per-query or per-citation data for AI features. Branded against non-branded starts 2026-02-21 and only for eligible top-level properties.

Not planned: Business Profile (needs a Google approval process), Ads (needs a developer token), the Indexing API (Google limits it to job-posting and live-event pages).

## How it is built

- TypeScript against Web standard APIs only (`fetch`, Web Crypto for the service-account token). No Node-only modules, which is what makes it run on Workers, Node, Bun, Deno and the serverless hosts alike.
- [Hono](https://hono.dev) for the HTTP layer. Cloudflare Workers has an entry file today; what another host needs is in [docs/HOSTING.md](docs/HOSTING.md).
- Two entry points, one core (`src/core/`): `bin/stdio.mjs` for `npx`, `src/server/` for hosting.
- Read-only by default. As a Restricted user the service account can only read. `sitemaps_submit` asks for `confirm: true` every time, and `sitemaps_delete` is off unless `ALLOW_WRITES=true`.
- Hosted, the server is its own OAuth server: your client signs in to it, you sign in with GitHub, and only `ALLOWED_GITHUB_LOGIN` gets in. Every tool call is one line in the host's log, never with a token or a key.

## Contributing

Issues and pull requests are welcome. Keep it boring: no new dependency without a reason in the PR, Web standards over Node-specific code, one module per folder. `npm ci && npm run check` runs everything CI runs (Node 22 or newer); the rules for changes are in [AGENTS.md](AGENTS.md).

## License

MIT. Built by [Performant](https://performantweb.com), who use it for their own sites. Google, Search Console, Google Analytics and Chrome are trademarks of Google LLC; this project is not affiliated with or endorsed by Google.
