// The pagespeed module: Lighthouse runs through the PageSpeed Insights API,
// for any URL. The API takes no sign-in; it sends GOOGLE_API_KEY when the
// deployment has one, and nothing otherwise.

import { keyedApi } from '../google.js';
import { QUESTIONS, type Module, type ModuleDeps } from '../tool.js';
import { RECIPES, tools } from './tools.js';

export function pagespeedModule( { apiKey, fetcher }: ModuleDeps ): Module {
	const api = keyedApi( { apiKey, fetcher } );
	const keyed = Boolean( apiKey?.trim() );
	return {
		name: 'pagespeed',
		question: { ask: QUESTIONS.speed, first: 'pagespeed_run on a page, for what slows it' },
		recipes: RECIPES,
		instructions: 'PageSpeed Insights: pagespeed_run runs Lighthouse on any URL, not only this deployment\'s sites, and takes 10 to 60 seconds. Its answer is compact by default (scores, metrics, each audit\'s verdict); fields: "*" asks for all of it.',
		consent: 'It will be able to run Google\'s PageSpeed Insights (Lighthouse) on any public page.',
		tools: tools( api ),
		off: {},
		hint: ( status ) => {
			if ( status === 429 ) {
				return keyed
					? 'That is the API key\'s PageSpeed Insights quota: wait before trying again.'
					: 'Without an API key, Google allows PageSpeed Insights very few runs or none: set GOOGLE_API_KEY (an API key from the service account\'s Cloud project, with the PageSpeed Insights API enabled).';
			}
			if ( status === 400 || status === 403 ) {
				return keyed ? 'If Google says the API key is the problem: GOOGLE_API_KEY must come from a Cloud project with the PageSpeed Insights API enabled, and if it is restricted, include that API.' : undefined;
			}
			if ( status === 500 ) {
				return 'Lighthouse could not finish the run: the page may be unreachable from Google, too slow, or blocking it. Google\'s message says which.';
			}
			return undefined;
		},
		access: () => Promise.resolve( {
			resource: null,
			canRead: [],
			note: keyed ? 'Public data: any URL.' : 'Public data: any URL. There is no GOOGLE_API_KEY, and Google allows PageSpeed Insights very few runs without one, or none: add the key.',
		} ),
		lastStatus: () => api.lastStatus,
		resetStatus: () => {
			api.lastStatus = 0;
		},
	};
}
