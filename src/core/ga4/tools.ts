// The ga4 tools. Every one but ga4_properties is one API method on one
// property and takes that method's own request fields. Only their shape is
// checked here (an array is an array, a flag a boolean); what is inside them,
// such as dimension and metric names and filters, goes to Google as given,
// because names differ per property and Google adds new ones. Google's own
// error says when one is wrong.

import { InvalidInput, fieldsOf, known, recipeText, selector, text, type Recipe, type Tool } from '../tool.js';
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
	minuteRanges: { kind: 'array', description: 'The minutes to read: [{"startMinutesAgo":29,"endMinutesAgo":0}]. Left out: the last 30 minutes. A standard property reaches back 30 minutes, a 360 property 60.' },
	compatibilityFilter: { kind: 'string', description: 'COMPATIBLE or INCOMPATIBLE: only the dimensions and metrics with that compatibility come back.' },
	pageSize: { kind: 'int32', description: 'At most this many on a page: Google\'s default is 50, its most 200.' },
	pageToken: { kind: 'string', description: 'The nextPageToken of the page before, for the next one.' },
};

const REPORT = [ 'dimensions', 'metrics', 'dateRanges', 'dimensionFilter', 'metricFilter', 'offset', 'limit', 'metricAggregations', 'orderBys', 'currencyCode', 'cohortSpec', 'keepEmptyRows', 'returnPropertyQuota', 'comparisons' ];
const REALTIME = [ 'dimensions', 'metrics', 'dimensionFilter', 'metricFilter', 'limit', 'metricAggregations', 'orderBys', 'returnPropertyQuota', 'minuteRanges' ];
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
function body( args: Record<string, unknown>, fields: string[], tool: string ): Record<string, unknown> {
	const sent: Record<string, unknown> = {};
	for ( const [ key, value ] of Object.entries( args ) ) {
		if ( key === 'property' || key === 'fields' ) {
			continue;
		}
		if ( ! fields.includes( key ) ) {
			throw new InvalidInput( `${ key }: not a field of ${ tool }. Fields: ${ [ 'property', ...fields ].join( ', ' ) }.` );
		}
		shaped( value, FIELDS[ key ]!.kind, key );
		sent[ key ] = value;
	}
	if ( fields.includes( 'dateRanges' ) && sent.dateRanges === undefined && sent.cohortSpec === undefined ) {
		sent.dateRanges = structuredClone( DEFAULT_RANGE );
	}
	return sent;
}

const PROPERTY = { type: 'string', description: 'The GA4 property, as ga4_properties lists it: properties/ and its number, for example properties/123456.' };
const schemaOf = ( fields: string[] ): Record<string, unknown> => ( {
	type: 'object',
	additionalProperties: false,
	required: [ 'property' ],
	properties: {
		property: PROPERTY,
		...Object.fromEntries( fields.map( ( name ) => {
			const { kind, description } = FIELDS[ name ]!;
			const type = { array: 'array', object: 'object', boolean: 'boolean', int64: [ 'integer', 'string' ], int32: 'integer', string: 'string' }[ kind ];
			return [ name, { type, description } ];
		} ) ),
		fields: fieldsOf( 'rowCount,rows(metricValues)' ),
	},
} );

const NAMES = 'Dimension and metric names are the property\'s own: ga4_metadata lists them, and ga4_check_compatibility says which combine. Values are sent as given; a name or combination Google refuses comes back as Google\'s error.';
const QUOTA = 'Each report costs tokens from the property\'s quota (a standard property has 200,000 a day, 40,000 an hour, 14,000 an hour from one Cloud project such as this deployment\'s, and 10 requests at once); returnPropertyQuota: true shows what is left.';
const DATES = 'Left out, with no cohortSpec, dateRanges is the last 28 days to yesterday.';

const named = ( ...names: string[] ): { name: string }[] => names.map( ( name ) => ( { name } ) );
export const RECIPES: Recipe[] = [
	{ ask: 'Visitors by channel', tool: 'ga4_run_report', args: { dimensions: named( 'sessionDefaultChannelGroup' ), metrics: named( 'sessions', 'totalUsers', 'newUsers', 'engagementRate', 'keyEvents', 'sessionKeyEventRate' ) } },
	{ ask: 'Campaigns', tool: 'ga4_run_report', args: { dimensions: named( 'sessionCampaignName', 'sessionSourceMedium' ), metrics: named( 'sessions', 'keyEvents', 'totalRevenue' ) } },
	{ ask: 'Landing pages', tool: 'ga4_run_report', args: { dimensions: named( 'landingPagePlusQueryString' ), metrics: named( 'sessions', 'engagementRate', 'keyEvents' ) } },
	{ ask: 'Which conversions', tool: 'ga4_run_report', args: { dimensions: named( 'eventName' ), metrics: named( 'keyEvents', 'eventCount' ) }, note: 'ga4_key_events lists what the property counts as one' },
	{ ask: 'Against the period before, add', tool: 'ga4_run_report', args: { dateRanges: [ { startDate: '28daysAgo', endDate: 'yesterday' }, { startDate: '56daysAgo', endDate: '29daysAgo' } ] } },
];

interface Spec {
	name: string;
	description: string;
	method: 'GET' | 'POST';
	base: string;
	path: string;
	what: string;
	fields: string[];
}

const SPECS: Spec[] = [
	{ name: 'ga4_run_report', what: 'properties.runReport', method: 'POST', base: `${ DATA }/v1beta`, path: ':runReport', fields: REPORT,
		description: `A GA4 report (Data API runReport): the metrics, by the dimensions, for the date ranges, filtered and ordered as asked. ${ recipeText( RECIPES, 'ga4_run_report' ) } The fields are the API's own request body. ${ DATES } ${ NAMES } ${ QUOTA }` },
	{ name: 'ga4_run_realtime_report', what: 'properties.runRealtimeReport', method: 'POST', base: `${ DATA }/v1beta`, path: ':runRealtimeReport', fields: REALTIME,
		description: `GA4 realtime numbers (Data API runRealtimeReport): the last 30 minutes by default (60 on a 360 property). It takes its own, shorter list of dimensions and metrics (Google's Realtime API schema, not what ga4_metadata lists); Google's error names one it does not take. Values are sent as given.` },
	{ name: 'ga4_check_compatibility', what: 'properties.checkCompatibility', method: 'POST', base: `${ DATA }/v1beta`, path: ':checkCompatibility', fields: COMPATIBILITY,
		description: 'Which dimensions and metrics can be added to a report (Data API checkCompatibility): give the report\'s dimensions, metrics and filters, and Google lists every dimension and metric as COMPATIBLE or INCOMPATIBLE with them. Costs no report quota.' },
	{ name: 'ga4_metadata', what: 'properties.getMetadata', method: 'GET', base: `${ DATA }/v1beta`, path: '/metadata', fields: [],
		description: 'Every dimension and metric this property has (Data API getMetadata), its custom ones included, with each one\'s API name, description and category. The names to use in the report tools.' },
	{ name: 'ga4_key_events', what: 'properties.keyEvents.list', method: 'GET', base: ADMIN, path: '/keyEvents', fields: PAGED,
		description: 'The events this property counts as key events, formerly conversions (Admin API keyEvents.list).' },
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
		inputSchema: schemaOf( spec.fields ),
		async run( args ) {
			// Everything is checked before the property is looked up, so a
			// malformed request reaches nothing at Google.
			const fields = selector( args.fields );
			const sent = body( args, spec.fields, spec.name );
			const { method, base, path, what } = spec;
			return client.read( args.property, { method, base, path, what, fields, ...( method === 'POST' ? { body: sent } : { query: Object.fromEntries( Object.entries( sent ).map( ( [ k, v ] ) => [ k, String( v ) ] ) ) } ) } );
		},
	} ) ) ];
}
