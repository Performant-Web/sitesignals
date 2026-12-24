<!-- title: Get started with sitesignals -->
<!-- description: Set up sitesignals in about 15 minutes: one Google command, one DNS record, one deploy button, one sign-in. -->

# Get started

Four steps, about 15 minutes, once. DNS can add a wait.

## Before you start

- **Your site in Search Console,** already verified. If it is not: [add it](https://support.google.com/webmasters/answer/34592), then [verify it](https://support.google.com/webmasters/answer/9008080).
- **Access to your site's DNS,** to add one record.
- **A [Cloudflare account](https://dash.cloudflare.com/sign-up).** The free plan is enough.
- **A [GitHub account](https://github.com/signup).** You will sign in to your server with it.
- **For the Analytics question:** permission to add users to your Google Analytics property.

## Step 1: Google

This creates a Google identity for your server, called a service account, and gives it access to your site's data.

1. Open [Google Cloud Shell](https://shell.cloud.google.com/?show=terminal) with your Google account. The terminal is the panel at the bottom. If it asks you to authorize, say yes.
2. Paste this, with your domain in place of `example.com`, and press Enter:

   ```
   npx -y github:Performant-Web/sitesignals setup --domain example.com
   ```

   If Search Console shows your site as `https://example.com/`, use `--url https://example.com/` instead, and follow what it prints: a tag for your home page in place of the DNS record.
3. It prints a TXT record. Add it at your DNS host, and keep any similar record that is already there.
4. Wait. It checks for five minutes. If it stops with "Not verified yet", run the same command again later.
5. Your browser downloads two files. `sitesignals-key.json` is your server's key to Google. `sitesignals-api-key.txt` is for the speed question.
6. In Google Analytics, open Admin, then Property access management, then Add users. Add the email the command printed, ending in `iam.gserviceaccount.com`, as a **Viewer**. You can do this later.

**Keep `sitesignals-key.json` private.** Anyone who has it can read your data. Never email it or paste it into a chat.

## Step 2: Deploy

[Deploy to Cloudflare](https://deploy.workers.cloudflare.com/?url=https://github.com/Performant-Web/sitesignals)

Cloudflare asks to connect your GitHub account, then shows a form. Fill in three things:

| Field | What to enter |
|---|---|
| Project name | `sitesignals`, or any name. It becomes part of your server's address |
| `GOOGLE_SERVICE_ACCOUNT_KEY` | Everything in `sitesignals-key.json`: open it in a text editor, select all, copy, paste |
| `ALLOWED_GITHUB_LOGIN` | Your GitHub username. Only this account can sign in |

Leave the rest as it is, and leave **Protect with Cloudflare Access** off: AI agents cannot get past it.

Create and deploy. When it finishes, delete `sitesignals-key.json` from your computer, and from Cloud Shell with `rm sitesignals-key.json`.

## Step 3: Sign-in

Open your server's address, which ends in `workers.dev`. The page says **One step left: the sign-in** and gives you the values to copy.

1. Create a [GitHub OAuth App](https://github.com/settings/applications/new) with the three values on the page.
2. Copy its Client ID. Generate a client secret and copy that too; GitHub shows it once.
3. In Cloudflare, open your Worker, then Settings, then Variables and Secrets. Add `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`, both as type **Secret**.
4. For the speed question, add one more Secret there: `GOOGLE_API_KEY`, with the text in `sitesignals-api-key.txt`.
5. Reload your server's page. It now says **This sitesignals server is ready** and shows the address to connect.

## Step 4: Connect

In Claude: Settings, Connectors, Add custom connector. Paste the address, name it `sitesignals`, then sign in with GitHub. For Claude Code and other agents, see [Connect your client](connect.md).

Then ask:

- Which searches bring people to our site, and what's rising or falling?
- How many visitors, from which campaigns and channels, and did they convert?
- Is our site fast for real users, and what slows it?

## Run it on your own computer

Nothing hosted, for an agent that runs on the same computer. You need [Node.js](https://nodejs.org/) 22 or newer and the [Google Cloud CLI](https://cloud.google.com/sdk/docs/install).

1. Run `gcloud auth login`, then the command from step 1.
2. Keep both files somewhere safe.
3. Add sitesignals to your agent's settings: see [Connect your client](connect.md#on-your-own-computer).

On Windows, run the step 1 command in Cloud Shell.

## If something goes wrong

| What you see | What to do |
|---|---|
| "Not verified yet" | Google cannot see the DNS record yet. It can take up to an hour or so. Run the same command again |
| Google refuses to create a key because of a policy | Your Google Workspace blocks service account keys. Ask its admin to [allow them for this project](https://cloud.google.com/resource-manager/docs/organization-policy/restricting-service-accounts), or use a personal Google account for step 1 |
| "This sitesignals server is not set up yet" | The page names the setting to fix, in Cloudflare under Variables and Secrets |
| You lost your server's address | [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages) in Cloudflare, then your Worker |
| It is connected but finds no data | Ask your agent to "call access". It says what is missing and where to add it |
| The speed question fails | `GOOGLE_API_KEY` is probably missing: step 3, item 4. Smaller sites may also have too little Chrome traffic for real-user data |
