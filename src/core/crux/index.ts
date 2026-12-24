// The crux module: the Chrome UX Report, Chrome's public real-user data for
// any site. The API takes no sign-in, so this module uses GOOGLE_API_KEY and
// not the service account; loadModules refuses it without the key.

import { keyedApi } from '../google.js';
import { QUESTIONS, type Module, type ModuleDeps } from '../tool.js';
import { RECIPES, tools } from './tools.js';

export function cruxModule( { apiKey, fetcher }: ModuleDeps ): Module {
	const api = keyedApi( { apiKey, fetcher } );
	return {
		name: 'crux',
		question: { ask: QUESTIONS.speed, first: 'crux_query with the site\'s origin, for real users' },
		recipes: RECIPES,
		instructions: 'Chrome UX Report (CrUX): Core Web Vitals and other speed metrics from real Chrome users, for any origin or URL, not only this deployment\'s sites. crux_query gives the last 28 days; crux_history the same week by week, for up to 40 weeks. A 404 means Google has too little Chrome traffic for that page: try the origin.',
		consent: 'It will be able to look up Chrome\'s public real-user speed data for any site.',
		tools: tools( api ),
		off: {},
		hint: ( status ) => {
			if ( status === 404 ) {
				return 'Google has no real-user data for this page or origin: too few Chrome users in the period. Try the origin instead of the page, or leave out formFactor and effectiveConnectionType.';
			}
			if ( status === 429 ) {
				return 'The CrUX API allows 150 queries a minute per Cloud project: wait a minute before trying again.';
			}
			if ( status === 400 || status === 403 ) {
				return 'If Google says the API key is the problem: GOOGLE_API_KEY must be a key from a Cloud project with the Chrome UX Report API enabled, and if the key is restricted, restricted to include that API.';
			}
			return undefined;
		},
		access: () => Promise.resolve( { resource: null, canRead: [ 'any public origin or URL' ], note: 'Public data: nothing to add.' } ),
		lastStatus: () => api.lastStatus,
		resetStatus: () => {
			api.lastStatus = 0;
		},
	};
}
