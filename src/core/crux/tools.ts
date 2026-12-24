// The crux tools: the Chrome UX Report API's two methods. Both read public
// data, so they take any origin or URL. Values (a form factor, a metric, a
// connection type) are sent as given: Chrome adds metrics, and the list in
// Google's own definition is already behind its documentation.

import type { Caller } from '../google.js';
import { withFields } from '../google.js';
import { InvalidInput, fieldsOf, httpUrl, known, recipeText, selector, text, type Recipe, type Tool } from '../tool.js';

const RECORDS = 'https://chromeuxreport.googleapis.com/v1/records';

const PROPERTIES: Record<string, Record<string, unknown>> = {
	origin: { type: 'string', description: 'A whole site, as scheme and host: https://example.com. Give this or url, not both. An origin has data more often than a single page.' },
	url: { type: 'string', description: 'One page: https://example.com/pricing. Give this or origin, not both. Google matches it after removing the query and the fragment.' },
	formFactor: { type: 'string', description: 'PHONE, DESKTOP or TABLET. Left out: all devices together, with form_factors saying how they split. Sent as given.' },
	metrics: { type: 'array', items: { type: 'string' }, description: 'Which metrics to return, by Chrome\'s names: largest_contentful_paint, interaction_to_next_paint, cumulative_layout_shift, first_contentful_paint, experimental_time_to_first_byte, round_trip_time, form_factors, navigation_types, and the LCP parts (largest_contentful_paint_resource_type, largest_contentful_paint_image_time_to_first_byte, …_resource_load_delay, …_resource_load_duration, …_element_render_delay). Left out: every metric there is data for. Sent as given; Chrome adds metrics over time.' },
	effectiveConnectionType: { type: 'string', description: 'The network: offline, slow-2G, 2G, 3G or 4G. Left out: all connections together. Sent as given.' },
	collectionPeriodCount: { type: 'integer', description: 'How many weekly periods to return, each covering the 28 days before it: Google takes 1 to 40, and its default is 25.' },
	fields: fieldsOf( 'record(metrics)' ),
};

// One request body: every field as given, after its shape is checked.
function request( args: Record<string, unknown>, fields: string[], tool: string ): Record<string, unknown> {
	known( args, [ ...fields, 'fields' ], tool );
	const given = [ 'origin', 'url' ].filter( ( key ) => args[ key ] !== undefined );
	if ( given.length !== 1 ) {
		throw new InvalidInput( `origin, url: give exactly one of the two; got ${ given.length ? 'both' : 'neither' }.` );
	}
	httpUrl( args[ given[ 0 ]! ], given[ 0 ]! );
	for ( const key of [ 'formFactor', 'effectiveConnectionType' ] ) {
		if ( args[ key ] !== undefined ) {
			text( args[ key ], key );
		}
	}
	if ( args.metrics !== undefined ) {
		if ( ! Array.isArray( args.metrics ) ) {
			throw new InvalidInput( `metrics: must be an array of metric names; got ${ JSON.stringify( args.metrics ) }.` );
		}
		args.metrics.forEach( ( metric, i ) => text( metric, `metrics[${ i }]` ) );
	}
	if ( args.collectionPeriodCount !== undefined && ! ( typeof args.collectionPeriodCount === 'number' && Number.isInteger( args.collectionPeriodCount ) ) ) {
		throw new InvalidInput( `collectionPeriodCount: must be a whole number; got ${ JSON.stringify( args.collectionPeriodCount ) }.` );
	}
	return Object.fromEntries( Object.entries( args ).filter( ( [ key ] ) => key !== 'fields' ) );
}

const schema = ( fields: string[] ): Record<string, unknown> => ( {
	type: 'object',
	additionalProperties: false,
	properties: Object.fromEntries( [ ...fields, 'fields' ].map( ( key ) => [ key, PROPERTIES[ key ] ] ) ),
} );

const ABOUT = 'Chrome\'s real-user data: what people using Chrome actually experienced on the page or site, at the 75th percentile and as good, needs-improvement and poor shares. Google has data only for pages and origins with enough Chrome traffic; for others it answers 404, and the origin often has data where a page does not.';

// Google's thresholds: https://web.dev/articles/defining-core-web-vitals-thresholds
export const RECIPES: Recipe[] = [
	{ ask: 'Is the site fast for real users', tool: 'crux_query', args: { origin: 'https://example.com' }, note: 'read each metric\'s percentiles.p75; Google calls it good up to LCP 2,500 ms, INP 200 ms and CLS 0.1, and poor above 4,000 ms, 500 ms and 0.25: web.dev/articles/defining-core-web-vitals-thresholds' },
	{ ask: 'Is it getting better or worse', tool: 'crux_history', args: { origin: 'https://example.com' } },
];

export function tools( api: Caller ): Tool[] {
	const method = ( name: string, path: string, what: string, fields: string[], description: string ): Tool => ( {
		name,
		description: `${ description } ${ recipeText( RECIPES, name ) } ${ ABOUT } Takes fields, Google's partial response.`,
		inputSchema: schema( fields ),
		run( args ) {
			const body = request( args, fields, name );
			return api.call( 'POST', withFields( `${ RECORDS }:${ path }`, selector( args.fields ) ), what, body );
		},
	} );
	return [
		method( 'crux_query', 'queryRecord', 'records.queryRecord', [ 'origin', 'url', 'formFactor', 'metrics', 'effectiveConnectionType' ],
			'Core Web Vitals from real Chrome users for any origin or URL, over the last 28 days (CrUX API queryRecord). The answer is Google\'s record as it came, with the period it covers.' ),
		method( 'crux_history', 'queryHistoryRecord', 'records.queryHistoryRecord', [ 'origin', 'url', 'formFactor', 'metrics', 'collectionPeriodCount' ],
			'The same real-user data week by week, for up to 40 weeks (CrUX History API queryHistoryRecord): each value is a list with one entry per period, oldest first, and collectionPeriods gives the dates. Takes no effectiveConnectionType.' ),
	];
}
