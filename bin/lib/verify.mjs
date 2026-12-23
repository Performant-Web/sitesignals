// The service account verifies a site itself, through Google's Site
// Verification API, and then adds it to its own Search Console list. Shared
// by bin/verify.mjs and bin/setup.mjs. For when Search Console's "Add user"
// answers "email not found" for a new service account.

const SCOPE = 'https://www.googleapis.com/auth/siteverification';
const BASE = 'https://www.googleapis.com/siteVerification/v1';

// What is verified, how, and the property it becomes in Search Console.
export function target( { domain, url } ) {
	return domain
		? { site: { identifier: domain, type: 'INET_DOMAIN' }, method: 'DNS_TXT', siteUrl: `sc-domain:${ domain }`, domain }
		: { site: { identifier: url, type: 'SITE' }, method: 'META', siteUrl: url, url };
}

export function verifier( { credential, googleApi } ) {
	const api = googleApi( { credential, scope: SCOPE } );
	return {
		email: api.email,
		// The TXT record or the meta tag, as Google gives it.
		async token( t ) {
			const answer = await api.call( 'POST', `${ BASE }/token`, 'siteVerification.getToken', { site: t.site, verificationMethod: t.method } );
			return answer.token;
		},
		// Throws, with Google's words, while Google cannot see the record.
		async verify( t ) {
			const done = await api.call( 'POST', `${ BASE }/webResource?verificationMethod=${ t.method }`, 'siteVerification.insert', { site: t.site } );
			return done.site?.identifier ?? t.site.identifier;
		},
		// Owning a site and having it in the account's Search Console list are
		// two different things: sites.add puts it in the list sites.list returns.
		async add( t ) {
			const console_ = googleApi( { credential, scope: 'https://www.googleapis.com/auth/webmasters' } );
			await console_.call( 'PUT', `https://www.googleapis.com/webmasters/v3/sites/${ encodeURIComponent( t.siteUrl ) }`, 'sites.add' );
		},
	};
}

export const where = ( t, token ) => ( t.domain
	? `Add this TXT record at the DNS host for ${ t.domain } (name: @ or the bare domain):\n\n  ${ token }\n\n`
	: `Add this tag inside <head> on ${ t.url }:\n\n  ${ token }\n\n` );

export const added = ( t ) => `Added ${ t.siteUrl } to the account's Search Console properties; the sites tool lists it within five minutes (its cache).\n`;
