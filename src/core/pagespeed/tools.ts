// The pagespeed tool: one Lighthouse run through the PageSpeed Insights API,
// for any URL (public data). Values are sent as given.
//
// The one place a default narrows Google's answer: a full answer is several
// hundred kilobytes (screenshots, every audit's details), more than a client
// takes from one tool call. With `fields` left out, DEFAULT_FIELDS asks
// Google for the scores, the metrics and each audit's verdict; `fields: "*"`
// asks for everything.

import type { Caller } from '../google.js';
import { InvalidInput, httpUrl, known, recipeText, selector, text, type Recipe, type Tool } from '../tool.js';

const RUN = 'https://pagespeedonline.googleapis.com/pagespeedonline/v5/runPagespeed';

export const DEFAULT_FIELDS = 'id,analysisUTCTimestamp,loadingExperience,originLoadingExperience,lighthouseResult(requestedUrl,finalUrl,fetchTime,lighthouseVersion,runWarnings,runtimeError,configSettings(formFactor),categories(id,title,score),audits/*(id,title,score,scoreDisplayMode,displayValue,numericValue,numericUnit))';

const FIELDS = [ 'url', 'strategy', 'category', 'locale', 'utm_campaign', 'utm_source', 'captchaToken', 'fields' ];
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
		fields: { type: 'string', description: `Google's partial-response selector. Left out, this tool asks for a compact answer: the field data, each category's score, and each audit's id, title, score, displayValue and numericValue (${ DEFAULT_FIELDS }). "*" asks for everything, which is several hundred kilobytes with screenshots and every audit's details; or name the parts, such as lighthouseResult/audits/largest-contentful-paint-element.` },
	},
};

export const RECIPES: Recipe[] = [
	{ ask: 'What slows a page', tool: 'pagespeed_run', args: { url: 'https://example.com/', strategy: 'MOBILE' }, note: 'the audits with a score below 1 are what to fix; displayValue says how much' },
	{ ask: 'Which files one audit means', tool: 'pagespeed_run', args: { url: 'https://example.com/', strategy: 'MOBILE', fields: 'lighthouseResult/audits/unused-javascript' }, note: 'any audit\'s id' },
];

const DESCRIPTION = `Runs Lighthouse on any URL through Google's PageSpeed Insights API (runPagespeed): category scores, lab metrics (LCP, CLS, TBT, Speed Index) and every audit's verdict, plus Chrome's real-user data for the page and its origin when Google has it. A run takes 10 to 60 seconds. The answer is compact unless fields asks for more: see fields. Google plans to stop including the real-user (CrUX) data in this answer, so crux_query is the lasting source for it. Without GOOGLE_API_KEY, Google may refuse the run (429). ${ recipeText( RECIPES, 'pagespeed_run' ) }`;

// The query string: each field as given, category repeated once per value.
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
	if ( fields === undefined ) {
		params.set( 'fields', DEFAULT_FIELDS );
	} else if ( fields.trim() !== '*' ) {
		params.set( 'fields', fields );
	}
	return params;
}

export function tools( api: Caller ): Tool[] {
	return [ {
		name: 'pagespeed_run',
		description: DESCRIPTION,
		inputSchema: SCHEMA,
		run: ( args ) => api.call( 'GET', `${ RUN }?${ query( args ).toString() }`, 'pagespeedapi.runpagespeed' ),
	} ];
}
