// The small HTML pages of the sign-in, and the front page. Everything that
// came from the client (its name, its domain, the redirect host) is escaped:
// with dynamic registration, an attacker chooses those strings.

import type { ConsentDescription } from '@cloudflare/workers-oauth-provider';

export const escapeHtml = ( value: string ): string => value.replace( /[&<>"']/g, ( char ) => `&#${ char.charCodeAt( 0 ) };` );

const shell = ( title: string, body: string ): string => `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${ escapeHtml( title ) }</title>
<style>
	body { font: 16px/1.5 system-ui, sans-serif; max-width: 34rem; margin: 3rem auto; padding: 0 1rem; color: #1a1a1a; background: #fff; }
	h1 { font-size: 1.4rem; }
	li { margin-bottom: .6rem; }
	code { font: .9em ui-monospace, monospace; padding: .1rem .3rem; border-radius: .25rem; background: #f0f0f0; overflow-wrap: anywhere; }
	button { font: inherit; padding: .5rem 1.1rem; margin-right: .5rem; border-radius: .4rem; border: 1px solid #1a1a1a; background: #fff; color: #1a1a1a; cursor: pointer; }
	button.primary { background: #1a1a1a; color: #fff; }
	.warn { border-left: 4px solid #b45309; padding-left: .75rem; }
	@media (prefers-color-scheme: dark) { body { color: #eee; background: #111; } code { background: #2a2a2a; } a { color: #9cc4ff; } button { border-color: #eee; background: #111; color: #eee; } button.primary { background: #eee; color: #111; } }
</style>
${ body }
</html>`;

// `grants` is one sentence per module that is on: what the app will be able
// to do. They are this server's own words, escaped all the same.
export function consentPage( details: ConsentDescription, handle: string, grants: string[] ): string {
	const name = escapeHtml( details.clientName || 'An app' );
	const origin = details.clientDomain
		? `Published by <strong>${ escapeHtml( details.clientDomain ) }</strong>.`
		: 'This app registered itself, so its name is not verified.';
	return shell( `Allow ${ details.clientName || 'this app' }?`, `<h1>Allow ${ name } to use this sitesignals server?</h1>
<p>${ origin } Access will be sent to <strong>${ escapeHtml( details.redirectHost ) }</strong>.</p>
${ details.redirectIsLoopback ? '<p class="warn"><strong>This sends access to an app on your computer.</strong> Continue only if you just started signing in from it.</p>' : '' }
${ grants.map( ( grant ) => `<p>${ escapeHtml( grant ) }</p>` ).join( '\n' ) }
<p>Next you sign in with GitHub. Only this server's one allowed account gets in.</p>
<form method="post">
	<input type="hidden" name="handle" value="${ escapeHtml( handle ) }">
	<p><button class="primary" name="decision" value="approve">Continue with GitHub</button> <button name="decision" value="deny">Cancel</button></p>
</form>` );
}

// What the approving browser was shown, kept for the browser that finishes.
export type Asked = Pick<ConsentDescription, 'clientName' | 'clientDomain' | 'redirectHost' | 'redirectIsLoopback'>;

// Shown when GitHub's answer arrives in a browser that did not start the
// sign-in. Nothing is granted until its button is pressed.
export function finishPage( asked: Asked, state: string, code: string ): string {
	const name = escapeHtml( asked.clientName || 'An app' );
	const origin = asked.clientDomain
		? `Published by <strong>${ escapeHtml( asked.clientDomain ) }</strong>.`
		: 'This app registered itself, so its name is not verified.';
	return shell( 'Finish signing in?', `<h1>Finish signing in ${ name } to this sitesignals server?</h1>
<p>This was approved a moment ago in another window, and GitHub has answered in this browser. ${ origin } Access will be sent to <strong>${ escapeHtml( asked.redirectHost ) }</strong>.</p>
${ asked.redirectIsLoopback ? '<p class="warn"><strong>This sends access to an app on your computer.</strong></p>' : '' }
<p class="warn"><strong>Continue only if you started this sign-in from your client just now.</strong> If a link brought you here, close this page: nothing has been granted.</p>
<form method="post" action="/callback">
	<input type="hidden" name="state" value="${ escapeHtml( state ) }">
	<input type="hidden" name="code" value="${ escapeHtml( code ) }">
	<p><button class="primary">Finish signing in</button></p>
</form>` );
}

export function messagePage( title: string, message: string ): string {
	return shell( title, `<h1>${ escapeHtml( title ) }</h1>\n<p>${ escapeHtml( message ) }</p>` );
}

// What a deployment still needs, as the front page says it.
//   settings: the key, the modules or the allowed login cannot work
//   sign-in:  the GitHub OAuth App's two values are not set yet
//   ready:    a client can be added
export type Status =
	| { state: 'settings'; problem: string }
	| { state: 'sign-in'; missing: string[] }
	| { state: 'ready' };

const CLOUDFLARE = 'https://dash.cloudflare.com/?to=/:account/workers-and-pages';
const where = `In Cloudflare, open <a href="${ CLOUDFLARE }">Workers &amp; Pages</a>, this Worker, then Settings, then Variables and Secrets.`;

// The front page. It is public, so it says only what is missing, by the
// setting's name: never a setting's value, who may sign in, the service
// account, or what the key can read (the access tool says that, after
// sign-in). No script, so the sign-in pages' content policy holds here too.
export function statusPage( status: Status, origin: string ): string {
	const here = escapeHtml( origin );
	if ( status.state === 'settings' ) {
		return shell( 'sitesignals: not set up yet', `<h1>This sitesignals server is not set up yet</h1>
<p class="warn">${ escapeHtml( status.problem ) }</p>
<p>${ where } The key and the login are set there as type Secret, or from a terminal with <code>npx wrangler secret put</code> and the setting's name. <code>ALLOW_WRITES</code> is in <code>wrangler.jsonc</code>, and so is <code>MODULES</code> if this deployment sets it. Deploy, then reload this page.</p>` );
	}
	if ( status.state === 'sign-in' ) {
		return shell( 'sitesignals: one step left', `<h1>One step left: the sign-in</h1>
<p>This server signs you in with GitHub, through an OAuth App that you create. It asks GitHub for no permission: it only learns your username, and only the one account this server allows gets in.</p>
<ol>
<li>Open <a href="https://github.com/settings/applications/new">github.com/settings/applications/new</a>.</li>
<li>Fill in three fields:<br>
Application name: <code>sitesignals</code> (anything will do)<br>
Homepage URL: <code>${ here }</code><br>
Redirect URI (older screens call it Authorization callback URL): <code>${ here }/callback</code><br>
Leave the checkboxes as they are and register the application.</li>
<li>On the app's page, copy the Client ID. Then generate a new client secret and copy it too: GitHub shows it once.</li>
<li>${ where } Add <code>GITHUB_CLIENT_ID</code> and <code>GITHUB_CLIENT_SECRET</code>, both as type Secret, and deploy. From a terminal: <code>npx wrangler secret put GITHUB_CLIENT_ID</code>, then the same for the secret.</li>
<li>Reload this page.</li>
</ol>
<p>Still missing: ${ status.missing.map( ( name ) => `<code>${ escapeHtml( name ) }</code>` ).join( ', ' ) }.</p>` );
	}
	return shell( 'sitesignals', `<h1>This sitesignals server is ready</h1>
<p>It is a private MCP server. Add it to your AI client as a remote MCP server (a connector) with this address:</p>
<p><code>${ here }/mcp</code></p>
<ul>
<li>Claude: Settings, then Connectors, then Add custom connector. Paste the address and type a name such as sitesignals; left empty, the connector is named after the address.</li>
<li>Claude Code: <code>claude mcp add --transport http sitesignals ${ here }/mcp</code></li>
</ul>
<p>Your client opens a sign-in page on this server; continue with GitHub. Then ask it to call <code>access</code>, which says what this server can read.</p>` );
}
