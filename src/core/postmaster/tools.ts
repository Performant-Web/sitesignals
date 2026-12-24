// The postmaster tools. postmaster_domains is the list; the other two are
// one API method on one domain and take that method's own request fields.
// Only their shape is checked here; what is inside metricDefinitions and
// timeQuery (metric names, filters, dates) goes to Google as given, and
// Google's own error says when one is wrong.

import { InvalidInput, fieldsOf, integer, known, recipeText, selector, text, type Recipe, type Tool } from '../tool.js';
import type { Postmaster } from './client.js';

const DAY = 86_400_000;

// A day the way this API writes it.
const day = ( ms: number ): { year: number; month: number; day: number } => {
	const d = new Date( ms );
	return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
};

// The last 30 days, today included: what timeQuery is when it is left out.
export const lastThirtyDays = ( now: number ): Record<string, unknown> => ( { dateRanges: { dateRanges: [ { start: day( now - 29 * DAY ), end: day( now ) } ] } } );

const STATS = [ 'metricDefinitions', 'timeQuery', 'aggregationGranularity', 'pageSize', 'pageToken' ];

// The request body: every field as given, `domain` and `fields` left out
// (they go in the URL), and timeQuery filled only when it was left out.
export function statsBody( args: Record<string, unknown>, now: number ): Record<string, unknown> {
	known( args, [ 'domain', ...STATS, 'fields' ], 'postmaster_query_stats' );
	const { domain: _domain, fields: _fields, ...sent } = args;
	if ( sent.metricDefinitions !== undefined && ! Array.isArray( sent.metricDefinitions ) ) {
		throw new InvalidInput( `metricDefinitions: must be an array; got ${ JSON.stringify( sent.metricDefinitions ) }.` );
	}
	if ( sent.timeQuery !== undefined && ( ! sent.timeQuery || typeof sent.timeQuery !== 'object' || Array.isArray( sent.timeQuery ) ) ) {
		throw new InvalidInput( `timeQuery: must be an object; got ${ JSON.stringify( sent.timeQuery ) }.` );
	}
	if ( sent.aggregationGranularity !== undefined ) {
		text( sent.aggregationGranularity, 'aggregationGranularity' );
	}
	if ( sent.pageSize !== undefined ) {
		integer( sent.pageSize, 'pageSize', 1, 2 ** 31 - 1 );
	}
	if ( sent.pageToken !== undefined ) {
		text( sent.pageToken, 'pageToken' );
	}
	return { ...sent, timeQuery: sent.timeQuery ?? lastThirtyDays( now ) };
}

const metric = ( standardMetric: string, name: string, filter?: string ): Record<string, unknown> => ( { name, baseMetric: { standardMetric }, ...( filter ? { filter } : {} ) } );
const daily = ( ...metricDefinitions: Record<string, unknown>[] ): Record<string, unknown> => ( { metricDefinitions, aggregationGranularity: 'DAILY', pageSize: 200 } );
export const RECIPES: Recipe[] = [
	{ ask: 'Is Gmail treating our mail as spam', tool: 'postmaster_query_stats', args: daily( metric( 'SPAM_RATE', 'spam' ) ), note: 'Google\'s sender guidelines: keep it below 0.10% (0.001) and never reach 0.30% (0.003); then postmaster_compliance_status' },
	{ ask: 'Is our mail authenticated', tool: 'postmaster_query_stats', args: daily( metric( 'AUTH_SUCCESS_RATE', 'spf', 'auth_type = "spf"' ), metric( 'AUTH_SUCCESS_RATE', 'dkim', 'auth_type = "dkim"' ), metric( 'AUTH_SUCCESS_RATE', 'dmarc', 'auth_type = "dmarc"' ) ) },
	{ ask: 'Are messages bouncing', tool: 'postmaster_query_stats', args: daily( metric( 'DELIVERY_ERROR_RATE', 'errors' ) ), note: 'filter error_type = "reject" or "temp_fail" for one kind' },
];

const DOMAIN = { type: 'string', description: 'The sending domain, as postmaster_domains lists it: domains/ and the domain, for example domains/example.com.' };

const STATS_DESCRIPTION = `How Gmail sees the mail a domain sends (Postmaster Tools API v2, domainStats.query): one row per metric and day, each with metric (the name you gave), date and value. A rate is a fraction: 0.001 is 0.10%. ${ recipeText( RECIPES, 'postmaster_query_stats' ) } The fields are the API's own request body, sent as given. standardMetric: SPAM_RATE; AUTH_SUCCESS_RATE (filter required: auth_type = "spf", "dkim" or "dmarc"); TLS_ENCRYPTION_RATE (filter required: traffic_direction = "inbound" or "outbound"); DELIVERY_ERROR_RATE and DELIVERY_ERROR_COUNT (filter optional: error_type = "reject" or "temp_fail"); FEEDBACK_LOOP_ID; FEEDBACK_LOOP_SPAM_RATE (filter required: feedback_loop_id = "…"). Left out, timeQuery is the last 30 days. Limits: Google has data only for a domain that sends Gmail users a steady volume of mail, so no rows means too little mail, not good news; the newest days may be missing; this API version has no domain or IP reputation.`;

const COMPLIANCE_DESCRIPTION = 'Whether a sending domain meets Google\'s email sender requirements (Postmaster Tools API v2, domains.getComplianceStatus): for each requirement (SPF, DKIM, DMARC policy and alignment, message formatting, DNS records, encryption, user-reported spam rate, one-click unsubscribe, honouring unsubscribes) COMPLIANT or NEEDS_WORK, for the domain and, when it is one, the subdomain. Google answers "not found" for a domain it has no status for.';

const DOMAINS_DESCRIPTION = 'The sending domains this deployment can read in Gmail Postmaster Tools (domains.list, every page): each with its name (domains/example.com), permission and verificationState. Call it first: the other postmaster tools take a VERIFIED one as domain. An empty list means no domain has been added yet; access says how.';

export function tools( client: Postmaster ): Tool[] {
	return [
		{
			name: 'postmaster_domains',
			description: DOMAINS_DESCRIPTION,
			inputSchema: { type: 'object', additionalProperties: false, properties: {} },
			async run( args ) {
				known( args, [], 'postmaster_domains' );
				return { domains: await client.domains() };
			},
		},
		{
			name: 'postmaster_query_stats',
			description: `${ STATS_DESCRIPTION } Takes fields, Google's partial response.`,
			inputSchema: {
				type: 'object',
				additionalProperties: false,
				required: [ 'domain' ],
				properties: {
					domain: DOMAIN,
					metricDefinitions: { type: 'array', description: 'Required by Google. The metrics, each {"name": your own label for it in the answer, "baseMetric": {"standardMetric": "SPAM_RATE"}, "filter": "auth_type = \\"dkim\\""}; filter only where the metric takes one.' },
					timeQuery: { type: 'object', description: 'The days: {"dateRanges":{"dateRanges":[{"start":{"year":2026,"month":11,"day":1},"end":{"year":2026,"month":11,"day":30}}]}}, both ends included, or {"dateList":{"dates":[{"year":2026,"month":11,"day":1}]}}. Left out: the last 30 days.' },
					aggregationGranularity: { type: 'string', description: 'DAILY, a row per day (Google\'s default), or OVERALL, one row for the whole period.' },
					pageSize: { type: 'integer', description: 'At most this many rows on a page: Google\'s default is 10, its most 200. A daily month of one metric is about 30 rows.' },
					pageToken: { type: 'string', description: 'The nextPageToken of the page before, for the next one.' },
					fields: fieldsOf( 'domainStats(metric,date,value)' ),
				},
			},
			async run( args, now ) {
				// Everything is checked before the domain is looked up, so a
				// malformed request reaches nothing at Google.
				const fields = selector( args.fields );
				const body = statsBody( args, now );
				return client.read( args.domain, { method: 'POST', path: '/domainStats:query', what: 'domains.domainStats.query', body, fields } );
			},
		},
		{
			name: 'postmaster_compliance_status',
			description: `${ COMPLIANCE_DESCRIPTION } Takes fields, Google's partial response.`,
			inputSchema: { type: 'object', additionalProperties: false, required: [ 'domain' ], properties: { domain: DOMAIN, fields: fieldsOf( 'complianceData(rowData)' ) } },
			async run( args ) {
				known( args, [ 'domain', 'fields' ], 'postmaster_compliance_status' );
				const fields = selector( args.fields );
				return client.read( args.domain, { method: 'GET', path: '/complianceStatus', what: 'domains.getComplianceStatus', fields } );
			},
		},
	];
}
