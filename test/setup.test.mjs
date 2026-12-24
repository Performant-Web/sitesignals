// bin/setup.mjs as a person runs it: the real program, with a fake gcloud and
// a fake cloudshell first on PATH (test/fixtures/bin) and Google's own APIs
// answered by test/fixtures/fake-google.mjs. PATH holds nothing else but
// node's own folder, so a real gcloud is never reached.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const ROOT = fileURLToPath( new URL( '..', import.meta.url ) );
const SETUP = join( ROOT, 'bin/setup.mjs' );
const STDIO = join( ROOT, 'bin/stdio.mjs' );
const FAKE = join( ROOT, 'test/fixtures/fake-google.mjs' );
const FAKE_BIN = join( ROOT, 'test/fixtures/bin' );
const NODE_DIR = dirname( process.execPath );
const ID = 'sitesignals-test01';
const EMAIL = `sitesignals@${ ID }.iam.gserviceaccount.com`;
const APIS = [ 'searchconsole.googleapis.com', 'siteverification.googleapis.com' ];
// With --modules left out: every module that answers a question.
const DEFAULT_APIS = [ ...APIS, 'analyticsdata.googleapis.com', 'analyticsadmin.googleapis.com', 'gmailpostmastertools.googleapis.com', 'chromeuxreport.googleapis.com', 'apikeys.googleapis.com', 'pagespeedonline.googleapis.com' ];

let dir;
let keyOut;

beforeEach( () => {
	dir = mkdtempSync( join( tmpdir(), 'sitesignals-setup-' ) );
	keyOut = join( dir, 'key.json' );
	state( { signedIn: true } );
} );
afterEach( () => rmSync( dir, { recursive: true, force: true } ) );

const state = ( value ) => writeFileSync( join( dir, 'state.json' ), JSON.stringify( value ) );
const calls = () => ( existsSync( join( dir, 'gcloud.log' ) ) ? readFileSync( join( dir, 'gcloud.log' ), 'utf8' ).trim().split( '\n' ).filter( Boolean ).map( ( l ) => JSON.parse( l ) ) : [] );
// The calls that change something.
const changes = () => calls().filter( ( c ) => c.includes( 'create' ) || c.includes( 'enable' ) || c[ 0 ] === 'cloudshell' ).map( ( c ) => c.slice( 0, c[ 0 ] === 'iam' ? 4 : 2 ).join( ' ' ) );
const google = () => ( existsSync( join( dir, 'google.log' ) ) ? readFileSync( join( dir, 'google.log' ), 'utf8' ).trim().split( '\n' ) : [] );

function run( args, { env = {}, bin = SETUP, path = `${ FAKE_BIN }:${ NODE_DIR }` } = {} ) {
	return spawnSync( process.execPath, [ '--import', FAKE, bin, ...args ], {
		cwd: dir,
		env: { PATH: path, FAKE_GCLOUD_LOG: join( dir, 'gcloud.log' ), FAKE_GCLOUD_STATE: join( dir, 'state.json' ), FAKE_GOOGLE_LOG: join( dir, 'google.log' ), ...env },
		encoding: 'utf8',
		timeout: 30_000,
	} );
}
const said = ( result ) => `${ result.stdout }${ result.stderr }`;

describe( 'bin/setup.mjs', () => {
	it( 'makes the project, the APIs, the service account and the key on a first run, in that order', () => {
		const result = run( [ '--project', ID, '--key-out', keyOut ] );
		expect( result.status, said( result ) ).toBe( 0 );
		expect( changes() ).toEqual( [ 'projects create', 'services enable', 'iam service-accounts create sitesignals', 'iam service-accounts keys create', 'services api-keys' ] );
		expect( calls().find( ( c ) => c[ 1 ] === 'enable' ) ).toEqual( [ 'services', 'enable', ...DEFAULT_APIS, `--project=${ ID }` ] );
		expect( calls().find( ( c ) => c[ 1 ] === 'service-accounts' && c[ 2 ] === 'create' ) ).toEqual( [ 'iam', 'service-accounts', 'create', 'sitesignals', '--display-name=sitesignals', `--project=${ ID }` ] );
		expect( result.stdout ).toContain( `service account  ${ EMAIL }` );
		expect( result.stdout ).toContain( 'https://deploy.workers.cloudflare.com/?url=https://github.com/Performant-Web/sitesignals' );
		expect( result.stdout ).toContain( `gcloud projects delete ${ ID }` );
		expect( result.stdout ).toContain( 'as a Secret named GOOGLE_API_KEY' );
	} );

	it( 'has the same modules by default as a deployment that leaves MODULES out', async () => {
		const { DEFAULT_MODULES } = await import( '../bin/setup.mjs' );
		const { loadModules } = await import( '../dist/core/index.js' );
		const key = JSON.stringify( { type: 'service_account', client_email: EMAIL, private_key: '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----' } );
		expect( [ ...DEFAULT_MODULES, 'core' ] ).toEqual( loadModules( { serviceAccountKey: key, apiKey: 'x' } ).map( ( m ) => m.name ) );
	} );

	it( 'writes the key as one line, readable only by its owner, and never shows it', () => {
		const result = run( [ '--project', ID, '--key-out', keyOut ] );
		expect( result.status, said( result ) ).toBe( 0 );
		const text = readFileSync( keyOut, 'utf8' );
		expect( text.split( '\n' ) ).toHaveLength( 1 );
		expect( JSON.parse( text ) ).toMatchObject( { client_email: EMAIL, project_id: ID, private_key_id: 'KEY-MARKER-0123456789' } );
		expect( statSync( keyOut ).mode & 0o777 ).toBe( 0o600 );
		const body = JSON.parse( text ).private_key.split( '\n' )[ 1 ];
		expect( said( result ) ).not.toContain( 'KEY-MARKER' );
		expect( said( result ) ).not.toContain( body );
		// The key never travels on a command line, and the temporary file is gone.
		expect( JSON.stringify( calls() ) ).not.toContain( 'KEY-MARKER' );
		expect( readdirSync( dir ).filter( ( f ) => f.endsWith( '.tmp' ) ) ).toEqual( [] );
		expect( result.stdout ).toMatch( /xclip -selection clipboard < .*key\.json|pbcopy < .*key\.json/ );
	} );

	it( 'creates nothing and keeps the key on a second run, finding the project from the key file', () => {
		expect( run( [ '--project', ID, '--key-out', keyOut ] ).status ).toBe( 0 );
		const key = readFileSync( keyOut, 'utf8' );
		rmSync( join( dir, 'gcloud.log' ) );
		const again = run( [ '--key-out', keyOut ] );
		expect( again.status, said( again ) ).toBe( 0 );
		expect( changes() ).toEqual( [] );
		expect( readFileSync( keyOut, 'utf8' ) ).toBe( key );
		expect( again.stdout ).toContain( `Project: ${ ID }, already there.` );
		expect( again.stdout ).toContain( `Key: kept ${ keyOut }` );
	} );

	it( 'finds the project named sitesignals when a run stopped before the key', () => {
		state( { signedIn: true, projects: [ ID ] } );
		const result = run( [ '--key-out', keyOut ] );
		expect( result.status, said( result ) ).toBe( 0 );
		expect( changes() ).toEqual( [ 'services enable', 'iam service-accounts create sitesignals', 'iam service-accounts keys create', 'services api-keys' ] );
	} );

	it( 'makes a new project id when there is none to find', () => {
		state( { signedIn: true } );
		const result = run( [ '--key-out', keyOut ] );
		expect( result.status, said( result ) ).toBe( 0 );
		expect( calls().find( ( c ) => c[ 1 ] === 'create' )[ 2 ] ).toMatch( /^sitesignals-[a-z0-9]{6}$/ );
	} );

	it( 'never overwrites a file at --key-out that is not this account\'s key', () => {
		writeFileSync( keyOut, '{"client_email":"someone@else.iam.gserviceaccount.com","private_key":"x"}' );
		const result = run( [ '--project', ID, '--key-out', keyOut ] );
		expect( result.status ).toBe( 1 );
		expect( result.stdout ).toContain( 'is already there and is not a key for' );
		expect( readFileSync( keyOut, 'utf8' ) ).toContain( 'someone@else' );
		expect( changes() ).not.toContain( 'iam service-accounts keys create' );
	} );

	it( 'runs nothing in a dry run and prints the commands', () => {
		const result = run( [ '--project', ID, '--key-out', keyOut, '--dry-run', '--domain', 'example.com' ] );
		expect( result.status, said( result ) ).toBe( 0 );
		expect( calls() ).toEqual( [] );
		expect( google() ).toEqual( [] );
		expect( existsSync( keyOut ) ).toBe( false );
		expect( result.stdout ).toContain( `gcloud projects create ${ ID } --name=sitesignals` );
		expect( result.stdout ).toContain( `gcloud services enable ${ DEFAULT_APIS.join( ' ' ) } --project=${ ID }` );
		expect( result.stdout ).toContain( 'gcloud iam service-accounts keys create' );
	} );

	it( 'stops with the install page and Cloud Shell when gcloud is not there', () => {
		const result = run( [ '--project', ID ], { path: NODE_DIR } );
		expect( result.status ).toBe( 1 );
		expect( result.stdout ).toContain( 'https://cloud.google.com/sdk/docs/install' );
		expect( result.stdout ).toContain( 'https://shell.cloud.google.com/?show=terminal' );
	} );

	it( 'stops saying gcloud auth login when gcloud is not signed in', () => {
		state( { signedIn: false } );
		const result = run( [ '--project', ID ] );
		expect( result.status ).toBe( 1 );
		expect( result.stdout ).toContain( 'gcloud auth login' );
		expect( changes() ).toEqual( [] );
	} );

	it( 'explains the organisation policy when Google refuses the key', () => {
		state( { signedIn: true, keyPolicy: true } );
		const result = run( [ '--project', ID, '--key-out', keyOut ] );
		expect( result.status ).toBe( 1 );
		expect( result.stderr ).toContain( 'iam.disableServiceAccountKeyCreation' );
		expect( result.stdout ).toContain( 'https://cloud.google.com/resource-manager/docs/organization-policy/restricting-service-accounts' );
		expect( existsSync( keyOut ) ).toBe( false );
		expect( readdirSync( dir ).filter( ( f ) => f.endsWith( '.tmp' ) ) ).toEqual( [] );
	} );

	it.each( [
		[ [ '--modules', 'search-console,ga5' ], /--modules: unknown module "ga5"\. Modules: search-console, ga4/ ],
		[ [ '--modules', 'ga4', '--domain', 'example.com' ], /--domain, --url: they give Search Console access, so --modules must include search-console/ ],
		[ [ '--project', 'Bad_Id' ], /--project: "Bad_Id" is not a Cloud project id/ ],
		[ [ '--domain', 'https://example.com/' ], /--domain: .* is not a domain name/ ],
		[ [ '--url', 'https://example.com' ], /--url: .* ending in \// ],
		[ [ '--domain', 'example.com', '--url', 'https://example.com/' ], /give one or the other/ ],
		[ [ '--postmaster-domain', 'https://example.com/' ], /--postmaster-domain: .* is not a domain name/ ],
		[ [ '--modules', 'search-console', '--postmaster-domain', 'example.com' ], /--postmaster-domain: it gives Postmaster Tools access, so --modules must include postmaster/ ],
		[ [ '--wait', 'soon' ], /--wait: a whole number/ ],
		[ [ '--frobnicate' ], /unknown option --frobnicate/ ],
		[ [ '--project' ], /--project: needs a value/ ],
	] )( 'refuses %j by name, before running gcloud', ( args, message ) => {
		const result = run( args );
		expect( result.status ).toBe( 1 );
		expect( result.stdout ).toMatch( message );
		expect( calls() ).toEqual( [] );
	} );

	it( 'prints the TXT record and is verified at once when Google agrees', () => {
		const result = run( [ '--project', ID, '--key-out', keyOut, '--domain', 'example.com' ] );
		expect( result.status, said( result ) ).toBe( 0 );
		expect( result.stdout ).toContain( 'google-site-verification=made-up-token' );
		expect( result.stdout ).toContain( `This makes ${ EMAIL } an Owner of the property` );
		expect( result.stdout ).toContain( 'Settings, Users and permissions, as a Restricted user' );
		expect( result.stdout ).toContain( `Verified: ${ EMAIL } is now an owner of example.com.` );
		expect( result.stdout ).toContain( 'Added sc-domain:example.com to the account\'s Search Console properties' );
		expect( google() ).toContain( 'PUT https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Aexample.com' );
		expect( said( result ) ).not.toContain( 'KEY-MARKER' );
	} );

	it( 'exits 2 with --wait 0 while Google cannot see the record, and adds nothing', () => {
		const result = run( [ '--project', ID, '--key-out', keyOut, '--domain', 'example.com', '--wait', '0' ], { env: { FAKE_GOOGLE_UNVERIFIED: 'true' } } );
		expect( result.status ).toBe( 2 );
		expect( result.stdout ).toContain( 'google-site-verification=made-up-token' );
		expect( result.stdout ).toContain( 'Not verified yet: siteVerification.insert: Google answered 400' );
		expect( result.stdout ).toContain( 'run the same command again' );
		expect( google().some( ( l ) => l.startsWith( 'PUT ' ) ) ).toBe( false );
	} );

	it( 'uses the meta tag for a URL-prefix property', () => {
		const result = run( [ '--project', ID, '--key-out', keyOut, '--url', 'https://example.com/' ] );
		expect( result.status, said( result ) ).toBe( 0 );
		expect( result.stdout ).toContain( '<meta name="google-site-verification" content="made-up-token" />' );
		expect( google().at( -1 ) ).toBe( 'PUT https://www.googleapis.com/webmasters/v3/sites/https%3A%2F%2Fexample.com%2F' );
	} );

	it( 'turns on the ga4 APIs with --modules, and names the GA4 page where the email is added', () => {
		const result = run( [ '--project', ID, '--key-out', keyOut, '--modules', 'search-console,ga4' ] );
		expect( result.status, said( result ) ).toBe( 0 );
		expect( calls().find( ( c ) => c[ 1 ] === 'enable' ) ).toEqual( [ 'services', 'enable', ...APIS, 'analyticsdata.googleapis.com', 'analyticsadmin.googleapis.com', `--project=${ ID }` ] );
		expect( result.stdout ).toContain( `Google Analytics access: in Google Analytics, open Admin, then Property access management, then Add users, and add ${ EMAIL } with the role Viewer` );
		expect( result.stdout ).toContain( 'https://support.google.com/analytics/answer/9305788' );
	} );

	it( 'with crux, makes an API key restricted to its API and writes it, readable only by its owner, never shown', () => {
		const result = run( [ '--project', ID, '--key-out', keyOut, '--modules', 'search-console,crux' ] );
		expect( result.status, said( result ) ).toBe( 0 );
		expect( calls().find( ( c ) => c[ 1 ] === 'enable' ) ).toEqual( [ 'services', 'enable', ...APIS, 'chromeuxreport.googleapis.com', 'apikeys.googleapis.com', `--project=${ ID }` ] );
		expect( calls().find( ( c ) => c[ 1 ] === 'api-keys' && c[ 2 ] === 'create' ) ).toEqual( [ 'services', 'api-keys', 'create', '--key-id=sitesignals', '--display-name=sitesignals', '--api-target=service=chromeuxreport.googleapis.com', `--project=${ ID }` ] );
		const path = join( dirname( keyOut ), 'sitesignals-api-key.txt' );
		expect( readFileSync( path, 'utf8' ) ).toBe( 'API-KEY-MARKER-sitesignals\n' );
		expect( statSync( path ).mode & 0o777 ).toBe( 0o600 );
		expect( result.stdout ).toContain( `API key          ${ path } (the setting GOOGLE_API_KEY)` );
		// gcloud's create prints the key string: none of it reaches the person's screen.
		expect( said( result ) ).not.toContain( 'API-KEY-MARKER' );
	} );

	it( 'with crux, keeps an API key file it finds, and reads a key Google already has without making another', () => {
		run( [ '--project', ID, '--key-out', keyOut, '--modules', 'crux' ] );
		writeFileSync( join( dir, 'gcloud.log' ), '' );
		const again = run( [ '--project', ID, '--key-out', keyOut, '--modules', 'crux' ] );
		expect( again.status, said( again ) ).toBe( 0 );
		expect( again.stdout ).toContain( 'API key: kept' );
		expect( calls().filter( ( c ) => c[ 1 ] === 'api-keys' ) ).toEqual( [] );
		rmSync( join( dirname( keyOut ), 'sitesignals-api-key.txt' ) );
		const lost = run( [ '--project', ID, '--key-out', keyOut, '--modules', 'crux' ] );
		expect( lost.status, said( lost ) ).toBe( 0 );
		expect( calls().filter( ( c ) => c[ 1 ] === 'api-keys' ).map( ( c ) => c[ 2 ] ) ).toEqual( [ 'describe', 'get-key-string' ] );
		expect( readFileSync( join( dirname( keyOut ), 'sitesignals-api-key.txt' ), 'utf8' ) ).toBe( 'API-KEY-MARKER-sitesignals\n' );
	} );

	it( 'with pagespeed, turns on its API; the API key is made for crux alone', () => {
		const result = run( [ '--project', ID, '--key-out', keyOut, '--modules', 'crux,pagespeed' ] );
		expect( result.status, said( result ) ).toBe( 0 );
		expect( calls().find( ( c ) => c[ 1 ] === 'enable' ) ).toEqual( [ 'services', 'enable', 'chromeuxreport.googleapis.com', 'apikeys.googleapis.com', 'pagespeedonline.googleapis.com', `--project=${ ID }` ] );
		expect( calls().filter( ( c ) => c[ 1 ] === 'api-keys' && c[ 2 ] === 'create' ) ).toHaveLength( 1 );
		expect( readFileSync( join( dirname( keyOut ), 'sitesignals-api-key.txt' ), 'utf8' ) ).toBe( 'API-KEY-MARKER-sitesignals\n' );
		expect( said( result ) ).not.toContain( 'API-KEY-MARKER' );
	} );

	it( 'with pagespeed and no crux, makes no API key', () => {
		const result = run( [ '--project', ID, '--key-out', keyOut, '--modules', 'pagespeed' ] );
		expect( result.status, said( result ) ).toBe( 0 );
		expect( calls().find( ( c ) => c[ 1 ] === 'enable' ) ).toEqual( [ 'services', 'enable', 'pagespeedonline.googleapis.com', `--project=${ ID }` ] );
		expect( calls().filter( ( c ) => c[ 1 ] === 'api-keys' ) ).toEqual( [] );
		expect( result.stdout ).not.toContain( 'GOOGLE_API_KEY' );
	} );

	it( 'shows the API key command in a dry run with crux', () => {
		const result = run( [ '--project', ID, '--key-out', keyOut, '--modules', 'crux', '--dry-run' ] );
		expect( result.status, said( result ) ).toBe( 0 );
		expect( result.stdout ).toContain( `gcloud services api-keys create --key-id=sitesignals --display-name=sitesignals --api-target=service=chromeuxreport.googleapis.com --project=${ ID }` );
		expect( calls() ).toEqual( [] );
	} );

	it( 'with ga4 alone, turns on only its APIs and says nothing of Search Console', () => {
		const result = run( [ '--project', ID, '--key-out', keyOut, '--modules', 'ga4' ] );
		expect( result.status, said( result ) ).toBe( 0 );
		expect( calls().find( ( c ) => c[ 1 ] === 'enable' ) ).toEqual( [ 'services', 'enable', 'analyticsdata.googleapis.com', 'analyticsadmin.googleapis.com', `--project=${ ID }` ] );
		expect( result.stdout ).not.toContain( 'Search Console access' );
		expect( result.stdout ).toContain( 'Google Analytics access' );
		expect( google() ).toEqual( [] );
	} );

	it( 'names both ways to Search Console access without --domain or --url', () => {
		const result = run( [ '--project', ID, '--key-out', keyOut ] );
		expect( result.stdout ).toContain( 'run this again with --domain example.com' );
		expect( result.stdout ).toContain( `add ${ EMAIL } by hand in Search Console` );
		expect( google() ).toEqual( [] );
		expect( result.stdout ).toContain( 'Google Analytics access' );
		const alone = run( [ '--project', ID, '--key-out', keyOut, '--modules', 'search-console' ] );
		expect( alone.stdout ).not.toContain( 'Google Analytics access' );
	} );

	const PM = 'https://gmailpostmastertools.googleapis.com/v2';
	const postmaster = () => google().filter( ( l ) => l.includes( 'gmailpostmastertools' ) );

	it( 'with postmaster, turns on its API and says to give --postmaster-domain when there is no domain', () => {
		const result = run( [ '--project', ID, '--key-out', keyOut, '--modules', 'postmaster' ] );
		expect( result.status, said( result ) ).toBe( 0 );
		expect( calls().find( ( c ) => c[ 1 ] === 'enable' ) ).toEqual( [ 'services', 'enable', 'gmailpostmastertools.googleapis.com', `--project=${ ID }` ] );
		expect( result.stdout ).toContain( 'run this again with --postmaster-domain example.com, the domain your email is sent from' );
		expect( google() ).toEqual( [] );
	} );

	it( 'adds the sending domain to the account\'s Postmaster Tools list and verifies it, with no record when Google agrees', () => {
		const result = run( [ '--project', ID, '--key-out', keyOut, '--modules', 'postmaster', '--postmaster-domain', 'Mail.Example.org' ], { env: { FAKE_GOOGLE_POSTMASTER_EMPTY: 'true' } } );
		expect( result.status, said( result ) ).toBe( 0 );
		expect( postmaster() ).toEqual( [ `GET ${ PM }/domains?pageSize=200`, `POST ${ PM }/domains`, `POST ${ PM }/domains/mail.example.org:verify` ] );
		expect( result.stdout ).toContain( `Gmail Postmaster Tools access for mail.example.org: ${ EMAIL } adds the domain to its own list and verifies it.` );
		expect( result.stdout ).toContain( 'Verified: mail.example.org is in the account\'s Postmaster Tools list' );
		expect( result.stdout ).not.toContain( 'made-up-postmaster-token' );
		expect( said( result ) ).not.toContain( 'KEY-MARKER' );
	} );

	it( 'takes --domain as the sending domain, and changes nothing for one already verified there', () => {
		const result = run( [ '--project', ID, '--key-out', keyOut, '--domain', 'example.com' ] );
		expect( result.status, said( result ) ).toBe( 0 );
		expect( postmaster() ).toEqual( [ `GET ${ PM }/domains?pageSize=200` ] );
		expect( result.stdout ).toContain( 'Already there: example.com is verified in the account\'s Postmaster Tools list.' );
	} );

	it( 'prints the TXT record and exits 2 while Google cannot see it for the sending domain', () => {
		const result = run( [ '--project', ID, '--key-out', keyOut, '--modules', 'postmaster', '--postmaster-domain', 'mail.example.org', '--wait', '0' ], { env: { FAKE_GOOGLE_POSTMASTER_EMPTY: 'true', FAKE_GOOGLE_UNVERIFIED: 'true' } } );
		expect( result.status ).toBe( 2 );
		expect( postmaster() ).toEqual( [ `GET ${ PM }/domains?pageSize=200`, `POST ${ PM }/domains`, `POST ${ PM }/domains/mail.example.org:verify`, `GET ${ PM }/domains/mail.example.org/verificationToken?verificationMethod=TXT`, `POST ${ PM }/domains/mail.example.org:verify` ] );
		expect( result.stdout ).toContain( 'Add this TXT record at the DNS host for mail.example.org' );
		expect( result.stdout ).toContain( 'google-site-verification=made-up-postmaster-token' );
		expect( result.stdout ).toContain( 'Not verified yet: domains.verify: Google answered 400' );
		expect( result.stdout ).toContain( 'Nearly done' );
	} );

	it( 'asks for one record, not two, while the site\'s own domain is not verified yet', () => {
		const result = run( [ '--project', ID, '--key-out', keyOut, '--domain', 'example.com', '--wait', '0' ], { env: { FAKE_GOOGLE_POSTMASTER_EMPTY: 'true', FAKE_GOOGLE_UNVERIFIED: 'true' } } );
		expect( result.status ).toBe( 2 );
		expect( postmaster() ).toEqual( [] );
		expect( result.stdout ).toContain( 'Gmail Postmaster Tools access for example.com: after the record above is live, the same command adds the domain there too.' );
	} );

	it( 'names the Postmaster step in a dry run', () => {
		const result = run( [ '--project', ID, '--key-out', keyOut, '--domain', 'example.com', '--dry-run' ] );
		expect( result.stdout ).toContain( 'Then it adds example.com to its Gmail Postmaster Tools list and verifies it.' );
		expect( google() ).toEqual( [] );
	} );

	it( 'downloads the key through cloudshell in Cloud Shell', () => {
		const result = run( [ '--project', ID, '--key-out', keyOut ], { env: { CLOUD_SHELL: 'true' } } );
		expect( result.status, said( result ) ).toBe( 0 );
		// Both files, and the key file before the API key is even made.
		expect( calls().filter( ( c ) => c[ 0 ] === 'cloudshell' ).map( ( c ) => c[ 2 ] ) ).toEqual( [ keyOut, expect.stringMatching( /sitesignals-api-key\.txt$/ ) ] );
		expect( calls().findIndex( ( c ) => c[ 0 ] === 'cloudshell' ) ).toBeLessThan( calls().findIndex( ( c ) => c[ 1 ] === 'api-keys' ) );
		expect( result.stdout ).not.toContain( 'pbcopy' );
	} );

	it( 'is reached through bin/stdio.mjs as sitesignals setup', () => {
		const help = run( [ 'setup', '--help' ], { bin: STDIO } );
		expect( help.status ).toBe( 0 );
		expect( help.stdout ).toContain( 'sitesignals setup: the Google side in one command.' );
		const listed = run( [ '--help' ], { bin: STDIO } );
		expect( listed.stdout ).toContain( 'sitesignals setup' );
		const bad = run( [ 'setup', '--modules', 'nope' ], { bin: STDIO } );
		expect( bad.status ).toBe( 1 );
		expect( bad.stdout ).toContain( '--modules: unknown module "nope"' );
	} );
} );
