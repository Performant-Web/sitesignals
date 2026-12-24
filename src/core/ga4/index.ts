// The ga4 module: Google Analytics 4 for every property the service account
// has been added to. Read-only: there is nothing here that changes a thing
// at Google.

import { GoogleError } from '../google.js';
import { QUESTIONS, type Module, type ModuleDeps } from '../tool.js';
import { ga4 } from './client.js';
import { RECIPES, tools } from './tools.js';

export function ga4Module( { credential, fetcher }: ModuleDeps ): Module {
	const client = ga4( { credential, fetcher } );
	return {
		name: 'ga4',
		question: { ask: QUESTIONS.visitors, first: 'ga4_properties, then ga4_run_report (its description has the usual reports)' },
		recipes: RECIPES,
		instructions: 'Google Analytics 4. Call ga4_properties first: it lists the properties this deployment can read, and every other ga4 tool takes one of them as property (properties/123456). ga4_metadata lists a property\'s dimensions and metrics, its custom ones included; ga4_check_compatibility says which can be combined. The report tools take the Data API\'s own request fields and send them as given. Quota, per standard property: 200,000 tokens a day, 40,000 an hour, 14,000 an hour from this deployment\'s Cloud project, 10 requests at once; returnPropertyQuota: true on a report shows what is left.',
		consent: 'It will be able to read Google Analytics for every GA4 property this server\'s Google service account has been added to: reports, realtime numbers and which events it counts as key events. Nothing is changed.',
		tools: tools( client ),
		off: {},
		hint: ( status ) => {
			if ( status === 403 ) {
				return `The service account may not have access to this property, or an API may be off. ${ client.howToAdd }`;
			}
			if ( status === 429 ) {
				return 'That is the property\'s GA4 quota (a standard property has 200,000 tokens a day, 40,000 an hour, 14,000 an hour from one Cloud project, and 10 requests at once): wait before trying again. returnPropertyQuota: true on a report shows what is left.';
			}
			return undefined;
		},
		async access() {
			try {
				const canRead = await client.readable();
				return { resource: 'property', listTool: 'ga4_properties', canRead, ...( canRead.length ? {} : { howToAdd: client.howToAdd } ) };
			} catch ( error ) {
				// An API that is off answers 403: that is a step to take, not a failure.
				if ( error instanceof GoogleError && error.status === 403 ) {
					return { resource: 'property', listTool: 'ga4_properties', canRead: [], howToAdd: client.howToAdd, note: error.message };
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
