// The service account adds a sending domain to its own Gmail Postmaster
// Tools list and verifies it. Used by bin/setup.mjs. Being added as a user
// in Postmaster Tools did not put a domain in the list the API returns; this
// did. Google marks create, verify and getVerificationToken as Developer
// Preview.

const SCOPE = 'https://www.googleapis.com/auth/postmaster.domain';
const BASE = 'https://gmailpostmastertools.googleapis.com/v2';

export function sender( { credential, googleApi } ) {
	const api = googleApi( { credential, scope: SCOPE } );
	const at = ( domain ) => `${ BASE }/domains/${ encodeURIComponent( domain ) }`;
	return {
		email: api.email,
		// The domain as the account's list has it, or undefined.
		async listed( domain ) {
			let pageToken = '';
			do {
				const page = await api.call( 'GET', `${ BASE }/domains?${ new URLSearchParams( { pageSize: '200', ...( pageToken ? { pageToken } : {} ) } ).toString() }`, 'domains.list' );
				const found = ( page.domains ?? [] ).find( ( d ) => d.name?.toLowerCase() === `domains/${ domain }`.toLowerCase() );
				if ( found ) {
					return found;
				}
				pageToken = page.nextPageToken ?? '';
			} while ( pageToken );
			return undefined;
		},
		async create( domain ) {
			await api.call( 'POST', `${ BASE }/domains`, 'domains.create', { domainId: domain } );
		},
		// Throws, with Google's words, while Google cannot see a record.
		async verify( domain ) {
			await api.call( 'POST', `${ at( domain ) }:verify`, 'domains.verify', { verificationMethod: 'TXT' } );
		},
		// The TXT record, as Google gives it.
		async token( domain ) {
			const answer = await api.call( 'GET', `${ at( domain ) }/verificationToken?verificationMethod=TXT`, 'domains.getVerificationToken' );
			return answer.token;
		},
	};
}
