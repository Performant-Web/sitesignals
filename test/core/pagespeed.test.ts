import { beforeEach, describe, expect, it } from 'vitest';
import { forgetTokens } from '../../src/core/google.js';
import { callTool, loadModules, type CallLog, type Module } from '../../src/core/index.js';
import { DEFAULT_FIELDS } from '../../src/core/pagespeed/tools.js';
import { fakeFetch, googleToken, json, serviceAccountKey, type FakeFetch } from '../helpers.js';

// A made-up API key, looked for everywhere it must not be.
const KEY = 'MADE-UP-API-KEY-MARKER';
const RUN = 'https://pagespeedonline.googleapis.com/pagespeedonline/v5/runPagespeed';

beforeEach( () => {
	forgetTokens();
} );

type Result = Awaited<ReturnType<typeof callTool>>;

async function setup( routes: Parameters<typeof fakeFetch>[ 0 ] = [], apiKey?: string ): Promise<{ net: FakeFetch; logs: CallLog[]; modules: Module[]; call: ( args: Record<string, unknown> ) => Promise<Result> }> {
	const net = fakeFetch( [ [ 'oauth2.googleapis.com/token', googleToken() ], ...routes, [ 'runPagespeed', json( { id: 'https://example.com/' } ) ] ] );
	const modules = loadModules( { serviceAccountKey: await serviceAccountKey(), fetcher: net.fetch, modules: 'pagespeed', apiKey } );
	const logs: CallLog[] = [];
	return { net, logs, modules, call: ( args ) => callTool( 'pagespeed_run', args, { modules, login: 'octocat', log: ( l ) => logs.push( l ), now: () => Date.parse( '2026-12-23T10:00:00Z' ) } ) };
}

const text = ( result: Result ): string => ( result.content[ 0 ] as { text: string } ).text;
// The query Google received, as [name, value] pairs in order.
const sent = ( net: FakeFetch ): [ string, string ][] => [ ...new URL( net.calls.at( -1 )!.url ).searchParams.entries() ];

describe( 'pagespeed_run', () => {
	it( 'is the module\'s one tool, read-only, needing no key to load', async () => {
		const { modules } = await setup();
		expect( modules.map( ( m ) => m.name ) ).toEqual( [ 'pagespeed', 'core' ] );
		expect( modules[ 0 ]!.tools.map( ( t ) => [ t.name, Boolean( t.write ) ] ) ).toEqual( [ [ 'pagespeed_run', false ] ] );
	} );

	it( 'sends every field as given, in the query string, with GET', async () => {
		const { net, call } = await setup();
		await call( { url: 'https://example.com/pricing?plan=pro', strategy: 'SOME_FUTURE_STRATEGY', category: [ 'SEO', 'SOME_FUTURE_CATEGORY' ], locale: 'fr-CA', utm_campaign: 'c', utm_source: 's', captchaToken: 't', fields: 'id' } );
		expect( net.calls.map( ( c ) => [ c.method, c.url.split( '?' )[ 0 ], c.body ] ) ).toEqual( [ [ 'GET', RUN, undefined ] ] );
		expect( sent( net ) ).toEqual( [
			[ 'url', 'https://example.com/pricing?plan=pro' ], [ 'strategy', 'SOME_FUTURE_STRATEGY' ], [ 'locale', 'fr-CA' ], [ 'utm_campaign', 'c' ], [ 'utm_source', 's' ], [ 'captchaToken', 't' ],
			[ 'category', 'SEO' ], [ 'category', 'SOME_FUTURE_CATEGORY' ], [ 'fields', 'id' ],
		] );
	} );

	it( 'takes category as one string or a list, and repeats the parameter', async () => {
		const { net, call } = await setup();
		await call( { url: 'https://example.com/', category: 'ACCESSIBILITY', fields: '*' } );
		expect( sent( net ) ).toEqual( [ [ 'url', 'https://example.com/' ], [ 'category', 'ACCESSIBILITY' ] ] );
		await call( { url: 'https://example.com/', category: [ 'PERFORMANCE', 'SEO', 'AGENTIC_BROWSING' ], fields: '*' } );
		expect( new URL( net.calls.at( -1 )!.url ).search ).toBe( '?url=https%3A%2F%2Fexample.com%2F&category=PERFORMANCE&category=SEO&category=AGENTIC_BROWSING' );
	} );

	it( 'asks for the compact answer when fields is left out, and for everything with "*"', async () => {
		const { net, call } = await setup();
		await call( { url: 'https://example.com/' } );
		expect( new URL( net.calls.at( -1 )!.url ).searchParams.get( 'fields' ) ).toBe( DEFAULT_FIELDS );
		await call( { url: 'https://example.com/', fields: '*' } );
		expect( new URL( net.calls.at( -1 )!.url ).searchParams.has( 'fields' ) ).toBe( false );
		expect( DEFAULT_FIELDS ).toMatch( /^id,analysisUTCTimestamp,loadingExperience,originLoadingExperience,lighthouseResult\(.*categories\(id,title,score\),audits\/\*\(id,title,score,scoreDisplayMode,displayValue,numericValue,numericUnit\)\)$/ );
	} );

	it( 'returns Google\'s answer as it came', async () => {
		const answer = { id: 'https://example.com/', lighthouseResult: { categories: { performance: { id: 'performance', title: 'Performance', score: 0.93 } }, audits: { 'largest-contentful-paint': { id: 'largest-contentful-paint', title: 'Largest Contentful Paint', score: 0.9, displayValue: '1.9 s', numericValue: 1890 } } } };
		const { call } = await setup( [ [ 'runPagespeed', json( answer ) ] ] );
		expect( JSON.parse( text( await call( { url: 'https://example.com/' } ) ) ) ).toEqual( answer );
	} );

	it.each( [
		[ {}, /^Refused\. url: required, a non-empty string/ ],
		[ { url: 'example.com' }, /^Refused\. url: must be a full URL/ ],
		[ { url: 'https://example.com/', strategy: '' }, /^Refused\. strategy: required, a non-empty string/ ],
		[ { url: 'https://example.com/', category: [] }, /^Refused\. category: a category or a non-empty list/ ],
		[ { url: 'https://example.com/', category: [ 'SEO', 7 ] }, /^Refused\. category\[1\]: required, a non-empty string/ ],
		[ { url: 'https://example.com/', category: 7 }, /^Refused\. category: required, a non-empty string/ ],
		[ { url: 'https://example.com/', fields: '' }, /^Refused\. fields: must be a non-empty string/ ],
		[ { url: 'https://example.com/', categories: [ 'SEO' ] }, /^Refused\. categories: not a field of pagespeed_run\. Fields: url, strategy, category, locale, utm_campaign, utm_source, captchaToken, fields/ ],
	] )( 'refuses %j by Google\'s name for the field, before anything is fetched', async ( args, message ) => {
		const { net, call } = await setup();
		expect( text( await call( args ) ) ).toMatch( message );
		expect( net.calls ).toHaveLength( 0 );
	} );
} );

describe( 'pagespeed and the API key', () => {
	it( 'runs with no key, sending no key header and no sign-in', async () => {
		const { net, call } = await setup();
		expect( ( await call( { url: 'https://example.com/' } ) ).isError ).toBeUndefined();
		expect( net.calls[ 0 ]!.headers.get( 'x-goog-api-key' ) ).toBeNull();
		expect( net.calls[ 0 ]!.headers.get( 'authorization' ) ).toBeNull();
		expect( net.calls.some( ( c ) => c.url.includes( 'oauth2' ) ) ).toBe( false );
	} );

	it( 'sends the key in the header when there is one, and in no URL', async () => {
		const { net, call } = await setup( [], KEY );
		await call( { url: 'https://example.com/' } );
		expect( net.calls[ 0 ]!.headers.get( 'x-goog-api-key' ) ).toBe( KEY );
		expect( net.calls[ 0 ]!.url ).not.toContain( KEY );
		expect( new URL( net.calls[ 0 ]!.url ).searchParams.has( 'key' ) ).toBe( false );
	} );

	it.each( [ 400, 403, 429 ] )( 'keeps the key out of the answer and the log when Google answers %i', async ( status ) => {
		const { logs, call } = await setup( [ [ 'runPagespeed', json( { error: { code: status, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } }, status ) ] ], KEY );
		const result = await call( { url: 'https://example.com/' } );
		expect( result.isError ).toBe( true );
		expect( `${ text( result ) }${ JSON.stringify( logs ) }` ).not.toContain( 'API-KEY-MARKER' );
	} );

	it( 'says to add the key on Google\'s 429 without one, and in access', async () => {
		const { modules, call } = await setup( [ [ 'runPagespeed', json( { error: { code: 429, message: 'Quota exceeded for quota metric \'Queries\' and limit \'Queries per day\'.', status: 'RESOURCE_EXHAUSTED' } }, 429 ) ] ] );
		expect( text( await call( { url: 'https://example.com/' } ) ) ).toMatch( /Without an API key, Google allows PageSpeed Insights very few runs or none: set GOOGLE_API_KEY/ );
		expect( await modules[ 0 ]!.access() ).toEqual( { resource: null, canRead: [], note: expect.stringMatching( /^Public data: any URL\. There is no GOOGLE_API_KEY/ ) as string } );
		const keyed = await setup( [], KEY );
		expect( await keyed.modules[ 0 ]!.access() ).toEqual( { resource: null, canRead: [], note: 'Public data: any URL.' } );
	} );
} );
