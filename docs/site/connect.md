<!-- title: Connect Claude, Cursor or Codex to sitesignals -->
<!-- description: How to add your sitesignals server to Claude and Claude Code, or run it locally with Cursor, Codex and Claude Desktop. -->

# Connect your client

## To your own server

Your server's page shows its address: `https://<your-worker>/mcp`.

**Claude** (web, desktop, and then your phone): Settings, Connectors, Add custom connector. Paste the address and name it `sitesignals`. Allow it, then continue with GitHub.

**Claude Code:**

```
claude mcp add --transport http sitesignals https://<your-worker>/mcp
```

Then type `/mcp` in Claude Code to sign in.

**Other agents:** a hosted server accepts Claude, and apps that finish signing in on your own computer. If yours is refused, run sitesignals on your computer, or [open an issue](https://github.com/Performant-Web/sitesignals/issues).

## On your own computer

Use the full path of your key file. `GOOGLE_API_KEY` is the text in `sitesignals-api-key.txt`, for the speed question; leave the line out if you do not want it.

**Claude Desktop, Cursor,** and others that take JSON settings:

```json
{
  "mcpServers": {
    "sitesignals": {
      "command": "npx",
      "args": ["-y", "github:Performant-Web/sitesignals"],
      "env": {
        "GOOGLE_SERVICE_ACCOUNT_KEY": "/path/to/sitesignals-key.json",
        "GOOGLE_API_KEY": "your API key"
      }
    }
  }
}
```

**Codex,** in `~/.codex/config.toml`:

```toml
[mcp_servers.sitesignals]
command = "npx"
args = ["-y", "github:Performant-Web/sitesignals"]

[mcp_servers.sitesignals.env]
GOOGLE_SERVICE_ACCOUNT_KEY = "/path/to/sitesignals-key.json"
GOOGLE_API_KEY = "your API key"
```

## Check that it works

Ask: "call access". It lists the sites and Analytics properties it can read, and says what to add if there are none.
