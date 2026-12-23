// What `wrangler types` cannot know from wrangler.jsonc.

interface ExtraEnv {
	// Put there by the OAuth library for the sign-in pages.
	OAUTH_PROVIDER: import( '@cloudflare/workers-oauth-provider' ).OAuthHelpers;
	// Secrets a deploy does not require: the GitHub OAuth App for sign-in,
	// set after the first deploy (the Worker's front page says how).
	GITHUB_CLIENT_ID?: string;
	GITHUB_CLIENT_SECRET?: string;
	// The one optional extra: an API key, for crux. Set only by those who
	// turn crux on, so the deploy form does not ask for it.
	GOOGLE_API_KEY?: string;
}

interface Env extends ExtraEnv {}

declare namespace Cloudflare {
	interface Env extends ExtraEnv {}
}
