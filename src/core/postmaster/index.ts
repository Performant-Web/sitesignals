// The postmaster module: how Gmail sees the mail a domain sends, from Gmail
// Postmaster Tools, for every sending domain in the service account's own
// list. Read-only: adding a domain to that list is sitesignals setup's job
// (bin/setup.mjs), never the server's.

import { GoogleError } from '../google.js';
import { QUESTIONS, type Module, type ModuleDeps } from '../tool.js';
import { postmaster } from './client.js';
import { RECIPES, tools } from './tools.js';

export function postmasterModule( { credential, fetcher }: ModuleDeps ): Module {
	const client = postmaster( { credential, fetcher } );
	return {
		name: 'postmaster',
		question: { ask: QUESTIONS.email, first: 'postmaster_domains, then postmaster_query_stats (its description has the usual requests) and postmaster_compliance_status' },
		recipes: RECIPES,
		instructions: 'Gmail Postmaster Tools: how Gmail sees the mail a domain sends. Call postmaster_domains first: it lists the sending domains this deployment can read, and the other postmaster tools take one of them as domain (domains/example.com). postmaster_query_stats takes the API\'s own request fields and sends them as given; rates come back as fractions. Google has data only for a domain that sends Gmail users a steady volume of mail.',
		consent: 'It will be able to read Gmail Postmaster Tools for the sending domains this server\'s Google service account can see: compliance and delivery statistics. Nothing is changed.',
		tools: tools( client ),
		off: {},
		hint: ( status ) => {
			if ( status === 403 ) {
				return `The service account may not have this domain in its list, or the API may be off. ${ client.howToAdd }`;
			}
			if ( status === 404 ) {
				return 'Google has nothing under that name. For postmaster_compliance_status this was seen for a verified domain that sends Gmail little mail: there may simply be no status yet.';
			}
			if ( status === 429 ) {
				return 'That is the Postmaster Tools API quota of the service account\'s Cloud project: wait before trying again.';
			}
			return undefined;
		},
		async access() {
			try {
				const canRead = await client.readable();
				return { resource: 'domain', listTool: 'postmaster_domains', canRead, ...( canRead.length ? {} : { howToAdd: client.howToAdd } ) };
			} catch ( error ) {
				// An API that is off answers 403: that is a step to take, not a failure.
				if ( error instanceof GoogleError && error.status === 403 ) {
					return { resource: 'domain', listTool: 'postmaster_domains', canRead: [], howToAdd: client.howToAdd, note: error.message };
				}
				throw error;
			}
		},
		lastStatus: () => client.api.lastStatus,
		resetStatus: () => {
			client.api.lastStatus = 0;
		},
	};
}
