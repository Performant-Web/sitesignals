# sitesignals

An MCP server that gives an AI agent what Google knows about a site. It answers four questions (README, What you can ask); each module is there to answer one. One core, two entries: a hosted server (Cloudflare Workers first) and a local program over stdio (`npx sitesignals`). `README.md` is the spec; the decisions behind it are in [sitesignals#1](https://github.com/Performant-Web/sitesignals/issues/1). Org-wide rules are in the [factory](https://github.com/Performant-Web/factory): `PRINCIPLES.md`, `RISK.md`, `DECISIONS.md`.

## Rules

- **Four questions first.** Which searches bring people and what is changing; how many visitors, from where, and did they convert; is Gmail treating our email as spam; is the site fast for real users and what slows it. A module that answers none of them is a bonus (no `question` in its `Module`): off unless `MODULES` names it.
- **A tool earns its place.** Every tool is sent to the agent with every conversation. One that duplicates another, or that no question needs, is not added; each module's tool list stays under its budget (`test/core/tools.test.ts`).
- **Recipes are guidance.** The common requests are data (`RECIPES`), written in the tool's description and run in a test. Nothing checks a request against them.
- **The core runs anywhere.** `src/core/` uses web standard APIs only (`fetch`, Web Crypto) and the MCP SDK. No `node:` imports, no Workers APIs, no Hono. `tsconfig.lib.json` builds it without Node or Workers types and a lint rule bans the imports, so a slip fails `npm run check`.
- **Thin pass-through.** A tool that is an API method takes that method's own request fields. Validate fields, fill only the ones left out, return Google's answer as it came. The conveniences (`compare_periods`, `page_history`, `top_movers`) are a few `search_analytics` calls joined; they add arithmetic, never opinions. The one stated exception: `pagespeed_run` trims Google's answer itself when `fields` is left out (`fields: "*"` returns all of it), because the full one is too big for a tool call and Google's selector cannot reach inside an audit.
- **A tool that reads private data takes its module's resource, and one the credential cannot list is refused.** `siteUrl` for Search Console, read through `allowed()` in `src/core/search-console/client.ts`; each module has its own list and its own gate. A tool that reads public data takes any URL. A test lists every tool as gated or not, and fails for one that is missing.
- **A module is given a credential, never the key.** `loadModules` turns the key into a `Credential` (an email and a way to a token for a scope) once, and that is all a module sees.
- **Read-only by default.** A tool that changes something at Google is marked `write: true` and refuses to run without `confirm: true`, before anything is sent. One that removes something is also `destructive: true` and is not offered at all unless `ALLOW_WRITES=true`.
- **Hosted, one person per deployment.** Sign-in is GitHub, and exactly `ALLOWED_GITHUB_LOGIN` gets in; empty lets nobody in. A refused login is logged and nothing about it is stored.
- **Nothing person-specific in the repo.** No property, login, account id or namespace id in code or in `wrangler.jsonc`: those are each deployment's secrets. Never commit a secret, a key file or `.dev.vars`.
- **Logs never hold a token or a key.** One JSON line per tool call (tool, parameters, who, time, duration, Google's status), per sign-in and per failure (`"event":"error"`, with where it happened).
- **One module per folder** under `src/core/`, registered in `src/core/index.ts`. A tool outside `search-console` starts with its module's name (`ga4_run_report`); a name used twice stops the deployment from starting. A tool that is one API method also takes `fields`, Google's partial response. Google product names are used only to describe ("for Google Search Console"), never in the project's own names.
- **Boring.** Dependencies: the MCP SDK, Hono, and Cloudflare's OAuth library for the Workers entry. A new one needs its reason in the pull request.
- **Published only by the release workflow** (`.github/workflows/release.yml`), when Mike publishes a GitHub release whose tag is `v` and the version. Never run `npm publish` by hand or from an agent. `version` in `package.json` and `VERSION` in `src/core/mcp.ts` are one number: a test compares them.
- **Every code change is high risk** (`.github/labeler.yml`): this holds a Google key and signs people in. Mike approves each pull request.

## Layout

```
src/core/                 what both entries share: web standards only
  google.ts, keys.ts      service-account sign-in (Web Crypto) and authorised calls
  mcp.ts                  the MCP server, tool calls and the log line
  tool.ts, dates.ts       tool and module types, validators, date helpers
  index.ts                loadModules: which modules a deployment has on
  access.ts               the access tool: what each module can read, and what to add where
  search-console/         client (the API and the site check), tools, compare
  ga4/                    client (the Data and Admin APIs, the property check), tools
  postmaster/             client (the Postmaster Tools API, the domain check), tools
  crux/                   tools: public data, with GOOGLE_API_KEY (keyedApi in google.ts)
  pagespeed/              tools: public data, signed in as the service account (openid); the one answer trimmed here
src/server/
  app.ts                  the MCP endpoint as a Hono app, the same on every host
  workers.ts              the Cloudflare Workers entry: OAuth provider around app.ts
  signin.ts, pages.ts     consent page and GitHub sign-in (Workers only)
bin/stdio.mjs             the local entry: stdio, reads its settings from the environment
bin/setup.mjs             sitesignals setup: the Google side through gcloud (project, APIs, account, key)
bin/deploy.mjs            sitesignals deploy: the Cloudflare side through wrangler (run with npx, not a dependency); the Worker built into the package
bin/lib/verify.mjs        the service account verifies a site itself; used by verify.mjs and setup.mjs
bin/lib/postmaster.mjs    the service account adds a sending domain to its own Postmaster Tools list; used by setup.mjs
docs/HOSTING.md           what each host needs; turning a deployment off
docs/site/                the words of sitesignals.app, one file per page
site/                     builds them into static pages (site/README.md); apart from the server, and no part of a deployment
test/core/, test/server/  Vitest inside workerd; Google and GitHub are answered by the tests
test/stdio.test.mjs       the real program, started by the MCP SDK's client, on Node
test/verify.test.mjs      bin/verify.mjs, run as the program it is, on Node
test/site.test.mjs        the site as built: links, one h1, no scripts, every tool on Capabilities
test/setup.test.mjs       bin/setup.mjs, with the fake gcloud in test/fixtures/bin first on PATH
test/deploy.test.mjs      bin/deploy.mjs, with the fake npx (wrangler) in test/fixtures/bin first on PATH
wrangler.jsonc            the Workers settings, the same for every deployment
```

## Before you push

`npm run check` runs lint, typecheck, the tests and a dry-run build; CI runs the same. `npm test` builds `dist/core` first, because the stdio tests run the built program. Tests never reach the network: `test/helpers.ts` has the fake `fetch` and a throwaway key, and `test/fixtures/fake-google.mjs` answers for the stdio program.

- A change to a tool needs a test that it passes fields through unchanged and rejects bad ones by Google's field name.
- A new tool needs to be in one of the two tables in `test/core/tools.test.ts`: `GATED`, with the resource it takes and a request to refuse, or `UNGATED`, with the reason. The test fails until it is.
- A new module needs a row in `BUDGET` in `test/core/tools.test.ts` (the characters its tools may send the agent), `consent`, `access()`, `question` and `recipes` if it answers one of the four and, where Google's 403 has a fix, `hint()`; `test/fixtures/fake-google.mjs` answers for it.
- A change to sign-in needs a test through `worker.fetch` (`test/server/worker.test.ts`). Its "as deployed" tests go through workerd's own dispatch instead, with the execution context Cloudflare gives; a change to how the entry, the OAuth library and the endpoint are joined needs one there.
- A change to `bin/stdio.mjs` needs a test in `test/stdio.test.mjs`; one to `bin/verify.mjs` or `bin/lib/verify.mjs`, in `test/verify.test.mjs`; one to `bin/setup.mjs` or `bin/lib/postmaster.mjs`, in `test/setup.test.mjs`; one to `bin/deploy.mjs`, in `test/deploy.test.mjs`. A new module's APIs go in `APIS` in `bin/setup.mjs`, and its section (what it reads, its APIs, where the email is added, its tools and limits) goes under Modules in `README.md`.

A release is a pull request that changes the version in both places, then a GitHub release for the tag `v<version>`, published by Mike.

Nothing is deployed from GitHub. Deploys are `sitesignals deploy` or `npx wrangler deploy` by the deployment's owner, or Workers Builds in their own Cloudflare account. An agent never runs either unless the owner asks for that deploy.
