// Gmail Postmaster Tools, for every sending domain in the service account's
// own list. The domain is a parameter of each call, and `allowed` is the
// gate: a domain that is not in the credential's list (domains.list), or is
// there unverified, is refused before anything is asked about it.

import { googleApi, withFields, type Credential, type Fetch, type GoogleApi } from '../google.js';
import { InvalidInput } from '../tool.js';

// The list takes one scope and the statistics another: both, in one token.
// postmaster.domain also allows adding a domain; nothing here does.
const SCOPE = 'https://www.googleapis.com/auth/postmaster.domain https://www.googleapis.com/auth/postmaster.traffic.readonly';
export const BASE = 'https://gmailpostmastertools.googleapis.com/v2';
const DOMAIN = /^domains\/[a-z0-9._-]+$/i;
// How long the list of domains is trusted before it is read again.
const LIST_TTL = 5 * 60_000;

export interface Domain {
	name: string;
	permission?: string;
	verificationState?: string;
	createTime?: string;
	lastVerifyTime?: string;
}

// A domain the credential cannot read. Nothing was asked of Google about it.
export class DomainRefused extends InvalidInput {
	constructor( message: string ) {
		super( message );
		this.name = 'DomainRefused';
	}
}

export interface Postmaster {
	api: GoogleApi;
	// How a domain gets into the list, for refusals, access and Google's 403.
	howToAdd: string;
	// domains.list, every page joined, asked of Google afresh.
	domains(): Promise<Domain[]>;
	// The domains that can be read right now, asked of Google afresh.
	readable(): Promise<string[]>;
	// The domain, as Google lists it, if the credential can read it; otherwise throws.
	allowed( domain: unknown ): Promise<string>;
	// One API method on an allowed domain. `path` follows the domain
	// (`/domainStats:query`, `/complianceStatus`).
	read( domain: unknown, request: { method: 'GET' | 'POST'; path: string; what: string; body?: unknown; fields?: string } ): Promise<unknown>;
}

// Per credential, so a long-running process and a Worker isolate both ask
// Google for the list at most once per LIST_TTL.
const listed = new Map<string, { at: number; domains: Domain[] }>();

// For tests: forget every cached list.
export function forgetDomains(): void {
	listed.clear();
}

export function postmaster( { credential, fetcher = fetch, now = Date.now }: { credential: Credential; fetcher?: Fetch; now?: () => number } ): Postmaster {
	const api = googleApi( { credential, scope: SCOPE, fetcher } );
	const howToAdd = `Run sitesignals setup --postmaster-domain example.com, with the domain the mail is sent from: ${ credential.email } then adds the domain to its own Postmaster Tools list and verifies it (a DNS TXT record, unless it has already verified that domain for Search Console). Being added as a user in Postmaster Tools was not enough when tried: the list stayed empty. The Gmail Postmaster Tools API must also be enabled in the service account's Cloud project (setup turns it on).`;

	async function domains( fresh = false ): Promise<Domain[]> {
		const cached = listed.get( api.email );
		if ( ! fresh && cached && now() - cached.at < LIST_TTL ) {
			return cached.domains;
		}
		const all: Domain[] = [];
		let pageToken = '';
		do {
			const query = new URLSearchParams( { pageSize: '200', ...( pageToken ? { pageToken } : {} ) } );
			const page = await api.call( 'GET', `${ BASE }/domains?${ query.toString() }`, 'domains.list' ) as { domains?: Domain[]; nextPageToken?: string };
			all.push( ...( page.domains ?? [] ) );
			pageToken = page.nextPageToken ?? '';
		} while ( pageToken );
		listed.set( api.email, { at: now(), domains: all } );
		return all;
	}

	const names = ( list: Domain[] ): string[] => list.filter( ( d ) => d.verificationState === 'VERIFIED' ).map( ( d ) => d.name );

	async function allowed( domain: unknown ): Promise<string> {
		if ( typeof domain !== 'string' || ! DOMAIN.test( domain ) ) {
			throw new InvalidInput( `domain: required, as domains/ and the sending domain (for example domains/example.com); got ${ JSON.stringify( domain ) }. Call postmaster_domains to see them.` );
		}
		const find = ( can: string[] ): string | undefined => can.find( ( name ) => name.toLowerCase() === domain.toLowerCase() );
		const wasCached = listed.has( api.email ) && now() - listed.get( api.email )!.at < LIST_TTL;
		let can = names( await domains() );
		if ( ! find( can ) && wasCached ) {
			// It may have been added since the list was read.
			can = names( await domains( true ) );
		}
		const name = find( can );
		if ( ! name ) {
			throw new DomainRefused( `domain: "${ domain }" is not a sending domain this service account can read, so nothing was asked about it. ${ can.length ? `It can read: ${ can.join( ', ' ) }.` : 'It cannot read any domain yet.' } ${ howToAdd }` );
		}
		return name;
	}

	return {
		api,
		howToAdd,
		domains: () => domains( true ),
		readable: async () => names( await domains( true ) ),
		allowed,
		async read( domain, { method, path, what, body, fields } ) {
			const name = await allowed( domain );
			return api.call( method, withFields( `${ BASE }/${ name }${ path }`, fields ), what, body );
		},
	};
}
