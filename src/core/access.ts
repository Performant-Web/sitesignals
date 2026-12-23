// The access tool: what this deployment can read, module by module, and the
// exact step that fixes it where it cannot. It is the one tool that belongs
// to no Google product, so it lives in a module of its own, `core`, which
// every deployment has.

import type { Credential } from './google.js';
import { known, type Module, type Tool } from './tool.js';

const turnOn = ( name: string ): string => `Add ${ name } to MODULES and deploy (hosted: MODULES in wrangler.jsonc; local: the MODULES environment variable).`;

// `modules` are the ones that are on; `off` names the ones this version has
// and the deployment left out.
export function coreModule( { credential, modules, off }: { credential: Credential; modules: Module[]; off: string[] } ): Module {
	// The highest status any module's list call got, for the log line.
	let status = 0;

	const access: Tool = {
		name: 'access',
		description: 'What this deployment can read: for each module, the argument its tools take (siteUrl), the tool that lists the choices, and what the Google service account can read right now. Where it can read nothing, howToAdd is the exact step: which email to add, on which page. Modules that are off are listed with how to turn them on. Call it when a tool refuses, or to see what is set up.',
		inputSchema: { type: 'object', additionalProperties: false, properties: {} },
		async run( args ) {
			known( args, [], 'access' );
			const on = await Promise.all( modules.map( async ( module ) => {
				module.resetStatus();
				try {
					return { module: module.name, on: true, ...( await module.access() ) };
				} catch ( error ) {
					// One module failing (a disabled API, a quota) does not hide the others.
					return { module: module.name, on: true, error: ( error as Error ).message || String( error ) };
				} finally {
					status = Math.max( status, module.lastStatus() );
				}
			} ) );
			return { serviceAccount: credential.email, modules: [ ...on, ...off.map( ( name ) => ( { module: name, on: false, turnOn: turnOn( name ) } ) ) ] };
		},
	};

	return {
		name: 'core',
		instructions: 'access says what each module can read right now and, where it cannot, what to add where.',
		consent: '',
		tools: [ access ],
		off: {},
		access: () => Promise.resolve( { resource: null, canRead: [] } ),
		lastStatus: () => status,
		resetStatus: () => {
			status = 0;
		},
	};
}
