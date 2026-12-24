// The pagespeed module: Lighthouse runs through the PageSpeed Insights API,
// for any URL. It signs in as the service account, with the scope Google's
// definition of the method names (openid); no API key. The run counts
// against the service account's own Cloud project, so the API must be on there.

import { googleApi } from '../google.js';
import { QUESTIONS, type Module, type ModuleDeps } from '../tool.js';
import { RECIPES, tools } from './tools.js';

const SCOPE = 'openid';

export function pagespeedModule( { credential, fetcher }: ModuleDeps ): Module {
	const api = googleApi( { credential, scope: SCOPE, fetcher } );
	return {
		name: 'pagespeed',
		question: { ask: QUESTIONS.speed, first: 'pagespeed_run on a page, for what slows it' },
		recipes: RECIPES,
		instructions: 'PageSpeed Insights: pagespeed_run runs Lighthouse on any URL, not only this deployment\'s sites, and takes 10 to 60 seconds. Its answer is compact by default (scores, metrics, each audit\'s verdict and estimated savings); fields: "*" returns all of it.',
		consent: 'It will be able to run Google\'s PageSpeed Insights (Lighthouse) on any public page.',
		tools: tools( api ),
		off: {},
		hint: ( status ) => {
			if ( status === 403 ) {
				return `The PageSpeed Insights API has to be on in the Cloud project of ${ credential.email }: run sitesignals setup again (npx -y github:Performant-Web/sitesignals setup, where gcloud is signed in), or enable the API in the Cloud console.`;
			}
			if ( status === 429 ) {
				return 'That is the PageSpeed Insights quota of the service account\'s Cloud project: wait before trying again.';
			}
			if ( status === 500 ) {
				return 'Lighthouse could not finish the run: the page may be unreachable from Google, too slow, or blocking it. Google\'s message says which.';
			}
			return undefined;
		},
		access: () => Promise.resolve( { resource: null, canRead: [ 'any public URL' ], note: 'Public data: nothing to add.' } ),
		lastStatus: () => api.lastStatus,
		resetStatus: () => {
			api.lastStatus = 0;
		},
	};
}
