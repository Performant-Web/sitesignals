# Hosting sitesignals

The README's [Get started](../README.md#get-started-about-15-minutes-once) is the way in. This page is what sits behind it: what runs where, the settings, deploying from a clone, and taking it all down again.

## What runs where

| Part | Where | Needs |
|---|---|---|
| `src/core/` | anywhere JavaScript runs | `fetch` and Web Crypto. No Node and no Workers APIs: a separate build and a lint rule fail if it reaches for either |
| `src/server/app.ts` | any host that speaks `Request` and `Response` | [Hono](https://hono.dev). It is told the settings and who is calling by the host's entry file |
| `src/server/workers.ts`, `signin.ts` | Cloudflare Workers | Cloudflare's OAuth library and a KV namespace |
| `bin/stdio.mjs` | Node 22 or newer | the built core (`dist/core`) |

## Cloudflare Workers

This is the host with an entry file today. The README sets it up with the Deploy to Cloudflare button; [from a clone](#deploy-from-a-clone) is below. What it gives you:

- **Sign-in.** The Worker is its own OAuth server (Cloudflare's `workers-oauth-provider`): dynamic client registration, client ID metadata documents, PKCE, one-hour access tokens with refresh, all kept in the Worker's own KV namespace. You sign in with GitHub, and only the login in `ALLOWED_GITHUB_LOGIN` gets in. Any other login is refused and logged; nothing about it is stored. The GitHub token is used once to read your login and is not kept.
- **Which clients.** It registers Claude (`claude.ai`, which also covers the desktop and mobile apps) and apps that listen on your own computer, such as Claude Code. A client that sends people back to any other address is refused. Open an issue for a client you need.
- **A sign-in that changes browsers.** A client's own window can hand the GitHub step to your default browser, which has none of the Worker's cookies. The `state` GitHub returns is still checked against KV (ten minutes, once), and that browser gets a page that names the client and asks you to finish. Nothing is granted before its button is pressed, so a link someone else made cannot finish a sign-in on your GitHub session unseen. In one browser there is no extra page.
- **Logs.** One JSON line per tool call in Workers Logs: the tool, its parameters, the GitHub login, the time, how long it took and Google's status. One line per sign-in and per refused sign-in. One line with `"event":"error"` for anything that failed: a wrong setting, a request the MCP transport refused, or an error inside the OAuth library, with where it happened. Never a token or a key.
- **Settings, two then two.** `ALLOW_WRITES` is in `wrangler.jsonc`, and so is `MODULES` when a deployment wants fewer modules; left out, every module that answers one of the README's questions is on. Set it there and not in the dashboard: a deploy replaces the dashboard's variables with the file's. Four secrets, in two pairs:
  - **Before the first deploy:** `GOOGLE_SERVICE_ACCOUNT_KEY` (the key file's contents, on one line) and `ALLOWED_GITHUB_LOGIN` (the one GitHub login that may sign in; not secret, but set this way so the repo is the same for everyone). A deploy fails until both are set. The Deploy to Cloudflare button asks for them on its form; `.dev.vars.example` is where it reads them from.
  - **After it:** `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`, from a GitHub OAuth App that needs the Worker's address, so they cannot exist before the first deploy. Until they are set, nobody can sign in.

  - **Optional:** `GOOGLE_API_KEY`, an API key for `crux` (Chrome's real-user speed data), which is on only with it. Nothing else uses it: `pagespeed` signs in as the service account. A `MODULES` that names `crux` with no key stops the deployment with what to fix. It is not in `.dev.vars.example`, so the deploy form does not ask everyone for it.

  Each one is set in the Cloudflare dashboard (Workers & Pages, the Worker, Settings, Variables and Secrets, type Secret; saving deploys it) or with `npx wrangler secret put <NAME>` from a clone. A setting that cannot work is named on the front page, the sign-in page and in the answer to a call, never with its value.
- **The front page.** The Worker's own address says what the deployment still needs: a setting that cannot work, by name; then the steps for the GitHub OAuth App with the Worker's address filled in; then, when everything is set, the address to add to a client. The page is public, so it never shows a setting's value, who may sign in, the service account or what it can read. The `access` tool says that, after sign-in.
- **Deploys.** Nothing is deployed from GitHub Actions, and no Cloudflare credential is stored in GitHub. The Deploy to Cloudflare button connects your copy of the repo to Workers Builds in your own Cloudflare account, which deploys each push to its `main`; or run `npx wrangler deploy` yourself from a clone.
- **Cost.** It fits the Workers Free plan: a tool call is one to four requests to Google.

### Deploy from a clone

Instead of the button, for someone who would rather run `wrangler` themselves. Step 1 of the README first, for the key file.

```
git clone https://github.com/Performant-Web/sitesignals
cd sitesignals && npm ci
npx wrangler login
npx wrangler secret put GOOGLE_SERVICE_ACCOUNT_KEY < path/to/sitesignals-key.json
npx wrangler secret put ALLOWED_GITHUB_LOGIN
npx wrangler deploy
```

- The first `secret put` offers to create the Worker: say yes.
- The key is read from its file (`<`), not pasted: the prompt takes one line, so a pasted key file of many lines is cut to its first line, `{`.
- `wrangler deploy` prints the Worker's address. The first deploy creates the KV namespace that holds sign-ins; later deploys keep it.
- Then open the address and do the README's step 3, setting the two GitHub values with `npx wrangler secret put GITHUB_CLIENT_ID` and `npx wrangler secret put GITHUB_CLIENT_SECRET`.

To update, `git pull` and `npx wrangler deploy` again.

Without a clone, `npx -y sitesignals deploy --login <your GitHub username> --key path/to/sitesignals-key.json` does the same from the published package: it uploads the Worker built into the package, with the key and the login as secrets, and `npx -y sitesignals@latest deploy` updates it later (`bin/deploy.mjs`).

### Turn it off

- **Sign everyone out:** delete every key in the Worker's KV namespace (Cloudflare dashboard, Storage & Databases, KV). Every token, grant and registered client is gone, and each client has to sign in again.
- **Cut it off from Google:** remove the service account from the property in Search Console (see below), or delete its key in Google Cloud (IAM & Admin, Service accounts, the account, Keys).
- **Cut off the sign-in:** on GitHub, generate a new client secret for the OAuth App and delete the old one, then set `GITHUB_CLIENT_SECRET` to the new one.

### Remove everything

What the README's steps made, in the order to take it down. Each is in your own accounts; nothing is left anywhere else.

1. **The connector,** in each client: in Claude, Settings, Connectors, the connector's menu, Remove; in Claude Code, `claude mcp remove sitesignals`.
2. **The Worker:** [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages), the Worker, Settings, Delete. From a clone, `npx wrangler delete`.
3. **Its KV namespace,** which deleting the Worker leaves behind: Storage & Databases, KV, the namespace the Worker had bound as `OAUTH_KV`, Delete.
4. **The copy of the repo** the button made in your GitHub account: the repository's Settings, at the bottom, Delete this repository. Deleting it also ends the Worker's builds; if the Worker is already gone, they are gone with it.
5. **The GitHub OAuth App:** [github.com/settings/developers](https://github.com/settings/developers), the app, Delete application.
6. **The DNS record** the setup command printed: the TXT record whose value starts with `google-site-verification=` and that you added in step 1. Keep the one you added when you first verified the site yourself.
7. **The service account's access to Google Analytics,** if `ga4` was on: Admin, Property access management, the service account's row, Remove access.
8. **The service account's access to Search Console:** the property's Settings, Users and permissions, the service account's row. As a verified owner it is removed with Unverify, which Google allows once its record (6) is gone; added by hand as a user, with Remove access.
9. **The Cloud project,** with the service account, its key and the API key if one was made: `gcloud projects delete <project-id>` in Cloud Shell (the setup command printed the id), or the [console's Manage resources page](https://console.cloud.google.com/cloud-resource-manager), the project, Delete. Google keeps a deleted project for 30 days before removing it for good.
10. **Any copy of the key files** still on your computer or in Cloud Shell (`rm sitesignals-key.json sitesignals-api-key.txt`).

## Other hosts

Not written yet. `createApp` in `src/server/app.ts` is the whole MCP endpoint and runs on Node, Bun, Deno, Vercel, Netlify and Lambda as it is. What each still needs is an entry file that gives it two things:

- **`config`**: where the service account key, `MODULES` and `ALLOW_WRITES` come from on that host.
- **`login`**: who is calling. The app refuses a request when this is empty, so a host cannot serve the endpoint to the open internet by leaving it out.

The second one is the work. The sign-in in this repo uses Cloudflare's library and KV, so another host needs its own way to know who is calling before it is safe to put on a public address. Until an entry for your host exists, use Workers, or run it locally with `npx`.

## Local (stdio)

`bin/stdio.mjs` is the same core with no sign-in: whoever can start the program can read the key anyway. It reads `GOOGLE_SERVICE_ACCOUNT_KEY` (the JSON, or the path of the key file), `MODULES` and `ALLOW_WRITES` from its environment, and writes its one line per tool call to stderr.
