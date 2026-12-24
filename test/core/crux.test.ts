import { beforeEach, describe, expect, it } from 'vitest';
import { forgetTokens, keyedApi } from '../../src/core/google.js';
import { callTool, loadModules, type CallLog, type Module } from '../../src/core/index.js';
import { fakeFetch, googleToken, json, serviceAccountKey, type FakeFetch } from '../helpers.js';

// A made-up API key, looked for everywhere it must not be.
const KEY = 'MADE-UP-API-KEY-MARKER';
const RECORDS = 'https://chromeuxreport.googleapis.com/v1/records';

beforeEach( () => {
	forgetTokens();
} );

type Result = Awaited<ReturnType<typeof callTool>>;

async function setup( routes: Parameters<typeof fakeFetch>[ 0 ] = [], apiKey: string | undefined = KEY ): Promise<{ net: FakeFetch; logs: CallLog[]; modules: Module[]; call: ( name: string, args: Record<string, unknown> ) => Promise<Result> }> {
	const net = fakeFetch( [ [ 'oauth2.googleapis.com/token', googleToken() ], ...routes, [ 'chromeuxreport.googleapis.com', json( { record: {} } ) ] ] );
	const modules = loadModules( { serviceAccountKey: await serviceAccountKey(), fetcher: net.fetch, modules: 'crux', apiKey } );
	const logs: CallLog[] = [];
	return { net, logs, modules, call: ( name, args ) => callTool( name, args, { modules, login: 'octocat', log: ( l ) => logs.push( l ), now: () => Date.parse( '2026-12-23T10:00:00Z' ) } ) };
}

const text = ( result: Result ): string => ( result.content[ 0 ] as { text: string } ).text;

describe( 'the crux tools', () => {
	it( 'are crux_query and crux_history, read-only, with no resource to gate on', async () => {
		const { modules } = await setup();
		const crux = modules.find( ( m ) => m.name === 'crux' )!;
		expect( crux.tools.map( ( t ) => t.name ) ).toEqual( [ 'crux_query', 'crux_history' ] );
		expect( crux.tools.every( ( t ) => ! t.write && t.inputSchema.additionalProperties === false ) ).toBe( true );
		expect( await crux.access() ).toEqual( { resource: null, canRead: [ 'any public origin or URL' ], note: 'Public data: nothing to add.' } );
	} );

	it( 'passes every field through unchanged, values Google may not know included', async () => {
		const { net, call } = await setup();
		const query = { url: 'https://example.com/pricing', formFactor: 'SOME_FUTURE_FORM_FACTOR', metrics: [ 'largest_contentful_paint', 'some_future_metric' ], effectiveConnectionType: '5G' };
		const history = { origin: 'https://example.com', formFactor: 'PHONE', metrics: [ 'interaction_to_next_paint' ], collectionPeriodCount: 40 };
		expect( ( await call( 'crux_query', structuredClone( query ) ) ).isError ).toBeUndefined();
		expect( ( await call( 'crux_history', structuredClone( history ) ) ).isError ).toBeUndefined();
		expect( net.calls.map( ( c ) => [ c.method, c.url, c.body ] ) ).toEqual( [
			[ 'POST', `${ RECORDS }:queryRecord`, query ],
			[ 'POST', `${ RECORDS }:queryHistoryRecord`, history ],
		] );
	} );

	it( 'returns Google\'s answer as it came', async () => {
		const answer = { record: { key: { origin: 'https://example.com' }, metrics: { largest_contentful_paint: { percentiles: { p75: 1890 } } }, collectionPeriod: { firstDate: { year: 2026, month: 11, day: 24 }, lastDate: { year: 2026, month: 12, day: 21 } } } };
		const { call } = await setup( [ [ ':queryRecord', json( answer ) ] ] );
		expect( JSON.parse( text( await call( 'crux_query', { origin: 'https://example.com' } ) ) ) ).toEqual( answer );
	} );

	it( 'sends fields in the URL, never in the body', async () => {
		const { net, call } = await setup();
		await call( 'crux_query', { origin: 'https://example.com', fields: 'record(metrics)' } );
		await call( 'crux_query', { origin: 'https://example.com' } );
		expect( net.calls.map( ( c ) => new URL( c.url ).searchParams.get( 'fields' ) ) ).toEqual( [ 'record(metrics)', null ] );
		expect( net.calls[ 0 ]!.body ).toEqual( { origin: 'https://example.com' } );
	} );

	it.each( [
		[ 'crux_query', {}, /^Refused\. origin, url: give exactly one of the two; got neither/ ],
		[ 'crux_query', { origin: 'https://example.com', url: 'https://example.com/' }, /^Refused\. origin, url: give exactly one of the two; got both/ ],
		[ 'crux_query', { origin: 'example.com' }, /^Refused\. origin: must be a full URL/ ],
		[ 'crux_query', { url: '' }, /^Refused\. url: required, a non-empty string/ ],
		[ 'crux_query', { origin: 'https://example.com', formFactor: '' }, /^Refused\. formFactor: required, a non-empty string/ ],
		[ 'crux_query', { origin: 'https://example.com', metrics: 'largest_contentful_paint' }, /^Refused\. metrics: must be an array/ ],
		[ 'crux_query', { origin: 'https://example.com', metrics: [ 'cumulative_layout_shift', 3 ] }, /^Refused\. metrics\[1\]: required, a non-empty string/ ],
		[ 'crux_query', { origin: 'https://example.com', collectionPeriodCount: 5 }, /^Refused\. collectionPeriodCount: not a field of crux_query\. Fields: origin, url, formFactor, metrics, effectiveConnectionType, fields/ ],
		[ 'crux_history', { origin: 'https://example.com', effectiveConnectionType: '4G' }, /^Refused\. effectiveConnectionType: not a field of crux_history\. Fields: origin, url, formFactor, metrics, collectionPeriodCount, fields/ ],
		[ 'crux_history', { origin: 'https://example.com', collectionPeriodCount: '25' }, /^Refused\. collectionPeriodCount: must be a whole number/ ],
		[ 'crux_query', { origin: 'https://example.com', fields: '' }, /^Refused\. fields: must be a non-empty string/ ],
		[ 'crux_query', { site: 'https://example.com' }, /^Refused\. site: not a field of crux_query/ ],
	] )( '%s refuses %j by Google\'s name for the field, before anything is fetched', async ( name, args, message ) => {
		const { net, call } = await setup();
		expect( text( await call( name, args ) ) ).toMatch( message );
		expect( net.calls ).toHaveLength( 0 );
	} );
} );

describe( 'the API key', () => {
	it( 'goes in the X-Goog-Api-Key header and in no URL, and no service-account token goes with it', async () => {
		const { net, call } = await setup();
		await call( 'crux_query', { origin: 'https://example.com' } );
		await call( 'crux_history', { url: 'https://example.com/a' } );
		expect( net.calls ).toHaveLength( 2 );
		for ( const c of net.calls ) {
			expect( c.headers.get( 'x-goog-api-key' ) ).toBe( KEY );
			expect( c.headers.get( 'authorization' ) ).toBeNull();
			expect( c.url ).not.toContain( KEY );
			expect( new URL( c.url ).searchParams.has( 'key' ) ).toBe( false );
		}
	} );

	it.each( [
		[ 400, { error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } } ],
		[ 403, { error: { code: 403, message: 'Requests to this API chromeuxreport.googleapis.com method google.chrome.uxreport.v1.ChromeUXReport.QueryRecord are blocked.', status: 'PERMISSION_DENIED' } } ],
	] )( 'is in no answer or log line when Google answers %i', async ( status, body ) => {
		const { logs, call } = await setup( [ [ ':queryRecord', json( body, status ) ] ] );
		const result = await call( 'crux_query', { origin: 'https://example.com' } );
		expect( result.isError ).toBe( true );
		expect( text( result ) ).toMatch( new RegExp( `^records\\.queryRecord: Google answered ${ status }` ) );
		expect( text( result ) ).toContain( 'GOOGLE_API_KEY must be a key from a Cloud project with the Chrome UX Report API enabled' );
		expect( logs ).toHaveLength( 1 );
		expect( `${ text( result ) }${ JSON.stringify( logs ) }` ).not.toContain( 'API-KEY-MARKER' );
	} );

	it( 'is needed for crux: loading it without one says which setting', async () => {
		const key = await serviceAccountKey();
		for ( const apiKey of [ undefined, '', '   ' ] ) {
			expect( () => loadModules( { serviceAccountKey: key, modules: 'search-console,crux', apiKey } ) ).toThrow( 'MODULES has crux, which needs GOOGLE_API_KEY (an API key from the same Cloud project, restricted to the Chrome UX Report API).' );
		}
	} );

	it( 'switches crux on by default only when it is set', async () => {
		const key = await serviceAccountKey();
		expect( loadModules( { serviceAccountKey: key } ).map( ( m ) => m.name ) ).toEqual( [ 'search-console', 'ga4', 'postmaster', 'pagespeed', 'core' ] );
		expect( loadModules( { serviceAccountKey: key, apiKey: KEY } ).map( ( m ) => m.name ) ).toEqual( [ 'search-console', 'ga4', 'postmaster', 'crux', 'pagespeed', 'core' ] );
		expect( loadModules( { serviceAccountKey: key, apiKey: KEY, modules: 'search-console' } ).map( ( m ) => m.name ) ).toEqual( [ 'search-console', 'core' ] );
	} );

	it( 'is trimmed, and a caller without one sends no key header at all', async () => {
		const net = fakeFetch( [ [ 'example.googleapis.com', json( {} ) ] ] );
		await keyedApi( { apiKey: `  ${ KEY }\n`, fetcher: net.fetch } ).call( 'GET', 'https://example.googleapis.com/a', 'a' );
		await keyedApi( { fetcher: net.fetch } ).call( 'GET', 'https://example.googleapis.com/b', 'b' );
		expect( net.calls.map( ( c ) => c.headers.get( 'x-goog-api-key' ) ) ).toEqual( [ KEY, null ] );
	} );
} );

describe( 'crux errors', () => {
	it( 'explains Google\'s 404: too little traffic, try the origin', async () => {
		const { call } = await setup( [ [ ':queryRecord', json( { error: { code: 404, message: 'chrome ux report data not found', status: 'NOT_FOUND' } }, 404 ) ] ] );
		expect( text( await call( 'crux_query', { url: 'https://example.com/quiet-page' } ) ) ).toBe( 'records.queryRecord: Google answered 404 NOT_FOUND: chrome ux report data not found Google has no real-user data for this page or origin: too few Chrome users in the period. Try the origin instead of the page, or leave out formFactor and effectiveConnectionType.' );
	} );

	it( 'names the limit on Google\'s 429', async () => {
		const { call } = await setup( [ [ ':queryRecord', json( { error: { code: 429, message: 'Quota exceeded.', status: 'RESOURCE_EXHAUSTED' } }, 429 ) ] ] );
		expect( text( await call( 'crux_query', { origin: 'https://example.com' } ) ) ).toMatch( /150 queries a minute per Cloud project/ );
	} );
} );
