// Google Analytics 4, for every property the service account has been
// added to. The property is a parameter of each call, and `allowed` is the
// gate: a property that is not in the credential's own list (the Admin API's
// accountSummaries) is refused before anything is asked about it.

import { googleApi, withFields, type Credential, type Fetch, type GoogleApi } from '../google.js';
import { InvalidInput } from '../tool.js';

const SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';
export const DATA = 'https://analyticsdata.googleapis.com';
export const ADMIN = 'https://analyticsadmin.googleapis.com/v1beta';
const PROPERTY = /^properties\/\d+$/;
// How long the list of properties is trusted before it is read again.
const LIST_TTL = 5 * 60_000;

export interface PropertySummary {
	property: string;
	displayName?: string;
	propertyType?: string;
	parent?: string;
}

export interface AccountSummary {
	name?: string;
	account?: string;
	displayName?: string;
	propertySummaries?: PropertySummary[];
}

// A property the credential cannot read. Nothing was asked of Google about it.
export class PropertyRefused extends InvalidInput {
	constructor( message: string ) {
		super( message );
		this.name = 'PropertyRefused';
	}
}

export interface Ga4 {
	api: GoogleApi;
	// Where the email is added, for refusals, access and Google's 403.
	howToAdd: string;
	// accountSummaries.list, every page joined, asked of Google afresh.
	summaries(): Promise<AccountSummary[]>;
	// The properties that can be read right now, asked of Google afresh.
	readable(): Promise<string[]>;
	// The same property if the credential can read it; otherwise throws.
	allowed( property: unknown ): Promise<string>;
	// One API method on an allowed property. `path` follows the property
	// (`:runReport`, `/metadata`); `base` is the API and version before it.
	read( property: unknown, request: { method: 'GET' | 'POST'; base: string; path: string; what: string; body?: unknown; query?: Record<string, string>; fields?: string } ): Promise<unknown>;
}

// Per credential, so a long-running process and a Worker isolate both ask
// Google for the list at most once per LIST_TTL.
const listed = new Map<string, { at: number; summaries: AccountSummary[] }>();

// For tests: forget every cached list.
export function forgetProperties(): void {
	listed.clear();
}

export function ga4( { credential, fetcher = fetch, now = Date.now }: { credential: Credential; fetcher?: Fetch; now?: () => number } ): Ga4 {
	const api = googleApi( { credential, scope: SCOPE, fetcher } );
	const howToAdd = `Add ${ credential.email } in Google Analytics: Admin, Property access management, Add users, with the role Viewer. The Google Analytics Data API and the Google Analytics Admin API must also be enabled in the service account's Cloud project (sitesignals setup --modules search-console,ga4 turns them on).`;

	async function summaries( fresh = false ): Promise<AccountSummary[]> {
		const cached = listed.get( api.email );
		if ( ! fresh && cached && now() - cached.at < LIST_TTL ) {
			return cached.summaries;
		}
		const all: AccountSummary[] = [];
		let pageToken = '';
		do {
			const query = new URLSearchParams( { pageSize: '200', ...( pageToken ? { pageToken } : {} ) } );
			const page = await api.call( 'GET', `${ ADMIN }/accountSummaries?${ query.toString() }`, 'accountSummaries.list' ) as { accountSummaries?: AccountSummary[]; nextPageToken?: string };
			all.push( ...( page.accountSummaries ?? [] ) );
			pageToken = page.nextPageToken ?? '';
		} while ( pageToken );
		listed.set( api.email, { at: now(), summaries: all } );
		return all;
	}

	const names = ( list: AccountSummary[] ): string[] => list.flatMap( ( a ) => ( a.propertySummaries ?? [] ).map( ( p ) => p.property ) );

	async function allowed( property: unknown ): Promise<string> {
		if ( typeof property !== 'string' || ! PROPERTY.test( property ) ) {
			throw new InvalidInput( `property: required, as properties/ and the property's number (for example properties/123456); got ${ JSON.stringify( property ) }. Call ga4_properties to see them.` );
		}
		const wasCached = listed.has( api.email ) && now() - listed.get( api.email )!.at < LIST_TTL;
		let can = names( await summaries() );
		if ( ! can.includes( property ) && wasCached ) {
			// It may have been added since the list was read.
			can = names( await summaries( true ) );
		}
		if ( ! can.includes( property ) ) {
			throw new PropertyRefused( `property: "${ property }" is not a GA4 property this service account can read, so nothing was asked about it. ${ can.length ? `It can read: ${ can.join( ', ' ) }.` : 'It cannot read any property yet.' } ${ howToAdd }` );
		}
		return property;
	}

	return {
		api,
		howToAdd,
		summaries: () => summaries( true ),
		readable: async () => names( await summaries( true ) ),
		allowed,
		async read( property, { method, base, path, what, body, query, fields } ) {
			const name = await allowed( property );
			const search = query && Object.keys( query ).length ? `?${ new URLSearchParams( query ).toString() }` : '';
			return api.call( method, withFields( `${ base }/${ name }${ path }${ search }`, fields ), what, body );
		},
	};
}
