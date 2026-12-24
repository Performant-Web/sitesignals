#!/usr/bin/env node
// bin/deploy.mjs: the Cloudflare side in one command. A first run puts the
// Worker in the person's Cloudflare account with its secrets; a later run
// uploads the newest Worker and leaves the secrets alone.
//
//   sitesignals deploy --login octocat          after sitesignals setup
//   npx sitesignals@latest deploy               later, to update
//
// It runs wrangler through npx, never through a shell, and wrangler is not a
// dependency of this package. The Worker it uploads is the one built into
// the package (dist/worker/workers.js), with the settings in wrangler.jsonc.
// The secrets go to wrangler in a file readable only by its owner, in a
// folder made for this run and removed at its end: the key is never printed
// and never on a command line. Everything said to the person goes to stdout.
//
// Exit codes: 0 done; 1 cannot go on (the message says why).

import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath( new URL( '..', import.meta.url ) );
const WORKER = join( ROOT, 'dist/worker/workers.js' );
const SETTINGS = join( ROOT, 'wrangler.jsonc' );
// wrangler's major version: the one this package's Worker is built with.
const WRANGLER = 'wrangler@4';
const API_KEY_FILE = 'sitesignals-api-key.txt';
const LOGIN = 'https://developers.cloudflare.com/workers/wrangler/commands/#login';
const TOKEN = 'https://developers.cloudflare.com/fundamentals/api/get-started/create-token/';
const OAUTH_APP = 'https://github.com/settings/applications/new';

const HELP = `sitesignals deploy: the Cloudflare side in one command.

Usage: sitesignals deploy [options]

  --login <name>        your GitHub username: the one account that can sign in to the server
                        (needed the first time)
  --key <path>          the service account's key file (default ./sitesignals-key.json;
                        needed the first time, and later only to replace the key)
  --api-key <path>      the API key file for crux (default: ${ API_KEY_FILE } beside the key, if it is there)
  --name <worker>       the Worker's name (default: the one in wrangler.jsonc, sitesignals)
  --dry-run             say what would be done, and upload nothing
  --help

Run it again to update: npx sitesignals@latest deploy
It needs a Cloudflare sign-in: npx wrangler login, or the environment variable
CLOUDFLARE_API_TOKEN where a browser cannot come back to this terminal.
The key is sent to Cloudflare as a secret and never shown.`;

class Stop extends Error {}

const say = ( text ) => process.stdout.write( `${ text }\n` );

// --name value pairs and the two switches. Anything else is refused by name.
function options( argv ) {
	const VALUES = [ 'login', 'key', 'api-key', 'name' ];
	const o = {};
	for ( let i = 0; i < argv.length; i++ ) {
		const arg = argv[ i ];
		if ( arg === '--help' || arg === '-h' || arg === '--dry-run' ) {
			o[ arg === '-h' ? 'help' : arg.slice( 2 ) ] = true;
		} else if ( arg.startsWith( '--' ) && VALUES.includes( arg.slice( 2 ) ) ) {
			const value = argv[ ++i ];
			if ( value === undefined || value.startsWith( '--' ) ) {
				throw new Stop( `${ arg }: needs a value. See --help.` );
			}
			o[ arg.slice( 2 ) ] = value;
		} else {
			throw new Stop( `unknown option ${ arg }. See --help.` );
		}
	}
	// GitHub's own rule for a username.
	if ( o.login !== undefined && ! /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i.test( o.login ) ) {
		throw new Stop( `--login: ${ JSON.stringify( o.login ) } is not a GitHub username. Write it without @: octocat.` );
	}
	if ( o.name !== undefined && ! /^[a-z0-9][a-z0-9-]{0,62}$/.test( o.name ) ) {
		throw new Stop( `--name: ${ JSON.stringify( o.name ) } is not a Worker name (lowercase letters, digits and hyphens).` );
	}
	return o;
}

// wrangler, through npx, started without a shell, in a folder of its own so
// that it neither reads a wrangler file from where the person stands nor
// leaves one there. `show`: the person sees wrangler's own progress.
function wrangler( args, cwd, { show = false } = {} ) {
	return new Promise( ( done, fail ) => {
		const child = spawn( 'npx', [ '-y', WRANGLER, ...args ], {
			cwd,
			env: { ...process.env, WRANGLER_HIDE_BANNER: 'true', WRANGLER_SEND_METRICS: 'false' },
			stdio: [ show ? 'inherit' : 'ignore', 'pipe', show ? 'inherit' : 'pipe' ],
		} );
		let out = '';
		let err = '';
		child.stdout.on( 'data', ( chunk ) => {
			out += chunk;
			if ( show ) {
				process.stdout.write( chunk );
			}
		} );
		child.stderr?.on( 'data', ( chunk ) => {
			err += chunk;
		} );
		child.on( 'error', fail );
		child.on( 'close', ( code ) => done( { code, out, err } ) );
	} );
}

// wrangler.jsonc as an object: comments and trailing commas out, strings kept as they are.
export function settings( text ) {
	let out = '';
	for ( let i = 0; i < text.length; i++ ) {
		const c = text[ i ];
		if ( c === '"' ) {
			const start = i;
			for ( i++; text[ i ] !== '"'; i++ ) {
				if ( text[ i ] === '\\' ) {
					i++;
				}
			}
			out += text.slice( start, i + 1 );
		} else if ( c === '/' && text[ i + 1 ] === '/' ) {
			i = text.indexOf( '\n', i );
			if ( i === -1 ) {
				break;
			}
			out += '\n';
		} else if ( c === '/' && text[ i + 1 ] === '*' ) {
			i = text.indexOf( '*/', i ) + 1;
		} else {
			out += c;
		}
	}
	return JSON.parse( out.replace( /,(\s*[}\]])/g, '$1' ) );
}

// The service account's key, as one line. Its text goes nowhere but the secrets file.
async function keyText( path ) {
	let key;
	try {
		key = JSON.parse( await readFile( path, 'utf8' ) );
	} catch ( error ) {
		throw new Stop( error.code === 'ENOENT'
			? `there is no key file at ${ path }. Run sitesignals setup first, or give its path with --key.`
			: `${ path } is not a key file: it is not JSON.` );
	}
	if ( key?.type !== 'service_account' || ! key.client_email || ! key.private_key ) {
		throw new Stop( `${ path } is not a service account's key file (it has no client_email and private_key).` );
	}
	return { text: JSON.stringify( key ), email: key.client_email };
}

async function run( o ) {
	if ( o.help ) {
		say( HELP );
		return 0;
	}
	const config = settings( await readFile( SETTINGS, 'utf8' ) );
	const name = o.name ?? config.name;
	if ( ! await readFile( WORKER ).then( () => true, () => false ) ) {
		throw new Stop( 'the Worker is not built yet. In a clone of the repo, run: npm ci' );
	}
	const version = JSON.parse( await readFile( join( ROOT, 'package.json' ), 'utf8' ) ).version;
	const keyPath = resolve( o.key ?? 'sitesignals-key.json' );
	const apiKeyPath = resolve( o[ 'api-key' ] ?? join( dirname( keyPath ), API_KEY_FILE ) );

	const folder = await mkdtemp( join( tmpdir(), 'sitesignals-deploy-' ) );
	try {
		if ( o[ 'dry-run' ] ) {
			say( `Dry run: nothing is uploaded.\n\nIt would run, in a folder of its own:\n  npx -y ${ WRANGLER } deploy --config <the settings of this package> [--secrets-file <a file readable only by you>]\n\nThe Worker: ${ name }, sitesignals ${ version }, uploaded as built (${ WORKER }).\nA first deploy also sends these as secrets: GOOGLE_SERVICE_ACCOUNT_KEY from ${ keyPath }, ALLOWED_GITHUB_LOGIN${ o.login ? ` (${ o.login })` : ' from --login' }, and GOOGLE_API_KEY if ${ apiKeyPath } is there.` );
			return 0;
		}

		const who = await wrangler( [ 'whoami' ], folder ).catch( ( error ) => {
			if ( error.code === 'ENOENT' ) {
				throw new Stop( 'npx is not here: this needs Node.js 22 or newer, which brings npx.' );
			}
			throw error;
		} );
		if ( who.code !== 0 || /not authenticated|not logged in/i.test( `${ who.out }${ who.err }` ) ) {
			throw new Stop( `wrangler is not signed in to Cloudflare. Run npx wrangler login (${ LOGIN }), then this command again. Where a browser cannot come back to this terminal, such as Google Cloud Shell, make an API token with the "Edit Cloudflare Workers" template (${ TOKEN }) and set it as CLOUDFLARE_API_TOKEN for this command.` );
		}

		// The secrets the Worker has now; a failure means there is no such Worker yet.
		const listed = await wrangler( [ 'secret', 'list', '--name', name, '--format', 'json' ], folder );
		let has = [];
		if ( listed.code === 0 ) {
			try {
				has = JSON.parse( listed.out ).map( ( s ) => s.name );
			} catch {
				// An answer that is not a list: treated as no secrets.
			}
		}
		const first = listed.code !== 0;

		const secrets = {};
		if ( o.login === undefined && ! has.includes( 'ALLOWED_GITHUB_LOGIN' ) ) {
			throw new Stop( '--login: give your GitHub username, the one account that will be able to sign in to this server: sitesignals deploy --login octocat' );
		}
		if ( o.key !== undefined || ! has.includes( 'GOOGLE_SERVICE_ACCOUNT_KEY' ) ) {
			const key = await keyText( keyPath );
			secrets.GOOGLE_SERVICE_ACCOUNT_KEY = key.text;
			say( `Key: ${ keyPath }, for ${ key.email }. It goes to Cloudflare as a secret and is not shown.` );
		}
		if ( o.login !== undefined ) {
			secrets.ALLOWED_GITHUB_LOGIN = o.login;
		}
		if ( o[ 'api-key' ] !== undefined || ! has.includes( 'GOOGLE_API_KEY' ) ) {
			const apiKey = await readFile( apiKeyPath, 'utf8' ).then( ( text ) => text.trim(), () => '' );
			if ( apiKey ) {
				secrets.GOOGLE_API_KEY = apiKey;
				say( `API key: ${ apiKeyPath }, for the real-user speed data. Also a secret, not shown.` );
			} else if ( o[ 'api-key' ] !== undefined ) {
				throw new Stop( `--api-key: there is no API key in ${ apiKeyPath }.` );
			}
		}

		// The package's own settings, pointed at the built Worker.
		const file = join( folder, 'wrangler.json' );
		const { $schema: _schema, ...rest } = config;
		await writeFile( file, JSON.stringify( { ...rest, name, main: WORKER, no_bundle: true }, null, '\t' ) );
		const args = [ 'deploy', '--config', file ];
		if ( Object.keys( secrets ).length ) {
			const secretsFile = join( folder, 'secrets.json' );
			await writeFile( secretsFile, JSON.stringify( secrets ), { mode: 0o600 } );
			args.push( '--secrets-file', secretsFile );
		}
		say( `\n${ first ? 'Deploying' : 'Updating' } the Worker ${ name } with sitesignals ${ version }…\n` );
		const deployed = await wrangler( args, folder, { show: true } );
		if ( deployed.code !== 0 ) {
			throw new Stop( 'wrangler deploy failed (its own message is above). Nothing else was changed.' );
		}
		const address = /https:\/\/[^\s]+\.workers\.dev/.exec( deployed.out )?.[ 0 ];
		const where = address ?? 'the address wrangler printed above';
		const mcp = address ? `${ address }/mcp` : 'that address followed by /mcp';

		const needsApp = ! has.includes( 'GITHUB_CLIENT_ID' ) || ! has.includes( 'GITHUB_CLIENT_SECRET' );
		say( `\nDone: ${ name } runs sitesignals ${ version } at ${ where }` );
		if ( needsApp ) {
			say( `\nOne step is left, and only you can do it: the GitHub sign-in.
  1. Open ${ where }: the page gives the two addresses to paste into a new GitHub OAuth App (${ OAUTH_APP }).
  2. Give the Worker the app's two values, each asked for without being shown:
       npx wrangler secret put GITHUB_CLIENT_ID --name ${ name }
       npx wrangler secret put GITHUB_CLIENT_SECRET --name ${ name }
Then connect your client to ${ mcp }` );
		} else {
			say( `Your client's address is unchanged: ${ mcp }` );
		}
		say( '\nTo update later: npx sitesignals@latest deploy' );
		return 0;
	} finally {
		await rm( folder, { recursive: true, force: true } );
	}
}

// For bin/stdio.mjs (`sitesignals deploy …`) and for running this file directly.
export async function main( argv ) {
	try {
		return await run( options( argv ) );
	} catch ( error ) {
		if ( error instanceof Stop ) {
			say( `sitesignals deploy: ${ error.message }` );
			return 1;
		}
		throw error;
	}
}

if ( import.meta.url === pathToFileURL( process.argv[ 1 ] ?? '' ).href ) {
	process.exitCode = await main( process.argv.slice( 2 ) );
}
