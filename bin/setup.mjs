#!/usr/bin/env node
// bin/setup.mjs: the Google side in one command. The Cloud project, the APIs,
// the service account and its key file, and (given a domain or a URL) access
// to the Search Console property and, for the Gmail question, the sending
// domain in the account's Postmaster Tools list. Run it again at any point: each step first
// looks at what is there, so a second run only does what is left.
//
//   node bin/setup.mjs --domain example.com       in a clone, after npm ci
//   sitesignals setup --domain example.com        the same, through bin/stdio.mjs
//
// It runs gcloud, never through a shell. The key goes from gcloud to a file
// and from there to the person: it is never printed, never on a command line,
// never logged. Everything said to the person goes to stdout; a gcloud
// command that changes something shows its own progress and errors.
//
// Exit codes: 0 done; 1 cannot go on (the message says why); 2 waiting for
// DNS (run the same command again).

import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmod, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, basename, join, resolve } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { sender } from './lib/postmaster.mjs';
import { added, target, verifier, where } from './lib/verify.mjs';

// The APIs each module needs in the Cloud project. Each module's pull request adds its row.
export const APIS = {
	'search-console': [ 'searchconsole.googleapis.com', 'siteverification.googleapis.com' ],
	ga4: [ 'analyticsdata.googleapis.com', 'analyticsadmin.googleapis.com' ],
	postmaster: [ 'gmailpostmastertools.googleapis.com' ],
	crux: [ 'chromeuxreport.googleapis.com', 'apikeys.googleapis.com' ],
	pagespeed: [ 'pagespeedonline.googleapis.com' ],
};

// What --modules means when it is left out: the modules a deployment has on
// when MODULES is left out and GOOGLE_API_KEY is set. A test compares the two.
export const DEFAULT_MODULES = [ 'search-console', 'ga4', 'postmaster', 'crux', 'pagespeed' ];

// The module that uses the API key, and the API the key is restricted to.
// pagespeed signs in as the service account and needs no key.
const KEYED = [ 'crux' ];
const KEY_TARGETS = [ 'chromeuxreport.googleapis.com' ];
const API_KEY_FILE = 'sitesignals-api-key.txt';

const ACCOUNT = 'sitesignals';
const POLL_SECONDS = 15;
const INSTALL = 'https://cloud.google.com/sdk/docs/install';
const CLOUD_SHELL = 'https://shell.cloud.google.com/?show=terminal';
const KEY_POLICY = 'https://cloud.google.com/resource-manager/docs/organization-policy/restricting-service-accounts';
const DEPLOY = 'https://deploy.workers.cloudflare.com/?url=https://github.com/Performant-Web/sitesignals';
const ADD_PROPERTY = 'https://support.google.com/webmasters/answer/34592';
const GA4_ADD_USER = 'https://support.google.com/analytics/answer/9305788';
const NO_TERMINAL = 'https://github.com/Performant-Web/sitesignals#readme';

const HELP = `sitesignals setup: the Google side in one command.

Usage: sitesignals setup [options]
       node bin/setup.mjs [options]

  --domain <name>       the Search Console domain property to get access to (example.com)
  --url <https://…/>    or a URL-prefix property
  --postmaster-domain <name>
                        the domain your email is sent from, for the Gmail question
                        (default: the one given with --domain)
  --project <id>        the Cloud project; used if it exists, created if not
                        (default: the one in the key file, or a new sitesignals-xxxxxx)
  --modules <a,b>       which modules' APIs to enable (default ${ DEFAULT_MODULES.join( ',' ) })
  --key-out <path>      where the key file goes (default ./sitesignals-key.json)
                        (with crux, an API key goes beside it, in ${ API_KEY_FILE })
  --wait <seconds>      how long to keep trying the verification (default 300; 0 tries once)
  --dry-run             print each gcloud command and run none
  --help

Needs gcloud, signed in: ${ INSTALL }
or Google Cloud Shell, where it is already there: ${ CLOUD_SHELL }
The key is written to a file and never shown.

Exit codes: 0 done; 1 cannot go on; 2 waiting for DNS (run the same command again).`;

class Stop extends Error {
	constructor( message, code = 1 ) {
		super( message );
		this.code = code;
	}
}

const say = ( text ) => process.stdout.write( `${ text }\n` );

// --name value pairs and the two switches. Anything else is refused by name.
function parse( argv ) {
	const VALUES = [ 'project', 'domain', 'url', 'postmaster-domain', 'modules', 'key-out', 'wait' ];
	const out = {};
	for ( let i = 0; i < argv.length; i++ ) {
		const arg = argv[ i ];
		if ( arg === '--help' || arg === '-h' || arg === '--dry-run' ) {
			out[ arg === '-h' ? 'help' : arg.slice( 2 ) ] = true;
		} else if ( arg.startsWith( '--' ) && VALUES.includes( arg.slice( 2 ) ) ) {
			const value = argv[ ++i ];
			if ( value === undefined || value.startsWith( '--' ) ) {
				throw new Stop( `${ arg }: needs a value. See --help.` );
			}
			out[ arg.slice( 2 ) ] = value;
		} else {
			throw new Stop( `unknown option ${ arg }. See --help.` );
		}
	}
	return out;
}

function options( argv ) {
	const o = parse( argv );
	if ( o.help ) {
		return o;
	}
	if ( o.project !== undefined && ! /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test( o.project ) ) {
		throw new Stop( `--project: ${ JSON.stringify( o.project ) } is not a Cloud project id (6 to 30 lowercase letters, digits or hyphens, starting with a letter).` );
	}
	if ( o.domain !== undefined && o.url !== undefined ) {
		throw new Stop( '--domain, --url: give one or the other.' );
	}
	for ( const name of [ 'domain', 'postmaster-domain' ] ) {
		if ( o[ name ] !== undefined && ! /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test( o[ name ] ) ) {
			throw new Stop( `--${ name }: ${ JSON.stringify( o[ name ] ) } is not a domain name. Write it bare: example.com.` );
		}
	}
	if ( o.url !== undefined && ! /^https?:\/\/[^/\s]+\/(\S*\/)?$/.test( o.url ) ) {
		throw new Stop( `--url: ${ JSON.stringify( o.url ) } is not a URL-prefix property. Write it as Search Console does, ending in /: https://example.com/.` );
	}
	o.modules = ( o.modules ?? DEFAULT_MODULES.join( ',' ) ).split( ',' ).map( ( m ) => m.trim() ).filter( Boolean );
	const unknown = o.modules.find( ( m ) => ! APIS[ m ] );
	if ( unknown !== undefined || ! o.modules.length ) {
		throw new Stop( `--modules: unknown module ${ JSON.stringify( unknown ?? '' ) }. Modules: ${ Object.keys( APIS ).join( ', ' ) }.` );
	}
	if ( ( o.domain !== undefined || o.url !== undefined ) && ! o.modules.includes( 'search-console' ) ) {
		throw new Stop( '--domain, --url: they give Search Console access, so --modules must include search-console.' );
	}
	if ( o[ 'postmaster-domain' ] !== undefined && ! o.modules.includes( 'postmaster' ) ) {
		throw new Stop( '--postmaster-domain: it gives Postmaster Tools access, so --modules must include postmaster.' );
	}
	// The domain mail is sent from is usually the site's own.
	o.sender = o.modules.includes( 'postmaster' ) ? ( o[ 'postmaster-domain' ] ?? o.domain )?.toLowerCase() : undefined;
	o.wait = o.wait === undefined ? 300 : Number( o.wait );
	if ( ! Number.isInteger( o.wait ) || o.wait < 0 ) {
		throw new Stop( '--wait: a whole number of seconds, 0 or more.' );
	}
	o.keyOut = resolve( o[ 'key-out' ] ?? 'sitesignals-key.json' );
	return o;
}

// gcloud, started without a shell. `show`: a command that changes something,
// so the person sees gcloud's own progress, prompts and errors as they come.
function gcloud( args, { show = false } = {} ) {
	return new Promise( ( done, fail ) => {
		const child = spawn( 'gcloud', args, { stdio: [ show ? 'inherit' : 'ignore', 'pipe', show ? 'inherit' : 'pipe' ] } );
		let out = '';
		let err = '';
		child.stdout.on( 'data', ( chunk ) => {
			out += chunk;
		} );
		child.stderr?.on( 'data', ( chunk ) => {
			err += chunk;
		} );
		child.on( 'error', fail );
		child.on( 'close', ( code ) => done( { code, out: out.trim(), err } ) );
	} );
}

// A command that must work: its failure stops the run, with gcloud's own words already shown.
async function change( args, why ) {
	const result = await gcloud( args, { show: true } );
	if ( result.code !== 0 ) {
		throw new Stop( `gcloud ${ args.slice( 0, 3 ).join( ' ' ) } failed (above). ${ why }` );
	}
	return result;
}

const shown = ( args ) => `gcloud ${ args.map( ( a ) => ( /^[\w@%+=:,./-]+$/.test( a ) ? a : `'${ a.replaceAll( '\'', '\'\\\'\'' ) }'` ) ).join( ' ' ) }`;

async function readKey( path ) {
	try {
		return JSON.parse( await readFile( path, 'utf8' ) );
	} catch {
		return null;
	}
}

async function signedIn() {
	let version;
	try {
		version = await gcloud( [ '--version' ] );
	} catch ( error ) {
		if ( error.code === 'ENOENT' ) {
			throw new Stop( `gcloud is not installed here. Either install it (${ INSTALL }) and run gcloud auth login, or use Google Cloud Shell, where it is ready and signed in: ${ CLOUD_SHELL } (the terminal, not the editor). Without a terminal at all, the README has the same steps as links: ${ NO_TERMINAL }` );
		}
		throw error;
	}
	if ( version.code !== 0 ) {
		throw new Stop( `gcloud --version failed: ${ version.err.trim() }` );
	}
	const account = await gcloud( [ 'auth', 'list', '--filter=status:ACTIVE', '--format=value(account)' ] );
	if ( account.code !== 0 || ! account.out ) {
		throw new Stop( 'gcloud is not signed in. Run gcloud auth login, then this command again.' );
	}
	return account.out.split( '\n' )[ 0 ];
}

// The project: --project, else the one the key file belongs to, else the one
// project named sitesignals (a run that stopped before the key), else new.
async function project( o, dry ) {
	if ( o.project ) {
		return o.project;
	}
	const key = await readKey( o.keyOut );
	if ( key?.project_id ) {
		return key.project_id;
	}
	if ( ! dry ) {
		const named = await gcloud( [ 'projects', 'list', `--filter=name=${ ACCOUNT }`, '--format=value(projectId)' ] );
		const ids = named.code === 0 ? named.out.split( '\n' ).filter( Boolean ) : [];
		if ( ids.length === 1 ) {
			return ids[ 0 ];
		}
		if ( ids.length > 1 ) {
			throw new Stop( `there are ${ ids.length } projects named ${ ACCOUNT } (${ ids.join( ', ' ) }). Say which with --project.` );
		}
	}
	// 32 characters, so each byte's last five bits pick one evenly.
	const alphabet = 'abcdefghijklmnopqrstuvwxyz234567';
	return `${ ACCOUNT }-${ [ ...randomBytes( 6 ) ].map( ( b ) => alphabet[ b & 31 ] ).join( '' ) }`;
}

async function keyFile( o, email, id ) {
	const existing = await readKey( o.keyOut );
	if ( existing?.client_email === email && existing.private_key ) {
		say( `Key: kept ${ o.keyOut }, a key for ${ email }.` );
		return;
	}
	if ( await readFile( o.keyOut ).then( () => true, () => false ) ) {
		// Never overwrite a file this run did not make: it may be another key.
		throw new Stop( `${ o.keyOut } is already there and is not a key for ${ email }. Move it, or give another path with --key-out.` );
	}
	const temporary = join( dirname( o.keyOut ), `.${ basename( o.keyOut ) }.${ randomBytes( 4 ).toString( 'hex' ) }.tmp` );
	try {
		const result = await gcloud( [ 'iam', 'service-accounts', 'keys', 'create', temporary, `--iam-account=${ email }`, `--project=${ id }` ], { show: true } );
		if ( result.code !== 0 ) {
			// gcloud's error is on screen; this one is common enough to explain.
			throw new Stop( `could not create a key (gcloud's error is above). If it names the organisation policy iam.disableServiceAccountKeyCreation, your organisation does not allow key files; an administrator can allow them for this project: ${ KEY_POLICY }` );
		}
		// One line, so it pastes into a single-line field.
		const line = JSON.stringify( JSON.parse( await readFile( temporary, 'utf8' ) ) );
		await writeFile( o.keyOut, line, { mode: 0o600 } );
		// The mode given above only applies to a new file.
		await chmod( o.keyOut, 0o600 );
		say( `Key: written to ${ o.keyOut }, one line, readable only by you.` );
	} finally {
		await rm( temporary, { force: true } );
	}
}

// A key or an API made a moment ago can take a minute to work, and DNS takes
// its time: keep trying until --wait is over. `giveUp` says which errors
// trying again cannot fix.
function retrying( o ) {
	const deadline = Date.now() + o.wait * 1000;
	return async ( what, giveUp = () => false ) => {
		for ( ;; ) {
			try {
				return { value: await what() };
			} catch ( error ) {
				if ( giveUp( error ) || Date.now() + POLL_SECONDS * 1000 > deadline ) {
					return { error };
				}
				await new Promise( ( wake ) => setTimeout( wake, POLL_SECONDS * 1000 ) );
			}
		}
	};
}

// The sending domain, in the service account's own Postmaster Tools list and
// verified: the only way found for the API to list it. A domain the account
// already verified for Search Console passes with no new record.
async function postmasterAccess( o, email ) {
	const domain = o.sender;
	say( `\nGmail Postmaster Tools access for ${ domain }: ${ email } adds the domain to its own list and verifies it.` );
	const { googleApi, serviceAccount } = await core();
	const s = sender( { credential: serviceAccount( await readFile( o.keyOut, 'utf8' ) ), googleApi } );
	const attempt = retrying( o );
	const found = await attempt( () => s.listed( domain ) );
	if ( found.error ) {
		throw new Stop( `could not read the Postmaster Tools list: ${ found.error.message }` );
	}
	if ( found.value?.verificationState === 'VERIFIED' ) {
		say( `Already there: ${ domain } is verified in the account's Postmaster Tools list.` );
		return 0;
	}
	if ( ! found.value ) {
		// Already there (409) is as good as made.
		const made = await attempt( () => s.create( domain ), ( error ) => error.status === 409 );
		if ( made.error && made.error.status !== 409 ) {
			throw new Stop( `could not add ${ domain } to the Postmaster Tools list: ${ made.error.message }` );
		}
	}
	try {
		await s.verify( domain );
	} catch {
		const token = await attempt( () => s.token( domain ) );
		if ( token.error ) {
			throw new Stop( `could not get a verification record for ${ domain }: ${ token.error.message }` );
		}
		say( `\nAdd this TXT record at the DNS host for ${ domain } (name: @ or the bare domain), next to the ones already there:\n\n  ${ token.value }\n` );
		if ( o.wait ) {
			say( `Trying the verification every ${ POLL_SECONDS } seconds for up to ${ o.wait } seconds…` );
		}
		const verified = await attempt( () => s.verify( domain ) );
		if ( verified.error ) {
			say( `Not verified yet: ${ verified.error.message }\nAdd the record, wait for DNS (a few minutes), then run the same command again.` );
			return 2;
		}
	}
	say( `Verified: ${ domain } is in the account's Postmaster Tools list; the postmaster_domains tool lists it within five minutes (its cache). Google has numbers only for a domain that sends Gmail users a steady volume of mail.` );
	return 0;
}

async function searchConsoleAccess( o, email ) {
	const byHand = `add ${ email } by hand in Search Console, Settings, Users and permissions, as a Restricted user (for a new account it may answer "email not found"; the verification above is the way round that)`;
	if ( ! o.domain && ! o.url ) {
		say( `\nSearch Console access, two ways:\n  - run this again with --domain example.com (or --url https://example.com/): the service account verifies the site through a DNS record and becomes an Owner of the property;\n  - or ${ byHand }.` );
		return 0;
	}
	const t = target( o );
	say( `\nSearch Console access for ${ t.siteUrl }. This makes ${ email } an Owner of the property. The other way: ${ byHand }.\nThis assumes ${ t.siteUrl } is already a property in your Search Console; if not, add it first: ${ ADD_PROPERTY }` );
	const { googleApi, serviceAccount } = await core();
	const v = verifier( { credential: serviceAccount( await readFile( o.keyOut, 'utf8' ) ), googleApi } );
	const attempt = retrying( o );
	const token = await attempt( () => v.token( t ) );
	if ( token.error ) {
		throw new Stop( `could not get a verification token: ${ token.error.message }` );
	}
	say( `\n${ where( t, token.value ).trimEnd() }\n` );
	if ( o.wait ) {
		say( `Trying the verification every ${ POLL_SECONDS } seconds for up to ${ o.wait } seconds…` );
	}
	const owned = await attempt( () => v.verify( t ) );
	if ( owned.error ) {
		say( `Not verified yet: ${ owned.error.message }\nAdd the record, wait for DNS (a few minutes), then run the same command again.` );
		return 2;
	}
	say( `Verified: ${ email } is now an owner of ${ owned.value }.` );
	await v.add( t );
	process.stdout.write( added( t ) );
	return 0;
}

async function core() {
	try {
		return await import( '../dist/core/index.js' );
	} catch ( error ) {
		if ( error.code === 'ERR_MODULE_NOT_FOUND' && String( error.message ).includes( 'dist' ) ) {
			throw new Stop( 'not built yet. In a clone of the repo, run: npm ci' );
		}
		throw error;
	}
}

// The key, from this machine to the person, without showing it.
// The API key, for crux: made once, with a fixed id so a second run finds it,
// restricted to the one API that takes it. Its string is in what gcloud
// answers, so neither command's output is shown; the string goes to a file.
async function apiKeyFile( o, id ) {
	const path = join( dirname( o.keyOut ), API_KEY_FILE );
	const kept = await readFile( path, 'utf8' ).then( ( text ) => text.trim(), () => '' );
	if ( kept ) {
		say( `API key: kept ${ path }.` );
		return path;
	}
	const project = `--project=${ id }`;
	if ( ( await gcloud( [ 'services', 'api-keys', 'describe', ACCOUNT, project, '--format=value(name)' ] ) ).code !== 0 ) {
		const made = await gcloud( [ 'services', 'api-keys', 'create', `--key-id=${ ACCOUNT }`, `--display-name=${ ACCOUNT }`, ...KEY_TARGETS.map( ( api ) => `--api-target=service=${ api }` ), project ] );
		if ( made.code !== 0 ) {
			throw new Stop( 'could not create the API key: gcloud services api-keys create failed. Run it again in a minute: the API Keys API may still be turning on.' );
		}
	}
	const key = await gcloud( [ 'services', 'api-keys', 'get-key-string', ACCOUNT, project, '--format=value(keyString)' ] );
	if ( key.code !== 0 || ! key.out ) {
		throw new Stop( 'could not read the API key\'s string: gcloud services api-keys get-key-string failed.' );
	}
	await writeFile( path, `${ key.out }\n`, { mode: 0o600 } );
	await chmod( path, 0o600 );
	say( `API key: written to ${ path }, readable only by you, restricted to the Chrome UX Report API. It goes in the setting GOOGLE_API_KEY.` );
	return path;
}

async function handOver( path ) {
	if ( process.env.CLOUD_SHELL === 'true' ) {
		say( `\nDownloading ${ basename( path ) } through your browser (cloudshell download)…` );
		const child = spawn( 'cloudshell', [ 'download', path ], { stdio: 'inherit' } );
		const code = await new Promise( ( done ) => {
			child.on( 'error', () => done( -1 ) );
			child.on( 'close', done );
		} );
		if ( code !== 0 ) {
			say( `The download did not start. In the Cloud Shell terminal's menu, choose Download and give ${ path }.` );
		}
		return;
	}
	const copy = process.platform === 'darwin' ? `pbcopy < ${ path }` : `xclip -selection clipboard < ${ path }   (or: wl-copy < ${ path })`;
	say( `\nThe key is in ${ path }. To paste it somewhere without showing it, copy it with:\n  ${ copy }` );
}

async function run( o ) {
	if ( o.help ) {
		say( HELP );
		return 0;
	}
	if ( process.platform === 'win32' ) {
		// Node starts gcloud.cmd only through cmd.exe, a shell, which this program never uses.
		throw new Stop( `on Windows, run this in Google Cloud Shell, where gcloud is ready and signed in: ${ CLOUD_SHELL } (or in WSL with gcloud installed).` );
	}
	const dry = o[ 'dry-run' ];
	if ( dry ) {
		say( 'Dry run: these are the gcloud commands a first run makes. None is run.\n' );
	} else {
		say( `gcloud is signed in as ${ await signedIn() }.` );
	}
	const id = await project( o, dry );
	const email = `${ ACCOUNT }@${ id }.iam.gserviceaccount.com`;
	const apis = [ ...new Set( o.modules.flatMap( ( m ) => APIS[ m ] ) ) ];
	const steps = {
		project: [ 'projects', 'create', id, `--name=${ ACCOUNT }` ],
		apis: ( list ) => [ 'services', 'enable', ...list, `--project=${ id }` ],
		account: [ 'iam', 'service-accounts', 'create', ACCOUNT, `--display-name=${ ACCOUNT }`, `--project=${ id }` ],
	};
	if ( dry ) {
		const keyed = o.modules.some( ( m ) => KEYED.includes( m ) ) ? [ [ 'services', 'api-keys', 'create', `--key-id=${ ACCOUNT }`, `--display-name=${ ACCOUNT }`, ...KEY_TARGETS.map( ( api ) => `--api-target=service=${ api }` ), `--project=${ id }` ] ] : [];
		for ( const args of [ steps.project, steps.apis( apis ), steps.account, [ 'iam', 'service-accounts', 'keys', 'create', '<a temporary file beside the key>', `--iam-account=${ email }`, `--project=${ id }` ], ...keyed ] ) {
			say( `  ${ shown( args ) }` );
		}
		say( `\nThen the key is written to ${ o.keyOut } as one line, readable only by you.${ o.domain || o.url ? ` Then the service account verifies ${ o.domain ?? o.url } through the Site Verification API and adds it to its Search Console list.` : '' }${ o.sender ? ` Then it adds ${ o.sender } to its Gmail Postmaster Tools list and verifies it.` : '' }` );
		return 0;
	}

	if ( ( await gcloud( [ 'projects', 'describe', id, '--format=value(projectId)' ] ) ).code === 0 ) {
		say( `Project: ${ id }, already there.` );
	} else {
		await change( steps.project, 'A project id is unique across Google Cloud: try another with --project.' );
		say( `Project: ${ id }, created.` );
	}

	const enabled = await gcloud( [ 'services', 'list', '--enabled', `--project=${ id }`, '--format=value(config.name)' ] );
	const on = enabled.code === 0 ? enabled.out.split( '\n' ) : [];
	const missing = apis.filter( ( a ) => ! on.includes( a ) );
	if ( missing.length ) {
		await change( steps.apis( missing ), 'The APIs could not be enabled.' );
	}
	say( `APIs: ${ apis.join( ', ' ) }${ missing.length ? '' : ', already on' }.` );

	if ( ( await gcloud( [ 'iam', 'service-accounts', 'describe', email, `--project=${ id }`, '--format=value(email)' ] ) ).code === 0 ) {
		say( `Service account: ${ email }, already there.` );
	} else {
		await change( steps.account, 'The service account could not be created.' );
		// It is given no role in the project: it needs none.
		say( `Service account: ${ email }, created, with no role in the project (it needs none).` );
	}

	await keyFile( o, email, id );
	let access = o.modules.includes( 'search-console' ) ? await searchConsoleAccess( o, email ) : 0;
	if ( o.modules.includes( 'postmaster' ) ) {
		if ( ! o.sender ) {
			say( '\nGmail Postmaster Tools access: run this again with --postmaster-domain example.com, the domain your email is sent from; the service account then adds it to its own Postmaster Tools list and verifies it. Until then the postmaster tools answer that they can read nothing.' );
		} else if ( access === 2 && o.sender === o.domain?.toLowerCase() ) {
			// The same DNS record settles both: no second record to ask for.
			say( `\nGmail Postmaster Tools access for ${ o.sender }: after the record above is live, the same command adds the domain there too.` );
		} else {
			access = Math.max( access, await postmasterAccess( o, email ) );
		}
	}
	if ( o.modules.includes( 'ga4' ) ) {
		// Adding a user takes the person's own Google Analytics access, which
		// gcloud's sign-in does not carry, so this step is theirs.
		say( `\nGoogle Analytics access: in Google Analytics, open Admin, then Property access management, then Add users, and add ${ email } with the role Viewer, for each GA4 property it should read (${ GA4_ADD_USER }). Until then the ga4 tools answer that they can read nothing.` );
	}
	// The key file first: a problem with the API key must not keep it back.
	await handOver( o.keyOut );
	const apiKey = o.modules.some( ( m ) => KEYED.includes( m ) ) ? await apiKeyFile( o, id ) : undefined;
	if ( apiKey ) {
		await handOver( apiKey );
	}

	say( `\n${ access === 2 ? 'Nearly done' : 'Done' }:
  project          ${ id }
  service account  ${ email }
  key file         ${ o.keyOut }${ apiKey ? `\n  API key          ${ apiKey } (the setting GOOGLE_API_KEY)` : '' }
Next: deploy with the Deploy to Cloudflare button and paste the key when it asks: ${ DEPLOY }
  or, from a terminal signed in to Cloudflare: npx -y sitesignals deploy --login <your GitHub username> --key ${ o.keyOut }${ apiKey ? '\nThen, for the real-user speed data from Chrome, add the API key to the Worker as a Secret named GOOGLE_API_KEY.' : '' }
To undo all of it: gcloud projects delete ${ id }` );
	return access;
}

// For bin/stdio.mjs (`sitesignals setup …`) and for running this file directly.
export async function main( argv ) {
	try {
		return await run( options( argv ) );
	} catch ( error ) {
		if ( error instanceof Stop ) {
			say( `sitesignals setup: ${ error.message }` );
			return error.code;
		}
		throw error;
	}
}

if ( import.meta.url === pathToFileURL( process.argv[ 1 ] ?? '' ).href ) {
	process.exitCode = await main( process.argv.slice( 2 ) );
}
