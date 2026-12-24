// The search-console module: Google Search Console for every property the
// service account has been added to.

import { QUESTIONS, type Module, type ModuleDeps } from '../tool.js';
import { searchConsole } from './client.js';
import { RECIPES, tools } from './tools.js';

export function searchConsoleModule( { credential, allowWrites, fetcher }: ModuleDeps ): Module {
	const sc = searchConsole( { credential, fetcher } );
	return {
		name: 'search-console',
		question: { ask: QUESTIONS.searches, first: 'sites, then search_analytics for the searches and top_movers for what changed' },
		recipes: RECIPES,
		instructions: `Google Search Console. Call sites first: it lists the properties this deployment can read, and every other tool takes one of them as siteUrl. search_analytics, inspect_url and the sitemaps tools are the API's own methods and take its own fields; compare_periods, page_history and top_movers are shortcuts built on search_analytics. sitemaps_submit needs confirm: true${ allowWrites ? ', and so does sitemaps_delete' : '' }.`,
		consent: 'It will be able to read every Search Console property this server\'s Google service account has been added to: search numbers, index status and sitemaps. Submitting a sitemap asks for confirmation each time.',
		...tools( sc, { allowWrites } ),
		hint: ( status ) => ( status === 403 ? 'The service account does not have this permission on the property (a Restricted user can only read).' : undefined ),
		async access() {
			const canRead = await sc.readable();
			return {
				resource: 'siteUrl',
				listTool: 'sites',
				canRead,
				...( canRead.length ? {} : { howToAdd: `Make ${ credential.email } a user of the property in Search Console (Settings, Users and permissions, Restricted). If Search Console answers "email not found", run npx -y github:Performant-Web/sitesignals setup --domain example.com (with your domain) where gcloud is signed in, such as Google Cloud Shell: the service account verifies the site itself and becomes an owner of the property.` } ),
			};
		},
		lastStatus: () => sc.api.lastStatus,
		resetStatus: () => {
			sc.api.lastStatus = 0;
		},
	};
}
