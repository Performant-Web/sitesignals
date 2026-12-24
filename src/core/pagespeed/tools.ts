// The pagespeed tool: one Lighthouse run through the PageSpeed Insights API,
// for any URL (public data). Values are sent as given.
//
// The one place this project trims Google's answer. A full answer is about
// 800 kilobytes (screenshots, every audit's details), more than a client
// takes from one tool call, and Google's `fields` selector cannot reach
// inside an audit: the audits are a map, and it answers 400 (trial, #30). So
// with `fields` left out the whole answer is asked for, and `compact` keeps
// the field data, the scores and each audit's verdict and estimated savings.
// `fields: "*"` returns everything; any other selector goes to Google as given.
// `details` names the audits whose details the compact answer keeps: the
// files, requests or elements behind a verdict. It is this tool's own
// argument, not Google's, and is never sent.

import type { Caller } from '../google.js';
import { InvalidInput, httpUrl, known, recipeText, selector, text, type Recipe, type Tool } from '../tool.js';

const RUN = 'https://pagespeedonline.googleapis.com/pagespeedonline/v5/runPagespeed';

// What the compact answer keeps, by Google's names.
const TOP = [ 'id', 'analysisUTCTimestamp', 'loadingExperience', 'originLoadingExperience' ];
const RESULT = [ 'requestedUrl', 'finalUrl', 'fetchTime', 'lighthouseVersion', 'runWarnings', 'runtimeError' ];
const CATEGORY = [ 'id', 'title', 'score' ];
export const AUDIT = [ 'id', 'title', 'score', 'scoreDisplayMode', 'displayValue', 'numericValue', 'numericUnit', 'metricSavings' ];

type Json = Record<string, unknown>;
const isObject = ( value: unknown ): value is Json => typeof value === 'object' && value !== null && ! Array.isArray( value );
const pick = ( from: Json, keys: string[] ): Json => Object.fromEntries( keys.filter( ( key ) => from[ key ] !== undefined ).map( ( key ) => [ key, from[ key ] ] ) );
const each = ( map: unknown, keys: string[] ): Json | undefined => ( isObject( map ) ? Object.fromEntries( Object.entries( map ).map( ( [ name, value ] ) => [ name, isObject( value ) ? pick( value, keys ) : value ] ) ) : undefined );

// Google's answer with the heavy parts left out. Nothing is renamed, added or
// reordered. The audits named in `details` keep their details.
export function compact( answer: unknown, details: string[] = [] ): unknown {
	if ( ! isObject( answer ) ) {
		return answer;
	}
	const out = pick( answer, TOP );
	const result = answer.lighthouseResult;
	if ( isObject( result ) ) {
		const categories = each( result.categories, CATEGORY );
		const audits = each( result.audits, AUDIT );
		for ( const id of details ) {
			const audit = isObject( result.audits ) ? result.audits[ id ] : undefined;
			if ( audits && isObject( audit ) && audit.details !== undefined ) {
				( audits[ id ] as Json ).details = audit.details;
			}
		}
		out.lighthouseResult = {
			...pick( result, RESULT ),
			...( isObject( result.configSettings ) ? { configSettings: pick( result.configSettings, [ 'formFactor' ] ) } : {} ),
			...( categories ? { categories } : {} ),
			...( audits ? { audits } : {} ),
		};
	}
	return out;
}

const FIELDS = [ 'url', 'strategy', 'category', 'locale', 'utm_campaign', 'utm_source', 'captchaToken', 'fields', 'details' ];
const TEXT = [ 'strategy', 'locale', 'utm_campaign', 'utm_source', 'captchaToken' ];

const SCHEMA = {
	type: 'object',
	additionalProperties: false,
	required: [ 'url' ],
	properties: {
		url: { type: 'string', description: 'The page to run Lighthouse on, as a full URL. Any site: the data is public.' },
		strategy: { type: 'string', description: 'MOBILE or DESKTOP. Left out, Google decides (its definition says DESKTOP). Sent as given.' },
		category: { type: [ 'string', 'array' ], items: { type: 'string' }, description: 'One Lighthouse category or a list: PERFORMANCE, ACCESSIBILITY, BEST_PRACTICES, SEO, AGENTIC_BROWSING (PWA is deprecated since Lighthouse 12). Left out: PERFORMANCE only. Sent as given.' },
		locale: { type: 'string', description: 'The language of the titles and display values, such as en or fr-CA.' },
		utm_campaign: { type: 'string', description: 'Campaign name for Google\'s analytics of the API. Rarely needed.' },
		utm_source: { type: 'string', description: 'Campaign source for Google\'s analytics of the API. Rarely needed.' },
		captchaToken: { type: 'string', description: 'A captcha token, when Google asks for one. Rarely needed.' },
		details: { type: 'array', items: { type: 'string' }, description: 'Audit ids whose details to keep in the compact answer: the files, requests or elements behind the verdict, such as ["render-blocking-insight","unused-javascript"]. The ids are the keys of audits in an earlier answer. Not with fields.' },
		fields: { type: 'string', description: `Left out, the answer is compact: the field data, each category's score, and each audit's ${ AUDIT.join( ', ' ) }. "*" returns everything Google sends, about 800 kilobytes with screenshots and every audit's details. Any other value is sent to Google as its partial-response selector, such as id,lighthouseResult/categories; Google refuses one that reaches inside an audit.` },
	},
};

export const RECIPES: Recipe[] = [
	{ ask: 'What slows a page', tool: 'pagespeed_run', args: { url: 'https://example.com/', strategy: 'MOBILE' }, note: 'the audits with a score below 1 are what to fix; metricSavings is Lighthouse\'s estimate of what each fix saves (milliseconds of LCP, FCP, TBT, INP; CLS as a number), so rank by it; to see which files are behind an audit, run again with its id in details' },
];

const DESCRIPTION = `Runs Lighthouse on any URL through Google's PageSpeed Insights API (runPagespeed): category scores, lab metrics (LCP, CLS, TBT, Speed Index) and every audit's verdict and estimated savings, plus Chrome's real-user data for the page and its origin when Google has it (a loadingExperience with no metrics means it has none). A run takes 10 to 60 seconds. The answer is compact unless fields asks for more: see fields. Google plans to stop including the real-user (CrUX) data in this answer, so the crux module (crux_query, when this deployment has it on) is the lasting source for it. ${ recipeText( RECIPES, 'pagespeed_run' ) }`;

// The query string: each field as given, category repeated once per value.
// `fields` goes to Google only when it names a part: left out and "*" both
// ask for the whole answer.
export function query( args: Record<string, unknown> ): URLSearchParams {
	known( args, FIELDS, 'pagespeed_run' );
	const params = new URLSearchParams( { url: httpUrl( args.url, 'url' ) } );
	for ( const key of TEXT ) {
		if ( args[ key ] !== undefined ) {
			params.set( key, text( args[ key ], key ) );
		}
	}
	if ( args.category !== undefined ) {
		const list = Array.isArray( args.category ) ? args.category : [ args.category ];
		if ( ! list.length ) {
			throw new InvalidInput( 'category: a category or a non-empty list of them; leave it out for PERFORMANCE only.' );
		}
		list.forEach( ( value, i ) => params.append( 'category', text( value, Array.isArray( args.category ) ? `category[${ i }]` : 'category' ) ) );
	}
	const fields = selector( args.fields );
	audited( args );
	if ( fields !== undefined && fields.trim() !== '*' ) {
		params.set( 'fields', fields );
	}
	return params;
}

// `details`: a list of audit ids, and only where the answer is the compact one.
function audited( args: Record<string, unknown> ): string[] {
	if ( args.details === undefined ) {
		return [];
	}
	if ( ! Array.isArray( args.details ) ) {
		throw new InvalidInput( `details: must be a list of audit ids; got ${ JSON.stringify( args.details ) }.` );
	}
	if ( args.fields !== undefined ) {
		throw new InvalidInput( 'details: only with the compact answer, so leave fields out.' );
	}
	return args.details.map( ( id, i ) => text( id, `details[${ i }]` ) );
}

export function tools( api: Caller ): Tool[] {
	return [ {
		name: 'pagespeed_run',
		description: DESCRIPTION,
		inputSchema: SCHEMA,
		run: async ( args ) => {
			const answer = await api.call( 'GET', `${ RUN }?${ query( args ).toString() }`, 'pagespeedapi.runpagespeed' );
			return args.fields === undefined ? compact( answer, audited( args ) ) : answer;
		},
	} ];
}
