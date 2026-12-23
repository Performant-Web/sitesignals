// The ga4 tools. Every one but ga4_properties is one API method on one
// property and takes that method's own request fields. Only their shape is
// checked here (an array is an array, a flag a boolean); what is inside them,
// such as dimension and metric names, filters, pivots and funnel steps, goes
// to Google as given, because names differ per property and Google adds new
// ones. Google's own error says when one is wrong.

import { InvalidInput, fieldsProperty, known, selector, text, type Tool } from '../tool.js';
import { ADMIN, DATA, type Ga4 } from './client.js';

type Kind = 'array' | 'object' | 'boolean' | 'int64' | 'int32' | 'string';

// Every request field any tool takes: its shape, and what the agent is told.
const FIELDS: Record<string, { kind: Kind; description: string }> = {
	dimensions: { kind: 'array', description: 'The dimensions, as objects: [{"name":"pagePath"},{"name":"sessionDefaultChannelGroup"}]. Names differ per property (custom dimensions too): ga4_metadata lists them, ga4_check_compatibility says which combine.' },
	metrics: { kind: 'array', description: 'The metrics, as objects: [{"name":"sessions"},{"name":"keyEvents"}]. ga4_metadata lists the names this property has.' },
	dateRanges: { kind: 'array', description: 'The periods: [{"startDate":"2026-11-01","endDate":"2026-11-30"}], dates as YYYY-MM-DD, NdaysAgo, yesterday or today; several give each row a dateRange. Left out, with no cohortSpec: [{"startDate":"28daysAgo","endDate":"yesterday"}].' },
	dimensionFilter: { kind: 'object', description: 'A FilterExpression on dimensions: {"filter":{"fieldName":"country","stringFilter":{"value":"Canada"}}}, or andGroup, orGroup, notExpression. Also inListFilter, numericFilter, betweenFilter, emptyFilter.' },
	metricFilter: { kind: 'object', description: 'A FilterExpression on metrics, applied after the rows are added up: {"filter":{"fieldName":"sessions","numericFilter":{"operation":"GREATER_THAN","value":{"int64Value":"10"}}}}.' },
	offset: { kind: 'int64', description: 'The first row to return, counted from 0, for paging. A whole number or a string of digits.' },
	limit: { kind: 'int64', description: 'How many rows to return: Google\'s default is 10,000, its most 250,000. A whole number or a string of digits. rowCount in the answer is the total.' },
	metricAggregations: { kind: 'array', description: 'Totals to add, as strings: TOTAL, MINIMUM, MAXIMUM, COUNT. They come back as rows whose dimension values are RESERVED_TOTAL and so on.' },
	orderBys: { kind: 'array', description: 'The order: [{"metric":{"metricName":"sessions"},"desc":true}] or [{"dimension":{"dimensionName":"date"}}].' },
	currencyCode: { kind: 'string', description: 'An ISO 4217 code such as USD. Left out: the property\'s currency.' },
	cohortSpec: { kind: 'object', description: 'A cohort report\'s cohorts, ranges and settings; the cohort dimension must then be in dimensions. With it, dateRanges is not filled in.' },
	keepEmptyRows: { kind: 'boolean', description: 'true also returns rows whose metrics are all 0.' },
	returnPropertyQuota: { kind: 'boolean', description: 'true adds propertyQuota to the answer: what is left of this property\'s quota after this request.' },
	comparisons: { kind: 'array', description: 'Comparisons, each {"name":…,"dimensionFilter":…} or {"comparison":"comparisons/…"} for a saved one; the comparison dimension says which row is which.' },
	pivots: { kind: 'array', description: 'How the dimensions are laid out: [{"fieldNames":["country"],"limit":5},{"fieldNames":["deviceCategory"],"limit":3}]. Every dimension must be used by a pivot, a filter or an order; each pivot needs a limit.' },
	minuteRanges: { kind: 'array', description: 'The minutes to read: [{"startMinutesAgo":29,"endMinutesAgo":0}]. Left out: the last 30 minutes. A standard property reaches back 30 minutes, a 360 property 60.' },
	funnel: { kind: 'object', description: 'The funnel: {"steps":[{"name":"Viewed pricing","filterExpression":{"funnelEventFilter":{"eventName":"view_pricing"}}},…]}. Google requires it. isOpenFunnel true lets people enter at any step.' },
	funnelBreakdown: { kind: 'object', description: 'Splits each step by a dimension: {"breakdownDimension":{"name":"deviceCategory"},"limit":5}.' },
	funnelNextAction: { kind: 'object', description: 'Adds what people did next after each step: {"nextActionDimension":{"name":"eventName"},"limit":5}.' },
	funnelVisualizationType: { kind: 'string', description: 'STANDARD_FUNNEL (the default) or TRENDED_FUNNEL (the steps over time).' },
	segments: { kind: 'array', description: 'Segments of users, sessions or events; the funnel is worked out in each.' },
	compatibilityFilter: { kind: 'string', description: 'COMPATIBLE or INCOMPATIBLE: only the dimensions and metrics with that compatibility come back.' },
	pageSize: { kind: 'int32', description: 'At most this many on a page: Google\'s default is 50, its most 200.' },
	pageToken: { kind: 'string', description: 'The nextPageToken of the page before, for the next one.' },
};

const REPORT = [ 'dimensions', 'metrics', 'dateRanges', 'dimensionFilter', 'metricFilter', 'offset', 'limit', 'metricAggregations', 'orderBys', 'currencyCode', 'cohortSpec', 'keepEmptyRows', 'returnPropertyQuota', 'comparisons' ];
const PIVOT = [ 'dimensions', 'metrics', 'dateRanges', 'pivots', 'dimensionFilter', 'metricFilter', 'currencyCode', 'cohortSpec', 'keepEmptyRows', 'returnPropertyQuota', 'comparisons' ];
const REALTIME = [ 'dimensions', 'metrics', 'dimensionFilter', 'metricFilter', 'limit', 'metricAggregations', 'orderBys', 'returnPropertyQuota', 'minuteRanges' ];
const FUNNEL = [ 'dateRanges', 'funnel', 'funnelBreakdown', 'funnelNextAction', 'funnelVisualizationType', 'segments', 'limit', 'dimensionFilter', 'returnPropertyQuota' ];
const COMPATIBILITY = [ 'dimensions', 'metrics', 'dimensionFilter', 'metricFilter', 'compatibilityFilter' ];
const PAGED = [ 'pageSize', 'pageToken' ];

const DEFAULT_RANGE = [ { startDate: '28daysAgo', endDate: 'yesterday' } ];
const DIGITS = /^\d+$/;

// The shape of one field, by its name; what is inside it is Google's to judge.
function shaped( value: unknown, kind: Kind, at: string ): void {
	const fail = ( must: string ): never => {
		throw new InvalidInput( `${ at }: must be ${ must }; got ${ JSON.stringify( value ) }.` );
	};
	switch ( kind ) {
		case 'array':
			if ( ! Array.isArray( value ) ) {
				fail( 'an array' );
			}
			return;
		case 'object':
			if ( ! value || typeof value !== 'object' || Array.isArray( value ) ) {
				fail( 'an object' );
			}
			return;
		case 'boolean':
			if ( typeof value !== 'boolean' ) {
				fail( 'true or false' );
			}
			return;
		case 'int64':
			if ( ! ( typeof value === 'number' && Number.isSafeInteger( value ) && value >= 0 ) && ! ( typeof value === 'string' && DIGITS.test( value ) ) ) {
				fail( 'a whole number, or a string of digits' );
			}
			return;
		case 'int32':
			if ( ! ( typeof value === 'number' && Number.isInteger( value ) && value >= 0 && value <= 2 ** 31 - 1 ) ) {
				fail( 'a whole number' );
			}
			return;
		case 'string':
			text( value, at );
	}
}

// The request body: every field as given, `property` and `fields` left out
// (they go in the URL), and dateRanges filled where the method has it and
// neither it nor cohortSpec was given.
function body( args: Record<string, unknown>, fields: string[], tool: string, at = '' ): Record<string, unknown> {
	const sent: Record<string, unknown> = {};
	for ( const [ key, value ] of Object.entries( args ) ) {
		if ( key === 'property' || key === 'fields' ) {
			continue;
		}
		if ( ! fields.includes( key ) ) {
			throw new InvalidInput( `${ at }${ key }: not a field of ${ tool }. Fields: ${ [ 'property', ...fields ].join( ', ' ) }.` );
		}
		shaped( value, FIELDS[ key ]!.kind, `${ at }${ key }` );
		sent[ key ] = value;
	}
	if ( fields.includes( 'dateRanges' ) && sent.dateRanges === undefined && sent.cohortSpec === undefined ) {
		sent.dateRanges = structuredClone( DEFAULT_RANGE );
	}
	return sent;
}

// A batch: each entry is checked as the single tool's arguments would be, and
// one that names another property is refused, so a batch cannot step around
// the gate.
function batch( args: Record<string, unknown>, fields: string[], single: string ): Record<string, unknown> {
	const requests = args.requests;
	if ( ! Array.isArray( requests ) || ! requests.length ) {
		throw new InvalidInput( `requests: required, a non-empty array of ${ single } requests (Google takes up to 5); got ${ JSON.stringify( requests ) }.` );
	}
	return {
		requests: requests.map( ( entry: unknown, i ) => {
			const at = `requests[${ i }].`;
			if ( ! entry || typeof entry !== 'object' || Array.isArray( entry ) ) {
				throw new InvalidInput( `requests[${ i }]: must be an object with the fields of ${ single }.` );
			}
			const request = entry as Record<string, unknown>;
			if ( request.property !== undefined && request.property !== args.property ) {
				throw new InvalidInput( `${ at }property: ${ JSON.stringify( request.property ) } is not the batch's property ${ JSON.stringify( args.property ) }. A batch reads one property: leave property out of each request, or call once per property.` );
			}
			if ( request.fields !== undefined ) {
				throw new InvalidInput( `${ at }fields: not a field of a request in a batch; give fields once, beside requests.` );
			}
			const sent = body( request, fields, single, at );
			// A property it was given, equal to the batch's, goes along as given.
			return request.property === undefined ? sent : { property: request.property, ...sent };
		} ),
	};
}

const PROPERTY = { type: 'string', description: 'The GA4 property, as ga4_properties lists it: properties/ and its number, for example properties/123456.' };
const schemaOf = ( fields: string[], extra: Record<string, unknown> = {} ): Record<string, unknown> => ( {
	type: 'object',
	additionalProperties: false,
	required: [ 'property', ...Object.keys( extra ).filter( ( key ) => key === 'requests' ) ],
	properties: {
		property: PROPERTY,
		...Object.fromEntries( fields.map( ( name ) => {
			const { kind, description } = FIELDS[ name ]!;
			const type = { array: 'array', object: 'object', boolean: 'boolean', int64: [ 'integer', 'string' ], int32: 'integer', string: 'string' }[ kind ];
			return [ name, { type, description } ];
		} ) ),
		...extra,
		fields: fieldsProperty,
	},
} );

const NAMES = 'Dimension and metric names are the property\'s own: ga4_metadata lists them, and ga4_check_compatibility says which combine. Values are sent as given; a name or combination Google refuses comes back as Google\'s error.';
const QUOTA = 'Each report costs tokens from the property\'s quota (a standard property has 200,000 a day, 40,000 an hour, 14,000 an hour from one Cloud project such as this deployment\'s, and 10 requests at once); returnPropertyQuota: true shows what is left.';
const DATES = 'Left out, with no cohortSpec, dateRanges is the last 28 days to yesterday.';

interface Spec {
	name: string;
	description: string;
	method: 'GET' | 'POST';
	base: string;
	path: string;
	what: string;
	fields: string[];
	// A batch of single requests with these fields.
	batchOf?: string;
}

const SPECS: Spec[] = [
	{ name: 'ga4_run_report', what: 'properties.runReport', method: 'POST', base: `${ DATA }/v1beta`, path: ':runReport', fields: REPORT,
		description: `A GA4 report (Data API runReport): the metrics, by the dimensions, for the date ranges, filtered and ordered as asked. The fields are the API's own request body. ${ DATES } ${ NAMES } ${ QUOTA }` },
	{ name: 'ga4_batch_run_reports', what: 'properties.batchRunReports', method: 'POST', base: `${ DATA }/v1beta`, path: ':batchRunReports', fields: REPORT, batchOf: 'ga4_run_report',
		description: `Several GA4 reports on one property in one call (Data API batchRunReports; Google takes up to 5). Each entry of requests has the fields of ga4_run_report; ${ DATES.replace( 'Left out', 'in each, left out' ) } ${ NAMES }` },
	{ name: 'ga4_run_pivot_report', what: 'properties.runPivotReport', method: 'POST', base: `${ DATA }/v1beta`, path: ':runPivotReport', fields: PIVOT,
		description: `A GA4 pivot report (Data API runPivotReport): the dimensions laid out as pivots, like a spreadsheet's pivot table. Paging is per pivot (its offset and limit). ${ DATES } ${ NAMES } ${ QUOTA }` },
	{ name: 'ga4_batch_run_pivot_reports', what: 'properties.batchRunPivotReports', method: 'POST', base: `${ DATA }/v1beta`, path: ':batchRunPivotReports', fields: PIVOT, batchOf: 'ga4_run_pivot_report',
		description: `Several GA4 pivot reports on one property in one call (Data API batchRunPivotReports; Google takes up to 5). Each entry of requests has the fields of ga4_run_pivot_report. ${ NAMES }` },
	{ name: 'ga4_run_realtime_report', what: 'properties.runRealtimeReport', method: 'POST', base: `${ DATA }/v1beta`, path: ':runRealtimeReport', fields: REALTIME,
		description: `GA4 realtime numbers (Data API runRealtimeReport): the last 30 minutes by default (60 on a 360 property). It takes its own, shorter list of dimensions and metrics (Google's Realtime API schema, not what ga4_metadata lists); Google's error names one it does not take. Values are sent as given.` },
	{ name: 'ga4_run_funnel_report', what: 'properties.runFunnelReport', method: 'POST', base: `${ DATA }/v1alpha`, path: ':runFunnelReport', fields: FUNNEL,
		description: `A GA4 funnel (Data API v1alpha runFunnelReport): how many people completed each step, and where they dropped off. The answer has a funnel table and a funnel visualization. v1alpha: Google may change it. ${ DATES } ${ NAMES }` },
	{ name: 'ga4_check_compatibility', what: 'properties.checkCompatibility', method: 'POST', base: `${ DATA }/v1beta`, path: ':checkCompatibility', fields: COMPATIBILITY,
		description: 'Which dimensions and metrics can be added to a report (Data API checkCompatibility): give the report\'s dimensions, metrics and filters, and Google lists every dimension and metric as COMPATIBLE or INCOMPATIBLE with them. Costs no report quota.' },
	{ name: 'ga4_metadata', what: 'properties.getMetadata', method: 'GET', base: `${ DATA }/v1beta`, path: '/metadata', fields: [],
		description: 'Every dimension and metric this property has (Data API getMetadata), its custom ones included, with each one\'s API name, description and category. The names to use in the report tools.' },
	{ name: 'ga4_quotas', what: 'properties.getPropertyQuotasSnapshot', method: 'GET', base: `${ DATA }/v1alpha`, path: '/propertyQuotasSnapshot', fields: [],
		description: 'What is left of this property\'s Data API quotas right now (v1alpha getPropertyQuotasSnapshot): tokens per day and per hour, requests at once, and the others. v1alpha: Google may change it.' },
	{ name: 'ga4_property', what: 'properties.get', method: 'GET', base: ADMIN, path: '', fields: [],
		description: 'The property\'s settings (Admin API properties.get): its name, time zone, currency, industry, service level and when it was created.' },
	{ name: 'ga4_data_retention', what: 'properties.getDataRetentionSettings', method: 'GET', base: ADMIN, path: '/dataRetentionSettings', fields: [],
		description: 'How long the property keeps event and user data (Admin API getDataRetentionSettings). Explorations cannot reach further back than this; standard reports are not limited by it.' },
	{ name: 'ga4_data_streams', what: 'properties.dataStreams.list', method: 'GET', base: ADMIN, path: '/dataStreams', fields: PAGED,
		description: 'The property\'s data streams (Admin API dataStreams.list): its websites and apps, with each one\'s measurement ID or app ID.' },
	{ name: 'ga4_key_events', what: 'properties.keyEvents.list', method: 'GET', base: ADMIN, path: '/keyEvents', fields: PAGED,
		description: 'The events this property counts as key events, formerly conversions (Admin API keyEvents.list).' },
	{ name: 'ga4_custom_dimensions', what: 'properties.customDimensions.list', method: 'GET', base: ADMIN, path: '/customDimensions', fields: PAGED,
		description: 'The property\'s custom dimensions (Admin API customDimensions.list): each one\'s parameter, scope and display name. In reports they are named customEvent:<parameter> or customUser:<parameter>, as ga4_metadata lists them.' },
	{ name: 'ga4_custom_metrics', what: 'properties.customMetrics.list', method: 'GET', base: ADMIN, path: '/customMetrics', fields: PAGED,
		description: 'The property\'s custom metrics (Admin API customMetrics.list): each one\'s parameter, unit and display name.' },
	{ name: 'ga4_google_ads_links', what: 'properties.googleAdsLinks.list', method: 'GET', base: ADMIN, path: '/googleAdsLinks', fields: PAGED,
		description: 'The Google Ads accounts linked to this property (Admin API googleAdsLinks.list).' },
];

const PROPERTIES_DESCRIPTION = 'The GA4 properties this deployment can read (Admin API accountSummaries.list, every page): for each Google Analytics account, its properties with their names (properties/123456) and display names. Call it first: every other ga4 tool takes one of these as property.';

export function tools( client: Ga4 ): Tool[] {
	const properties: Tool = {
		name: 'ga4_properties',
		description: PROPERTIES_DESCRIPTION,
		inputSchema: { type: 'object', additionalProperties: false, properties: {} },
		async run( args ) {
			known( args, [], 'ga4_properties' );
			return { accountSummaries: await client.summaries() };
		},
	};
	return [ properties, ...SPECS.map( ( spec ): Tool => ( {
		name: spec.name,
		description: `${ spec.description } Takes fields, Google's partial response.`,
		inputSchema: spec.batchOf
			? schemaOf( [], { requests: { type: 'array', items: { type: 'object' }, description: `The requests, each an object with the fields of ${ spec.batchOf } (property may be left out; if given it must be this one). Google takes up to 5.` } } )
			: schemaOf( spec.fields ),
		async run( args ) {
			// Everything is checked before the property is looked up, so a
			// malformed request reaches nothing at Google.
			const fields = selector( args.fields );
			let sent: Record<string, unknown> | undefined;
			if ( spec.batchOf ) {
				known( args, [ 'property', 'requests', 'fields' ], spec.name );
				sent = batch( args, spec.fields, spec.batchOf );
			} else if ( spec.method === 'POST' ) {
				sent = body( args, spec.fields, spec.name );
			} else {
				const query = body( args, spec.fields, spec.name );
				return client.read( args.property, { method: 'GET', base: spec.base, path: spec.path, what: spec.what, fields, query: Object.fromEntries( Object.entries( query ).map( ( [ k, v ] ) => [ k, String( v ) ] ) ) } );
			}
			return client.read( args.property, { method: 'POST', base: spec.base, path: spec.path, what: spec.what, body: sent, fields } );
		},
	} ) ) ];
}
