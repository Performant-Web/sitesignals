// The search-console module: Google Search Console for every property the
// service account has been added to.

import type { Module, ModuleDeps } from '../tool.js';
import { searchConsole } from './client.js';
import { tools } from './tools.js';

export function searchConsoleModule( { credential, allowWrites, fetcher }: ModuleDeps ): Module {
	const sc = searchConsole( { credential, fetcher } );
	return {
		name: 'search-console',
		instructions: `Google Search Console. Call sites first: it lists the properties this deployment can read, and every other tool takes one of them as siteUrl. search_analytics, inspect_url and the sitemaps tools are the API's own methods and take its own fields; compare_periods, page_history and top_movers are shortcuts built on search_analytics. Values (a dimension, a type, a scope) are passed to Google as given: each field's description says what it means and what Google takes it with, and a combination Google refuses comes back as Google's own error, to read and adjust. sitemaps_submit needs confirm: true${ allowWrites ? ', and so does sitemaps_delete' : '' }.`,
		consent: 'It will be able to read every Search Console property this server\'s Google service account has been added to: search numbers, index status and sitemaps. Submitting a sitemap asks for confirmation each time.',
		...tools( sc, { allowWrites } ),
		hint: ( status ) => ( status === 403 ? 'The service account does not have this permission on the property (a Restricted user can only read).' : undefined ),
		async access() {
			const canRead = await sc.readable();
			return {
				resource: 'siteUrl',
				listTool: 'sites',
				canRead,
				...( canRead.length ? {} : { howToAdd: `Make ${ credential.email } a user of the property in Search Console (Settings, Users and permissions). If Search Console answers "email not found", run bin/verify.mjs from the sitesignals repo: it makes the service account an owner of the site through Google's Site Verification API.` } ),
			};
		},
		lastStatus: () => sc.api.lastStatus,
		resetStatus: () => {
			sc.api.lastStatus = 0;
		},
	};
}
