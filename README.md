# sitesignals

Every signal Google has about your site, in your AI agent.

sitesignals is an MCP server that lets Claude, Claude Code, Cursor or any other AI client ask Google about your site. You run it in your own free Cloudflare account with your own Google credentials, so your data goes from Google to your agent and through no one else's server, and it keeps running when your laptop is closed.

## What you can ask

| | The question | Module | Status |
|---|---|---|---|
| 1 | **Which searches bring people to our site, and what's rising or falling?** | `search-console` | on |
| 2 | **How many visitors, from which campaigns and channels, and did they convert?** | `ga4` | on, once the service account is added in Google Analytics |
| 3 | **Is Gmail treating our email as spam?** | `postmaster` | on, once the setup command has added your sending domain; Google has numbers only for a domain that sends Gmail users a steady volume of mail |
| 4 | **Is our site fast for real users, and what slows it?** | `crux`, `pagespeed` | `pagespeed` is on; `crux`, the real-user half, comes on with [an API key](#optional-extras) |

Ask in your own words: the agent knows which tool answers what. A module that answers none of these would be a bonus, off until [`MODULES`](#modules) names it; there is none today.

## Get started (about 15 minutes, once)

Four steps: Google, Deploy, Sign-in, Connect. At the end, you can ask Claude the questions above, through a server that is yours.

### Before you start

- **A site that is already a verified property in Search Console.** If it is not, [add a property](https://support.google.com/webmasters/answer/34592) and [verify it](https://support.google.com/webmasters/answer/9008080) first; this guide does not cover that.
- **Access to the site's DNS**, to add one more TXT record (or to its pages, for a meta tag, if your property is a URL prefix).
- **A Cloudflare account.** The [free plan](https://dash.cloudflare.com/sign-up) is enough.
- **A GitHub account.** Cloudflare puts your copy of sitesignals there, and you sign in to your server with it.

### Step 1: Google (about 5 minutes)

This makes a Google Cloud project with a *service account*: a Google identity for your server, with an email ending in `iam.gserviceaccount.com` and a key file that lets it sign in. It then gives that account access to your property.

1. Open [Cloud Shell](https://shell.cloud.google.com/?show=terminal), signed in with your Google account. It opens an editor; the terminal is the panel at the bottom. If it asks you to authorize, say yes.
2. Paste this into the terminal, with your own domain in place of `example.com`, and press Enter:

   ```
   npx -y sitesignals setup --domain example.com
   ```

   If your property in Search Console is a URL prefix (it shows as `https://example.com/`, not `example.com`), use `--url https://example.com/` instead.
3. It creates the project, turns on the Google APIs for the questions above, and creates the service account and its key. Each line it prints says what it did.
4. It then prints a TXT record. Add it at your DNS host as a new record, next to the one you added when you verified the site; keep both. It checks every 15 seconds for five minutes. If DNS is slower than that, it stops with "Not verified yet": run the same command again later, and it picks up where it left off.
5. Once Google sees the record, the service account is an owner of the property, and your browser downloads the key file, `sitesignals-key.json`, then a second small file, `sitesignals-api-key.txt`, for the speed question.
6. For the Gmail question, the same command adds your domain to the service account's own list in Gmail Postmaster Tools, with no second record. If your email is sent from another domain, such as `mail.example.com`, add `--postmaster-domain mail.example.com` to the command; it then prints one more TXT record for that domain.
7. For Google Analytics, add the service account's email (the command prints it) in Analytics: Admin, Property access management, Add users, with the role **Viewer** ([Google's page](https://support.google.com/analytics/answer/9305788)). This can wait: until then, question 2 answers that it can read nothing.

The key file is the one thing to keep safe: whoever has it can read your Search Console, Analytics and Postmaster Tools data. It goes into one place only, Cloudflare's form in step 2. Do not email it or paste it into a chat.

Why the service account becomes an **owner**: adding it as a user in Search Console (Settings, Users and permissions) fails for a new service account with "email not found", a Google-side problem seen since April 2026. Verifying the site as the service account avoids it. sitesignals itself only reads, except submitting a sitemap, which asks each time.

<details>
<summary>The same on your own computer, with gcloud</summary>

Install the [Google Cloud CLI](https://cloud.google.com/sdk/docs/install) and [Node.js](https://nodejs.org/) 22 or newer, run `gcloud auth login`, then the same command as above. The key is written to `sitesignals-key.json` in the folder you ran it from, readable only by you, and the command prints the line that copies it without showing it (`pbcopy < sitesignals-key.json` on a Mac). `--help` lists the options, and `--dry-run` prints every `gcloud` command without running any.

On Windows, use Cloud Shell, or the command inside [WSL](https://learn.microsoft.com/windows/wsl/install).

</details>

<details>
<summary>Without a terminal, in the Google Cloud console</summary>

1. [Create a project](https://console.cloud.google.com/projectcreate), named for example `sitesignals`.
2. [Enable the APIs](https://console.cloud.google.com/flows/enableapi?apiid=searchconsole.googleapis.com,analyticsdata.googleapis.com,analyticsadmin.googleapis.com,gmailpostmastertools.googleapis.com,chromeuxreport.googleapis.com,pagespeedonline.googleapis.com) in it: Search Console, Google Analytics Data and Admin, Gmail Postmaster Tools, Chrome UX Report and PageSpeed Insights.
3. [Create a service account](https://console.cloud.google.com/iam-admin/serviceaccounts/create) in it. It needs no role: skip the optional steps.
4. Open the service account, then Keys, Add key, Create new key, JSON. The key file downloads.
5. In [Search Console](https://search.google.com/search-console), open your property, then Settings, Users and permissions, Add user. Add the service account's email with the permission **Restricted**.

If step 5 answers "email not found", that is the Google-side problem above. It sometimes clears after some hours; otherwise, the command in Cloud Shell is the way around it.

The Gmail question needs the command: a sending domain has to be added by the service account itself, and no page in the console does that.

</details>

### Step 2: Deploy (about 5 minutes)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Performant-Web/sitesignals)

The button signs you in to Cloudflare, asks to connect your GitHub account, copies sitesignals into a new repository there, and builds and deploys it from that copy. On its form, three things are yours to fill in:

- **The project name.** `sitesignals` is fine. Change it if you already have a Worker with that name. It becomes your server's address: `https://sitesignals.<your-subdomain>.workers.dev`.
- **`GOOGLE_SERVICE_ACCOUNT_KEY`**: everything in `sitesignals-key.json`. Open the file in a text editor (TextEdit, Notepad), select all, copy, and paste. It is one long line that starts with `{` and ends with `}`. On a Mac, `pbcopy < ~/Downloads/sitesignals-key.json` in Terminal copies it without showing it.
- **`ALLOWED_GITHUB_LOGIN`**: your GitHub username, as in `github.com/octocat`. It is the one account that can sign in to your server.

Leave everything else as it is, and leave **Protect with Cloudflare Access** off: it puts a Cloudflare login in front of the server, and no AI client can get past it.

<details>
<summary>From a terminal instead: one command</summary>

Where you have Node.js 22 or newer and the key file, sign in to Cloudflare once with `npx wrangler login`, then:

```
npx -y sitesignals deploy --login octocat --key ~/Downloads/sitesignals-key.json
```

with your GitHub username in place of `octocat`. It uploads the server to your Cloudflare account with the key and the username as secrets, without showing the key, and prints your server's address. There is no copy of the repository to keep, and the same command updates it later. In Cloud Shell, where a browser cannot come back to the terminal, give it a [Cloudflare API token](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/) made with the "Edit Cloudflare Workers" template, as `CLOUDFLARE_API_TOKEN`. Then go on with step 3; its two values are set with the two commands it prints.

</details>

Then create and deploy. The first build takes a minute or two. When it is done, delete `sitesignals-key.json` from your Downloads folder, and in Cloud Shell run `rm sitesignals-key.json`; the key now lives in Cloudflare. (Keep `sitesignals-api-key.txt` until step 3.) If you need a key again, running step 1's command again makes a new one.

### Step 3: Sign-in (about 5 minutes)

Open your server's address. Cloudflare shows it when the deploy finishes; later, it is under [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages), your Worker, and ends in `workers.dev`.

The page says **One step left: the sign-in** and walks you through it, with your address already filled in:

1. Create a GitHub OAuth App at [github.com/settings/applications/new](https://github.com/settings/applications/new), with the three values the page gives.
2. Copy its Client ID, then generate a client secret and copy that too (GitHub shows it once).
3. In Cloudflare, under your Worker's Settings, Variables and Secrets, add both as type **Secret**: `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`.
4. For Chrome's real-user speed data, add a third Secret there: `GOOGLE_API_KEY`, the text in `sitesignals-api-key.txt`. Optional; the rest works without it, Lighthouse runs included.
5. Reload the page. It now says **This sitesignals server is ready** and shows the address to connect: your server's address followed by `/mcp`.

The OAuth App asks GitHub for no permission; when you sign in, GitHub's screen says "Public data only". Your server learns your username, and lets in only the one you named in step 2.

### Step 4: Connect

- **Claude** (claude.ai and the desktop app; the phone apps then have it too): Settings, Connectors, Add custom connector. Paste `https://<your-worker>/mcp` and type a name, such as `sitesignals`. Claude opens your server's sign-in page: allow it, then continue with GitHub.
- **Claude Code:** `claude mcp add --transport http sitesignals https://<your-worker>/mcp`, then `/mcp` inside Claude Code to sign in.

Then ask the questions, as they are written [at the top](#what-you-can-ask):

- Which searches bring people to our site, and what's rising or falling?
- How many visitors, from which campaigns and channels, and did they convert?
- Is Gmail treating our email as spam?
- Is our site fast for real users, and what slows it?

If one finds nothing, ask it to **"call access"**: it lists what your server can read and, where it can read nothing, says what to add, and where.

### If something goes wrong

- **The setup command stops with "Not verified yet".** Google cannot see the TXT record yet. DNS can take from a few minutes to an hour; run the same command again.
- **It says Google refused to create a key because of an organisation policy.** A Google Workspace organisation can forbid service account keys. Its admin can allow them for this project ([Google's page on the policy](https://cloud.google.com/resource-manager/docs/organization-policy/restricting-service-accounts)), or use a personal Google account for the project.
- **Search Console says "Failed to add user: email not found".** Only on the route without a terminal; the setup command avoids it (see step 1).
- **You cannot find your server's address.** [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages), then your Worker. The address ends in `workers.dev`.
- **The page says "This sitesignals server is not set up yet".** It names the setting that cannot work, never its value. Fix it in Cloudflare under the Worker's Settings, Variables and Secrets, and reload.
- **The sign-in finishes in a different browser.** A client's own window can hand the GitHub step to your default browser. That browser then shows what you are approving and asks you to finish: press the button, then go back to the client.
- **The connector is there but finds no data.** Ask it to "call access": it names what is missing.

## Run it locally instead

For a client on your own computer (Claude Desktop, Claude Code, Cursor, Codex) with nothing hosted: do step 1 [on your own computer](#step-1-google-about-5-minutes), keep the key file somewhere safe, and add this to your client's MCP settings with the key file's path:

```json
{
  "mcpServers": {
    "sitesignals": {
      "command": "npx",
      "args": ["-y", "sitesignals"],
      "env": { "GOOGLE_SERVICE_ACCOUNT_KEY": "/path/to/sitesignals-key.json" }
    }
  }
}
```

It needs Node.js 22 or newer. `npx` fetches [sitesignals from npm](https://www.npmjs.com/package/sitesignals), published from this repo by its release workflow, with no token stored anywhere. Your client starts it, and it stops when the client does.

## Modules

Every module that answers one of [the questions](#what-you-can-ask) is on, with nothing to set; `crux` once `GOOGLE_API_KEY` is there. To have fewer, set `MODULES` to exactly the ones to keep, for example `search-console,ga4`: under `vars` in your copy's `wrangler.jsonc`, or in the `env` above for the local program. Each module reads with the same service account, which needs that product's APIs turned on in its Cloud project and its email added in that product.

### search-console

Reads the Search Console properties the service account is an owner or user of, and refuses any other.

- **APIs:** Search Console API, and Site Verification API for the setup command. Step 1 turns both on.
- **Access:** step 1 makes the service account an owner of the property. By hand: the property's Settings, Users and permissions, the service account's email as **Restricted**, which can read everything but cannot submit a sitemap.
- **Google's reference:** [Search Console API](https://developers.google.com/webmaster-tools/v1/api_reference_index).

Every tool but `sites` and `access` takes `siteUrl`, written as `sites` lists it:

| Tool | What it does |
|---|---|
| `sites` | The properties this deployment can read, and its permission on each |
| `search_analytics` | Clicks, impressions, CTR and position by date, hour, query, page, country, device, search appearance or branded against non-branded; for web, image, video, news, Discover, Google News and multimodal (Lens, Circle to Search); overall or only from AI Overviews and AI Mode (`scope`); with filters, multi-value filter lists and paging |
| `compare_periods` | Two periods side by side, with the change per row |
| `page_history` | One page day by day, with its totals and top queries |
| `top_movers` | The pages or queries that gained and lost the most |
| `inspect_url` | Index status, canonical, last crawl and rich results of one URL |
| `sitemaps_list` | The submitted sitemaps and their status |
| `sitemaps_submit` | Submits a sitemap. Refused without `confirm: true` |
| `sitemaps_delete` | Removes a sitemap from the list. Off unless `ALLOW_WRITES=true` |
| `access` | What this deployment can read right now, per module, and the exact step (which email, on which page) where it can read nothing |

The tools that are one API method (`search_analytics`, `inspect_url`, `sitemaps_list`) take that method's own fields, and also `fields`, Google's [partial response](https://developers.google.com/webmaster-tools/v1/how-tos/performance#partial): the agent names the parts of the answer it wants, for example `rows(keys,clicks)`, and only those come back. `compare_periods`, `page_history` and `top_movers` are a few `search_analytics` calls joined.

Values (a dimension, a search type, an operator, a scope) are sent exactly as given and are not checked against a list, so one Google adds later works without a new version; Google's own error says when one is wrong.

**Limits,** also in the tool descriptions so the agent knows them: about 16 months of data, the newest two days usually incomplete, rare queries withheld, hourly data for about the last ten days, about 2,000 URL inspections a day per property, and no "Request indexing" (that button exists only in Search Console itself). The AI Overviews and AI Mode figures (`scope: "generativeAi"`, from 2026-05-18) are clicks, impressions and CTR as one total per row: no position and no breakdown by query. Branded against non-branded starts 2026-02-21, and only for eligible top-level properties.

### ga4

Reads the Google Analytics 4 properties the service account has been added to, and refuses any other. With none added yet it still starts, and `access` says what to add.

- **APIs:** Google Analytics Data API and Google Analytics Admin API. `sitesignals setup` turns them on; by hand, [enable both](https://console.cloud.google.com/flows/enableapi?apiid=analyticsdata.googleapis.com,analyticsadmin.googleapis.com) in the service account's Cloud project.
- **Access:** in Google Analytics, Admin, Property access management, Add users: the service account's email, with the role **Viewer** ([Google's page](https://support.google.com/analytics/answer/9305788)). For every property it should read.
- **Google's reference:** [the Data API](https://developers.google.com/analytics/devguides/reporting/data/v1), [its dimensions and metrics](https://developers.google.com/analytics/devguides/reporting/data/v1/api-schema), [quotas](https://developers.google.com/analytics/devguides/reporting/data/v1/quotas).

Every tool but `ga4_properties` takes `property` (`properties/123456`, as `ga4_properties` lists it) and `fields`, and is one API method with that method's own request fields:

| Tool | What it does |
|---|---|
| `ga4_properties` | The accounts and properties this deployment can read |
| `ga4_run_report` | A report: metrics by dimensions, for date ranges, filtered, ordered, compared, paged |
| `ga4_run_realtime_report` | The last 30 minutes (60 on a 360 property) |
| `ga4_check_compatibility` | Which dimensions and metrics can go together in a report |
| `ga4_metadata` | Every dimension and metric of the property, its custom ones included |
| `ga4_key_events` | The events this property counts as key events, formerly conversions |

Dimension and metric names are the property's own and are sent as given: the agent finds them with `ga4_metadata`. Left out, `dateRanges` is the last 28 days to yesterday; nothing else is filled in.

**Limits:** each report costs tokens from the property's quota (a standard property has 200,000 a day and 40,000 an hour, of which one Cloud project, so one deployment, can use 14,000 an hour; and 10 requests at once; [Google's table](https://developers.google.com/analytics/devguides/reporting/data/v1/quotas)); `returnPropertyQuota: true` shows what a report left. Google withholds rows with very few users when a report could identify someone (thresholds), and marks sampled data in the answer's metadata.

**Left out:** pivot and batch reports (the same data as `ga4_run_report`), funnels (Google's v1alpha, which may change), the property's settings, audience exports, audience lists, recurring audience lists and report tasks (each creates something at Google), `chat` (another scope, and an answer rather than data), conversion events (replaced by key events), and Firebase links (for apps).

Google has [its own Analytics MCP server](https://github.com/googleanalytics/google-analytics-mcp), which runs on your computer. This module exists so that one server, signed in once, has Search Console and Analytics side by side.

### postmaster

How Gmail sees the mail a domain sends, from [Gmail Postmaster Tools](https://postmaster.google.com/): the share of it that people report as spam, whether it passes SPF, DKIM and DMARC, delivery errors, and whether the domain meets Google's [email sender guidelines](https://support.google.com/a/answer/81126). It reads the sending domains in the service account's own Postmaster Tools list, and refuses any other. With none added yet it still starts, and `access` says what to run.

- **APIs:** Gmail Postmaster Tools API. `sitesignals setup` turns it on; by hand, [enable it](https://console.cloud.google.com/flows/enableapi?apiid=gmailpostmastertools.googleapis.com) in the service account's Cloud project.
- **Access:** `sitesignals setup --domain example.com` (or `--postmaster-domain mail.example.com` when mail is sent from another domain): the service account adds the domain to its own list and verifies it, through a DNS TXT record, or with none when it has already verified that domain for Search Console. Adding the service account as a user in Postmaster Tools was not enough when tried: the API still listed no domain.
- **Google's reference:** [the Postmaster Tools API](https://developers.google.com/workspace/gmail/postmaster/reference/rest) and [its setup guide](https://developers.google.com/workspace/gmail/postmaster/guides/setup).

| Tool | What it does |
|---|---|
| `postmaster_domains` | The sending domains this deployment can read, with each one's permission and verification state |
| `postmaster_query_stats` | Daily or overall numbers for a domain: spam rate, authentication, TLS, delivery errors, feedback loops |
| `postmaster_compliance_status` | Whether the domain meets each of Google's sender requirements: `COMPLIANT` or `NEEDS_WORK` |

The last two take `domain` (`domains/example.com`, as `postmaster_domains` lists it) and `fields`. `postmaster_query_stats` takes the API's own request fields, `metricDefinitions`, `timeQuery`, `aggregationGranularity`, `pageSize` and `pageToken`, sent as given; left out, `timeQuery` is the last 30 days, and nothing else is filled in. A rate comes back as a fraction: 0.001 is 0.10%. Google's own line for the spam rate is to stay below 0.10% and never reach 0.30%.

**Limits:** Google has numbers only for a domain that sends Gmail users a steady volume of mail; for others the answer is empty, or "not found" for the compliance status. This version of the API (v2) has no domain or IP reputation; v1, which had, is gone. Adding and verifying a domain is marked Developer Preview by Google and may change.

### crux

Chrome's real-user data (the Chrome UX Report): what people using Chrome actually experienced on a page or a whole site, as Core Web Vitals. It is public data, so it takes any origin or URL, a competitor's included. It is on when the API key below is set, and cannot work without it.

- **APIs:** Chrome UX Report API, in the same Cloud project. `sitesignals setup` turns it on and makes the key.
- **Access:** none to add: the data is public. The key only identifies the project.
- **Google's reference:** [the CrUX API](https://developer.chrome.com/docs/crux/api) and [the History API](https://developer.chrome.com/docs/crux/history-api).

| Tool | What it does |
|---|---|
| `crux_query` | One origin or URL over the last 28 days: each metric's 75th percentile and its good, needs-improvement and poor shares, by device and connection if asked |
| `crux_history` | The same week by week, for up to 40 weeks |

Both take `origin` or `url` (one of the two), `formFactor`, `metrics` and `fields`; `crux_query` also takes `effectiveConnectionType`, and `crux_history` `collectionPeriodCount`. Values are sent as given, so a metric Chrome adds works at once.

**Limits:** 150 queries a minute per Cloud project. Google has data only for pages and sites with enough Chrome traffic; for others it answers "not found", and the whole origin often has data where one page does not.

### pagespeed

Runs Lighthouse on any URL through Google's PageSpeed Insights, as the [PageSpeed Insights page](https://pagespeed.web.dev/) does: public, so any site.

- **APIs:** PageSpeed Insights API, in the service account's Cloud project. `sitesignals setup` turns it on.
- **Access:** none to add, and no API key. It signs in as the service account, and a run counts against that Cloud project's quota.
- **Google's reference:** [the PageSpeed Insights API](https://developers.google.com/speed/docs/insights/v5/get-started).

| Tool | What it does |
|---|---|
| `pagespeed_run` | One Lighthouse run: category scores, lab metrics, each audit's verdict and estimated savings, and Chrome's real-user data for the page and its origin when Google has it |

It takes `url`, `strategy` (`MOBILE` or `DESKTOP`), `category` (one or a list: `PERFORMANCE`, `ACCESSIBILITY`, `BEST_PRACTICES`, `SEO`, `AGENTIC_BROWSING`), `locale` and Google's other fields, sent as given.

**The one answer this project trims by default.** Google's full answer is about 800 kilobytes (screenshots, every audit's details), more than a client takes from one tool call, and Google's own selector cannot reach inside an audit. So when `fields` is left out, the tool keeps the compact part of the answer: the real-user data, each category's score, and each audit's title, score, displayed value and `metricSavings`, Lighthouse's estimate of what fixing it would save. Nothing is renamed or added. `details`, the tool's one argument that is not Google's, names audits whose details are kept too: the files or requests behind a verdict. `fields: "*"` returns everything, and any other selector is sent to Google as given.

**Limits:** a run takes 10 to 60 seconds. Google plans to stop including the real-user data in this answer; `crux` is the lasting source for it.

### Optional extras

**`GOOGLE_API_KEY`**, an API key from the same Cloud project. Only `crux` uses it, and cannot work without it: the Chrome UX Report API takes no sign-in.

- **With the setup command:** `sitesignals setup` makes a key named `sitesignals`, restricted to the Chrome UX Report API, and writes it to `sitesignals-api-key.txt` beside the key file (downloaded in Cloud Shell), without showing it.
- **By hand:** [create an API key](https://cloud.google.com/docs/authentication/api-keys) in the project, and restrict it to the Chrome UX Report API.
- **Where it goes:** hosted, as a Secret named `GOOGLE_API_KEY` in your Worker's Settings, Variables and Secrets; locally, `"GOOGLE_API_KEY": "…"` in the `env` beside the key file's path. `crux` is then on by itself, unless `MODULES` is set and leaves it out.

The key goes to Google in a request header, never in an address, so it cannot end up in a log line.

### Maybe later

Only if the five modules leave a gap: Google Ads (it needs a developer token that Google approves) and BigQuery exports of Search Console and Analytics data.

### Not possible

- **Business Profile, YouTube and Gmail.** Their APIs act for a person's own Google account. A service account cannot be added to a Business Profile or a YouTube channel and has no mailbox, and Business Profile access also needs Google's approval of each project.
- **The Indexing API.** Google limits it to pages with job postings or live-stream events.

## What it cannot tell you

- **Which AI answers cite you, per query.** No Google API gives per-query or per-citation data for AI Overviews or AI Mode; `search_analytics` with `scope: "generativeAi"` gives the totals.
- **Live rankings.** Search Console's position is an average over the impressions it counted, two or more days behind. A rank tracker is a different kind of tool.
- **Google Trends.** Not part of sitesignals.

## Keeping it up to date

**If you deployed with `sitesignals deploy`:** run `npx -y sitesignals@latest deploy`. It uploads the newest version and leaves your secrets as they are.

**If you used the Deploy button:**

The Deploy button made a new repository in your GitHub account: a copy with no link back to this one (not a fork), and Cloudflare deploys it again on every push to its `main` branch. To bring in the newest version, in a terminal with `git`:

```
git clone https://github.com/<you>/<your-copy>
cd <your-copy>
git remote add upstream https://github.com/Performant-Web/sitesignals
git fetch upstream
git rm -r -q .
git checkout upstream/main -- .
git diff HEAD -- wrangler.jsonc
```

That replaces every file with this repo's newest. The last line shows what changed in `wrangler.jsonc`, the settings file, and two of its lines are yours: when Cloudflare made your copy, it wrote your Worker's `"name"` and the `"id"` in `kv_namespaces` there. They show with a `-` in front. Put both back in `wrangler.jsonc` as they were, keep the other changes, then:

(`MODULES` may show with a `-` too: older versions set it to `search-console`. Left out, it now means every module above; put your line back to keep only what it names.)

```
git add -A
git commit -m "sitesignals: the newest version"
git push
```

Cloudflare builds and deploys it. If you changed anything else in your copy yourself, `git diff HEAD` before committing shows it, so you can put it back too.

## Turning it off and removing it

[docs/HOSTING.md](docs/HOSTING.md#turn-it-off) has how to sign everyone out and cut the server off from Google, and [the list of everything the steps above made](docs/HOSTING.md#remove-everything), in the order to remove it. It also has what runs where, the logs, and [deploying from a clone](docs/HOSTING.md#deploy-from-a-clone) with `wrangler` instead of the button.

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
