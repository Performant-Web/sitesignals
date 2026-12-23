import { beforeEach, describe, expect, it } from 'vitest';
import { forgetProperties } from '../../src/core/ga4/client.js';
import { forgetTokens } from '../../src/core/google.js';
import { callTool, loadModules, type CallLog, type Module } from '../../src/core/index.js';
import { forgetSites } from '../../src/core/search-console/client.js';
import { ACCOUNT_SUMMARIES, GA4_PROPERTIES, SERVICE_ACCOUNT, SUMMARIES_ROUTE, accountSummaries, fakeFetch, googleToken, json, serviceAccountKey, type FakeFetch } from '../helpers.js';

const PROPERTY = 'properties/123456';
const DATA = 'https://analyticsdata.googleapis.com';
const ADMIN = 'https://analyticsadmin.googleapis.com/v1beta';
const DEFAULT_RANGE = [ { startDate: '28daysAgo', endDate: 'yesterday' } ];

beforeEach( () => {
	forgetTokens();
	forgetSites();
	forgetProperties();
} );

type Result = Awaited<ReturnType<typeof callTool>>;

async function setup( routes: Parameters<typeof fakeFetch>[ 0 ] = [] ): Promise<{ net: FakeFetch; logs: CallLog[]; modules: Module[]; call: ( name: string, args: Record<string, unknown> ) => Promise<Result> }> {
	// Every other request to the two APIs answers {}; a test's own routes come first.
	const net = fakeFetch( [ [ 'oauth2.googleapis.com/token', googleToken() ], ...routes, [ SUMMARIES_ROUTE, accountSummaries() ], [ 'analyticsdata.googleapis.com', json( {} ) ], [ 'analyticsadmin.googleapis.com', json( {} ) ] ] );
	const modules = loadModules( { serviceAccountKey: await serviceAccountKey(), fetcher: net.fetch, modules: 'ga4' } );
	const logs: CallLog[] = [];
	return { net, logs, modules, call: ( name, args ) => callTool( name, args, { modules, login: 'octocat', log: ( l ) => logs.push( l ), now: () => Date.parse( '2026-12-23T10:00:00Z' ) } ) };
}

const text = ( result: Result ): string => ( result.content[ 0 ] as { text: string } ).text;
const data = ( result: Result ): Record<string, unknown> => JSON.parse( text( result ) ) as Record<string, unknown>;
// The requests that were not the sign-in or the property list.
const asked = ( net: FakeFetch ): FakeFetch[ 'calls' ] => net.calls.filter( ( c ) => ! c.url.endsWith( '/token' ) && ! c.url.includes( '/accountSummaries?' ) );

// Every field of each report tool, with values Google may not know yet: they go as given.
const FILTER = { filter: { fieldName: 'someFutureDimension', stringFilter: { value: 'x', matchType: 'SOME_FUTURE_MATCH' } } };
const REPORT = {
	dimensions: [ { name: 'someFutureDimension' }, { name: 'customEvent:plan' } ], metrics: [ { name: 'sessions' }, { name: 'someFutureMetric' } ],
	dateRanges: [ { startDate: '2026-11-01', endDate: 'yesterday', name: 'november' } ], dimensionFilter: FILTER,
	metricFilter: { filter: { fieldName: 'sessions', numericFilter: { operation: 'GREATER_THAN', value: { int64Value: '10' } } } },
	offset: '20', limit: 50, metricAggregations: [ 'TOTAL', 'SOME_FUTURE_AGGREGATION' ], orderBys: [ { metric: { metricName: 'sessions' }, desc: true } ],
	currencyCode: 'CAD', keepEmptyRows: true, returnPropertyQuota: true, comparisons: [ { name: 'mobile', dimensionFilter: FILTER } ],
};
const { offset: _offset, limit: _limit, metricAggregations: _aggregations, orderBys: _orders, ...pivotBase } = REPORT;
const PIVOT = { ...pivotBase, pivots: [ { fieldNames: [ 'someFutureDimension' ], limit: 5 } ] };
const REALTIME = { dimensions: [ { name: 'unifiedScreenName' } ], metrics: [ { name: 'activeUsers' } ], dimensionFilter: FILTER, metricFilter: REPORT.metricFilter, limit: '10', metricAggregations: [ 'TOTAL' ], orderBys: REPORT.orderBys, returnPropertyQuota: false, minuteRanges: [ { startMinutesAgo: 29, endMinutesAgo: 0 } ] };
const FUNNEL = {
	dateRanges: [ { startDate: '7daysAgo', endDate: 'today' } ], funnel: { isOpenFunnel: false, steps: [ { name: 'pricing', filterExpression: { funnelEventFilter: { eventName: 'view_pricing' } } } ] },
	funnelBreakdown: { breakdownDimension: { name: 'deviceCategory' }, limit: 5 }, funnelNextAction: { nextActionDimension: { name: 'eventName' } },
	funnelVisualizationType: 'TRENDED_FUNNEL', segments: [ { name: 'new', userSegment: {} } ], limit: 100, dimensionFilter: FILTER, returnPropertyQuota: true,
};
const COMPATIBILITY = { dimensions: REPORT.dimensions, metrics: REPORT.metrics, dimensionFilter: FILTER, metricFilter: REPORT.metricFilter, compatibilityFilter: 'COMPATIBLE' };

// Tool, its arguments past property, and what Google must receive: the method, the URL and the body.
const SENDS: [ string, Record<string, unknown>, string, string, unknown ][] = [
	[ 'ga4_run_report', REPORT, 'POST', `${ DATA }/v1beta/${ PROPERTY }:runReport`, REPORT ],
	[ 'ga4_batch_run_reports', { requests: [ REPORT, { property: PROPERTY, metrics: [ { name: 'users' } ] } ] }, 'POST', `${ DATA }/v1beta/${ PROPERTY }:batchRunReports`, { requests: [ REPORT, { property: PROPERTY, metrics: [ { name: 'users' } ], dateRanges: DEFAULT_RANGE } ] } ],
	[ 'ga4_run_pivot_report', PIVOT, 'POST', `${ DATA }/v1beta/${ PROPERTY }:runPivotReport`, PIVOT ],
	[ 'ga4_batch_run_pivot_reports', { requests: [ PIVOT ] }, 'POST', `${ DATA }/v1beta/${ PROPERTY }:batchRunPivotReports`, { requests: [ PIVOT ] } ],
	[ 'ga4_run_realtime_report', REALTIME, 'POST', `${ DATA }/v1beta/${ PROPERTY }:runRealtimeReport`, REALTIME ],
	[ 'ga4_run_funnel_report', FUNNEL, 'POST', `${ DATA }/v1alpha/${ PROPERTY }:runFunnelReport`, FUNNEL ],
	[ 'ga4_check_compatibility', COMPATIBILITY, 'POST', `${ DATA }/v1beta/${ PROPERTY }:checkCompatibility`, COMPATIBILITY ],
	[ 'ga4_metadata', {}, 'GET', `${ DATA }/v1beta/${ PROPERTY }/metadata`, undefined ],
	[ 'ga4_quotas', {}, 'GET', `${ DATA }/v1alpha/${ PROPERTY }/propertyQuotasSnapshot`, undefined ],
	[ 'ga4_property', {}, 'GET', `${ ADMIN }/${ PROPERTY }`, undefined ],
	[ 'ga4_data_retention', {}, 'GET', `${ ADMIN }/${ PROPERTY }/dataRetentionSettings`, undefined ],
	[ 'ga4_data_streams', { pageSize: 200, pageToken: 'next page' }, 'GET', `${ ADMIN }/${ PROPERTY }/dataStreams?pageSize=200&pageToken=next+page`, undefined ],
	[ 'ga4_key_events', { pageSize: 10 }, 'GET', `${ ADMIN }/${ PROPERTY }/keyEvents?pageSize=10`, undefined ],
	[ 'ga4_custom_dimensions', {}, 'GET', `${ ADMIN }/${ PROPERTY }/customDimensions`, undefined ],
	[ 'ga4_custom_metrics', { pageToken: 'abc' }, 'GET', `${ ADMIN }/${ PROPERTY }/customMetrics?pageToken=abc`, undefined ],
	[ 'ga4_google_ads_links', {}, 'GET', `${ ADMIN }/${ PROPERTY }/googleAdsLinks`, undefined ],
];

describe( 'the ga4 tools', () => {
	it( 'are ga4_properties and one tool per API method, all read-only, none off', async () => {
		const { modules } = await setup();
		const ga4 = modules.find( ( m ) => m.name === 'ga4' )!;
		expect( ga4.tools.map( ( t ) => t.name ) ).toEqual( [ 'ga4_properties', ...SENDS.map( ( [ name ] ) => name ) ] );
		expect( ga4.tools ).toHaveLength( 17 );
		expect( ga4.tools.every( ( t ) => ! t.write && ! t.destructive ) ).toBe( true );
		expect( ga4.off ).toEqual( {} );
		for ( const tool of ga4.tools ) {
			expect( tool.inputSchema.additionalProperties, tool.name ).toBe( false );
		}
	} );

	it.each( SENDS )( '%s sends its method and URL, and every field unchanged', async ( name, args, method, url, sent ) => {
		const { net, call } = await setup();
		const result = await call( name, { property: PROPERTY, ...structuredClone( args ) } );
		expect( result.isError, text( result ) ).toBeUndefined();
		const calls = asked( net );
		expect( calls.map( ( c ) => [ c.method, c.url ] ) ).toEqual( [ [ method, url ] ] );
		expect( calls[ 0 ]!.body ).toEqual( sent );
		expect( calls[ 0 ]!.headers.get( 'authorization' ) ).toBe( 'Bearer google-token' );
	} );

	it.each( SENDS.map( ( [ name ] ) => name ) )( '%s refuses a field it does not have, by its name, before anything is fetched', async ( name ) => {
		const { net, call } = await setup();
		expect( text( await call( name, { property: PROPERTY, dimension: [ 'country' ] } ) ) ).toMatch( new RegExp( `^Refused\\. dimension: not a field of ${ name }\\. Fields: property` ) );
		expect( net.calls ).toHaveLength( 0 );
	} );

	it( 'returns Google\'s answer as it came', async () => {
		const answer = { dimensionHeaders: [ { name: 'country' } ], metricHeaders: [ { name: 'sessions', type: 'TYPE_INTEGER' } ], rows: [ { dimensionValues: [ { value: 'Canada' } ], metricValues: [ { value: '42' } ] } ], rowCount: 1, metadata: { currencyCode: 'CAD', timeZone: 'America/Toronto' }, kind: 'analyticsData#runReport' };
		const { call } = await setup( [ [ ':runReport', json( answer ) ] ] );
		expect( data( await call( 'ga4_run_report', { property: PROPERTY, dimensions: [ { name: 'country' } ], metrics: [ { name: 'sessions' } ] } ) ) ).toEqual( answer );
	} );
} );

describe( 'ga4 dateRanges', () => {
	it.each( [ 'ga4_run_report', 'ga4_run_pivot_report', 'ga4_run_funnel_report' ] )( '%s fills it only when it and cohortSpec are both left out', async ( name ) => {
		const { net, call } = await setup();
		await call( name, { property: PROPERTY } );
		await call( name, { property: PROPERTY, dateRanges: [ { startDate: 'today', endDate: 'today' } ] } );
		const cohort = name === 'ga4_run_funnel_report' ? {} : { cohortSpec: { cohorts: [ { dimension: 'firstSessionDate', dateRange: { startDate: '2026-11-01', endDate: '2026-11-07' } } ] } };
		await call( name, { property: PROPERTY, ...cohort } );
		expect( asked( net ).map( ( c ) => c.body ) ).toEqual( [
			{ dateRanges: DEFAULT_RANGE },
			{ dateRanges: [ { startDate: 'today', endDate: 'today' } ] },
			// The funnel has no cohortSpec, so its third call is the first again.
			name === 'ga4_run_funnel_report' ? { dateRanges: DEFAULT_RANGE } : cohort,
		] );
	} );

	it( 'fills it in each request of a batch that leaves it out, and in no other tool', async () => {
		const { net, call } = await setup();
		await call( 'ga4_batch_run_pivot_reports', { property: PROPERTY, requests: [ {}, { dateRanges: [ { startDate: 'today', endDate: 'today' } ] }, { cohortSpec: {} } ] } );
		await call( 'ga4_run_realtime_report', { property: PROPERTY } );
		await call( 'ga4_check_compatibility', { property: PROPERTY } );
		expect( asked( net ).map( ( c ) => c.body ) ).toEqual( [
			{ requests: [ { dateRanges: DEFAULT_RANGE }, { dateRanges: [ { startDate: 'today', endDate: 'today' } ] }, { cohortSpec: {} } ] },
			{},
			{},
		] );
	} );
} );

describe( 'ga4 field shapes', () => {
	it.each( [
		[ 'ga4_run_report', { dimensions: 'country' }, /^Refused\. dimensions: must be an array; got "country"/ ],
		[ 'ga4_run_report', { dimensionFilter: [ FILTER ] }, /^Refused\. dimensionFilter: must be an object/ ],
		[ 'ga4_run_report', { keepEmptyRows: 'true' }, /^Refused\. keepEmptyRows: must be true or false/ ],
		[ 'ga4_run_report', { limit: -1 }, /^Refused\. limit: must be a whole number, or a string of digits/ ],
		[ 'ga4_run_report', { offset: '1e3' }, /^Refused\. offset: must be a whole number, or a string of digits/ ],
		[ 'ga4_run_report', { limit: 2.5 }, /^Refused\. limit:/ ],
		[ 'ga4_run_report', { currencyCode: '' }, /^Refused\. currencyCode: required, a non-empty string/ ],
		[ 'ga4_run_pivot_report', { limit: 10 }, /^Refused\. limit: not a field of ga4_run_pivot_report/ ],
		[ 'ga4_run_realtime_report', { dateRanges: [] }, /^Refused\. dateRanges: not a field of ga4_run_realtime_report/ ],
		[ 'ga4_run_funnel_report', { funnel: [] }, /^Refused\. funnel: must be an object/ ],
		[ 'ga4_check_compatibility', { compatibilityFilter: 1 }, /^Refused\. compatibilityFilter: required, a non-empty string/ ],
		[ 'ga4_data_streams', { pageSize: '50' }, /^Refused\. pageSize: must be a whole number/ ],
		[ 'ga4_metadata', { fields: '' }, /^Refused\. fields: must be a non-empty string/ ],
		[ 'ga4_batch_run_reports', {}, /^Refused\. requests: required, a non-empty array/ ],
		[ 'ga4_batch_run_reports', { requests: [] }, /^Refused\. requests: required, a non-empty array/ ],
		[ 'ga4_batch_run_reports', { requests: [ 'x' ] }, /^Refused\. requests\[0\]: must be an object with the fields of ga4_run_report/ ],
		[ 'ga4_batch_run_reports', { requests: [ {}, { dimension: [] } ] }, /^Refused\. requests\[1\]\.dimension: not a field of ga4_run_report\. Fields: property/ ],
		[ 'ga4_batch_run_reports', { requests: [ { limit: 'ten' } ] }, /^Refused\. requests\[0\]\.limit: must be a whole number/ ],
		[ 'ga4_batch_run_reports', { requests: [ { fields: 'rows' } ] }, /^Refused\. requests\[0\]\.fields: not a field of a request in a batch/ ],
		[ 'ga4_batch_run_pivot_reports', { requests: [ { pivots: {} } ] }, /^Refused\. requests\[0\]\.pivots: must be an array/ ],
		[ 'ga4_batch_run_reports', { metrics: [] }, /^Refused\. metrics: not a field of ga4_batch_run_reports\. Fields: property, requests, fields/ ],
	] )( '%s refuses %j by Google\'s name for the field, before anything is fetched', async ( name, args, message ) => {
		const { net, call } = await setup();
		expect( text( await call( name, { property: PROPERTY, ...args } ) ) ).toMatch( message );
		expect( net.calls ).toHaveLength( 0 );
	} );
} );

describe( 'the ga4 gate', () => {
	it.each( [ '123', 'properties/abc', 'accounts/1', 'properties/123456/', ' properties/123456', 123456 ] )( 'refuses property %j in the wrong form, before anything is fetched', async ( property ) => {
		const { net, call } = await setup();
		expect( text( await call( 'ga4_metadata', { property } ) ) ).toMatch( /^Refused\. property: required, as properties\/ and the property's number/ );
		expect( net.calls ).toHaveLength( 0 );
	} );

	it( 'refuses a property it cannot read, fetching nothing but the list', async () => {
		const { net, call } = await setup();
		expect( text( await call( 'ga4_run_report', { property: 'properties/999' } ) ) ).toBe( `Refused. property: "properties/999" is not a GA4 property this service account can read, so nothing was asked about it. It can read: ${ GA4_PROPERTIES.join( ', ' ) }. Add ${ SERVICE_ACCOUNT } in Google Analytics: Admin, Property access management, Add users, with the role Viewer. The Google Analytics Data API and the Google Analytics Admin API must also be enabled in the service account's Cloud project (sitesignals setup --modules search-console,ga4 turns them on).` );
		expect( asked( net ) ).toEqual( [] );
	} );

	it( 'refuses a batch entry for another property, before anything is fetched', async () => {
		const { net, call } = await setup();
		for ( const name of [ 'ga4_batch_run_reports', 'ga4_batch_run_pivot_reports' ] ) {
			expect( text( await call( name, { property: PROPERTY, requests: [ {}, { property: 'properties/654321' } ] } ) ), name ).toMatch( /^Refused\. requests\[1\]\.property: "properties\/654321" is not the batch's property "properties\/123456"\. A batch reads one property/ );
		}
		expect( net.calls ).toHaveLength( 0 );
	} );

	it( 'reads the list page by page, and keeps it for five minutes', async () => {
		const pages = [ json( { accountSummaries: [ ACCOUNT_SUMMARIES[ 0 ] ], nextPageToken: 'two' } ), json( { accountSummaries: [ { account: 'accounts/2', propertySummaries: [ { property: 'properties/777' } ] } ] } ) ];
		const { net, call } = await setup( [ [ SUMMARIES_ROUTE, () => pages.shift()! ] ] );
		expect( ( await call( 'ga4_property', { property: 'properties/777' } ) ).isError ).toBeUndefined();
		expect( ( await call( 'ga4_property', { property: PROPERTY } ) ).isError ).toBeUndefined();
		expect( net.to( '/accountSummaries?' ).map( ( c ) => new URL( c.url ).search ) ).toEqual( [ '?pageSize=200', '?pageSize=200&pageToken=two' ] );
	} );

	it( 'reads the list again when a property is not in the one it kept', async () => {
		const answers = [ json( { accountSummaries: [] } ), accountSummaries() ];
		const { net, call } = await setup( [ [ SUMMARIES_ROUTE, () => answers.shift()! ] ] );
		await call( 'ga4_properties', {} );
		expect( ( await call( 'ga4_property', { property: PROPERTY } ) ).isError ).toBeUndefined();
		expect( net.to( '/accountSummaries?' ) ).toHaveLength( 2 );
	} );
} );

describe( 'ga4_properties', () => {
	it( 'joins every page as { accountSummaries }, asked of Google afresh', async () => {
		const second = { account: 'accounts/2', propertySummaries: [ { property: 'properties/777' } ] };
		const pages = () => [ json( { accountSummaries: ACCOUNT_SUMMARIES, nextPageToken: 'two' } ), json( { accountSummaries: [ second ] } ) ];
		let queue = pages();
		const { net, call } = await setup( [ [ SUMMARIES_ROUTE, () => queue.shift()! ] ] );
		expect( data( await call( 'ga4_properties', {} ) ) ).toEqual( { accountSummaries: [ ...ACCOUNT_SUMMARIES, second ] } );
		queue = pages();
		await call( 'ga4_properties', {} );
		expect( net.to( '/accountSummaries?' ) ).toHaveLength( 4 );
	} );

	it( 'takes no arguments, fields included', async () => {
		const { call } = await setup();
		expect( text( await call( 'ga4_properties', { fields: 'accountSummaries' } ) ) ).toMatch( /^Refused\. fields: not a field of ga4_properties/ );
	} );
} );

describe( 'ga4 fields', () => {
	it( 'is taken by every tool but ga4_properties, and reaches Google in the URL only', async () => {
		const { net, modules, call } = await setup();
		const tools = modules.find( ( m ) => m.name === 'ga4' )!.tools;
		expect( tools.filter( ( t ) => 'fields' in ( t.inputSchema.properties as Record<string, unknown> ) ).map( ( t ) => t.name ) ).toEqual( SENDS.map( ( [ name ] ) => name ) );
		for ( const [ name, args ] of SENDS ) {
			await call( name, { property: PROPERTY, ...structuredClone( args ), fields: 'rows(dimensionValues)' } );
		}
		const calls = asked( net );
		expect( calls ).toHaveLength( SENDS.length );
		expect( calls.map( ( c ) => new URL( c.url ).searchParams.get( 'fields' ) ) ).toEqual( SENDS.map( () => 'rows(dimensionValues)' ) );
		expect( JSON.stringify( calls.map( ( c ) => c.body ) ) ).not.toContain( 'rows(dimensionValues)' );
	} );
} );

describe( 'ga4 errors', () => {
	it( 'adds who to add where to Google\'s 403', async () => {
		const { logs, call } = await setup( [ [ ':runReport', json( { error: { code: 403, message: 'User does not have sufficient permissions for this property.', status: 'PERMISSION_DENIED' } }, 403 ) ] ] );
		const result = await call( 'ga4_run_report', { property: PROPERTY } );
		expect( result.isError ).toBe( true );
		expect( text( result ) ).toBe( `properties.runReport: Google answered 403 PERMISSION_DENIED: User does not have sufficient permissions for this property. The service account may not have access to this property, or an API may be off. Add ${ SERVICE_ACCOUNT } in Google Analytics: Admin, Property access management, Add users, with the role Viewer. The Google Analytics Data API and the Google Analytics Admin API must also be enabled in the service account's Cloud project (sitesignals setup --modules search-console,ga4 turns them on).` );
		expect( logs[ 0 ] ).toMatchObject( { tool: 'ga4_run_report', ok: false, google: 403 } );
	} );

	it( 'names the quota on Google\'s 429', async () => {
		const { call } = await setup( [ [ ':runReport', json( { error: { code: 429, message: 'Exhausted property tokens per hour.', status: 'RESOURCE_EXHAUSTED' } }, 429 ) ] ] );
		expect( text( await call( 'ga4_run_report', { property: PROPERTY } ) ) ).toBe( 'properties.runReport: Google answered 429 RESOURCE_EXHAUSTED: Exhausted property tokens per hour. That is the property\'s GA4 quota (a standard property has 200,000 tokens a day, 40,000 an hour, 14,000 an hour from one Cloud project, and 10 requests at once): wait before trying again, and ga4_quotas says what is left.' );
	} );

	it( 'returns Google\'s 400 for a name it does not know, as Google said it', async () => {
		const { call } = await setup( [ [ ':runReport', json( { error: { code: 400, message: 'Field someFutureDimension is not a valid dimension.', status: 'INVALID_ARGUMENT' } }, 400 ) ] ] );
		expect( text( await call( 'ga4_run_report', { property: PROPERTY, dimensions: [ { name: 'someFutureDimension' } ] } ) ) ).toBe( 'properties.runReport: Google answered 400 INVALID_ARGUMENT: Field someFutureDimension is not a valid dimension.' );
	} );
} );

describe( 'ga4 access', () => {
	const HOW = `Add ${ SERVICE_ACCOUNT } in Google Analytics: Admin, Property access management, Add users, with the role Viewer. The Google Analytics Data API and the Google Analytics Admin API must also be enabled in the service account's Cloud project (sitesignals setup --modules search-console,ga4 turns them on).`;
	const ga4Row = async ( routes: Parameters<typeof fakeFetch>[ 0 ] = [] ): Promise<unknown> => {
		const { call } = await setup( routes );
		return ( data( await call( 'access', {} ) ).modules as { module: string }[] ).find( ( m ) => m.module === 'ga4' );
	};

	it( 'lists the properties it can read', async () => {
		expect( await ga4Row() ).toEqual( { module: 'ga4', on: true, resource: 'property', listTool: 'ga4_properties', canRead: GA4_PROPERTIES } );
	} );

	it( 'says what to add where when it can read none', async () => {
		expect( await ga4Row( [ [ SUMMARIES_ROUTE, json( {} ) ] ] ) ).toEqual( { module: 'ga4', on: true, resource: 'property', listTool: 'ga4_properties', canRead: [], howToAdd: HOW } );
	} );

	it( 'says the same, with Google\'s words, when the Admin API is off', async () => {
		const off = { error: { code: 403, message: 'Google Analytics Admin API has not been used in project 123 before or it is disabled.', status: 'PERMISSION_DENIED' } };
		expect( await ga4Row( [ [ SUMMARIES_ROUTE, json( off, 403 ) ] ] ) ).toEqual( {
			module: 'ga4', on: true, resource: 'property', listTool: 'ga4_properties', canRead: [], howToAdd: HOW,
			note: 'accountSummaries.list: Google answered 403 PERMISSION_DENIED: Google Analytics Admin API has not been used in project 123 before or it is disabled.',
		} );
	} );

	it( 'is turned on by MODULES alone; search-console is not needed', async () => {
		const { modules } = await setup();
		expect( modules.map( ( m ) => m.name ) ).toEqual( [ 'ga4', 'core' ] );
		expect( modules[ 0 ]!.consent ).toMatch( /^It will be able to read Google Analytics/ );
	} );
} );
