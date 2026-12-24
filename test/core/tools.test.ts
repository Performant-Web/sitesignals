import { beforeEach, describe, expect, it } from 'vitest';
import { forgetTokens } from '../../src/core/google.js';
import { AVAILABLE, callTool, instructions, loadModules, QUESTIONS, recipeText, type CallLog, type Module, type Registry } from '../../src/core/index.js';
import { forgetProperties } from '../../src/core/ga4/client.js';
import { forgetDomains } from '../../src/core/postmaster/client.js';
import { forgetSites } from '../../src/core/search-console/client.js';
import { searchAnalyticsBody } from '../../src/core/search-console/tools.js';
import { InvalidInput } from '../../src/core/tool.js';
import { DOMAINS_ROUTE, SERVICE_ACCOUNT, SITES, SITES_ROUTE, SUMMARIES_ROUTE, accountSummaries, fakeFetch, googleToken, json, postmasterDomains, serviceAccountKey, sitesList, type FakeFetch } from '../helpers.js';

const NOW = Date.parse( '2026-12-12T11:07:00Z' );
const SITE = 'sc-domain:example.com';
const READ_TOOLS = [ 'sites', 'search_analytics', 'compare_periods', 'page_history', 'top_movers', 'inspect_url', 'sitemaps_list', 'sitemaps_submit', 'access' ];
const EVERY_MODULE = Object.keys( AVAILABLE ).join( ',' );

beforeEach( () => {
	forgetTokens();
	forgetSites();
	forgetProperties();
	forgetDomains();
} );

type Result = Awaited<ReturnType<typeof callTool>>;

async function setup( routes: Parameters<typeof fakeFetch>[ 0 ] = [], settings: { allowWrites?: string | boolean; modules?: string; apiKey?: string } = {}, registry?: Registry ): Promise<{ net: FakeFetch; logs: CallLog[]; modules: Module[]; names: string[]; schemas: Record<string, unknown>[]; call: ( name: string, args: Record<string, unknown> ) => Promise<Result> }> {
	// Routes given by a test come first, so one can answer for sites.list itself.
	const net = fakeFetch( [ [ 'oauth2.googleapis.com/token', googleToken() ], ...routes, [ SITES_ROUTE, sitesList() ], [ SUMMARIES_ROUTE, accountSummaries() ], [ DOMAINS_ROUTE, postmasterDomains() ] ] );
	const modules = loadModules( { serviceAccountKey: await serviceAccountKey(), fetcher: net.fetch, apiKey: 'test-api-key', modules: 'search-console', ...settings }, registry );
	const logs: CallLog[] = [];
	const tools = modules.flatMap( ( m ) => m.tools );
	return { net, logs, modules, names: tools.map( ( t ) => t.name ), schemas: tools.map( ( t ) => t.inputSchema ), call: ( name, args ) => callTool( name, args, { modules, login: 'octocat', log: ( l ) => logs.push( l ), now: () => NOW } ) };
}

const text = ( result: Result ): string => ( result.content[ 0 ] as { text: string } ).text;
const data = ( result: Result ): Record<string, unknown> => JSON.parse( text( result ) ) as Record<string, unknown>;
// The search_analytics request bodies Google received, in order.
const queries = ( net: FakeFetch ): Record<string, unknown>[] => net.to( 'searchAnalytics/query' ).map( ( c ) => c.body as Record<string, unknown> );

describe( 'search_analytics request body', () => {
	it( 'passes every field through unchanged', () => {
		const body = {
			startDate: '2026-11-01', endDate: '2026-11-28', dimensions: [ 'query', 'device' ], type: 'web', scope: 'generativeAi',
			dimensionFilterGroups: [ {
				groupType: 'and',
				filters: [ { dimension: 'page', operator: 'equals', expression: 'https://example.com/guides/past-due-actions' } ],
				filterLists: [ { dimension: 'country', expressions: [ 'usa', 'can' ] } ],
			} ],
			aggregationType: 'byPage', rowLimit: 250, startRow: 500, dataState: 'all',
		};
		const sent = searchAnalyticsBody( { siteUrl: SITE, ...structuredClone( body ) }, NOW );
		expect( sent ).toEqual( body );
		// The site is in the URL, never in the body, and so is fields.
		expect( sent ).not.toHaveProperty( 'siteUrl' );
		expect( searchAnalyticsBody( { siteUrl: SITE, ...structuredClone( body ), fields: 'rows(keys)' }, NOW ) ).toEqual( body );
	} );

	it( 'sends a value Google adds later exactly as given, in any case', () => {
		const body = {
			startDate: '2026-11-01', endDate: '2026-11-28', dimensions: [ 'brandedClassification', 'someFutureDimension' ], type: 'someFutureType', scope: 'SOME_FUTURE_SCOPE',
			dimensionFilterGroups: [ { groupType: 'or', filters: [ { dimension: 'someFutureDimension', operator: 'someFutureOperator', expression: 'x' } ], filterLists: [ { dimension: 'searchAppearance', expressions: [ 'VIDEO' ] } ] } ],
			aggregationType: 'byNewsShowcasePanel', dataState: 'HOURLY_ALL', rowLimit: 10,
		};
		expect( searchAnalyticsBody( structuredClone( body ), NOW ) ).toEqual( body );
	} );

	it( 'takes a group with filterLists alone, and fills only its groupType', () => {
		const sent = searchAnalyticsBody( { dimensionFilterGroups: [ { filterLists: [ { dimension: 'device', expressions: [ 'MOBILE', 'TABLET' ] } ] } ] }, NOW );
		expect( sent.dimensionFilterGroups ).toEqual( [ { groupType: 'and', filterLists: [ { dimension: 'device', expressions: [ 'MOBILE', 'TABLET' ] } ] } ] );
	} );

	it( 'fills type only when both type and searchType are left out', () => {
		expect( searchAnalyticsBody( { searchType: 'image' }, NOW ) ).toEqual( { startDate: '2026-11-13', endDate: '2026-12-10', searchType: 'image', rowLimit: 1000 } );
		expect( searchAnalyticsBody( { searchType: 'image', type: 'image' }, NOW ) ).toMatchObject( { searchType: 'image', type: 'image' } );
	} );

	it( 'fills only the fields left out', () => {
		expect( searchAnalyticsBody( {}, NOW ) ).toEqual( { startDate: '2026-11-13', endDate: '2026-12-10', type: 'web', rowLimit: 1000 } );
		expect( searchAnalyticsBody( { endDate: '2026-11-30', rowLimit: 5 }, NOW ) ).toEqual( { startDate: '2026-11-03', endDate: '2026-11-30', type: 'web', rowLimit: 5 } );
	} );

	it.each( [
		[ { dimensions: [ 'page', '' ] }, /^dimensions\[1\]: required, a non-empty string/ ],
		[ { dimensions: [ 'page', 'page' ] }, /^dimensions: each dimension can be listed once/ ],
		[ { dimensions: 'page' }, /^dimensions: must be an array/ ],
		[ { startDate: '12/01/2026' }, /^startDate: must be a date as YYYY-MM-DD/ ],
		[ { startDate: '2026-12-05', endDate: '2026-12-01' }, /^startDate: 2026-12-05 is after endDate/ ],
		[ { rowLimit: 30000 }, /^rowLimit: must be a whole number from 1 to 25000/ ],
		[ { startRow: -1 }, /^startRow:/ ],
		[ { type: 7 }, /^type: required, a non-empty string/ ],
		[ { scope: '' }, /^scope: required, a non-empty string/ ],
		[ { searchType: [ 'web' ] }, /^searchType: required, a non-empty string/ ],
		[ { dataState: ' ' }, /^dataState:/ ],
		[ { aggregationType: null }, /^aggregationType:/ ],
		[ { search_type: 'web' }, /^search_type: not a field of search_analytics\. Fields: siteUrl, startDate, endDate/ ],
		[ { dimensionFilterGroups: [ { filters: [ { dimension: 'page', operator: '', expression: 'x' } ] } ] }, /^dimensionFilterGroups\[0\]\.filters\[0\]\.operator: required/ ],
		[ { dimensionFilterGroups: [ { filters: [ { dimension: 'page', expression: 'x', value: 'y' } ] } ] }, /^dimensionFilterGroups\[0\]\.filters\[0\]\.value: not a field\. Fields: dimension, operator, expression/ ],
		[ { dimensionFilterGroups: [ { groupType: 'and' } ] }, /^dimensionFilterGroups\[0\]: needs filters, filterLists or both/ ],
		[ { dimensionFilterGroups: [ { filter: [] } ] }, /^dimensionFilterGroups\[0\]\.filter: not a field\. Fields: groupType, filters, filterLists/ ],
		[ { dimensionFilterGroups: [ { filterLists: [ { dimension: 'country', expressions: [ 'usa' ], operator: 'equals' } ] } ] }, /^dimensionFilterGroups\[0\]\.filterLists\[0\]\.operator: not a field\. Fields: dimension, expressions/ ],
		[ { dimensionFilterGroups: [ { filterLists: [ { dimension: 'country', expressions: [] } ] } ] }, /^dimensionFilterGroups\[0\]\.filterLists\[0\]\.expressions: must be a non-empty array/ ],
		[ { dimensionFilterGroups: [ { filterLists: [ { dimension: 'country', expressions: [ 'usa', '' ] } ] } ] }, /^dimensionFilterGroups\[0\]\.filterLists\[0\]\.expressions\[1\]: required/ ],
		[ { dimensionFilterGroups: [ { filterLists: [ { expressions: [ 'usa' ] } ] } ] }, /^dimensionFilterGroups\[0\]\.filterLists\[0\]\.dimension: required/ ],
		[ { dimensionFilterGroups: [ { filterLists: [] } ] }, /^dimensionFilterGroups\[0\]\.filterLists: must be a non-empty array/ ],
		[ { dimensionFilterGroups: [ { filters: [ { dimension: 'page' } ] } ] }, /^dimensionFilterGroups\[0\]\.filters\[0\]\.expression: required/ ],
		[ { dimensionFilterGroups: [ { filters: [] } ] }, /^dimensionFilterGroups\[0\]\.filters: must be a non-empty array/ ],
		[ { fields: '' }, /^fields: must be a non-empty string/ ],
		[ { fields: [ 'rows' ] }, /^fields: must be a non-empty string/ ],
	] )( 'rejects %j naming Google\'s field', ( args, message ) => {
		expect( () => searchAnalyticsBody( args, NOW ) ).toThrow( InvalidInput );
		expect( () => searchAnalyticsBody( args, NOW ) ).toThrow( message );
	} );
} );

describe( 'the tools', () => {
	it( 'are the API methods, sites, the three conveniences and access; sitemaps_delete is off by default', async () => {
		const { names, schemas } = await setup();
		expect( names ).toEqual( READ_TOOLS );
		for ( const schema of schemas ) {
			expect( schema.additionalProperties ).toBe( false );
		}
	} );

	it( 'list no enum for a value of Google\'s, so a client cannot refuse one Google added later', async () => {
		const { modules } = await setup( [], { allowWrites: 'true', modules: EVERY_MODULE } );
		const enums: string[] = [];
		const walk = ( node: unknown, at: string ): void => {
			if ( node && typeof node === 'object' ) {
				for ( const [ key, value ] of Object.entries( node ) ) {
					if ( key === 'enum' ) {
						enums.push( at );
					}
					walk( value, `${ at }.${ key }` );
				}
			}
		};
		for ( const tool of modules.flatMap( ( m ) => m.tools ) ) {
			walk( tool.inputSchema, tool.name );
		}
		// metric is top_movers' own choice, not a value sent to Google.
		expect( enums ).toEqual( [ 'top_movers.properties.metric' ] );
	} );

	it( 'sites lists what the credential can read, as Google answered', async () => {
		const { net, logs, call } = await setup();
		expect( data( await call( 'sites', {} ) ) ).toEqual( { siteEntry: SITES } );
		expect( net.calls.map( ( c ) => c.url ) ).toEqual( [ 'https://oauth2.googleapis.com/token', 'https://www.googleapis.com/webmasters/v3/sites' ] );
		expect( logs[ 0 ] ).toMatchObject( { tool: 'sites', ok: true, google: 200 } );
	} );

	it( 'sends search_analytics to Google for the site asked for and returns its answer as it came', async () => {
		const answer = { rows: [ { keys: [ 'wp cron not running', 'MOBILE' ], clicks: 3, impressions: 90, ctr: 0.0333, position: 8.1 } ], responseAggregationType: 'byPage' };
		const { net, logs, call } = await setup( [ [ 'searchAnalytics/query', json( answer ) ] ] );
		const args = { siteUrl: 'https://shop.example.org/', startDate: '2026-11-13', endDate: '2026-12-10', dimensions: [ 'query', 'device' ], dimensionFilterGroups: [ { filters: [ { dimension: 'page', expression: 'https://shop.example.org/guides/past-due-actions' } ] } ] };
		const result = await call( 'search_analytics', args );
		expect( result.isError ).toBeUndefined();
		expect( data( result ) ).toEqual( answer );
		expect( net.to( 'searchAnalytics' )[ 0 ]!.url ).toBe( 'https://www.googleapis.com/webmasters/v3/sites/https%3A%2F%2Fshop.example.org%2F/searchAnalytics/query' );
		expect( queries( net )[ 0 ] ).toEqual( {
			startDate: '2026-11-13', endDate: '2026-12-10', dimensions: [ 'query', 'device' ], type: 'web', rowLimit: 1000,
			dimensionFilterGroups: [ { groupType: 'and', filters: [ { dimension: 'page', operator: 'equals', expression: 'https://shop.example.org/guides/past-due-actions' } ] } ],
		} );
		expect( logs ).toEqual( [ { event: 'tool', tool: 'search_analytics', params: args, login: 'octocat', at: '2026-12-12T11:07:00.000Z', ms: 0, google: 200, ok: true } ] );
	} );

	it( 'returns Google\'s 400 for a value it does not know as a tool error, in Google\'s words', async () => {
		const refused = json( { error: { code: 400, message: 'Invalid value at \'search_analytics_query_request.type\' (type.googleapis.com/wmx.api.searchanalytics.SearchType), "shopping"', status: 'INVALID_ARGUMENT' } }, 400 );
		const { net, logs, call } = await setup( [ [ 'searchAnalytics/query', refused ] ] );
		const result = await call( 'search_analytics', { siteUrl: SITE, type: 'shopping' } );
		expect( result.isError ).toBe( true );
		expect( text( result ) ).toMatch( /^searchanalytics\.query: Google answered 400 INVALID_ARGUMENT: Invalid value at 'search_analytics_query_request\.type'.*"shopping"/ );
		expect( queries( net )[ 0 ] ).toMatchObject( { type: 'shopping' } );
		expect( logs[ 0 ] ).toMatchObject( { ok: false, google: 400 } );
	} );

	it( 'pages with startRow', async () => {
		const { net, call } = await setup( [ [ 'searchAnalytics/query', json( { rows: [] } ) ] ] );
		await call( 'search_analytics', { siteUrl: SITE, dimensions: [ 'query' ], rowLimit: 25000, startRow: 25000 } );
		expect( queries( net )[ 0 ] ).toMatchObject( { rowLimit: 25000, startRow: 25000 } );
	} );

	it( 'rejects an invalid request before anything reaches Google', async () => {
		const { net, logs, call } = await setup();
		const result = await call( 'search_analytics', { siteUrl: SITE, dimensions: [ 'page' ], rowLimit: 0 } );
		expect( result.isError ).toBe( true );
		expect( text( result ) ).toMatch( /^Refused\. rowLimit: must be a whole number/ );
		expect( net.calls ).toHaveLength( 0 );
		expect( logs[ 0 ] ).toMatchObject( { ok: false, google: 0 } );
	} );
} );

// Every tool is in exactly one of these two tables, and the first test below
// fails for one that is in neither. A tool that reads private data is GATED:
// it names the argument its module gates on, and a request for something the
// credential cannot read. A tool that takes no such argument is UNGATED, with
// the reason: it lists what can be read, or it reads public data.
interface Gated {
	resource: string;
	// Something the credential cannot read, and how the refusal begins.
	other: string;
	refusal: RegExp;
	missing: RegExp;
	// The rest of a request that is otherwise valid.
	args: Record<string, unknown>;
}
const site = ( args: Record<string, unknown> = {} ): Gated => ( {
	resource: 'siteUrl', other: 'sc-domain:other.com', args,
	refusal: /^Refused\. siteUrl: "sc-domain:other\.com" is not a property this service account can read/,
	missing: /^Refused\. siteUrl: required/,
} );
const GATED: Record<string, Gated> = {
	search_analytics: site(), compare_periods: site(), top_movers: site(), sitemaps_list: site(),
	page_history: site( { page: 'https://other.com/a' } ),
	inspect_url: site( { inspectionUrl: 'https://other.com/a' } ),
	sitemaps_submit: site( { feedpath: 'https://other.com/sitemap.xml', confirm: true } ),
	sitemaps_delete: site( { feedpath: 'https://other.com/sitemap.xml', confirm: true } ),
};
const property = ( args: Record<string, unknown> = {} ): Gated => ( {
	resource: 'property', other: 'properties/999999', args,
	refusal: /^Refused\. property: "properties\/999999" is not a GA4 property this service account can read/,
	missing: /^Refused\. property: required/,
} );
Object.assign( GATED, Object.fromEntries( [
	'ga4_run_report', 'ga4_run_realtime_report', 'ga4_check_compatibility', 'ga4_metadata', 'ga4_key_events',
].map( ( name ) => [ name, property() ] ) ) );
const domain = (): Gated => ( {
	resource: 'domain', other: 'domains/other.com', args: {},
	refusal: /^Refused\. domain: "domains\/other\.com" is not a sending domain this service account can read/,
	missing: /^Refused\. domain: required/,
} );
Object.assign( GATED, { postmaster_query_stats: domain(), postmaster_compliance_status: domain() } );
const UNGATED: Record<string, 'lists' | 'public'> = { sites: 'lists', access: 'lists', ga4_properties: 'lists', postmaster_domains: 'lists', crux_query: 'public', crux_history: 'public', pagespeed_run: 'public' };
// What may be fetched while refusing: the sign-in, and each module's own list.
const LISTS = [ '/token', '/webmasters/v3/sites', '/v1beta/accountSummaries?pageSize=200', '/v2/domains?pageSize=200' ];

describe( 'something the credential cannot read', () => {
	const everything = (): ReturnType<typeof setup> => setup( [], { allowWrites: 'true', modules: EVERY_MODULE } );

	it( 'every tool of every module is listed as gated or not', async () => {
		const { names } = await everything();
		expect( [ ...names ].sort() ).toEqual( [ ...Object.keys( GATED ), ...Object.keys( UNGATED ) ].sort() );
		expect( Object.keys( GATED ).filter( ( name ) => name in UNGATED ) ).toEqual( [] );
	} );

	it( 'a gated tool requires its resource, and an ungated one does not take it', async () => {
		const { names, schemas } = await everything();
		const resources = new Set( Object.values( GATED ).map( ( g ) => g.resource ) );
		names.forEach( ( name, i ) => {
			const schema = schemas[ i ] as { required?: string[]; properties: Record<string, unknown> };
			const gate = GATED[ name ];
			if ( gate ) {
				expect( Boolean( schema.properties[ gate.resource ] ), name ).toBe( true );
				expect( ( schema.required ?? [] ).includes( gate.resource ), name ).toBe( true );
			} else {
				expect( Object.keys( schema.properties ).filter( ( key ) => resources.has( key ) ), name ).toEqual( [] );
			}
		} );
	} );

	it( 'is refused by every gated tool, and nothing is asked of Google about it', async () => {
		const { net, logs, call } = await everything();
		for ( const [ name, gate ] of Object.entries( GATED ) ) {
			const result = await call( name, { [ gate.resource ]: gate.other, ...gate.args } );
			expect( result.isError, name ).toBe( true );
			expect( text( result ), name ).toMatch( gate.refusal );
		}
		// Only the sign-in and the lists were fetched: no URL or body names what was refused.
		expect( net.calls.filter( ( c ) => ! LISTS.some( ( end ) => c.url.endsWith( end ) ) ).map( ( c ) => c.url ) ).toEqual( [] );
		expect( JSON.stringify( net.calls.map( ( c ) => [ c.url, c.body ] ) ) ).not.toMatch( /other\.com|999999/ );
		expect( logs ).toHaveLength( Object.keys( GATED ).length );
		expect( logs.every( ( l ) => l.ok === false && /is not a .* this service account can read/.test( l.error ?? '' ) ) ).toBe( true );
	} );

	it( 'is refused when the resource is left out, before anything is fetched', async () => {
		const { net, call } = await everything();
		for ( const [ name, gate ] of Object.entries( GATED ) ) {
			expect( text( await call( name, { ...gate.args } ) ), name ).toMatch( gate.missing );
		}
		expect( net.calls ).toHaveLength( 0 );
	} );

	it( 'is refused for a listed but unverified property', async () => {
		const { call } = await setup();
		expect( text( await call( 'sitemaps_list', { siteUrl: 'sc-domain:unverified.example' } ) ) ).toMatch( /not a property this service account can read/ );
	} );

	it( 'still answers for a site that is in the list', async () => {
		const { call } = await setup( [ [ 'sc-domain%3Aexample.com', json( { sitemap: [ { path: 'https://example.com/sitemap.xml' } ] } ) ] ] );
		expect( data( await call( 'sitemaps_list', { siteUrl: SITE } ) ) ).toEqual( { sitemap: [ { path: 'https://example.com/sitemap.xml' } ] } );
	} );
} );

// Every tool's name, description and schema is sent to the agent with every
// conversation. A module without a row fails. A budget is raised only in a
// pull request that says what the extra characters buy.
const BUDGET: Record<string, number> = { 'search-console': 16_000, ga4: 12_000, postmaster: 5_000, crux: 5_000, pagespeed: 3_500 };
const BUDGET_TOGETHER = 42_000;

describe( 'what the agent is sent', () => {
	it( 'stays under each module\'s budget, and under the one for all of them with core', async () => {
		const { modules } = await setup( [], { modules: EVERY_MODULE } );
		const size = ( module: Module ): number => module.tools.reduce( ( sum, { name, description, inputSchema } ) => sum + JSON.stringify( { name, description, inputSchema } ).length, 0 );
		expect( Object.keys( BUDGET ) ).toEqual( Object.keys( AVAILABLE ) );
		for ( const module of modules.filter( ( m ) => m.name !== 'core' ) ) {
			expect( size( module ), module.name ).toBeLessThan( BUDGET[ module.name ]! );
		}
		expect( modules.reduce( ( sum, module ) => sum + size( module ), 0 ) ).toBeLessThan( BUDGET_TOGETHER );
	} );
} );

describe( 'recipes', () => {
	const RESOURCE: Record<string, Record<string, unknown>> = { 'search-console': { siteUrl: SITE }, ga4: { property: 'properties/123456' }, postmaster: { domain: 'domains/example.com' } };

	it( 'are there for every module that answers a question, in the description of their tool', async () => {
		const { modules } = await setup( [], { modules: EVERY_MODULE } );
		for ( const module of modules.filter( ( m ) => m.question ) ) {
			expect( module.recipes?.length, module.name ).toBeGreaterThan( 0 );
			for ( const { tool } of module.recipes! ) {
				expect( module.tools.find( ( t ) => t.name === tool )?.description, tool ).toContain( recipeText( module.recipes!, tool ) );
			}
		}
	} );

	it( 'each run through their tool, and Google is sent what they say', async () => {
		const { net, modules, call } = await setup( [ [ 'googleapis.com/webmasters/v3/sites/', json( {} ) ], [ 'analyticsdata.googleapis.com', json( {} ) ], [ 'POST gmailpostmastertools.googleapis.com', json( {} ) ], [ 'chromeuxreport.googleapis.com', json( {} ) ], [ 'pagespeedonline.googleapis.com', json( {} ) ] ], { modules: EVERY_MODULE } );
		for ( const module of modules ) {
			for ( const { ask, tool, args } of module.recipes ?? [] ) {
				net.calls.length = 0;
				const result = await call( tool, { ...RESOURCE[ module.name ], ...structuredClone( args ) } );
				expect( result.isError, `${ ask }: ${ text( result ) }` ).toBeUndefined();
				const asked = net.calls.filter( ( c ) => ! LISTS.some( ( end ) => c.url.endsWith( end ) ) );
				expect( asked.length, ask ).toBeGreaterThan( 0 );
				for ( const request of asked ) {
					if ( tool === 'top_movers' ) {
						// A convenience: its own arguments become a search_analytics request.
						expect( request.body, ask ).toMatchObject( { dimensions: [ args.dimension ] } );
					} else if ( request.method === 'GET' ) {
						expect( Object.fromEntries( new URL( request.url ).searchParams ), ask ).toMatchObject( args );
					} else {
						expect( request.body, ask ).toMatchObject( args );
					}
				}
			}
		}
	} );
} );

describe( 'the instructions', () => {
	const lines = async ( modules: string | undefined, apiKey?: string ): Promise<string[]> => instructions( ( await setup( [], { modules, apiKey } ) ).modules ).split( '\n\n' )[ 0 ]!.split( '\n' );

	it( 'start with the questions, each once, with the tools to call first', async () => {
		const [ title, ...questions ] = await lines( undefined, 'test-api-key' );
		expect( title ).toBe( 'This server answers these questions about a site:' );
		expect( questions ).toHaveLength( 4 );
		expect( questions[ 0 ] ).toContain( `${ QUESTIONS.searches } Start with sites, then search_analytics` );
		expect( questions[ 1 ] ).toContain( `${ QUESTIONS.visitors } Start with ga4_properties, then ga4_run_report` );
		expect( questions[ 2 ] ).toContain( `${ QUESTIONS.email } Start with postmaster_domains, then postmaster_query_stats` );
		expect( questions[ 3 ] ).toMatch( /^- Is our site fast .* Start with crux_query .*; then pagespeed_run / );
	} );

	it( 'list only the questions whose module is on', async () => {
		const all = ( await lines( 'ga4' ) ).join( '\n' );
		expect( all ).toContain( QUESTIONS.visitors );
		expect( all ).not.toContain( QUESTIONS.searches );
		expect( ( await lines( undefined ) ).at( -1 ) ).not.toContain( 'crux_query' );
	} );
} );

describe( 'the fields example', () => {
	it( 'is one that fits the answer of the module\'s own tools', async () => {
		const { modules } = await setup( [], { modules: EVERY_MODULE } );
		const example = ( name: string ): string => ( ( modules.flatMap( ( m ) => m.tools ).find( ( t ) => t.name === name )!.inputSchema.properties as Record<string, { description: string }> ).fields!.description.match( /for example (\S+)\. Left out/ ) ?? [] )[ 1 ] ?? '';
		expect( [ 'search_analytics', 'ga4_run_report', 'postmaster_query_stats', 'postmaster_compliance_status', 'crux_query' ].map( example ) ).toEqual( [ 'rows(keys,clicks)', 'rowCount,rows(metricValues)', 'domainStats(metric,date,value)', 'complianceData(rowData)', 'record(metrics)' ] );
	} );
} );

describe( 'tool names', () => {
	// search-console came first and keeps its plain names; core has the one
	// tool that belongs to no product.
	const prefix = ( module: string ): string => `${ module.replace( /-/g, '_' ) }_`;

	it( 'start with the module\'s name, outside search-console and core', async () => {
		const { modules } = await setup( [], { allowWrites: 'true', modules: EVERY_MODULE } );
		expect( modules.at( -1 )!.name ).toBe( 'core' );
		for ( const module of modules.filter( ( m ) => m.name !== 'search-console' && m.name !== 'core' ) ) {
			for ( const name of [ ...module.tools.map( ( t ) => t.name ), ...Object.keys( module.off ) ] ) {
				expect( name.startsWith( prefix( module.name ) ), `${ name } of ${ module.name }` ).toBe( true );
			}
		}
	} );

	it( 'cannot be used by two modules: the deployment does not start', async () => {
		const twice: Registry = { ...AVAILABLE, extra: ( deps ) => ( { ...AVAILABLE[ 'search-console' ]!( deps ), name: 'extra' } ) };
		const key = await serviceAccountKey();
		expect( () => loadModules( { serviceAccountKey: key, modules: 'search-console,extra' }, twice ) ).toThrow( 'The tool name "sites" is used by both search-console and extra.' );
		// A switched-off tool keeps its name too.
		const off: Registry = { ...AVAILABLE, extra: ( deps ) => ( { ...AVAILABLE[ 'search-console' ]!( deps ), name: 'extra', tools: [], off: { sitemaps_delete: 'off' } } ) };
		expect( () => loadModules( { serviceAccountKey: key, modules: 'search-console,extra' }, off ) ).toThrow( 'The tool name "sitemaps_delete" is used by both search-console and extra.' );
	} );
} );

describe( 'fields', () => {
	const FIELD_TOOLS: Record<string, Record<string, unknown>> = {
		search_analytics: {}, sitemaps_list: {},
		inspect_url: { inspectionUrl: 'https://example.com/a' },
	};

	it( 'is taken by the three tools that read through one API method, and by no other', async () => {
		const { names, schemas } = await setup( [], { allowWrites: 'true' } );
		const taking = names.filter( ( _, i ) => 'fields' in ( schemas[ i ] as { properties: Record<string, unknown> } ).properties );
		expect( taking.sort() ).toEqual( Object.keys( FIELD_TOOLS ).sort() );
	} );

	it( 'reaches Google in the URL as given, and is absent when left out', async () => {
		const { net, call } = await setup( [ [ 'sc-domain%3Aexample.com', json( {} ) ], [ 'index:inspect', json( {} ) ] ] );
		for ( const [ name, args ] of Object.entries( FIELD_TOOLS ) ) {
			expect( ( await call( name, { siteUrl: SITE, ...args } ) ).isError, name ).toBeUndefined();
			expect( ( await call( name, { siteUrl: SITE, ...args, fields: 'a(b,c)' } ) ).isError, name ).toBeUndefined();
		}
		const asked = net.calls.filter( ( c ) => ! LISTS.some( ( end ) => c.url.endsWith( end ) ) ).map( ( c ) => new URL( c.url ).searchParams.get( 'fields' ) );
		expect( asked ).toEqual( Object.keys( FIELD_TOOLS ).flatMap( () => [ null, 'a(b,c)' ] ) );
		// Never in a request body.
		expect( JSON.stringify( net.calls.map( ( c ) => c.body ) ) ).not.toContain( 'a(b,c)' );
	} );

	it.each( [ '', '   ', 5, [ 'rows' ], null ] )( 'is refused as %j before anything reaches Google', async ( fields ) => {
		const { net, call } = await setup();
		for ( const [ name, args ] of Object.entries( FIELD_TOOLS ) ) {
			expect( text( await call( name, { siteUrl: SITE, ...args, fields } ) ), name ).toMatch( /^Refused\. fields: must be a non-empty string/ );
		}
		expect( net.calls ).toHaveLength( 0 );
	} );

	it.each( [ 'sites', 'compare_periods', 'page_history', 'top_movers', 'sitemaps_submit', 'access' ] )( 'is not a field of %s', async ( name ) => {
		const { call } = await setup();
		expect( text( await call( name, { fields: 'rows', confirm: true } ) ) ).toMatch( new RegExp( `fields: not a field of ${ name }` ) );
	} );
} );

describe( 'access', () => {
	// These tests run with MODULES=search-console, so the others are off.
	const off = ( name: string ): Record<string, unknown> => ( { module: name, on: false, turnOn: `Add ${ name } to MODULES and deploy (hosted: MODULES in wrangler.jsonc; local: the MODULES environment variable).` } );
	// The modules of this version that these tests leave off, in the order they are listed.
	const OFF = [ off( 'ga4' ), off( 'postmaster' ), off( 'crux' ), off( 'pagespeed' ) ];
	const HOW = `Make ${ SERVICE_ACCOUNT } a user of the property in Search Console (Settings, Users and permissions, Restricted). If Search Console answers "email not found", run npx -y github:Performant-Web/sitesignals setup --domain example.com (with your domain) where gcloud is signed in, such as Google Cloud Shell: the service account verifies the site itself and becomes an owner of the property.`;

	it( 'says what each module can read, asked of Google afresh', async () => {
		const { net, logs, call } = await setup();
		await call( 'sites', {} );
		expect( data( await call( 'access', {} ) ) ).toEqual( {
			serviceAccount: SERVICE_ACCOUNT,
			modules: [ { module: 'search-console', on: true, resource: 'siteUrl', listTool: 'sites', canRead: [ 'sc-domain:example.com', 'https://shop.example.org/' ] }, ...OFF ],
		} );
		expect( net.to( '/webmasters/v3/sites$' ) ).toHaveLength( 2 );
		expect( logs.at( -1 ) ).toMatchObject( { tool: 'access', ok: true, google: 200 } );
	} );

	it( 'names the email and the page when nothing can be read yet', async () => {
		const { call } = await setup( [ [ SITES_ROUTE, json( {} ) ] ] );
		expect( data( await call( 'access', {} ) ).modules ).toEqual( [ { module: 'search-console', on: true, resource: 'siteUrl', listTool: 'sites', canRead: [], howToAdd: HOW }, ...OFF ] );
	} );

	it( 'does not count an unverified property as readable', async () => {
		const { call } = await setup( [ [ SITES_ROUTE, json( { siteEntry: [ { siteUrl: 'sc-domain:unverified.example', permissionLevel: 'siteUnverifiedUser' } ] } ) ] ] );
		expect( data( await call( 'access', {} ) ).modules ).toMatchObject( [ { canRead: [], howToAdd: HOW }, ...OFF ] );
	} );

	// Two made-up modules beside the real one: one whose list fails, one that is off.
	const broken: Registry[ string ] = ( deps ) => {
		const real = AVAILABLE[ 'search-console' ]!( deps );
		let status = 0;
		return {
			...real, name: 'broken', tools: [], off: {},
			access: () => {
				status = 403;
				return Promise.reject( new Error( 'things.list: Google answered 403 PERMISSION_DENIED: The API is not enabled.' ) );
			},
			lastStatus: () => status,
			resetStatus: () => {
				status = 0;
			},
		};
	};
	const registry: Registry = { ...AVAILABLE, broken, spare: broken };

	it( 'reports one module\'s failure and still answers for the others', async () => {
		const { logs, call } = await setup( [], { modules: 'search-console,broken' }, registry );
		const result = await call( 'access', {} );
		expect( result.isError ).toBeUndefined();
		expect( data( result ).modules ).toEqual( [
			{ module: 'search-console', on: true, resource: 'siteUrl', listTool: 'sites', canRead: [ 'sc-domain:example.com', 'https://shop.example.org/' ] },
			{ module: 'broken', on: true, error: 'things.list: Google answered 403 PERMISSION_DENIED: The API is not enabled.' },
			...OFF,
			{ module: 'spare', on: false, turnOn: 'Add spare to MODULES and deploy (hosted: MODULES in wrangler.jsonc; local: the MODULES environment variable).' },
		] );
		// The log has the worst status any module got.
		expect( logs[ 0 ] ).toMatchObject( { tool: 'access', ok: true, google: 403 } );
	} );

	it( 'answers with Google\'s own words when the list itself is refused', async () => {
		const { call } = await setup( [ [ SITES_ROUTE, json( { error: { code: 403, message: 'Google Search Console API has not been used in project 123 before or it is disabled.', status: 'PERMISSION_DENIED' } }, 403 ) ] ] );
		const result = await call( 'access', {} );
		expect( result.isError ).toBeUndefined();
		expect( data( result ).modules ).toEqual( [ { module: 'search-console', on: true, error: 'sites.list: Google answered 403 PERMISSION_DENIED: Google Search Console API has not been used in project 123 before or it is disabled.' }, ...OFF ] );
	} );

	it( 'takes no arguments', async () => {
		const { net, call } = await setup();
		expect( text( await call( 'access', { siteUrl: SITE } ) ) ).toMatch( /^Refused\. siteUrl: not a field of access/ );
		expect( net.calls ).toHaveLength( 0 );
	} );

	it( 'never has a token or the key in its answer or its log', async () => {
		const { logs, call } = await setup();
		const result = await call( 'access', {} );
		expect( `${ text( result ) }${ JSON.stringify( logs ) }` ).not.toMatch( /google-token|PRIVATE KEY/ );
	} );
} );

describe( 'writes', () => {
	it( 'refuses sitemaps_submit without confirm: true, before any Google call', async () => {
		const { net, logs, call } = await setup();
		for ( const confirm of [ undefined, false, 'true', 1 ] ) {
			const result = await call( 'sitemaps_submit', { siteUrl: SITE, feedpath: 'https://example.com/sitemap.xml', ...( confirm === undefined ? {} : { confirm } ) } );
			expect( result.isError ).toBe( true );
			expect( text( result ) ).toMatch( /was not run.*confirm: true/ );
		}
		expect( net.calls ).toHaveLength( 0 );
		expect( logs.every( ( l ) => l.error === 'not confirmed' && l.google === 0 ) ).toBe( true );
	} );

	it( 'runs sitemaps_submit once confirmed', async () => {
		const { net, call } = await setup( [ [ 'PUT /sitemaps/', new Response( null, { status: 204 } ) ] ] );
		const result = await call( 'sitemaps_submit', { siteUrl: SITE, feedpath: 'https://example.com/sitemap.xml', confirm: true } );
		expect( data( result ) ).toEqual( { siteUrl: SITE, submitted: 'https://example.com/sitemap.xml' } );
		expect( net.to( '/sitemaps/' ) ).toHaveLength( 1 );
	} );

	it.each( [ undefined, 'false', '', 'yes', '1' ] )( 'keeps sitemaps_delete off when ALLOW_WRITES is %j, even with confirm', async ( allowWrites ) => {
		const { net, logs, names, call } = await setup( [], { allowWrites } );
		expect( names ).not.toContain( 'sitemaps_delete' );
		const result = await call( 'sitemaps_delete', { siteUrl: SITE, feedpath: 'https://example.com/sitemap.xml', confirm: true } );
		expect( result.isError ).toBe( true );
		expect( text( result ) ).toBe( 'sitemaps_delete is switched off in this deployment and was not run. Whoever runs the deployment can switch it on with ALLOW_WRITES=true.' );
		expect( net.calls ).toHaveLength( 0 );
		expect( logs[ 0 ] ).toMatchObject( { ok: false, google: 0, error: 'switched off' } );
	} );

	it.each( [ 'true', 'TRUE', true ] )( 'has sitemaps_delete when ALLOW_WRITES is %j, and it still needs confirm', async ( allowWrites ) => {
		const { net, names, call } = await setup( [ [ 'DELETE /sitemaps/', new Response( null, { status: 204 } ) ] ], { allowWrites } );
		expect( names ).toContain( 'sitemaps_delete' );
		const args = { siteUrl: SITE, feedpath: 'https://example.com/sitemap.xml' };
		expect( text( await call( 'sitemaps_delete', args ) ) ).toMatch( /was not run.*confirm: true/ );
		expect( net.calls ).toHaveLength( 0 );
		expect( data( await call( 'sitemaps_delete', { ...args, confirm: true } ) ) ).toEqual( { siteUrl: SITE, deleted: 'https://example.com/sitemap.xml' } );
		expect( net.to( '/sitemaps/' ).map( ( c ) => c.method ) ).toEqual( [ 'DELETE' ] );
	} );
} );

describe( 'compare_periods', () => {
	const current = { rows: [ { keys: [ 'wp cron' ], clicks: 10, impressions: 100, ctr: 0.1, position: 4 }, { keys: [ 'new query' ], clicks: 2, impressions: 20, ctr: 0.1, position: 9 } ] };
	const previous = { rows: [ { keys: [ 'wp cron' ], clicks: 6, impressions: 120, ctr: 0.05, position: 6 } ] };
	const routes = (): Parameters<typeof fakeFetch>[ 0 ] => [ [ 'searchAnalytics/query', ( call ) => json( ( call.body as { startDate: string } ).startDate === '2026-11-13' ? current : previous ) ] ];

	it( 'compares the last 28 settled days with the 28 before, by query, when nothing else is said', async () => {
		const { net, call } = await setup( routes() );
		const result = data( await call( 'compare_periods', { siteUrl: SITE } ) );
		expect( queries( net ).sort( ( a, b ) => String( b.startDate ).localeCompare( String( a.startDate ) ) ) ).toEqual( [
			{ startDate: '2026-11-13', endDate: '2026-12-10', dimensions: [ 'query' ], type: 'web', rowLimit: 250 },
			{ startDate: '2026-10-16', endDate: '2026-11-12', dimensions: [ 'query' ], type: 'web', rowLimit: 250 },
		] );
		expect( result ).toMatchObject( { dimensions: [ 'query' ], current: { startDate: '2026-11-13', endDate: '2026-12-10' }, previous: { startDate: '2026-10-16', endDate: '2026-11-12' } } );
		// The rows read from each period, added up.
		expect( result.totals ).toEqual( { current: { clicks: 12, impressions: 120 }, previous: { clicks: 6, impressions: 120 } } );
		expect( result.rows ).toEqual( [
			{ keys: [ 'wp cron' ], current: { clicks: 10, impressions: 100, ctr: 0.1, position: 4 }, previous: { clicks: 6, impressions: 120, ctr: 0.05, position: 6 }, change: { clicks: 4, impressions: -20, ctr: 0.05, position: -2 } },
			{ keys: [ 'new query' ], current: { clicks: 2, impressions: 20, ctr: 0.1, position: 9 }, previous: null, change: { clicks: 2, impressions: 20, ctr: null, position: null } },
		] );
	} );

	it( 'passes the dates, dimensions and filters it was given to both periods', async () => {
		const { net, call } = await setup( [ [ 'searchAnalytics/query', json( {} ) ] ] );
		const filter = [ { filters: [ { dimension: 'page', operator: 'contains', expression: '/guides/' } ] } ];
		const result = data( await call( 'compare_periods', {
			siteUrl: SITE, dimensions: [ 'query', 'device' ], startDate: '2026-12-01', endDate: '2026-12-07', compareStartDate: '2025-12-01', compareEndDate: '2025-12-07',
			type: 'image', dataState: 'all', aggregationType: 'byPage', rowLimit: 50, dimensionFilterGroups: filter,
		} ) );
		const same = { dimensions: [ 'query', 'device' ], type: 'image', dataState: 'all', aggregationType: 'byPage', rowLimit: 50, dimensionFilterGroups: [ { groupType: 'and', filters: [ { dimension: 'page', operator: 'contains', expression: '/guides/' } ] } ] };
		expect( queries( net ).sort( ( a, b ) => String( b.startDate ).localeCompare( String( a.startDate ) ) ) ).toEqual( [
			{ startDate: '2026-12-01', endDate: '2026-12-07', ...same },
			{ startDate: '2025-12-01', endDate: '2025-12-07', ...same },
		] );
		expect( result.rows ).toEqual( [] );
	} );

	it( 'joins on a dimension this code has never heard of, and passes scope, searchType and filter lists to both periods', async () => {
		const { net, call } = await setup( [ [ 'searchAnalytics/query', json( {} ) ] ] );
		const filter = [ { filterLists: [ { dimension: 'country', expressions: [ 'usa', 'can' ] } ] } ];
		await call( 'compare_periods', { siteUrl: SITE, dimensions: [ 'someFutureDimension' ], searchType: 'discover', scope: 'generativeAi', dimensionFilterGroups: filter } );
		const sent = queries( net );
		expect( sent ).toHaveLength( 2 );
		for ( const q of sent ) {
			expect( q ).toMatchObject( { dimensions: [ 'someFutureDimension' ], searchType: 'discover', scope: 'generativeAi', dimensionFilterGroups: [ { groupType: 'and', ...filter[ 0 ] } ] } );
			expect( q ).not.toHaveProperty( 'type' );
		}
	} );

	it( 'answers null, not NaN, for a position Google did not send (the generativeAi scope)', async () => {
		const { call } = await setup( [ [ 'searchAnalytics/query', ( c ) => json( { rows: [ { keys: [ 'https://example.com/a' ], clicks: ( c.body as { startDate: string } ).startDate === '2026-11-13' ? 7 : 3, impressions: 50, ctr: 0.1 } ] } ) ] ] );
		const result = data( await call( 'compare_periods', { siteUrl: SITE, dimensions: [ 'page' ], scope: 'generativeAi' } ) );
		expect( result.rows ).toEqual( [ { keys: [ 'https://example.com/a' ], current: { clicks: 7, impressions: 50, ctr: 0.1, position: null }, previous: { clicks: 3, impressions: 50, ctr: 0.1, position: null }, change: { clicks: 4, impressions: 0, ctr: 0, position: null } } ] );
	} );

	it.each( [
		[ { dimensions: [ 'date' ] }, /^Refused\. dimensions\[0\]: date cannot be joined across two periods/ ],
		[ { dimensions: [ 'query', 'hour' ] }, /^Refused\. dimensions\[1\]: hour cannot be joined across two periods/ ],
		[ { dimensions: [] }, /dimensions: at least one/ ],
		[ { compareStartDate: '2026-01-01' }, /compareStartDate, compareEndDate: give both or neither/ ],
		[ { compareStartDate: '2026-02-01', compareEndDate: '2026-01-01' }, /compareStartDate: 2026-02-01 is after compareEndDate/ ],
		[ { startRow: 5 }, /startRow: not a field of compare_periods/ ],
		[ { dimensionFilterGroups: [ { filters: [ { dimension: 'page', value: 'x' } ] } ] }, /dimensionFilterGroups\[0\]\.filters\[0\]\.value: not a field/ ],
	] )( 'refuses %j before anything reaches Google', async ( args, message ) => {
		const { net, call } = await setup();
		expect( text( await call( 'compare_periods', { siteUrl: SITE, ...args } ) ) ).toMatch( message );
		expect( net.calls ).toHaveLength( 0 );
	} );
} );

describe( 'page_history', () => {
	const PAGE = 'https://example.com/guides/past-due-actions';
	const filter = [ { groupType: 'and', filters: [ { dimension: 'page', operator: 'equals', expression: PAGE } ] } ];
	const answers = ( call: { body: unknown } ): Response => {
		const dims = ( call.body as { dimensions?: string[] } ).dimensions;
		if ( ! dims ) {
			return json( { rows: [ { clicks: 5, impressions: 60, ctr: 0.0833, position: 6.2 } ] } );
		}
		return dims[ 0 ] === 'date'
			? json( { rows: [ { keys: [ '2026-12-10' ], clicks: 3, impressions: 40, ctr: 0.075, position: 6 }, { keys: [ '2026-12-08' ], clicks: 2, impressions: 20, ctr: 0.1, position: 6.5 } ] } )
			: json( { rows: [ { keys: [ 'past due actions' ], clicks: 4, impressions: 30, ctr: 0.133, position: 3 } ] } );
	};

	it( 'returns the page\'s days in order, its totals and its top queries, for the last 90 settled days', async () => {
		const { net, call } = await setup( [ [ 'searchAnalytics/query', answers ] ] );
		const result = data( await call( 'page_history', { siteUrl: SITE, page: PAGE } ) );
		expect( result ).toEqual( {
			page: PAGE, startDate: '2026-09-12', endDate: '2026-12-10',
			totals: { clicks: 5, impressions: 60, ctr: 0.0833, position: 6.2 },
			days: [ { date: '2026-12-08', clicks: 2, impressions: 20, ctr: 0.1, position: 6.5 }, { date: '2026-12-10', clicks: 3, impressions: 40, ctr: 0.075, position: 6 } ],
			queries: [ { query: 'past due actions', clicks: 4, impressions: 30, ctr: 0.133, position: 3 } ],
		} );
		const range = { startDate: '2026-09-12', endDate: '2026-12-10', type: 'web', dimensionFilterGroups: filter };
		const sent = queries( net ).sort( ( a, b ) => JSON.stringify( a.dimensions ?? '' ).localeCompare( JSON.stringify( b.dimensions ?? '' ) ) );
		expect( sent ).toEqual( [
			{ ...range, rowLimit: 1 },
			{ ...range, dimensions: [ 'date' ], rowLimit: 90 },
			{ ...range, dimensions: [ 'query' ], rowLimit: 10 },
		] );
	} );

	it( 'skips the queries call when queries is 0, and answers zeros for a page with no impressions', async () => {
		const { net, call } = await setup( [ [ 'searchAnalytics/query', json( {} ) ] ] );
		const result = data( await call( 'page_history', { siteUrl: SITE, page: PAGE, queries: 0, startDate: '2026-12-01', endDate: '2026-12-07', dataState: 'all' } ) );
		expect( result ).toEqual( { page: PAGE, startDate: '2026-12-01', endDate: '2026-12-07', totals: { clicks: 0, impressions: 0, ctr: 0, position: 0 }, days: [], queries: [] } );
		expect( queries( net ) ).toHaveLength( 2 );
		expect( queries( net ).every( ( q ) => q.dataState === 'all' ) ).toBe( true );
	} );

	it( 'gives null where Google sent no position, and passes scope and searchType to every call', async () => {
		const { net, call } = await setup( [ [ 'searchAnalytics/query', ( c ) => json( { rows: [ { keys: ( c.body as { dimensions?: string[] } ).dimensions ? [ '2026-12-10' ] : undefined, clicks: 1, impressions: 9, ctr: 0.111 } ] } ) ] ] );
		const result = data( await call( 'page_history', { siteUrl: SITE, page: PAGE, queries: 0, scope: 'generativeAi', searchType: 'web' } ) );
		expect( result.totals ).toEqual( { clicks: 1, impressions: 9, ctr: 0.111, position: null } );
		expect( result.days ).toEqual( [ { date: '2026-12-10', clicks: 1, impressions: 9, ctr: 0.111, position: null } ] );
		expect( queries( net ).every( ( q ) => q.scope === 'generativeAi' && q.searchType === 'web' && ! ( 'type' in q ) ) ).toBe( true );
	} );

	it.each( [
		[ {}, /page: required/ ],
		[ { page: '/guides/past-due-actions' }, /page: must be a full URL/ ],
		[ { page: PAGE, queries: 5000 }, /queries: must be a whole number from 0 to 1000/ ],
		[ { page: PAGE, dimensions: [ 'query' ] }, /dimensions: not a field of page_history/ ],
		[ { page: PAGE, scope: '' }, /scope: required, a non-empty string/ ],
	] )( 'refuses %j before anything reaches Google', async ( args, message ) => {
		const { net, call } = await setup();
		expect( text( await call( 'page_history', { siteUrl: SITE, ...args } ) ) ).toMatch( message );
		expect( net.calls ).toHaveLength( 0 );
	} );
} );

describe( 'top_movers', () => {
	const current = { rows: [ { keys: [ '/a' ], clicks: 50, impressions: 500, ctr: 0.1, position: 3 }, { keys: [ '/b' ], clicks: 1, impressions: 90, ctr: 0.011, position: 12 }, { keys: [ '/same' ], clicks: 4, impressions: 40, ctr: 0.1, position: 5 } ] };
	const previous = { rows: [ { keys: [ '/a' ], clicks: 10, impressions: 400, ctr: 0.025, position: 5 }, { keys: [ '/b' ], clicks: 9, impressions: 20, ctr: 0.45, position: 2 }, { keys: [ '/same' ], clicks: 4, impressions: 40, ctr: 0.1, position: 5 }, { keys: [ '/gone' ], clicks: 20, impressions: 300, ctr: 0.066, position: 4 } ] };
	const routes = (): Parameters<typeof fakeFetch>[ 0 ] => [ [ 'searchAnalytics/query', ( call ) => json( ( call.body as { endDate: string } ).endDate === '2026-12-10' ? current : previous ) ] ];

	it( 'ranks pages by the change in clicks, the last 7 settled days against the 7 before', async () => {
		const { net, call } = await setup( routes() );
		const result = data( await call( 'top_movers', { siteUrl: SITE } ) ) as { up: { keys: string[]; change: { clicks: number } }[]; down: { keys: string[]; change: { clicks: number } }[] };
		expect( result ).toMatchObject( { dimension: 'page', metric: 'clicks', current: { startDate: '2026-12-04', endDate: '2026-12-10' }, previous: { startDate: '2026-11-27', endDate: '2026-12-03' } } );
		expect( result.up.map( ( r ) => [ r.keys[ 0 ], r.change.clicks ] ) ).toEqual( [ [ '/a', 40 ] ] );
		expect( result.down.map( ( r ) => [ r.keys[ 0 ], r.change.clicks ] ) ).toEqual( [ [ '/gone', -20 ], [ '/b', -8 ] ] );
		expect( queries( net ).every( ( q ) => JSON.stringify( q.dimensions ) === '["page"]' && q.rowLimit === 1000 && q.type === 'web' ) ).toBe( true );
	} );

	it( 'says in totals when a period had no data, so empty lists are not read as no change', async () => {
		const { call } = await setup( [ [ 'searchAnalytics/query', ( c ) => json( ( c.body as { endDate: string } ).endDate === '2026-12-10' ? { rows: [ { keys: [ '/a' ], clicks: 0, impressions: 72, ctr: 0, position: 57 } ] } : {} ) ] ] );
		const byClicks = data( await call( 'top_movers', { siteUrl: SITE } ) );
		expect( byClicks ).toMatchObject( { up: [], down: [], totals: { current: { clicks: 0, impressions: 72 }, previous: { clicks: 0, impressions: 0 } } } );
		const byImpressions = data( await call( 'top_movers', { siteUrl: SITE, metric: 'impressions' } ) ) as { up: { keys: string[] }[] };
		expect( byImpressions.up.map( ( r ) => r.keys[ 0 ] ) ).toEqual( [ '/a' ] );
	} );

	it( 'takes the dimension, days, end date, metric and limit it was given', async () => {
		const { net, call } = await setup( routes() );
		const result = data( await call( 'top_movers', { siteUrl: SITE, dimension: 'query', days: 28, endDate: '2026-12-10', metric: 'impressions', limit: 1, rowLimit: 5000 } ) ) as { up: { keys: string[] }[]; down: { keys: string[] }[] };
		expect( result ).toMatchObject( { dimension: 'query', metric: 'impressions', current: { startDate: '2026-11-13', endDate: '2026-12-10' }, previous: { startDate: '2026-10-16', endDate: '2026-11-12' } } );
		expect( result.up.map( ( r ) => r.keys[ 0 ] ) ).toEqual( [ '/a' ] );
		expect( result.down.map( ( r ) => r.keys[ 0 ] ) ).toEqual( [ '/gone' ] );
		expect( queries( net ).every( ( q ) => JSON.stringify( q.dimensions ) === '["query"]' && q.rowLimit === 5000 ) ).toBe( true );
	} );

	it( 'takes any other dimension, scope and searchType, and sends them as given', async () => {
		const { net, call } = await setup( routes() );
		await call( 'top_movers', { siteUrl: SITE, dimension: 'brandedClassification', scope: 'generativeAi', type: 'webMultimodal' } );
		expect( queries( net ).every( ( q ) => JSON.stringify( q.dimensions ) === '["brandedClassification"]' && q.scope === 'generativeAi' && q.type === 'webMultimodal' ) ).toBe( true );
	} );

	it.each( [
		[ { dimension: 'date' }, /dimension: date cannot be joined across two periods/ ],
		[ { dimension: 'hour' }, /dimension: hour cannot be joined across two periods/ ],
		[ { dimension: '' }, /dimension: required, a non-empty string/ ],
		[ { days: 0 }, /days: must be a whole number from 1 to 180/ ],
		[ { metric: 'position' }, /metric: must be one of clicks, impressions/ ],
		[ { limit: 500 }, /limit: must be a whole number from 1 to 100/ ],
		[ { startDate: '2026-12-01' }, /startDate: not a field of top_movers/ ],
	] )( 'refuses %j before anything reaches Google', async ( args, message ) => {
		const { net, call } = await setup();
		expect( text( await call( 'top_movers', { siteUrl: SITE, ...args } ) ) ).toMatch( message );
		expect( net.calls ).toHaveLength( 0 );
	} );
} );

describe( 'errors and the log', () => {
	it( 'returns Google\'s permission error as a clear tool error', async () => {
		const { logs, call } = await setup( [ [ '/sitemaps/', json( { error: { code: 403, message: 'User does not have sufficient permission for site.', status: 'PERMISSION_DENIED' } }, 403 ) ] ] );
		const result = await call( 'sitemaps_submit', { siteUrl: SITE, feedpath: 'https://example.com/sitemap.xml', confirm: true } );
		expect( result.isError ).toBe( true );
		expect( text( result ) ).toBe( 'sitemaps.submit: Google answered 403 PERMISSION_DENIED: User does not have sufficient permission for site. The service account does not have this permission on the property (a Restricted user can only read).' );
		expect( logs[ 0 ] ).toMatchObject( { ok: false, google: 403 } );
	} );

	it( 'returns a quota error as a clear tool error', async () => {
		const { call } = await setup( [ [ 'index:inspect', json( { error: { code: 429, message: 'Quota exceeded for sc-domain:example.com.', status: 'RESOURCE_EXHAUSTED' } }, 429 ) ] ] );
		const result = await call( 'inspect_url', { siteUrl: SITE, inspectionUrl: 'https://example.com/a' } );
		expect( result.isError ).toBe( true );
		expect( text( result ) ).toMatch( /Google answered 429 RESOURCE_EXHAUSTED: Quota exceeded.*wait before trying again/ );
	} );

	it( 'returns a failure of one period of a comparison as a tool error, not a crash', async () => {
		const { call } = await setup( [ [ 'searchAnalytics/query', ( c ) => ( ( c.body as { endDate: string } ).endDate === '2026-12-10' ? json( { rows: [] } ) : json( { error: { code: 500, message: 'Backend error', status: 'INTERNAL' } }, 500 ) ) ] ] );
		const result = await call( 'top_movers', { siteUrl: SITE } );
		expect( result.isError ).toBe( true );
		expect( text( result ) ).toMatch( /searchanalytics\.query: Google answered 500 INTERNAL: Backend error/ );
	} );

	it( 'never puts a token or key in the log', async () => {
		const { logs, call } = await setup( [ [ 'googleapis.com', json( {} ) ] ] );
		await call( 'sitemaps_list', { siteUrl: SITE } );
		await call( 'sites', {} );
		expect( JSON.stringify( logs ) ).not.toMatch( /google-token|PRIVATE KEY/ );
	} );

	it( 'adds nothing to an error the module has no hint for', async () => {
		const { call } = await setup( [ [ 'sc-domain%3Aexample.com', json( { error: { code: 404, message: 'Not found.', status: 'NOT_FOUND' } }, 404 ) ] ] );
		expect( text( await call( 'sitemaps_list', { siteUrl: SITE } ) ) ).toBe( 'sitemaps.list: Google answered 404 NOT_FOUND: Not found.' );
	} );

	it( 'takes the words for a status from the module the tool belongs to', async () => {
		const hinted: Registry = { 'search-console': ( deps ) => ( { ...AVAILABLE[ 'search-console' ]!( deps ), hint: ( status ) => ( status === 429 ? 'This module counts its quota its own way.' : undefined ) } ) };
		const quota = json( { error: { code: 429, message: 'Quota exceeded.', status: 'RESOURCE_EXHAUSTED' } }, 429 );
		const denied = json( { error: { code: 403, message: 'No.', status: 'PERMISSION_DENIED' } }, 403 );
		const first = await setup( [ [ 'sc-domain%3Aexample.com', quota ] ], {}, hinted );
		expect( text( await first.call( 'sitemaps_list', { siteUrl: SITE } ) ) ).toBe( 'sitemaps.list: Google answered 429 RESOURCE_EXHAUSTED: Quota exceeded. This module counts its quota its own way.' );
		const second = await setup( [ [ 'sc-domain%3Aexample.com', denied ] ], {}, hinted );
		expect( text( await second.call( 'sitemaps_list', { siteUrl: SITE } ) ) ).toBe( 'sitemaps.list: Google answered 403 PERMISSION_DENIED: No.' );
	} );

	it( 'answers an unknown tool with the list', async () => {
		const { call } = await setup();
		expect( text( await call( 'request_indexing', {} ) ) ).toMatch( /Unknown tool "request_indexing"\. Tools: sites, search_analytics/ );
	} );
} );

describe( 'modules', () => {
	it( 'loads exactly what MODULES names, and core after it', async () => {
		const key = await serviceAccountKey();
		for ( const modules of [ 'search-console', ' search-console , search-console ' ] ) {
			expect( loadModules( { serviceAccountKey: key, modules } ).map( ( m ) => m.name ) ).toEqual( [ 'search-console', 'core' ] );
		}
	} );

	it( 'loads every module that answers a question when MODULES is left out, crux only with its key', async () => {
		const key = await serviceAccountKey();
		const names = ( apiKey?: string, modules?: string ): string[] => loadModules( { serviceAccountKey: key, modules, apiKey } ).map( ( m ) => m.name );
		for ( const modules of [ undefined, '', ' , ' ] ) {
			expect( names( undefined, modules ) ).toEqual( [ 'search-console', 'ga4', 'postmaster', 'pagespeed', 'core' ] );
			expect( names( 'test-api-key', modules ) ).toEqual( [ 'search-console', 'ga4', 'postmaster', 'crux', 'pagespeed', 'core' ] );
		}
	} );

	it( 'never has a bonus module on unless MODULES names it, and says how to add it to the others', async () => {
		const bonus: Registry[ string ] = ( deps ) => ( { ...AVAILABLE.pagespeed!( deps ), name: 'bonus', question: undefined, tools: [] } );
		const registry: Registry = { ...AVAILABLE, bonus };
		const { modules, call } = await setup( [], { modules: undefined, apiKey: undefined }, registry );
		expect( modules.map( ( m ) => m.name ) ).toEqual( [ 'search-console', 'ga4', 'postmaster', 'pagespeed', 'core' ] );
		expect( modules.filter( ( m ) => ! m.question ).map( ( m ) => m.name ) ).toEqual( [ 'core' ] );
		const off = ( data( await call( 'access', {} ) ).modules as { on: boolean }[] ).filter( ( m ) => ! m.on );
		expect( off ).toEqual( [
			// Naming crux alone would switch the others off: the key is what it lacks.
			{ module: 'crux', on: false, turnOn: 'Set GOOGLE_API_KEY (an API key from the same Cloud project, restricted to the Chrome UX Report API): crux is then on.' },
			{ module: 'bonus', on: false, turnOn: 'Set MODULES to search-console,ga4,postmaster,pagespeed,bonus and deploy (hosted: MODULES in wrangler.jsonc; local: the MODULES environment variable).' },
		] );
		expect( ( await setup( [], { modules: 'search-console,bonus' }, registry ) ).modules.map( ( m ) => m.name ) ).toEqual( [ 'search-console', 'bonus', 'core' ] );
	} );

	it( 'says that crux needs the key too, when MODULES is set and has neither', async () => {
		const { call } = await setup( [], { apiKey: undefined } );
		const crux = ( data( await call( 'access', {} ) ).modules as { module: string; turnOn?: string }[] ).find( ( m ) => m.module === 'crux' )!;
		expect( crux.turnOn ).toMatch( /^Add crux to MODULES and deploy .* It also needs GOOGLE_API_KEY/ );
	} );

	it( 'does not take core, or a property of every object, as a module name', async () => {
		const key = await serviceAccountKey();
		for ( const name of [ 'core', 'constructor', 'toString', '__proto__' ] ) {
			expect( () => loadModules( { serviceAccountKey: key, modules: name } ), name ).toThrow( `MODULES: "${ name }" is not a module of this version. It has: search-console, ga4, postmaster, crux, pagespeed.` );
		}
	} );

	it( 'gives every module a sentence for the consent page, core excepted', async () => {
		const modules = loadModules( { serviceAccountKey: await serviceAccountKey(), modules: EVERY_MODULE, apiKey: 'test-api-key' } );
		expect( modules.filter( ( m ) => ! m.consent ).map( ( m ) => m.name ) ).toEqual( [ 'core' ] );
	} );

	it( 'says which module this version does not have', async () => {
		const key = await serviceAccountKey();
		expect( () => loadModules( { serviceAccountKey: key, modules: 'search-console,merchant' } ) ).toThrow( 'MODULES: "merchant" is not a module of this version. It has: search-console, ga4, postmaster, crux, pagespeed.' );
	} );

	it( 'says when there is no key, or a bad one', () => {
		expect( () => loadModules( { serviceAccountKey: '' } ) ).toThrow( /GOOGLE_SERVICE_ACCOUNT_KEY is not set/ );
		expect( () => loadModules( { serviceAccountKey: 'not json' } ) ).toThrow( /GOOGLE_SERVICE_ACCOUNT_KEY is not JSON/ );
	} );
} );
