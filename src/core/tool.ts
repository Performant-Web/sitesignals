// What a tool and a module are, and the small validators the tools share.

import type { Credential, Fetch } from './google.js';

export interface Tool {
	name: string;
	description: string;
	inputSchema: Record<string, unknown>;
	// A tool that changes something at Google. It refuses to run without
	// `confirm: true`, before anything is sent.
	write?: boolean;
	// A write that also removes something.
	destructive?: boolean;
	run( args: Record<string, unknown>, now: number ): Promise<unknown>;
}

// What every module is made from. A module never sees the key.
export interface ModuleDeps {
	credential: Credential;
	allowWrites: boolean;
	// GOOGLE_API_KEY: for the APIs that take a key and no sign-in. Optional.
	apiKey?: string;
	fetcher?: Fetch;
}

// What a module can read right now, for the access tool.
export interface Access {
	// The argument that names what a tool reads (siteUrl); null for public data.
	resource: string | null;
	// The tool that lists them.
	listTool?: string;
	canRead: string[];
	// The exact step when canRead is empty: which email, which page, which role.
	howToAdd?: string;
	note?: string;
}

// The questions sitesignals exists to answer. README.md has them word for word.
export const QUESTIONS = {
	searches: 'Which searches bring people to our site, and what\'s rising or falling?',
	visitors: 'How many visitors, from which campaigns and channels, and did they convert?',
	email: 'Is Gmail treating our email as spam?',
	speed: 'Is our site fast for real users, and what slows it?',
};

// One common request, written out: the question in a few words, and the
// arguments that answer it (without the siteUrl, property or domain). It is guidance:
// nothing is checked against it. Tool descriptions are built from these, and
// a test runs each one.
export interface Recipe {
	ask: string;
	tool: string;
	args: Record<string, unknown>;
	// What to read in the answer.
	note?: string;
}

// The recipes of one tool, as its description says them.
export function recipeText( list: Recipe[], tool: string ): string {
	const own = list.filter( ( r ) => r.tool === tool ).map( ( { ask, args, note } ) => `${ ask }: ${ JSON.stringify( args ) }${ note ? ` (${ note })` : '' }` );
	return `Common requests: ${ own.join( '. ' ) }.`;
}

export interface Module {
	name: string;
	// The question this module answers and the tools to call first for it. A
	// module without one is a bonus: off unless MODULES names it.
	question?: { ask: string; first: string };
	recipes?: Recipe[];
	// One or two sentences for the MCP client about how to use these tools.
	instructions: string;
	// One sentence for the consent page: what signing in lets the client do
	// with this module. Empty for a module that reads nothing of its own.
	consent: string;
	tools: Tool[];
	// Tools this deployment has switched off, and how to switch each on.
	off: Record<string, string>;
	// What to add to Google's error for this status: for a 403, who has to be
	// added where. Nothing for a status the module has nothing to say about.
	hint?( status: number ): string | undefined;
	access(): Promise<Access>;
	// Google's HTTP status for the last call, for the log. 0 when none was made.
	lastStatus(): number;
	resetStatus(): void;
}

// A request the tool refuses before it is sent to Google.
export class InvalidInput extends Error {
	constructor( message: string ) {
		super( message );
		this.name = 'InvalidInput';
	}
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function known( args: Record<string, unknown>, fields: string[], tool: string ): void {
	for ( const key of Object.keys( args ) ) {
		if ( ! fields.includes( key ) ) {
			throw new InvalidInput( `${ key }: not a field of ${ tool }. Fields: ${ fields.join( ', ' ) }.` );
		}
	}
}

export function oneOf( value: unknown, allowed: string[], field: string ): string {
	if ( typeof value !== 'string' || ! allowed.includes( value ) ) {
		throw new InvalidInput( `${ field }: must be one of ${ allowed.join( ', ' ) }; got ${ JSON.stringify( value ) }.` );
	}
	return value;
}

export function date( value: unknown, field: string ): string {
	if ( typeof value !== 'string' || ! DATE.test( value ) || Number.isNaN( Date.parse( `${ value }T00:00:00Z` ) ) ) {
		throw new InvalidInput( `${ field }: must be a date as YYYY-MM-DD; got ${ JSON.stringify( value ) }.` );
	}
	return value;
}

export function integer( value: unknown, field: string, min: number, max: number ): number {
	if ( typeof value !== 'number' || ! Number.isInteger( value ) || value < min || value > max ) {
		throw new InvalidInput( `${ field }: must be a whole number from ${ min } to ${ max }; got ${ JSON.stringify( value ) }.` );
	}
	return value;
}

export function text( value: unknown, field: string ): string {
	if ( typeof value !== 'string' || ! value.trim() ) {
		throw new InvalidInput( `${ field }: required, a non-empty string.` );
	}
	return value;
}

export function httpUrl( value: unknown, field: string ): string {
	const url = text( value, field );
	if ( ! /^https?:\/\//i.test( url ) ) {
		throw new InvalidInput( `${ field }: must be a full URL starting with http:// or https://.` );
	}
	return url;
}

// `fields`, on the tools that are an API method: left out, or a selector.
export function selector( value: unknown ): string | undefined {
	if ( value === undefined ) {
		return undefined;
	}
	if ( typeof value !== 'string' || ! value.trim() ) {
		throw new InvalidInput( 'fields: must be a non-empty string, for example rows(keys,clicks); leave it out for the whole answer.' );
	}
	return value;
}

// The example is one that fits the tool's own answer.
export const fieldsOf = ( example: string ): { type: 'string'; description: string } => ( { type: 'string', description: `Google's partial-response selector: only these fields of the answer come back, for example ${ example }. Left out: everything.` } );
export const fieldsProperty = fieldsOf( 'rows(keys,clicks)' );

export const enumOf = ( values: string[] ): { type: 'string'; enum: string[] } => ( { type: 'string', enum: values } );
