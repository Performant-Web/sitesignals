// What `wrangler types` cannot know from wrangler.jsonc.

interface ExtraEnv {
	// Put there by the OAuth library for the sign-in pages.
	OAUTH_PROVIDER: import( '@cloudflare/workers-oauth-provider' ).OAuthHelpers;
	// Secrets a deploy does not require: the GitHub OAuth App for sign-in,
	// set after the first deploy (the Worker's front page says how).
	GITHUB_CLIENT_ID?: string;
	GITHUB_CLIENT_SECRET?: string;
	// The one optional extra: an API key. With it crux is on, and Google
	// serves pagespeed. The deploy form does not ask for it.
	GOOGLE_API_KEY?: string;
	// Not in wrangler.jsonc unless a deployment wants fewer modules.
	MODULES?: string;
}

interface Env extends ExtraEnv {}

declare namespace Cloudflare {
	interface Env extends ExtraEnv {}
}
