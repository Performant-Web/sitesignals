import { beforeEach, describe, expect, it } from 'vitest';
import { forgetTokens } from '../../src/core/google.js';
import { callTool, loadModules, type CallLog, type Module } from '../../src/core/index.js';
import { AUDIT, compact } from '../../src/core/pagespeed/tools.js';
import { fakeFetch, googleToken, json, serviceAccountKey, type FakeFetch } from '../helpers.js';

// A made-up API key: pagespeed must never send it.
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
const runs = ( net: FakeFetch ): FakeFetch[ 'calls' ] => net.to( 'runPagespeed' );

// Google's answer, cut down to its shape: heavy parts beside the ones kept.
const FULL = {
	captchaResult: 'CAPTCHA_NOT_NEEDED',
	kind: 'pagespeedonline#result',
	id: 'https://example.com/',
	loadingExperience: { metrics: { LARGEST_CONTENTFUL_PAINT_MS: { percentile: 1890, category: 'FAST' } } },
	originLoadingExperience: { metrics: {} },
	lighthouseResult: {
		requestedUrl: 'https://example.com/',
		finalUrl: 'https://example.com/',
		fetchTime: '2026-12-24T10:00:00.000Z',
		lighthouseVersion: '13.0.1',
		userAgent: 'Mozilla/5.0',
		runWarnings: [],
		configSettings: { formFactor: 'mobile', locale: 'en-US', onlyCategories: [ 'performance' ] },
		categories: { performance: { id: 'performance', title: 'Performance', score: 0.93, auditRefs: [ { id: 'unused-javascript', weight: 0 } ] } },
		audits: {
			'unused-javascript': { id: 'unused-javascript', title: 'Reduce unused JavaScript', description: 'Long text.', score: 0.5, scoreDisplayMode: 'metricSavings', displayValue: 'Est savings of 120 KiB', numericValue: 450, numericUnit: 'millisecond', metricSavings: { LCP: 450, FCP: 0 }, details: { type: 'opportunity', items: [ { url: 'https://example.com/app.js', wastedBytes: 122880 } ] } },
			'final-screenshot': { id: 'final-screenshot', title: 'Final Screenshot', score: null, scoreDisplayMode: 'informative', details: { type: 'screenshot', data: 'data:image/jpeg;base64,AAAA' } },
		},
		fullPageScreenshot: { screenshot: { data: 'data:image/webp;base64,AAAA' } },
		i18n: { rendererFormattedStrings: {} },
	},
	analysisUTCTimestamp: '2026-12-24T10:00:00.000Z',
};

describe( 'pagespeed_run', () => {
	it( 'is the module\'s one tool, read-only, needing no key to load', async () => {
		const { modules } = await setup();
		expect( modules.map( ( m ) => m.name ) ).toEqual( [ 'pagespeed', 'core' ] );
		expect( modules[ 0 ]!.tools.map( ( t ) => [ t.name, Boolean( t.write ) ] ) ).toEqual( [ [ 'pagespeed_run', false ] ] );
	} );

	it( 'sends every field as given, in the query string, with GET', async () => {
		const { net, call } = await setup();
		await call( { url: 'https://example.com/pricing?plan=pro', strategy: 'SOME_FUTURE_STRATEGY', category: [ 'SEO', 'SOME_FUTURE_CATEGORY' ], locale: 'fr-CA', utm_campaign: 'c', utm_source: 's', captchaToken: 't', fields: 'id' } );
		expect( runs( net ).map( ( c ) => [ c.method, c.url.split( '?' )[ 0 ], c.body ] ) ).toEqual( [ [ 'GET', RUN, undefined ] ] );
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

	it( 'asks Google for the whole answer when fields is left out or "*", and sends any other selector as given', async () => {
		const { net, call } = await setup();
		await call( { url: 'https://example.com/' } );
		expect( sent( net ) ).toEqual( [ [ 'url', 'https://example.com/' ] ] );
		await call( { url: 'https://example.com/', fields: '*' } );
		expect( sent( net ) ).toEqual( [ [ 'url', 'https://example.com/' ] ] );
		await call( { url: 'https://example.com/', fields: 'id,lighthouseResult/categories' } );
		expect( sent( net ) ).toEqual( [ [ 'url', 'https://example.com/' ], [ 'fields', 'id,lighthouseResult/categories' ] ] );
	} );

	it( 'keeps the compact part when fields is left out: field data, scores, each audit\'s verdict and savings', async () => {
		const { call } = await setup( [ [ 'runPagespeed', json( FULL ) ] ] );
		const answer = JSON.parse( text( await call( { url: 'https://example.com/' } ) ) ) as typeof FULL;
		expect( answer ).toEqual( {
			id: FULL.id,
			analysisUTCTimestamp: FULL.analysisUTCTimestamp,
			loadingExperience: FULL.loadingExperience,
			originLoadingExperience: FULL.originLoadingExperience,
			lighthouseResult: {
				requestedUrl: 'https://example.com/',
				finalUrl: 'https://example.com/',
				fetchTime: '2026-12-24T10:00:00.000Z',
				lighthouseVersion: '13.0.1',
				runWarnings: [],
				configSettings: { formFactor: 'mobile' },
				categories: { performance: { id: 'performance', title: 'Performance', score: 0.93 } },
				audits: {
					'unused-javascript': { id: 'unused-javascript', title: 'Reduce unused JavaScript', score: 0.5, scoreDisplayMode: 'metricSavings', displayValue: 'Est savings of 120 KiB', numericValue: 450, numericUnit: 'millisecond', metricSavings: { LCP: 450, FCP: 0 } },
					'final-screenshot': { id: 'final-screenshot', title: 'Final Screenshot', score: null, scoreDisplayMode: 'informative' },
				},
			},
		} );
		expect( Object.keys( answer.lighthouseResult.audits[ 'unused-javascript' ] ) ).toEqual( AUDIT );
	} );

	it( 'keeps the details of the audits named in details, and of no other', async () => {
		const { net, call } = await setup( [ [ 'runPagespeed', json( FULL ) ] ] );
		const answer = JSON.parse( text( await call( { url: 'https://example.com/', details: [ 'unused-javascript', 'no-such-audit' ] } ) ) ) as typeof FULL;
		expect( answer.lighthouseResult.audits[ 'unused-javascript' ] ).toEqual( { id: 'unused-javascript', title: 'Reduce unused JavaScript', score: 0.5, scoreDisplayMode: 'metricSavings', displayValue: 'Est savings of 120 KiB', numericValue: 450, numericUnit: 'millisecond', metricSavings: { LCP: 450, FCP: 0 }, details: FULL.lighthouseResult.audits[ 'unused-javascript' ].details } );
		expect( answer.lighthouseResult.audits[ 'final-screenshot' ] ).not.toHaveProperty( 'details' );
		expect( Object.keys( answer.lighthouseResult.audits ) ).toEqual( [ 'unused-javascript', 'final-screenshot' ] );
		// It is the tool's own argument: Google is not sent it.
		expect( sent( net ) ).toEqual( [ [ 'url', 'https://example.com/' ] ] );
	} );

	it.each( [
		[ { details: 'unused-javascript' }, /^Refused\. details: must be a list of audit ids/ ],
		[ { details: [ '' ] }, /^Refused\. details\[0\]: required, a non-empty string/ ],
		[ { details: [ 'unused-javascript' ], fields: '*' }, /^Refused\. details: only with the compact answer, so leave fields out/ ],
	] as [ Record<string, unknown>, RegExp ][] )( 'refuses %j, before anything is fetched', async ( args, message ) => {
		const { net, call } = await setup();
		expect( text( await call( { url: 'https://example.com/', ...args } ) ) ).toMatch( message );
		expect( net.calls ).toHaveLength( 0 );
	} );

	it( 'returns Google\'s answer as it came with "*" or a selector', async () => {
		const { call } = await setup( [ [ 'runPagespeed', json( FULL ) ] ] );
		expect( JSON.parse( text( await call( { url: 'https://example.com/', fields: '*' } ) ) ) ).toEqual( FULL );
		expect( JSON.parse( text( await call( { url: 'https://example.com/', fields: 'id' } ) ) ) ).toEqual( FULL );
	} );

	it( 'compact leaves an answer it does not recognise alone', () => {
		expect( compact( 'text' ) ).toBe( 'text' );
		expect( compact( { id: 'x' } ) ).toEqual( { id: 'x' } );
		expect( compact( { id: 'x', lighthouseResult: { runtimeError: { code: 'NO_FCP' } } } ) ).toEqual( { id: 'x', lighthouseResult: { runtimeError: { code: 'NO_FCP' } } } );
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

describe( 'pagespeed and the sign-in', () => {
	it( 'signs in as the service account with the scope openid, and sends no API key even when there is one', async () => {
		const { net, call } = await setup( [], KEY );
		expect( ( await call( { url: 'https://example.com/' } ) ).isError ).toBeUndefined();
		expect( net.to( 'oauth2' ) ).toHaveLength( 1 );
		const claims = JSON.parse( atob( new URLSearchParams( net.to( 'oauth2' )[ 0 ]!.body as string ).get( 'assertion' )!.split( '.' )[ 1 ]!.replace( /-/g, '+' ).replace( /_/g, '/' ) ) ) as { scope: string };
		expect( claims.scope ).toBe( 'openid' );
		expect( runs( net )[ 0 ]!.headers.get( 'authorization' ) ).toBe( 'Bearer google-token' );
		expect( runs( net )[ 0 ]!.headers.get( 'x-goog-api-key' ) ).toBeNull();
		expect( net.calls.map( ( c ) => c.url ).join( ' ' ) ).not.toContain( KEY );
	} );

	it.each( [ 400, 403, 429 ] )( 'keeps the token out of the answer and the log when Google answers %i', async ( status ) => {
		const { logs, call } = await setup( [ [ 'runPagespeed', json( { error: { code: status, message: 'Request had insufficient authentication scopes.', status: 'PERMISSION_DENIED' } }, status ) ] ] );
		const result = await call( { url: 'https://example.com/' } );
		expect( result.isError ).toBe( true );
		expect( `${ text( result ) }${ JSON.stringify( logs ) }` ).not.toContain( 'google-token' );
		expect( logs[ 0 ] ).toMatchObject( { tool: 'pagespeed_run', google: status } );
	} );

	it( 'says where to turn the API on when Google answers 403, and whose quota a 429 is', async () => {
		const refused = await setup( [ [ 'runPagespeed', json( { error: { code: 403, message: 'PageSpeed Insights API has not been used in project 123 before or it is disabled.', status: 'PERMISSION_DENIED' } }, 403 ) ] ] );
		expect( text( await refused.call( { url: 'https://example.com/' } ) ) ).toMatch( /The PageSpeed Insights API has to be on in the Cloud project of reader@example\.iam\.gserviceaccount\.com: run sitesignals setup again/ );
		const busy = await setup( [ [ 'runPagespeed', json( { error: { code: 429, message: 'Quota exceeded.', status: 'RESOURCE_EXHAUSTED' } }, 429 ) ] ] );
		expect( text( await busy.call( { url: 'https://example.com/' } ) ) ).toMatch( /That is the PageSpeed Insights quota of the service account's Cloud project/ );
	} );

	it( 'says in access that the data is public, with or without an API key', async () => {
		for ( const key of [ undefined, KEY ] ) {
			expect( await ( await setup( [], key ) ).modules[ 0 ]!.access() ).toEqual( { resource: null, canRead: [ 'any public URL' ], note: 'Public data: nothing to add.' } );
		}
	} );
} );
