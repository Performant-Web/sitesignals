// sitesignals core: everything both entries share. Web standard APIs only
// (fetch, Web Crypto), so it runs wherever JavaScript runs. The hosted entry
// is src/server/, the local one is bin/stdio.mjs.

import { coreModule } from './access.js';
import { cruxModule } from './crux/index.js';
import { ga4Module } from './ga4/index.js';
import { pagespeedModule } from './pagespeed/index.js';
import { serviceAccount, type Fetch } from './google.js';
import { searchConsoleModule } from './search-console/index.js';
import type { Module, ModuleDeps } from './tool.js';

export { createServer, callTool, NAME, VERSION, type CallLog, type McpDeps } from './mcp.js';
export { GoogleError, googleApi, keyedApi, parseKey, serviceAccount, type Credential } from './google.js';
export { InvalidInput, type Access, type Module, type ModuleDeps, type Tool } from './tool.js';

export interface Config {
	// The service account's JSON key, as text.
	serviceAccountKey: string;
	// Comma-separated module names. Empty means search-console.
	modules?: string;
	// "true" switches on the tools that remove things.
	allowWrites?: string | boolean;
	// GOOGLE_API_KEY, the one optional extra: an API key for the APIs that
	// take no sign-in. crux needs it; pagespeed uses it for a higher limit.
	apiKey?: string;
	fetcher?: Fetch;
}

export type Registry = Record<string, ( deps: ModuleDeps ) => Module>;

// The modules of this version. A tool outside search-console starts with
// its module's name (ga4_run_report), so two modules cannot collide.
export const AVAILABLE: Registry = {
	'search-console': searchConsoleModule,
	ga4: ga4Module,
	crux: cruxModule,
	pagespeed: pagespeedModule,
};

// The modules that cannot work without GOOGLE_API_KEY.
const NEEDS_API_KEY: Record<string, string> = {
	crux: 'an API key from the same Cloud project, restricted to the Chrome UX Report API',
};

// The modules a deployment asked for, ready to answer, followed by `core`
// (the access tool), which every deployment has. Throws, with what to fix,
// on a missing or broken key or a module this version does not have. The
// key is turned into a credential here, once: no module is handed the key.
export function loadModules( config: Config, registry: Registry = AVAILABLE ): Module[] {
	if ( ! config.serviceAccountKey?.trim() ) {
		throw new Error( 'GOOGLE_SERVICE_ACCOUNT_KEY is not set: it is the JSON key file of a Google service account.' );
	}
	const names = [ ...new Set( ( config.modules || 'search-console' ).split( ',' ).map( ( n ) => n.trim() ).filter( Boolean ) ) ];
	for ( const name of names ) {
		if ( ! Object.hasOwn( registry, name ) ) {
			throw new Error( `MODULES: "${ name }" is not a module of this version. It has: ${ Object.keys( registry ).join( ', ' ) }.` );
		}
	}
	const apiKey = config.apiKey?.trim() || undefined;
	for ( const name of names ) {
		if ( NEEDS_API_KEY[ name ] && ! apiKey ) {
			throw new Error( `MODULES has ${ name }, which needs GOOGLE_API_KEY (${ NEEDS_API_KEY[ name ] }).` );
		}
	}
	const allowWrites = config.allowWrites === true || String( config.allowWrites ?? '' ).trim().toLowerCase() === 'true';
	const credential = serviceAccount( config.serviceAccountKey, config.fetcher );
	const on = names.map( ( name ) => registry[ name ]!( { credential, allowWrites, apiKey, fetcher: config.fetcher } ) );
	const modules = [ ...on, coreModule( { credential, modules: on, off: Object.keys( registry ).filter( ( name ) => ! names.includes( name ) ) } ) ];
	// A call is routed by the tool's name alone, so a name can exist once.
	const seen = new Map<string, string>();
	for ( const module of modules ) {
		for ( const tool of [ ...module.tools.map( ( t ) => t.name ), ...Object.keys( module.off ) ] ) {
			if ( seen.has( tool ) ) {
				throw new Error( `The tool name "${ tool }" is used by both ${ seen.get( tool )! } and ${ module.name }.` );
			}
			seen.set( tool, module.name );
		}
	}
	return modules;
}
