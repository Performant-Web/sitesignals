<!-- title: Security and privacy: sitesignals -->
<!-- description: Where your Google key and data are kept, who can sign in, what sitesignals can change, and how to remove it. -->

# Security and privacy

You run sitesignals yourself. We have no server in the middle, so we never receive your key or your data.

## What is stored, and where

| What | Where |
|---|---|
| Your Google key, and the other secrets | Your Cloudflare account, as secrets. Or a file on your computer, if you run it there |
| Sign-ins | Your Cloudflare account, in storage that only your server uses |
| A log line for each request: the tool, what was asked, who asked, when, and Google's status | Your Cloudflare account's logs. Never a key or a token |

sitesignals does not store the numbers Google returns. They go to your AI agent, whose own privacy terms then apply.

## Who can sign in

One GitHub account: the one you name. Anyone else is refused. GitHub tells your server your username and nothing private.

## What it can read

Only the Search Console and Analytics properties you gave its service account access to. It refuses any other. Speed data is public, so it can look up any site.

## What it can change

- **Submitting a sitemap:** possible, and it will not run without a confirmation. Your agent is told to ask you first.
- **Removing a sitemap from Search Console:** switched off unless you turn it on, and then it needs a confirmation too.
- **Anything else:** no. There are no tools for it.

The setup command makes the service account an owner of your Search Console property, because Google often refuses to add a new one as a user. If you add it by hand as a **Restricted** user instead, Google itself refuses every change.

## Turn it off, or remove it

- **Cut it off from Google now:** delete the service account's key in Google Cloud, or remove its access in Search Console and Analytics.
- **Remove everything:** [the full list, in order](https://github.com/Performant-Web/sitesignals/blob/main/docs/HOSTING.md#remove-everything).
