// The Search Console tools. Five are API methods and take those methods'
// own request fields, plus `sites`, which lists the properties. Three
// conveniences (compare_periods, page_history, top_movers) are a few
// search_analytics calls joined together. Every tool but `sites` takes
// siteUrl, and a site the credential cannot read is refused. The three
// that read through one API method also take `fields`, Google's partial
// response.

import { addDays, daysBetween, settledDate } from '../dates.js';
import { InvalidInput, date, enumOf, fieldsProperty, httpUrl, integer, known, oneOf, recipeText, selector, text, type Recipe, type Tool } from '../tool.js';
import type { SearchConsole } from './client.js';
import { compareRows, movers, previousPeriod, totals, type Period } from './compare.js';

// Google's values as its reference spells them today. They are for the
// descriptions only: a value is checked to be a non-empty string and sent as
// given, so one Google adds later works without a release, and Google's own
// 400 says when one is wrong.
const DIMENSIONS = [ 'date', 'hour', 'query', 'page', 'country', 'device', 'searchAppearance', 'brandedClassification' ];
const TYPES = [ 'web', 'image', 'video', 'news', 'discover', 'googleNews', 'webMultimodal' ];
const SCOPES = [ 'overall', 'generativeAi' ];
const AGGREGATIONS = [ 'auto', 'byPage', 'byProperty', 'byNewsShowcasePanel' ];
const DATA_STATES = [ 'final', 'all', 'hourly_all' ];
const OPERATORS = [ 'equals', 'notEquals', 'contains', 'notContains', 'includingRegex', 'excludingRegex' ];
const FILTER_DIMENSIONS = [ 'query', 'page', 'country', 'device', 'searchAppearance', 'brandedClassification' ];
const LIST_DIMENSIONS = [ 'country', 'device' ];
// A row keyed by a day or an hour never matches a row of another period.
const PER_PERIOD = [ 'date', 'hour' ];

const values = ( list: string[] ): string => `Known values: ${ list.join( ', ' ) }; a newer one from Google's reference is passed through.`;

const LIMITS = 'Limits: Search Console keeps about 16 months; the newest two days are usually incomplete; queries asked by very few people are withheld, so rows by query add up to less than the totals. Hourly data (the hour dimension, with dataState hourly_all) covers about the last ten days. The generativeAi scope (AI Overviews and AI Mode) starts 2026-05-18 and has no position and no query dimension. brandedClassification starts 2026-02-21, only for eligible top-level properties, and cannot be combined with a query filter. Position is also absent for discover and googleNews.';
// For the three conveniences: search_analytics has the lists of values and the
// limits, once.
const SAME = 'Values and limits are as in search_analytics; where Google sends no position, it is null.';
const SITE = 'siteUrl is one of the properties the sites tool lists, written exactly as listed.';
const TOP_ROWS = 'Each period is its own top rows by clicks, so something missing from one period (null) either had no impressions or fell below rowLimit there. totals adds up the rows read from each period: a previous total of 0 means that period had no data at all.';

export const RECIPES: Recipe[] = [
	{ ask: 'Which searches bring people', tool: 'search_analytics', args: { dimensions: [ 'query' ] } },
	{ ask: 'Which pages they land on', tool: 'search_analytics', args: { dimensions: [ 'page' ] } },
	{ ask: 'Which searches are rising or falling', tool: 'top_movers', args: { dimension: 'query', days: 28 } },
	{ ask: 'Which pages are rising or falling', tool: 'top_movers', args: { dimension: 'page', days: 28 } },
];

const siteUrl = { type: 'string', description: 'The property, exactly as the sites tool lists it: sc-domain:example.com or https://example.com/.' };

const filterGroups = {
	type: 'array',
	description: 'Filters. Every filter and filter list in a group must match. A group has filters, filterLists or both.',
	items: {
		type: 'object',
		additionalProperties: false,
		properties: {
			groupType: { type: 'string', description: 'Default and, the only one Google has today.' },
			filters: {
				type: 'array',
				description: 'Single-value filters.',
				items: {
					type: 'object',
					additionalProperties: false,
					required: [ 'dimension', 'expression' ],
					properties: {
						dimension: { type: 'string', description: values( FILTER_DIMENSIONS ) },
						operator: { type: 'string', description: `Default equals. The regex operators use RE2 syntax; brandedClassification takes equals only. ${ values( OPERATORS ) }` },
						expression: { type: 'string', description: 'A page is its full URL; a country is its three-letter code (usa); a device is DESKTOP, MOBILE or TABLET; brandedClassification is BRANDED or NON_BRANDED.' },
					},
				},
			},
			filterLists: {
				type: 'array',
				description: 'Multi-value filters: a row matches if its value equals any of the expressions. One dimension cannot be in both filters and filterLists of a request.',
				items: {
					type: 'object',
					additionalProperties: false,
					required: [ 'dimension', 'expressions' ],
					properties: {
						dimension: { type: 'string', description: values( LIST_DIMENSIONS ) },
						expressions: { type: 'array', items: { type: 'string' }, description: 'The values, at most 1000: country codes (usa, can) or devices (DESKTOP, MOBILE, TABLET).' },
					},
				},
			},
		},
	},
};
const typeField = { type: 'string', description: `Which search results. Default web. ${ values( TYPES ) }` };
const searchTypeField = { type: 'string', description: 'The older name of type. type is filled with web only when both are left out.' };
const scopeField = { type: 'string', description: `Within type: overall (Google's default) or generativeAi, the clicks and impressions from AI Overviews and AI Mode as one figure, for web, webMultimodal and discover, with no position. ${ values( SCOPES ) }` };
const aggregationField = { type: 'string', description: `auto (default), byPage or byProperty. byProperty cannot be combined with the page dimension or a page filter. ${ values( AGGREGATIONS ) }` };
const dataStateField = { type: 'string', description: `final (default) leaves out days still being counted; all includes them; hourly_all is needed for the hour dimension. ${ values( DATA_STATES ) }` };

// The same fields on the conveniences, one line each. What is sent and what is
// refused is the same: `shared` and `filters` check them for every tool.
const like = {
	type: { type: 'string', description: 'Which search results, as in search_analytics. Default web.' },
	searchType: { type: 'string', description: 'The older name of type, as in search_analytics.' },
	scope: { type: 'string', description: 'overall or generativeAi, as in search_analytics.' },
	dimensionFilterGroups: { type: 'array', items: { type: 'object' }, description: 'Filters, as in search_analytics, for example [{"filters":[{"dimension":"page","operator":"contains","expression":"/blog/"}]}].' },
	aggregationType: { type: 'string', description: 'How rows are added up, as in search_analytics. Default auto.' },
	dataState: { type: 'string', description: 'Whether days still being counted are included, as in search_analytics. Default final.' },
};

const object = ( value: unknown ): value is Record<string, unknown> => !! value && typeof value === 'object' && ! Array.isArray( value );

function only( value: Record<string, unknown>, fields: string[], at: string ): void {
	const extra = Object.keys( value ).find( ( k ) => ! fields.includes( k ) );
	if ( extra !== undefined ) {
		throw new InvalidInput( `${ at }.${ extra }: not a field. Fields: ${ fields.join( ', ' ) }.` );
	}
}

function list( value: unknown, at: string, shape: string ): unknown[] {
	if ( ! Array.isArray( value ) || value.length === 0 ) {
		throw new InvalidInput( `${ at }: must be a non-empty array of ${ shape }.` );
	}
	return value;
}

function filters( value: unknown ): unknown[] {
	if ( ! Array.isArray( value ) ) {
		throw new InvalidInput( 'dimensionFilterGroups: must be an array of { groupType, filters, filterLists }.' );
	}
	return value.map( ( group: unknown, g ) => {
		const at = `dimensionFilterGroups[${ g }]`;
		if ( ! object( group ) ) {
			throw new InvalidInput( `${ at }: must be an object { groupType, filters, filterLists }.` );
		}
		only( group, [ 'groupType', 'filters', 'filterLists' ], at );
		if ( group.filters === undefined && group.filterLists === undefined ) {
			throw new InvalidInput( `${ at }: needs filters, filterLists or both.` );
		}
		const out: Record<string, unknown> = { groupType: group.groupType === undefined ? 'and' : text( group.groupType, `${ at }.groupType` ) };
		if ( group.filters !== undefined ) {
			out.filters = list( group.filters, `${ at }.filters`, '{ dimension, operator, expression }' ).map( ( filter: unknown, f ) => {
				const where = `${ at }.filters[${ f }]`;
				if ( ! object( filter ) ) {
					throw new InvalidInput( `${ where }: must be an object { dimension, operator, expression }.` );
				}
				only( filter, [ 'dimension', 'operator', 'expression' ], where );
				return {
					dimension: text( filter.dimension, `${ where }.dimension` ),
					operator: filter.operator === undefined ? 'equals' : text( filter.operator, `${ where }.operator` ),
					expression: text( filter.expression, `${ where }.expression` ),
				};
			} );
		}
		if ( group.filterLists !== undefined ) {
			out.filterLists = list( group.filterLists, `${ at }.filterLists`, '{ dimension, expressions }' ).map( ( filterList: unknown, f ) => {
				const where = `${ at }.filterLists[${ f }]`;
				if ( ! object( filterList ) ) {
					throw new InvalidInput( `${ where }: must be an object { dimension, expressions }.` );
				}
				only( filterList, [ 'dimension', 'expressions' ], where );
				return {
					dimension: text( filterList.dimension, `${ where }.dimension` ),
					expressions: list( filterList.expressions, `${ where }.expressions`, 'non-empty strings' ).map( ( e, i ) => text( e, `${ where }.expressions[${ i }]` ) ),
				};
			} );
		}
		return out;
	} );
}

// The dimensions asked for. `joined`: the rows of two periods are joined on
// them, so a day or an hour is refused.
function dimensions( value: unknown, joined = false ): string[] {
	if ( ! Array.isArray( value ) ) {
		throw new InvalidInput( 'dimensions: must be an array, for example ["page","query"].' );
	}
	const dims = value.map( ( d, i ) => perPeriod( text( d, `dimensions[${ i }]` ), `dimensions[${ i }]`, joined ) );
	if ( new Set( dims ).size !== dims.length ) {
		throw new InvalidInput( 'dimensions: each dimension can be listed once.' );
	}
	return dims;
}

function perPeriod( dimension: string, field: string, joined: boolean ): string {
	if ( joined && PER_PERIOD.includes( dimension ) ) {
		throw new InvalidInput( `${ field }: ${ dimension } cannot be joined across two periods. For it, call search_analytics once per period.` );
	}
	return dimension;
}

// The dates of a request: endDate defaults to two days ago, startDate to
// `days` days ending on endDate.
function period( args: Record<string, unknown>, now: number, days: number ): Period {
	const endDate = args.endDate === undefined ? settledDate( now ) : date( args.endDate, 'endDate' );
	const startDate = args.startDate === undefined ? addDays( endDate, -( days - 1 ) ) : date( args.startDate, 'startDate' );
	if ( startDate > endDate ) {
		throw new InvalidInput( `startDate: ${ startDate } is after endDate ${ endDate }.` );
	}
	return { startDate, endDate };
}

// The fields every query shares, checked, with the ones left out filled in.
// A value is sent as given, never changed or checked against a list.
function shared( args: Record<string, unknown>, rowLimit: number ): Record<string, unknown> {
	const body: Record<string, unknown> = {};
	for ( const field of [ 'type', 'searchType', 'scope', 'aggregationType', 'dataState' ] ) {
		if ( args[ field ] !== undefined ) {
			body[ field ] = text( args[ field ], field );
		}
	}
	// searchType is the older name of type: fill neither when it is given.
	if ( body.type === undefined && body.searchType === undefined ) {
		body.type = 'web';
	}
	body.rowLimit = args.rowLimit === undefined ? rowLimit : integer( args.rowLimit, 'rowLimit', 1, 25000 );
	if ( args.dimensionFilterGroups !== undefined ) {
		body.dimensionFilterGroups = filters( args.dimensionFilterGroups );
	}
	return body;
}

const QUERY_FIELDS = [ 'siteUrl', 'startDate', 'endDate', 'dimensions', 'type', 'searchType', 'scope', 'dimensionFilterGroups', 'aggregationType', 'rowLimit', 'startRow', 'dataState', 'fields' ];
// Checks a searchanalytics.query request body and fills the fields left out.
// Errors name the field as Google names it. `fields` is checked here and
// travels in the URL, not in the body.
export function searchAnalyticsBody( args: Record<string, unknown>, now: number ): Record<string, unknown> {
	known( args, QUERY_FIELDS, 'search_analytics' );
	selector( args.fields );
	const body: Record<string, unknown> = { ...period( args, now, 28 ) };
	if ( args.dimensions !== undefined ) {
		body.dimensions = dimensions( args.dimensions );
	}
	Object.assign( body, shared( args, 1000 ) );
	if ( args.startRow !== undefined ) {
		body.startRow = integer( args.startRow, 'startRow', 0, Number.MAX_SAFE_INTEGER );
	}
	return body;
}

const pageFilter = ( page: string ): unknown[] => [ { groupType: 'and', filters: [ { dimension: 'page', operator: 'equals', expression: page } ] } ];

export function tools( sc: SearchConsole, { allowWrites }: { allowWrites: boolean } ): { tools: Tool[]; off: Record<string, string> } {
	const all: Tool[] = [
		{
			name: 'sites',
			description: 'The Search Console properties this deployment can read (sites.list), each with its permission level: siteRestrictedUser can only read; siteFullUser and siteOwner can also submit sitemaps; siteUnverifiedUser cannot be read. Call this first: every other tool takes one of these as siteUrl, and refuses any other site.',
			inputSchema: { type: 'object', additionalProperties: false, properties: {} },
			async run( args ) {
				known( args, [], 'sites' );
				return { siteEntry: await sc.sites() };
			},
		},
		{
			name: 'search_analytics',
			description: `Search Console performance numbers (searchanalytics.query): clicks, impressions, CTR and average position, grouped by any of Google's dimensions (date, hour, query, page, country, device, searchAppearance, brandedClassification), for any search type and scope. The fields are the API's own request body; a value is sent exactly as given. Left out: endDate is two days ago, startDate is 27 days before endDate, type is web (unless searchType is given), rowLimit is 1000. Page through results with startRow (rowLimit at most 25000); an answer with fewer rows than rowLimit is the last page. Rows come by clicks, most first, and rows with the same clicks in no set order: with few clicks, read every row before ranking by impressions. ${ recipeText( RECIPES, 'search_analytics' ) } For what is rising or falling, use top_movers; for one page over time, page_history; for two periods side by side, compare_periods. ${ LIMITS } ${ SITE }`,
			inputSchema: {
				type: 'object',
				additionalProperties: false,
				required: [ 'siteUrl' ],
				properties: {
					siteUrl,
					startDate: { type: 'string', description: 'First day, YYYY-MM-DD (Pacific time, as Search Console counts days).' },
					endDate: { type: 'string', description: 'Last day, YYYY-MM-DD, included.' },
					dimensions: { type: 'array', items: { type: 'string' }, description: `Group by these, in this order. Leave out for one row of totals. ${ values( DIMENSIONS ) }` },
					type: typeField,
					searchType: searchTypeField,
					scope: scopeField,
					dimensionFilterGroups: filterGroups,
					aggregationType: aggregationField,
					rowLimit: { type: 'integer', minimum: 1, maximum: 25000, description: 'Rows to return. Default 1000.' },
					startRow: { type: 'integer', minimum: 0, description: 'Zero-based row to start from, for paging.' },
					dataState: dataStateField,
					fields: fieldsProperty,
				},
			},
			async run( args, now ) {
				const body = searchAnalyticsBody( args, now );
				return sc.searchAnalytics( await sc.allowed( args.siteUrl ), body, selector( args.fields ) );
			},
		},
		{
			name: 'compare_periods',
			description: `Two periods side by side: search_analytics run once per period and joined on the dimensions, with the change in clicks, impressions, CTR and position for each row. Any dimension but date and hour, which cannot be joined across periods. Left out: dimensions is ["query"], the period is the 28 days ending two days ago, and it is compared with the same number of days just before it. ${ TOP_ROWS } ${ SAME } ${ SITE }`,
			inputSchema: {
				type: 'object',
				additionalProperties: false,
				required: [ 'siteUrl' ],
				properties: {
					siteUrl,
					dimensions: { type: 'array', items: { type: 'string' }, description: 'What each row is: any dimension of search_analytics but date and hour. Default ["query"].' },
					startDate: { type: 'string', description: 'First day of the period, YYYY-MM-DD.' },
					endDate: { type: 'string', description: 'Last day of the period, YYYY-MM-DD, included.' },
					compareStartDate: { type: 'string', description: 'First day of the period to compare with. Give both compare dates or neither.' },
					compareEndDate: { type: 'string', description: 'Last day of the period to compare with, included.' },
					type: like.type,
					searchType: like.searchType,
					scope: like.scope,
					dimensionFilterGroups: like.dimensionFilterGroups,
					aggregationType: like.aggregationType,
					rowLimit: { type: 'integer', minimum: 1, maximum: 25000, description: 'Rows to read from each period. Default 250.' },
					dataState: like.dataState,
				},
			},
			async run( args, now ) {
				known( args, [ 'siteUrl', 'dimensions', 'startDate', 'endDate', 'compareStartDate', 'compareEndDate', 'type', 'searchType', 'scope', 'dimensionFilterGroups', 'aggregationType', 'rowLimit', 'dataState' ], 'compare_periods' );
				const current = period( args, now, 28 );
				if ( ( args.compareStartDate === undefined ) !== ( args.compareEndDate === undefined ) ) {
					throw new InvalidInput( 'compareStartDate, compareEndDate: give both or neither.' );
				}
				const previous = args.compareStartDate === undefined
					? previousPeriod( current )
					: { startDate: date( args.compareStartDate, 'compareStartDate' ), endDate: date( args.compareEndDate, 'compareEndDate' ) };
				if ( previous.startDate > previous.endDate ) {
					throw new InvalidInput( `compareStartDate: ${ previous.startDate } is after compareEndDate ${ previous.endDate }.` );
				}
				const dims = args.dimensions === undefined ? [ 'query' ] : dimensions( args.dimensions, true );
				if ( dims.length === 0 ) {
					throw new InvalidInput( 'dimensions: at least one. For totals, call search_analytics once per period.' );
				}
				const rest = { dimensions: dims, ...shared( args, 250 ) };
				const site = await sc.allowed( args.siteUrl );
				const [ now_, then ] = await Promise.all( [ sc.searchAnalytics( site, { ...current, ...rest } ), sc.searchAnalytics( site, { ...previous, ...rest } ) ] );
				return { dimensions: dims, current, previous, totals: totals( now_.rows ?? [], then.rows ?? [] ), rows: compareRows( now_.rows ?? [], then.rows ?? [] ) };
			},
		},
		{
			name: 'page_history',
			description: `One page over time: its clicks, impressions, CTR and position for each day, its totals for the range, and its top queries. Three search_analytics calls filtered to the page. Left out: the range is the 90 days ending two days ago, and queries is 10. A day the page had no impressions has no row. ${ SAME } ${ SITE }`,
			inputSchema: {
				type: 'object',
				additionalProperties: false,
				required: [ 'siteUrl', 'page' ],
				properties: {
					siteUrl,
					page: { type: 'string', description: 'The full URL of the page, as Search Console reports it.' },
					startDate: { type: 'string', description: 'First day, YYYY-MM-DD.' },
					endDate: { type: 'string', description: 'Last day, YYYY-MM-DD, included.' },
					queries: { type: 'integer', minimum: 0, maximum: 1000, description: 'How many of the page\'s top queries to include. Default 10; 0 for none.' },
					type: like.type,
					searchType: like.searchType,
					scope: like.scope,
					dataState: like.dataState,
				},
			},
			async run( args, now ) {
				known( args, [ 'siteUrl', 'page', 'startDate', 'endDate', 'queries', 'type', 'searchType', 'scope', 'dataState' ], 'page_history' );
				const page = httpUrl( args.page, 'page' );
				const range = period( args, now, 90 );
				const top = args.queries === undefined ? 10 : integer( args.queries, 'queries', 0, 1000 );
				const { rowLimit: _, ...rest } = shared( args, 1 );
				const base = { ...range, ...rest, dimensionFilterGroups: pageFilter( page ) };
				const site = await sc.allowed( args.siteUrl );
				const [ days, totals, queries ] = await Promise.all( [
					sc.searchAnalytics( site, { ...base, dimensions: [ 'date' ], rowLimit: Math.max( 1, daysBetween( range.startDate, range.endDate ) ) } ),
					sc.searchAnalytics( site, { ...base, rowLimit: 1 } ),
					top ? sc.searchAnalytics( site, { ...base, dimensions: [ 'query' ], rowLimit: top } ) : Promise.resolve( { rows: [] } ),
				] );
				const total = totals.rows?.[ 0 ];
				return {
					page,
					...range,
					totals: total ? { clicks: total.clicks, impressions: total.impressions, ctr: total.ctr, position: total.position ?? null } : { clicks: 0, impressions: 0, ctr: 0, position: 0 },
					days: ( days.rows ?? [] ).map( ( r ) => ( { date: r.keys?.[ 0 ] ?? '', clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position ?? null } ) ).sort( ( a, b ) => ( a.date < b.date ? -1 : 1 ) ),
					queries: ( queries.rows ?? [] ).map( ( r ) => ( { query: r.keys?.[ 0 ] ?? '', clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position ?? null } ) ),
				};
			},
		},
		{
			name: 'top_movers',
			description: `What gained and what lost the most: the last days against the same number of days before them, for pages, queries or any other dimension but date and hour, by clicks or by impressions. Two search_analytics calls. Left out: dimension is page, days is 7, the period ends two days ago, metric is clicks, limit is 10. Empty up and down with no clicks in totals means nothing could move by clicks: ask again with metric: impressions. ${ recipeText( RECIPES, 'top_movers' ) } ${ TOP_ROWS } ${ SAME } ${ SITE }`,
			inputSchema: {
				type: 'object',
				additionalProperties: false,
				required: [ 'siteUrl' ],
				properties: {
					siteUrl,
					dimension: { type: 'string', description: 'What moved: any dimension of search_analytics but date and hour. Default page.' },
					days: { type: 'integer', minimum: 1, maximum: 180, description: 'Length of each period in days. Default 7.' },
					endDate: { type: 'string', description: 'Last day of the newer period, YYYY-MM-DD. Default two days ago.' },
					metric: { ...enumOf( [ 'clicks', 'impressions' ] ), description: 'What to rank the change by. Default clicks.' },
					limit: { type: 'integer', minimum: 1, maximum: 100, description: 'How many gainers and how many losers. Default 10.' },
					type: like.type,
					searchType: like.searchType,
					scope: like.scope,
					dimensionFilterGroups: like.dimensionFilterGroups,
					rowLimit: { type: 'integer', minimum: 1, maximum: 25000, description: 'Rows to read from each period. Default 1000.' },
					dataState: like.dataState,
				},
			},
			async run( args, now ) {
				known( args, [ 'siteUrl', 'dimension', 'days', 'endDate', 'metric', 'limit', 'type', 'searchType', 'scope', 'dimensionFilterGroups', 'rowLimit', 'dataState' ], 'top_movers' );
				const dimension = args.dimension === undefined ? 'page' : perPeriod( text( args.dimension, 'dimension' ), 'dimension', true );
				const days = args.days === undefined ? 7 : integer( args.days, 'days', 1, 180 );
				const metric = ( args.metric === undefined ? 'clicks' : oneOf( args.metric, [ 'clicks', 'impressions' ], 'metric' ) ) as 'clicks' | 'impressions';
				const limit = args.limit === undefined ? 10 : integer( args.limit, 'limit', 1, 100 );
				const current = period( { endDate: args.endDate }, now, days );
				const previous = previousPeriod( current );
				const rest = { dimensions: [ dimension ], ...shared( args, 1000 ) };
				const site = await sc.allowed( args.siteUrl );
				const [ now_, then ] = await Promise.all( [ sc.searchAnalytics( site, { ...current, ...rest } ), sc.searchAnalytics( site, { ...previous, ...rest } ) ] );
				return { dimension, metric, current, previous, totals: totals( now_.rows ?? [], then.rows ?? [] ), ...movers( compareRows( now_.rows ?? [], then.rows ?? [] ), metric, limit ) };
			},
		},
		{
			name: 'inspect_url',
			description: `What Google's index knows about one URL of a property (urlInspection.index.inspect): index verdict and coverage state, the canonical Google chose and the one the page declares, last crawl time and how it was fetched, robots.txt state, referring URLs and sitemaps, and rich results found. It reports the indexed version, not a live test. Limits: about 2,000 inspections a day and 600 a minute per property. "Request indexing" is not in the API: that button exists only in the Search Console website. ${ SITE }`,
			inputSchema: {
				type: 'object',
				additionalProperties: false,
				required: [ 'siteUrl', 'inspectionUrl' ],
				properties: {
					siteUrl,
					inspectionUrl: { type: 'string', description: 'The full URL to inspect. It must belong to the property.' },
					languageCode: { type: 'string', description: 'Language of the messages in the answer, as BCP-47 (default en-US).' },
					fields: fieldsProperty,
				},
			},
			async run( args ) {
				known( args, [ 'siteUrl', 'inspectionUrl', 'languageCode', 'fields' ], 'inspect_url' );
				const url = httpUrl( args.inspectionUrl, 'inspectionUrl' );
				const language = args.languageCode === undefined ? undefined : text( args.languageCode, 'languageCode' );
				const fields = selector( args.fields );
				return sc.inspectUrl( await sc.allowed( args.siteUrl ), url, language, fields );
			},
		},
		{
			name: 'sitemaps_list',
			description: `The sitemaps submitted for a property (sitemaps.list), with when each was last submitted and downloaded, warnings, errors and how many URLs it holds. ${ SITE }`,
			inputSchema: {
				type: 'object',
				additionalProperties: false,
				required: [ 'siteUrl' ],
				properties: { siteUrl, sitemapIndex: { type: 'string', description: 'The URL of a sitemap index, to list only the sitemaps inside it.' }, fields: fieldsProperty },
			},
			async run( args ) {
				known( args, [ 'siteUrl', 'sitemapIndex', 'fields' ], 'sitemaps_list' );
				const index = args.sitemapIndex === undefined ? undefined : text( args.sitemapIndex, 'sitemapIndex' );
				const fields = selector( args.fields );
				return sc.sitemapsList( await sc.allowed( args.siteUrl ), index, fields );
			},
		},
		{
			name: 'sitemaps_submit',
			write: true,
			description: `Submit a sitemap for a property (sitemaps.submit). This changes Search Console: it refuses to run unless confirm is true, and Google refuses it unless the service account is a Full user of the property. ${ SITE }`,
			inputSchema: {
				type: 'object',
				additionalProperties: false,
				required: [ 'siteUrl', 'feedpath' ],
				properties: {
					siteUrl,
					feedpath: { type: 'string', description: 'The full URL of the sitemap to submit.' },
					confirm: { type: 'boolean', description: 'Must be true for the submission to happen. Ask the person first.' },
				},
			},
			async run( args ) {
				known( args, [ 'siteUrl', 'feedpath', 'confirm' ], 'sitemaps_submit' );
				const feedpath = text( args.feedpath, 'feedpath' );
				const site = await sc.allowed( args.siteUrl );
				await sc.sitemapsSubmit( site, feedpath );
				return { siteUrl: site, submitted: feedpath };
			},
		},
		{
			name: 'sitemaps_delete',
			write: true,
			destructive: true,
			description: `Remove a sitemap from a property's list (sitemaps.delete). It does not delete the file from the site. This changes Search Console: it refuses to run unless confirm is true, and Google refuses it unless the service account is a Full user of the property. ${ SITE }`,
			inputSchema: {
				type: 'object',
				additionalProperties: false,
				required: [ 'siteUrl', 'feedpath' ],
				properties: {
					siteUrl,
					feedpath: { type: 'string', description: 'The full URL of the sitemap to remove.' },
					confirm: { type: 'boolean', description: 'Must be true for the removal to happen. Ask the person first.' },
				},
			},
			async run( args ) {
				known( args, [ 'siteUrl', 'feedpath', 'confirm' ], 'sitemaps_delete' );
				const feedpath = text( args.feedpath, 'feedpath' );
				const site = await sc.allowed( args.siteUrl );
				await sc.sitemapsDelete( site, feedpath );
				return { siteUrl: site, deleted: feedpath };
			},
		},
	];

	if ( allowWrites ) {
		return { tools: all, off: {} };
	}
	// Removing is off unless the deployment says ALLOW_WRITES=true.
	return {
		tools: all.filter( ( t ) => ! t.destructive ),
		off: Object.fromEntries( all.filter( ( t ) => t.destructive ).map( ( t ) => [ t.name, `${ t.name } is switched off in this deployment and was not run. Whoever runs the deployment can switch it on with ALLOW_WRITES=true.` ] ) ),
	};
}
