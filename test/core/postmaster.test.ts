import { beforeEach, describe, expect, it } from 'vitest';
import { forgetTokens } from '../../src/core/google.js';
import { callTool, loadModules, type CallLog, type Module } from '../../src/core/index.js';
import { forgetDomains } from '../../src/core/postmaster/client.js';
import { lastThirtyDays, statsBody } from '../../src/core/postmaster/tools.js';
import { DOMAINS_ROUTE, POSTMASTER_DOMAINS, SERVICE_ACCOUNT, fakeFetch, googleToken, json, postmasterDomains, serviceAccountKey, type FakeFetch } from '../helpers.js';

const DOMAIN = 'domains/example.com';
const BASE = 'https://gmailpostmastertools.googleapis.com/v2';
const NOW = Date.parse( '2026-12-23T10:00:00Z' );
const THIRTY_DAYS = { dateRanges: { dateRanges: [ { start: { year: 2026, month: 11, day: 24 }, end: { year: 2026, month: 12, day: 23 } } ] } };

beforeEach( () => {
	forgetTokens();
	forgetDomains();
} );

type Result = Awaited<ReturnType<typeof callTool>>;

async function setup( routes: Parameters<typeof fakeFetch>[ 0 ] = [], modulesOn: string | undefined = 'postmaster' ): Promise<{ net: FakeFetch; logs: CallLog[]; modules: Module[]; call: ( name: string, args: Record<string, unknown> ) => Promise<Result> }> {
	// Every other request to the API answers {}; a test's own routes come first.
	const net = fakeFetch( [ [ 'oauth2.googleapis.com/token', googleToken() ], ...routes, [ DOMAINS_ROUTE, postmasterDomains() ], [ 'gmailpostmastertools.googleapis.com', json( {} ) ] ] );
	const modules = loadModules( { serviceAccountKey: await serviceAccountKey(), fetcher: net.fetch, modules: modulesOn } );
	const logs: CallLog[] = [];
	return { net, logs, modules, call: ( name, args ) => callTool( name, args, { modules, login: 'octocat', log: ( l ) => logs.push( l ), now: () => NOW } ) };
}

const text = ( result: Result ): string => ( result.content[ 0 ] as { text: string } ).text;
const data = ( result: Result ): Record<string, unknown> => JSON.parse( text( result ) ) as Record<string, unknown>;
// The requests that were not the sign-in or the domain list.
const asked = ( net: FakeFetch ): FakeFetch[ 'calls' ] => net.calls.filter( ( c ) => ! c.url.endsWith( '/token' ) && ! c.url.includes( '/v2/domains?' ) );

// Every field of the statistics request, with values Google may not know yet: they go as given.
const STATS = {
	metricDefinitions: [ { name: 'dkim', baseMetric: { standardMetric: 'AUTH_SUCCESS_RATE' }, filter: 'auth_type = "dkim"' }, { name: 'later', baseMetric: { standardMetric: 'SOME_FUTURE_METRIC', someFutureField: true } } ],
	timeQuery: { dateList: { dates: [ { year: 2026, month: 11, day: 1 }, { year: 2026, month: 11, day: 8 } ] } },
	aggregationGranularity: 'SOME_FUTURE_GRANULARITY', pageSize: 200, pageToken: 'next page',
};

describe( 'the postmaster tools', () => {
	it( 'are the list and one tool per API method, all read-only, none off', async () => {
		const { modules } = await setup();
		const module = modules.find( ( m ) => m.name === 'postmaster' )!;
		expect( module.tools.map( ( t ) => t.name ) ).toEqual( [ 'postmaster_domains', 'postmaster_query_stats', 'postmaster_compliance_status' ] );
		expect( module.tools.some( ( t ) => t.write || t.destructive ) ).toBe( false );
		expect( module.off ).toEqual( {} );
		expect( module.consent ).toContain( 'Gmail Postmaster Tools' );
	} );

	it( 'postmaster_query_stats sends every field unchanged, the domain in the URL only', async () => {
		const { net, call } = await setup();
		const result = await call( 'postmaster_query_stats', { domain: DOMAIN, ...structuredClone( STATS ) } );
		expect( result.isError ).toBeUndefined();
		const [ request ] = asked( net );
		expect( request ).toMatchObject( { method: 'POST', url: `${ BASE }/${ DOMAIN }/domainStats:query` } );
		expect( request!.body ).toEqual( STATS );
		expect( statsBody( { domain: DOMAIN, fields: 'domainStats(metric,value)', ...structuredClone( STATS ) }, NOW ) ).toEqual( STATS );
	} );

	it( 'fills timeQuery with the last 30 days only when it is left out, and nothing else', async () => {
		expect( lastThirtyDays( NOW ) ).toEqual( THIRTY_DAYS );
		expect( statsBody( {}, NOW ) ).toEqual( { timeQuery: THIRTY_DAYS } );
		expect( statsBody( { metricDefinitions: STATS.metricDefinitions }, NOW ) ).toEqual( { metricDefinitions: STATS.metricDefinitions, timeQuery: THIRTY_DAYS } );
		expect( statsBody( { timeQuery: STATS.timeQuery }, NOW ) ).toEqual( { timeQuery: STATS.timeQuery } );
		// Across a year's end.
		expect( lastThirtyDays( Date.parse( '2027-01-05T00:30:00Z' ) ) ).toEqual( { dateRanges: { dateRanges: [ { start: { year: 2026, month: 12, day: 7 }, end: { year: 2027, month: 1, day: 5 } } ] } } );
	} );

	it( 'postmaster_compliance_status is a GET on the domain, with no body', async () => {
		const { net, call } = await setup( [ [ '/complianceStatus', json( { name: `${ DOMAIN }/complianceStatus`, complianceData: { domainId: 'example.com', rowData: [ { requirement: 'SOME_FUTURE_REQUIREMENT', status: { status: 'NEEDS_WORK' } } ] } } ) ] ] );
		const result = await call( 'postmaster_compliance_status', { domain: DOMAIN } );
		// Google's answer as it came.
		expect( data( result ) ).toEqual( { name: `${ DOMAIN }/complianceStatus`, complianceData: { domainId: 'example.com', rowData: [ { requirement: 'SOME_FUTURE_REQUIREMENT', status: { status: 'NEEDS_WORK' } } ] } } );
		expect( asked( net ) ).toHaveLength( 1 );
		expect( asked( net )[ 0 ] ).toMatchObject( { method: 'GET', url: `${ BASE }/${ DOMAIN }/complianceStatus`, body: undefined } );
	} );

	it( 'signs in with the two narrow scopes in one token', async () => {
		const { net, call } = await setup();
		await call( 'postmaster_domains', {} );
		const claims = JSON.parse( atob( String( new URLSearchParams( net.to( '/token' )[ 0 ]!.body as string ).get( 'assertion' ) ).split( '.' )[ 1 ]!.replaceAll( '-', '+' ).replaceAll( '_', '/' ) ) ) as { scope: string };
		expect( claims.scope ).toBe( 'https://www.googleapis.com/auth/postmaster.domain https://www.googleapis.com/auth/postmaster.traffic.readonly' );
	} );
} );

describe( 'postmaster field shapes', () => {
	it.each( [
		[ 'postmaster_query_stats', { metricDefinitions: { name: 'spam' } }, /^Refused\. metricDefinitions: must be an array/ ],
		[ 'postmaster_query_stats', { timeQuery: [ 1 ] }, /^Refused\. timeQuery: must be an object/ ],
		[ 'postmaster_query_stats', { aggregationGranularity: 7 }, /^Refused\. aggregationGranularity: required, a non-empty string/ ],
		[ 'postmaster_query_stats', { pageSize: '200' }, /^Refused\. pageSize: must be a whole number/ ],
		[ 'postmaster_query_stats', { pageToken: '' }, /^Refused\. pageToken: required, a non-empty string/ ],
		[ 'postmaster_query_stats', { parent: DOMAIN }, /^Refused\. parent: not a field of postmaster_query_stats\. Fields: domain, metricDefinitions, timeQuery, aggregationGranularity, pageSize, pageToken, fields\./ ],
		[ 'postmaster_query_stats', { fields: '' }, /^Refused\. fields: must be a non-empty string/ ],
		[ 'postmaster_compliance_status', { metricDefinitions: [] }, /^Refused\. metricDefinitions: not a field of postmaster_compliance_status/ ],
		[ 'postmaster_domains', { pageSize: 10 }, /^Refused\. pageSize: not a field of postmaster_domains/ ],
	] as [ string, Record<string, unknown>, RegExp ][] )( '%s refuses %j by Google\'s field name, before anything is fetched', async ( name, args, message ) => {
		const { net, call } = await setup();
		const result = await call( name, { ...( name === 'postmaster_domains' ? {} : { domain: DOMAIN } ), ...args } );
		expect( result.isError ).toBe( true );
		expect( text( result ) ).toMatch( message );
		expect( net.calls ).toHaveLength( 0 );
	} );
} );

describe( 'the postmaster gate', () => {
	it.each( [ undefined, '', 'example.com', 'domains/', 'domains/example.com/domainStats', 'domains/a b', 7 ] )( 'refuses %j as a domain, before anything is fetched', async ( domain ) => {
		const { net, call } = await setup();
		expect( text( await call( 'postmaster_compliance_status', { domain } ) ) ).toMatch( /^Refused\. domain: required, as domains\/ and the sending domain/ );
		expect( net.calls ).toHaveLength( 0 );
	} );

	it( 'refuses a domain it cannot read, fetching nothing but the list', async () => {
		const { net, call } = await setup();
		const refused = text( await call( 'postmaster_query_stats', { domain: 'domains/other.com', metricDefinitions: [] } ) );
		expect( refused ).toMatch( /^Refused\. domain: "domains\/other\.com" is not a sending domain this service account can read, so nothing was asked about it\. It can read: domains\/example\.com, domains\/mail\.example\.org\./ );
		expect( refused ).toContain( `sitesignals setup --postmaster-domain example.com, with the domain the mail is sent from: ${ SERVICE_ACCOUNT } then adds the domain` );
		expect( asked( net ) ).toEqual( [] );
	} );

	it( 'refuses a domain that is listed but not verified', async () => {
		const { net, call } = await setup();
		expect( text( await call( 'postmaster_compliance_status', { domain: 'domains/unverified.example' } ) ) ).toMatch( /is not a sending domain this service account can read/ );
		expect( asked( net ) ).toEqual( [] );
	} );

	it( 'takes the domain in any case, and asks Google with the name as listed', async () => {
		const { net, call } = await setup();
		expect( ( await call( 'postmaster_compliance_status', { domain: 'domains/Example.COM' } ) ).isError ).toBeUndefined();
		expect( asked( net )[ 0 ]!.url ).toBe( `${ BASE }/${ DOMAIN }/complianceStatus` );
	} );

	it( 'reads the list page by page, and keeps it for five minutes', async () => {
		const pages = [ json( { domains: [ POSTMASTER_DOMAINS[ 1 ] ], nextPageToken: 'two' } ), json( { domains: [ POSTMASTER_DOMAINS[ 0 ] ] } ) ];
		const { net, call } = await setup( [ [ DOMAINS_ROUTE, ( c ) => pages[ c.url.includes( 'pageToken=two' ) ? 1 : 0 ]!.clone() ] ] );
		expect( ( await call( 'postmaster_compliance_status', { domain: DOMAIN } ) ).isError ).toBeUndefined();
		expect( ( await call( 'postmaster_compliance_status', { domain: DOMAIN } ) ).isError ).toBeUndefined();
		expect( net.to( '/v2/domains?' ).map( ( c ) => c.url ) ).toEqual( [ `${ BASE }/domains?pageSize=200`, `${ BASE }/domains?pageSize=200&pageToken=two` ] );
	} );

	it( 'reads the list again when a domain is not in the one it kept', async () => {
		let lists = 0;
		const { net, call } = await setup( [ [ DOMAINS_ROUTE, () => json( { domains: lists++ ? POSTMASTER_DOMAINS : [] } ) ] ] );
		expect( text( await call( 'postmaster_compliance_status', { domain: DOMAIN } ) ) ).toMatch( /It cannot read any domain yet\./ );
		// Added since: the kept list does not have it, so it is read once more.
		expect( ( await call( 'postmaster_compliance_status', { domain: DOMAIN } ) ).isError ).toBeUndefined();
		expect( net.to( '/v2/domains?' ) ).toHaveLength( 2 );
	} );
} );

describe( 'postmaster_domains', () => {
	it( 'joins every page as { domains }, asked of Google afresh, the unverified ones included', async () => {
		const { net, call } = await setup();
		expect( data( await call( 'postmaster_domains', {} ) ) ).toEqual( { domains: POSTMASTER_DOMAINS } );
		await call( 'postmaster_domains', {} );
		expect( net.to( '/v2/domains?' ) ).toHaveLength( 2 );
	} );
} );

describe( 'postmaster fields', () => {
	it( 'is taken by the two method tools, and reaches Google in the URL only', async () => {
		const { net, call } = await setup();
		await call( 'postmaster_query_stats', { domain: DOMAIN, metricDefinitions: [], fields: 'domainStats(metric,value)' } );
		await call( 'postmaster_compliance_status', { domain: DOMAIN, fields: 'complianceData/rowData' } );
		const [ stats, status ] = asked( net );
		expect( new URL( stats!.url ).searchParams.get( 'fields' ) ).toBe( 'domainStats(metric,value)' );
		expect( stats!.body ).not.toHaveProperty( 'fields' );
		expect( new URL( status!.url ).searchParams.get( 'fields' ) ).toBe( 'complianceData/rowData' );
	} );
} );

describe( 'postmaster errors', () => {
	const refuses = ( code: number, status: string, message: string ): [ string, Response ] => [ '/domains/example.com/', json( { error: { code, message, status } }, code ) ];

	it( 'adds the setup command to Google\'s 403', async () => {
		const { logs, call } = await setup( [ refuses( 403, 'PERMISSION_DENIED', 'The caller does not have permission' ) ] );
		const result = await call( 'postmaster_compliance_status', { domain: DOMAIN } );
		expect( result.isError ).toBe( true );
		expect( text( result ) ).toMatch( /^domains\.getComplianceStatus: Google answered 403 PERMISSION_DENIED: The caller does not have permission The service account may not have this domain in its list, or the API may be off\. Run sitesignals setup --postmaster-domain example\.com/ );
		expect( logs[ 0 ] ).toMatchObject( { tool: 'postmaster_compliance_status', ok: false, google: 403 } );
	} );

	it( 'says what Google\'s 404 for a verified domain was seen to mean', async () => {
		const { call } = await setup( [ refuses( 404, 'NOT_FOUND', 'Requested entity was not found.' ) ] );
		expect( text( await call( 'postmaster_compliance_status', { domain: DOMAIN } ) ) ).toMatch( /Google answered 404 NOT_FOUND: Requested entity was not found\. Google has nothing under that name\..*there may simply be no status yet\./ );
	} );

	it( 'returns Google\'s 400 for a metric it refuses, as Google said it', async () => {
		const { call } = await setup( [ refuses( 400, 'INVALID_ARGUMENT', 'Filter is required for AUTH_SUCCESS_RATE.' ) ] );
		expect( text( await call( 'postmaster_query_stats', { domain: DOMAIN, metricDefinitions: [ { name: 'auth', baseMetric: { standardMetric: 'AUTH_SUCCESS_RATE' } } ] } ) ) ).toBe( 'domains.domainStats.query: Google answered 400 INVALID_ARGUMENT: Filter is required for AUTH_SUCCESS_RATE.' );
	} );
} );

describe( 'postmaster access', () => {
	const own = async ( routes: Parameters<typeof fakeFetch>[ 0 ] = [] ): Promise<Record<string, unknown>> => {
		const { call } = await setup( routes );
		return ( data( await call( 'access', {} ) ).modules as Record<string, unknown>[] )[ 0 ]!;
	};

	it( 'lists the verified domains it can read', async () => {
		expect( await own() ).toEqual( { module: 'postmaster', on: true, resource: 'domain', listTool: 'postmaster_domains', canRead: [ 'domains/example.com', 'domains/mail.example.org' ] } );
	} );

	it( 'says what to run when it can read none', async () => {
		const access = await own( [ [ DOMAINS_ROUTE, json( {} ) ] ] );
		expect( access ).toMatchObject( { module: 'postmaster', on: true, canRead: [] } );
		expect( access.howToAdd ).toMatch( /^Run sitesignals setup --postmaster-domain example\.com/ );
		expect( access.howToAdd ).toContain( 'Being added as a user in Postmaster Tools was not enough when tried' );
	} );

	it( 'says the same, with Google\'s words, when the API is off', async () => {
		const access = await own( [ [ DOMAINS_ROUTE, json( { error: { code: 403, message: 'Gmail Postmaster Tools API has not been used in project 123 before or it is disabled.', status: 'PERMISSION_DENIED' } }, 403 ) ] ] );
		expect( access ).toMatchObject( { canRead: [], note: 'domains.list: Google answered 403 PERMISSION_DENIED: Gmail Postmaster Tools API has not been used in project 123 before or it is disabled.' } );
		expect( access.howToAdd ).toContain( 'sitesignals setup' );
	} );

	it( 'is on by default, and starts with no sending domain: postmaster_domains answers with an empty list', async () => {
		const { modules, call } = await setup( [ [ DOMAINS_ROUTE, json( {} ) ] ], undefined );
		expect( modules.map( ( m ) => m.name ) ).toContain( 'postmaster' );
		expect( data( await call( 'postmaster_domains', {} ) ) ).toEqual( { domains: [] } );
	} );
} );
