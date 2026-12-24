// bin/deploy.mjs as a person runs it: the real program, with a fake npx
// first on PATH (test/fixtures/bin) that answers as wrangler does. PATH
// holds nothing else but node's own folder, so no real npx or wrangler is
// reached, and nothing is uploaded anywhere.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { settings } from '../bin/deploy.mjs';

const ROOT = fileURLToPath( new URL( '..', import.meta.url ) );
const DEPLOY = join( ROOT, 'bin/deploy.mjs' );
const STDIO = join( ROOT, 'bin/stdio.mjs' );
const FAKE_BIN = join( ROOT, 'test/fixtures/bin' );
const NODE_DIR = dirname( process.execPath );
const VERSION = JSON.parse( readFileSync( join( ROOT, 'package.json' ), 'utf8' ) ).version;
// A made-up key: the marker lets a test look for any leak.
const KEY = { type: 'service_account', client_email: 'reader@example.iam.gserviceaccount.com', private_key: '-----BEGIN PRIVATE KEY-----\nKEY-MARKER\n-----END PRIVATE KEY-----\n' };
const ALL = [ 'GOOGLE_SERVICE_ACCOUNT_KEY', 'ALLOWED_GITHUB_LOGIN', 'GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET' ];

let dir;
let keyFile;

beforeEach( () => {
	dir = mkdtempSync( join( tmpdir(), 'sitesignals-deploy-test-' ) );
	keyFile = join( dir, 'sitesignals-key.json' );
	// As gcloud writes it: over several lines.
	writeFileSync( keyFile, JSON.stringify( KEY, null, 2 ) );
	state( { signedIn: true } );
} );
afterEach( () => rmSync( dir, { recursive: true, force: true } ) );

const state = ( value ) => writeFileSync( join( dir, 'state.json' ), JSON.stringify( value ) );
const lines = () => ( existsSync( join( dir, 'npx.log' ) ) ? readFileSync( join( dir, 'npx.log' ), 'utf8' ).trim().split( '\n' ).filter( Boolean ).map( ( l ) => JSON.parse( l ) ) : [] );
// wrangler's commands, without `-y wrangler@4`, and what a deploy was handed.
const commands = () => lines().filter( Array.isArray ).map( ( c ) => c.slice( 2 ) );
const deployed = () => lines().find( ( l ) => l.deployed )?.deployed;

function run( args, { bin = DEPLOY, path = `${ FAKE_BIN }:${ NODE_DIR }` } = {} ) {
	return spawnSync( process.execPath, [ bin, ...args ], {
		cwd: dir,
		env: { PATH: path, FAKE_NPX_LOG: join( dir, 'npx.log' ), FAKE_NPX_STATE: join( dir, 'state.json' ), TMPDIR: dir },
		encoding: 'utf8',
		timeout: 30_000,
	} );
}
const said = ( result ) => `${ result.stdout }${ result.stderr }`;

describe( 'bin/deploy.mjs', () => {
	it( 'deploys the built Worker the first time, with the key and the login as secrets', () => {
		const result = run( [ '--login', 'octocat' ] );
		expect( result.status, said( result ) ).toBe( 0 );
		expect( commands().map( ( c ) => c.slice( 0, 2 ).join( ' ' ) ) ).toEqual( [ 'whoami', 'secret list', 'deploy --config' ] );
		const sent = deployed();
		// The package's own settings, pointed at the Worker built into it.
		expect( sent.config ).toEqual( { ...settings( readFileSync( join( ROOT, 'wrangler.jsonc' ), 'utf8' ) ), $schema: undefined, main: '<the built Worker>', no_bundle: true } );
		expect( sent.config.name ).toBe( 'sitesignals' );
		expect( sent ).toMatchObject( { secrets: [ 'GOOGLE_SERVICE_ACCOUNT_KEY', 'ALLOWED_GITHUB_LOGIN' ], secretsMode: '600', keyIsOneLine: true, login: 'octocat', valueOnCommandLine: false } );
		expect( result.stdout ).toContain( `Done: sitesignals runs sitesignals ${ VERSION } at https://sitesignals.example.workers.dev` );
		// What is left is the person's: the GitHub OAuth App.
		expect( result.stdout ).toContain( 'npx wrangler secret put GITHUB_CLIENT_ID --name sitesignals' );
		expect( result.stdout ).toContain( 'npx wrangler secret put GITHUB_CLIENT_SECRET --name sitesignals' );
		expect( result.stdout ).toContain( 'connect your client to https://sitesignals.example.workers.dev/mcp' );
		expect( result.stdout ).toContain( 'npx sitesignals@latest deploy' );
	} );

	it( 'never shows the key, and leaves no secrets file or folder behind', () => {
		const result = run( [ '--login', 'octocat' ] );
		expect( result.status, said( result ) ).toBe( 0 );
		expect( said( result ) ).not.toContain( 'KEY-MARKER' );
		expect( JSON.stringify( lines().filter( Array.isArray ) ) ).not.toContain( 'KEY-MARKER' );
		const sent = deployed();
		expect( existsSync( sent.secretsFile ) ).toBe( false );
		expect( existsSync( dirname( sent.secretsFile ) ) ).toBe( false );
		// wrangler ran in that folder, not where the person stands.
		expect( sent.cwd ).not.toBe( dir );
		expect( existsSync( join( dir, '.wrangler' ) ) ).toBe( false );
	} );

	it( 'updates a Worker that is already there and sends no secret', () => {
		state( { signedIn: true, workers: { sitesignals: ALL } } );
		rmSync( keyFile );
		const result = run( [] );
		expect( result.status, said( result ) ).toBe( 0 );
		expect( commands().at( -1 ) ).toEqual( [ 'deploy', '--config', expect.stringMatching( /wrangler\.json$/ ) ] );
		expect( deployed() ).toMatchObject( { secrets: [], secretsFile: null } );
		expect( result.stdout ).toContain( 'Updating the Worker sitesignals' );
		expect( result.stdout ).toContain( 'Your client\'s address is unchanged: https://sitesignals.example.workers.dev/mcp' );
		expect( result.stdout ).not.toContain( 'GITHUB_CLIENT_ID' );
	} );

	it( 'replaces the key or the login of a Worker that is there only when asked', () => {
		state( { signedIn: true, workers: { sitesignals: ALL } } );
		expect( run( [ '--key', keyFile ] ).status ).toBe( 0 );
		expect( deployed().secrets ).toEqual( [ 'GOOGLE_SERVICE_ACCOUNT_KEY' ] );
	} );

	it( 'sends the API key file beside the key, and takes another name for the Worker', () => {
		writeFileSync( join( dir, 'sitesignals-api-key.txt' ), 'API-KEY-MARKER\n' );
		const result = run( [ '--login', 'octocat', '--name', 'signals-two' ] );
		expect( result.status, said( result ) ).toBe( 0 );
		expect( commands()[ 1 ] ).toEqual( [ 'secret', 'list', '--name', 'signals-two', '--format', 'json' ] );
		expect( deployed() ).toMatchObject( { secrets: [ 'GOOGLE_SERVICE_ACCOUNT_KEY', 'ALLOWED_GITHUB_LOGIN', 'GOOGLE_API_KEY' ], valueOnCommandLine: false } );
		expect( deployed().config.name ).toBe( 'signals-two' );
		expect( said( result ) ).not.toContain( 'API-KEY-MARKER' );
		expect( result.stdout ).toContain( 'https://signals-two.example.workers.dev' );
	} );

	it( 'stops before uploading when there is no key file, or no login the first time', () => {
		const noLogin = run( [] );
		expect( noLogin.status ).toBe( 1 );
		expect( noLogin.stdout ).toContain( '--login: give your GitHub username' );
		rmSync( keyFile );
		const noKey = run( [ '--login', 'octocat' ] );
		expect( noKey.status ).toBe( 1 );
		expect( noKey.stdout ).toMatch( /there is no key file at \S*sitesignals-key\.json\./ );
		expect( noKey.stdout ).toContain( 'sitesignals setup' );
		expect( commands().some( ( c ) => c[ 0 ] === 'deploy' ) ).toBe( false );
	} );

	it( 'refuses a file that is not a service account key', () => {
		writeFileSync( keyFile, '{"installed":{"client_id":"x"}}' );
		const result = run( [ '--login', 'octocat' ] );
		expect( result.status ).toBe( 1 );
		expect( result.stdout ).toContain( 'is not a service account\'s key file' );
	} );

	it( 'says how to sign in to Cloudflare when wrangler is not, Cloud Shell included', () => {
		state( { signedIn: false } );
		const result = run( [ '--login', 'octocat' ] );
		expect( result.status ).toBe( 1 );
		expect( result.stdout ).toContain( 'npx wrangler login' );
		expect( result.stdout ).toContain( 'CLOUDFLARE_API_TOKEN' );
		expect( commands() ).toEqual( [ [ 'whoami' ] ] );
	} );

	it( 'says so when wrangler refuses the upload', () => {
		state( { signedIn: true, failDeploy: true } );
		const result = run( [ '--login', 'octocat' ] );
		expect( result.status ).toBe( 1 );
		expect( result.stdout ).toContain( 'wrangler deploy failed' );
		expect( said( result ) ).not.toContain( 'KEY-MARKER' );
	} );

	it( 'runs nothing in a dry run', () => {
		const result = run( [ '--login', 'octocat', '--dry-run' ] );
		expect( result.status ).toBe( 0 );
		expect( result.stdout ).toContain( 'Dry run: nothing is uploaded.' );
		expect( result.stdout ).toContain( 'npx -y wrangler@4 deploy' );
		expect( lines() ).toEqual( [] );
	} );

	it.each( [
		[ [ '--login', '@octocat' ], /--login: "@octocat" is not a GitHub username/ ],
		[ [ '--name', 'Bad_Name' ], /--name: "Bad_Name" is not a Worker name/ ],
		[ [ '--frobnicate' ], /unknown option --frobnicate/ ],
		[ [ '--key' ], /--key: needs a value/ ],
	] )( 'refuses %j by name, before running wrangler', ( args, message ) => {
		const result = run( args );
		expect( result.status ).toBe( 1 );
		expect( result.stdout ).toMatch( message );
		expect( lines() ).toEqual( [] );
	} );

	it( 'is reached through bin/stdio.mjs as sitesignals deploy', () => {
		const help = run( [ 'deploy', '--help' ], { bin: STDIO } );
		expect( help.status ).toBe( 0 );
		expect( help.stdout ).toContain( 'sitesignals deploy: the Cloudflare side in one command.' );
		expect( run( [ '--help' ], { bin: STDIO } ).stdout ).toContain( 'sitesignals deploy' );
	} );
} );

describe( 'wrangler.jsonc, read for the deploy', () => {
	it( 'loses its comments and keeps what is inside strings', () => {
		expect( settings( '{\n\t// a comment with "quotes"\n\t"a": "https://example.com/x", /* and\n another */ "b": [ 1, 2, ],\n}' ) ).toEqual( { a: 'https://example.com/x', b: [ 1, 2 ] } );
	} );
} );
