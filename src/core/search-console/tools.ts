// The Search Console tools. Seven are API methods and take those methods'
// own request fields, plus `sites`, which lists the properties. Three
// conveniences (compare_periods, page_history, top_movers) are a few
// search_analytics calls joined together. Every tool but `sites` takes
// siteUrl, and a site the credential cannot read is refused. The five that
// read through one API method also take `fields`, Google's partial response.

import { addDays, daysBetween, settledDate } from '../dates.js';
import { InvalidInput, date, enumOf, fieldsProperty, httpUrl, integer, known, oneOf, selector, text, type Tool } from '../tool.js';
import type { SearchConsole } from './client.js';
import { compareRows, movers, previousPeriod, type Period } from './compare.js';

// How each of Google's fields works, said where the agent picks a value.
// Guidance, not a check: a value is only required to be a non-empty string
// and is sent as given, so one Google adds later works without a release, and
// a combination Google refuses comes back as Google's own 400.
const PASSED = 'Sent to Google as given: a value Google added after this was written works too, and Google\'s error names one it does not take.';
const DIMENSION_GUIDE = [
	'date: one row a day (YYYY-MM-DD, Pacific time).',
	'hour: one row an hour; needs dataState hourly_all and covers about the last ten days.',
	'query: the search words. Not available with scope generativeAi.',
	'page: the full URL.',
	'country: three-letter code (usa).',
	'device: DESKTOP, MOBILE or TABLET.',
	'searchAppearance: the result feature (rich result, video and so on).',
	'brandedClassification: BRANDED or NON_BRANDED; from 2026-02-21, only for eligible top-level properties, and not together with a query filter.',
].join( ' ' );
// A row keyed by a day or an hour never matches a row of another period.
const PER_PERIOD = [ 'date', 'hour' ];

const LIMITS = 'Limits: Search Console keeps about 16 months; the newest two days are usually incomplete; queries asked by very few people are withheld, so rows by query add up to less than the totals. Where Google sends no position (scope generativeAi, type discover or googleNews), position is null.';
const SITE = 'siteUrl is one of the properties the sites tool lists, written exactly as listed.';
const TOP_ROWS = 'Each period is its own top rows by clicks, so something missing from one period (null) either had no impressions or fell below rowLimit there.';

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
						dimension: { type: 'string', description: `query, page, country, device, searchAppearance or brandedClassification. A brandedClassification filter cannot be combined with a query filter. ${ PASSED }` },
						operator: { type: 'string', description: `equals (default), notEquals, contains, notContains, includingRegex or excludingRegex (RE2 syntax). brandedClassification takes equals only. ${ PASSED }` },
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
						dimension: { type: 'string', description: `country or device: the only two Google takes in a filter list today. ${ PASSED }` },
						expressions: { type: 'array', items: { type: 'string' }, description: 'The values, at most 1000: country codes (usa, can) or devices (DESKTOP, MOBILE, TABLET).' },
					},
				},
			},
		},
	},
};
const dimensionsField = ( description: string ): Record<string, unknown> => ( { type: 'array', items: { type: 'string' }, description: `${ description } ${ DIMENSION_GUIDE } ${ PASSED }` } );
const typeField = { type: 'string', description: `Which results. web (default): the All tab of Google Search. image, video, news: those tabs. discover: Discover. googleNews: news.google.com and the Google News app. webMultimodal: Google Lens, Circle to Search and image uploads. discover and googleNews have no position. ${ PASSED }` };
const searchTypeField = { type: 'string', description: 'The older name of type, with the same values. Give one or the other; type is filled with web only when both are left out.' };
const scopeField = { type: 'string', description: `Which part of the results. overall (Google's default): everything, AI features included. generativeAi: only AI Overviews and AI Mode, as clicks, impressions and CTR, from 2026-05-18; only with type web, webMultimodal or discover; no position and no query dimension (no Google API gives per-query or per-citation AI data). ${ PASSED }` };
const aggregationField = { type: 'string', description: `auto (default), byPage (by canonical URL) or byProperty (the whole property), plus byNewsShowcasePanel for googleNews. byProperty cannot be combined with the page dimension or a page filter. ${ PASSED }` };
const dataStateField = { type: 'string', description: `final (default): only days that are finished. all: also the days still being counted, marked in the answer's metadata.firstIncompleteDate. hourly_all: needed for the hour dimension. ${ PASSED }` };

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
			description: `Search Console performance numbers (searchanalytics.query): clicks, impressions, CTR and average position, grouped by any of Google's dimensions (date, hour, query, page, country, device, searchAppearance, brandedClassification), for any search type and scope. The fields are the API's own request body; a value is sent exactly as given. Left out: endDate is two days ago, startDate is 27 days before endDate, type is web (unless searchType is given), rowLimit is 1000. Page through results with startRow (rowLimit at most 25000); an answer with fewer rows than rowLimit is the last page. ${ LIMITS } ${ SITE }`,
			inputSchema: {
				type: 'object',
				additionalProperties: false,
				required: [ 'siteUrl' ],
				properties: {
					siteUrl,
					startDate: { type: 'string', description: 'First day, YYYY-MM-DD (Pacific time, as Search Console counts days).' },
					endDate: { type: 'string', description: 'Last day, YYYY-MM-DD, included.' },
					dimensions: dimensionsField( 'Group by these, in this order. Leave out for one row of totals.' ),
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
			description: `Two periods side by side: search_analytics run once per period and joined on the dimensions, with the change in clicks, impressions, CTR and position for each row. Any dimension but date and hour, which cannot be joined across periods. Left out: dimensions is ["query"], the period is the 28 days ending two days ago, and it is compared with the same number of days just before it. ${ TOP_ROWS } ${ LIMITS } ${ SITE }`,
			inputSchema: {
				type: 'object',
				additionalProperties: false,
				required: [ 'siteUrl' ],
				properties: {
					siteUrl,
					dimensions: dimensionsField( 'What each row is: any dimension but date and hour. Default ["query"].' ),
					startDate: { type: 'string', description: 'First day of the period, YYYY-MM-DD.' },
					endDate: { type: 'string', description: 'Last day of the period, YYYY-MM-DD, included.' },
					compareStartDate: { type: 'string', description: 'First day of the period to compare with. Give both compare dates or neither.' },
					compareEndDate: { type: 'string', description: 'Last day of the period to compare with, included.' },
					type: typeField,
					searchType: searchTypeField,
					scope: scopeField,
					dimensionFilterGroups: filterGroups,
					aggregationType: aggregationField,
					rowLimit: { type: 'integer', minimum: 1, maximum: 25000, description: 'Rows to read from each period. Default 250.' },
					dataState: dataStateField,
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
				return { dimensions: dims, current, previous, rows: compareRows( now_.rows ?? [], then.rows ?? [] ) };
			},
		},
		{
			name: 'page_history',
			description: `One page over time: its clicks, impressions, CTR and position for each day, its totals for the range, and its top queries. Three search_analytics calls filtered to the page. Left out: the range is the 90 days ending two days ago, and queries is 10. A day the page had no impressions has no row. ${ LIMITS } ${ SITE }`,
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
					type: typeField,
					searchType: searchTypeField,
					scope: scopeField,
					dataState: dataStateField,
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
			description: `What gained and what lost the most: the last days against the same number of days before them, for pages, queries or any other dimension but date and hour, by clicks or by impressions. Two search_analytics calls. Left out: dimension is page, days is 7, the period ends two days ago, metric is clicks, limit is 10. ${ TOP_ROWS } ${ LIMITS } ${ SITE }`,
			inputSchema: {
				type: 'object',
				additionalProperties: false,
				required: [ 'siteUrl' ],
				properties: {
					siteUrl,
					dimension: { type: 'string', description: `What moved: page (default), query or any other dimension but date and hour. ${ PASSED }` },
					days: { type: 'integer', minimum: 1, maximum: 180, description: 'Length of each period in days. Default 7.' },
					endDate: { type: 'string', description: 'Last day of the newer period, YYYY-MM-DD. Default two days ago.' },
					metric: { ...enumOf( [ 'clicks', 'impressions' ] ), description: 'What to rank the change by. Default clicks.' },
					limit: { type: 'integer', minimum: 1, maximum: 100, description: 'How many gainers and how many losers. Default 10.' },
					type: typeField,
					searchType: searchTypeField,
					scope: scopeField,
					dimensionFilterGroups: filterGroups,
					rowLimit: { type: 'integer', minimum: 1, maximum: 25000, description: 'Rows to read from each period. Default 1000.' },
					dataState: dataStateField,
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
				return { dimension, metric, current, previous, ...movers( compareRows( now_.rows ?? [], then.rows ?? [] ), metric, limit ) };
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
			name: 'sitemaps_get',
			description: `One submitted sitemap (sitemaps.get): last submitted and downloaded, whether it is still being processed, warnings, errors and URL counts. ${ SITE }`,
			inputSchema: {
				type: 'object',
				additionalProperties: false,
				required: [ 'siteUrl', 'feedpath' ],
				properties: { siteUrl, feedpath: { type: 'string', description: 'The full URL of the sitemap, for example https://example.com/sitemap.xml.' }, fields: fieldsProperty },
			},
			async run( args ) {
				known( args, [ 'siteUrl', 'feedpath', 'fields' ], 'sitemaps_get' );
				const feedpath = text( args.feedpath, 'feedpath' );
				const fields = selector( args.fields );
				return sc.sitemapsGet( await sc.allowed( args.siteUrl ), feedpath, fields );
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
		{
			name: 'site_info',
			description: `One property and the permission level the service account has on it (sites.get): siteRestrictedUser can only read; siteFullUser and siteOwner can also submit sitemaps. ${ SITE }`,
			inputSchema: { type: 'object', additionalProperties: false, required: [ 'siteUrl' ], properties: { siteUrl, fields: fieldsProperty } },
			async run( args ) {
				known( args, [ 'siteUrl', 'fields' ], 'site_info' );
				const fields = selector( args.fields );
				return sc.site( await sc.allowed( args.siteUrl ), fields );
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
