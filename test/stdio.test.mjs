// bin/stdio.mjs as a client meets it: started as a program, spoken to over
// stdio by the MCP SDK's own client. It runs the built core (dist/core),
// which is what the npm package ships. Google is answered by
// test/fixtures/fake-google.mjs, loaded into the program before it starts.

import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { accessSync, constants, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const ROOT = fileURLToPath( new URL( '..', import.meta.url ) );
const PACKAGE = JSON.parse( readFileSync( join( ROOT, 'package.json' ), 'utf8' ) );
const BIN = join( ROOT, 'bin/stdio.mjs' );
const FAKE = join( ROOT, 'test/fixtures/fake-google.mjs' );
const SEARCH_CONSOLE_TOOLS = [ 'sites', 'search_analytics', 'compare_periods', 'page_history', 'top_movers', 'inspect_url', 'sitemaps_list', 'sitemaps_submit' ];
const GA4_TOOLS = [ 'ga4_properties', 'ga4_run_report', 'ga4_run_realtime_report', 'ga4_check_compatibility', 'ga4_metadata', 'ga4_key_events' ];
const POSTMASTER_TOOLS = [ 'postmaster_domains', 'postmaster_query_stats', 'postmaster_compliance_status' ];
// With MODULES left out and no GOOGLE_API_KEY.
const TOOLS = [ ...SEARCH_CONSOLE_TOOLS, ...GA4_TOOLS, ...POSTMASTER_TOOLS, 'pagespeed_run', 'access' ];

let dir;
let keyJson;
let keyFile;
let requests;
const open = [];

beforeAll( () => {
	dir = mkdtempSync( join( tmpdir(), 'sitesignals-' ) );
	const { privateKey } = generateKeyPairSync( 'rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } } );
	keyJson = JSON.stringify( { type: 'service_account', client_email: 'reader@example.iam.gserviceaccount.com', private_key: privateKey } );
	keyFile = join( dir, 'key.json' );
	writeFileSync( keyFile, keyJson );
	requests = join( dir, 'requests.log' );
} );

afterEach( async () => {
	await Promise.all( open.splice( 0 ).map( ( client ) => client.close() ) );
	rmSync( requests, { force: true } );
} );

afterAll( () => rmSync( dir, { recursive: true, force: true } ) );

const env = ( extra ) => ( { PATH: process.env.PATH ?? '', FAKE_GOOGLE_LOG: requests, ...extra } );

// Starts the program and connects a client to it. `stderr` collects what it says to a person.
async function start( extra ) {
	const transport = new StdioClientTransport( { command: process.execPath, args: [ '--import', FAKE, BIN ], env: env( extra ), stderr: 'pipe' } );
	const stderr = [];
	transport.stderr.on( 'data', ( chunk ) => stderr.push( String( chunk ) ) );
	const client = new Client( { name: 'test', version: '1' } );
	await client.connect( transport );
	open.push( client );
	return { client, stderr: () => stderr.join( '' ) };
}

// Runs the program to its end, without a client.
const run = ( args, extra ) => spawnSync( process.execPath, [ '--import', FAKE, BIN, ...args ], { env: env( extra ), encoding: 'utf8', timeout: 20_000 } );

const sent = () => readFileSync( requests, 'utf8' ).trim().split( '\n' );

describe( 'the package', () => {
	it( 'has the stdio entry as its program, runnable as it is', () => {
		const pkg = JSON.parse( readFileSync( join( ROOT, 'package.json' ), 'utf8' ) );
		expect( pkg.name ).toBe( 'sitesignals' );
		expect( pkg.bin ).toEqual( { sitesignals: 'bin/stdio.mjs' } );
		expect( pkg.files ).toEqual( [ 'bin', 'dist/core', 'dist/worker/workers.js', 'wrangler.jsonc' ] );
		expect( readFileSync( BIN, 'utf8' ).startsWith( '#!/usr/bin/env node\n' ) ).toBe( true );
		expect( () => accessSync( BIN, constants.X_OK ) ).not.toThrow();
	} );

	it( 'has one version: package.json, the lock file and the server say the same', async () => {
		const { VERSION } = await import( '../dist/core/index.js' );
		expect( PACKAGE.version ).toBe( VERSION );
		// The lock file too: an update that rewrites it must not take it back.
		const lock = JSON.parse( readFileSync( join( ROOT, 'package-lock.json' ), 'utf8' ) );
		expect( [ lock.version, lock.packages[ '' ].version ] ).toEqual( [ VERSION, VERSION ] );
		expect( PACKAGE.version ).toMatch( /^\d+\.\d+\.\d+$/ );
	} );

	it( 'can be published: public, one runtime dependency, the repository npm checks the release against', () => {
		expect( PACKAGE.private ).toBeUndefined();
		expect( PACKAGE.publishConfig ).toEqual( { access: 'public' } );
		expect( Object.keys( PACKAGE.dependencies ) ).toEqual( [ '@modelcontextprotocol/sdk' ] );
		expect( PACKAGE.repository.url ).toBe( 'git+https://github.com/Performant-Web/sitesignals.git' );
	} );

	it( 'packs the program and the built core, and nothing else', () => {
		// The scripts are skipped: the core was built before the tests started.
		const packed = spawnSync( 'npm', [ 'pack', '--dry-run', '--json', '--ignore-scripts' ], { cwd: ROOT, encoding: 'utf8', timeout: 60_000 } );
		expect( packed.status, packed.stderr ).toBe( 0 );
		const files = JSON.parse( packed.stdout )[ 0 ].files.map( ( f ) => f.path );
		expect( files ).toEqual( expect.arrayContaining( [ 'package.json', 'README.md', 'LICENSE', 'bin/stdio.mjs', 'bin/setup.mjs', 'bin/deploy.mjs', 'bin/verify.mjs', 'bin/lib/verify.mjs', 'bin/lib/postmaster.mjs', 'dist/core/index.js', 'dist/core/postmaster/index.js', 'dist/worker/workers.js', 'wrangler.jsonc' ] ) );
		expect( files.filter( ( path ) => ! /^(bin\/|dist\/core\/|dist\/worker\/workers\.js$|wrangler\.jsonc$|package\.json$|README\.md$|LICENSE$)/.test( path ) ) ).toEqual( [] );
		// No source, test, workflow, settings or key file.
		expect( files.filter( ( path ) => /^(src|test|site|docs|\.github)\/|\.dev\.vars|key.*\.json$|\.env/.test( path ) ) ).toEqual( [] );
	} );
} );

describe( 'sitesignals over stdio', () => {
	it( 'reads the key from a file path, lists the tools and answers a call', async () => {
		const { client, stderr } = await start( { GOOGLE_SERVICE_ACCOUNT_KEY: keyFile } );
		expect( client.getServerVersion() ).toMatchObject( { name: 'sitesignals', version: PACKAGE.version } );
		expect( client.getInstructions() ).toMatch( /Call sites first/ );
		// The questions it starts with are the README's, word for word.
		const questions = client.getInstructions().split( '\n\n' )[ 0 ].split( '\n' ).slice( 1 ).map( ( line ) => line.slice( 2, line.indexOf( '?' ) + 1 ) );
		expect( questions ).toHaveLength( 4 );
		const readme = readFileSync( join( ROOT, 'README.md' ), 'utf8' );
		for ( const question of questions ) {
			expect( readme ).toContain( question );
		}
		expect( ( await client.listTools() ).tools.map( ( t ) => t.name ) ).toEqual( TOOLS );

		const sites = await client.callTool( { name: 'sites', arguments: {} } );
		expect( JSON.parse( sites.content[ 0 ].text ).siteEntry.map( ( s ) => s.siteUrl ) ).toEqual( [ 'sc-domain:example.com', 'https://shop.example.org/' ] );

		const result = await client.callTool( { name: 'search_analytics', arguments: { siteUrl: 'https://shop.example.org/', dimensions: [ 'query' ], startDate: '2026-11-13', endDate: '2026-12-10' } } );
		expect( result.isError ).toBeFalsy();
		expect( JSON.parse( result.content[ 0 ].text ) ).toEqual( {
			rows: [ { keys: [ 'wp cron' ], clicks: 1, impressions: 9, ctr: 0.11, position: 4 } ],
			asked: { startDate: '2026-11-13', endDate: '2026-12-10', dimensions: [ 'query' ], type: 'web', rowLimit: 1000 },
		} );
		expect( sent() ).toContain( 'POST https://www.googleapis.com/webmasters/v3/sites/https%3A%2F%2Fshop.example.org%2F/searchAnalytics/query' );

		// One log line per call, on stderr, without the token or the key. The
		// answer can reach the client before the second line reaches the pipe.
		await vi.waitFor( () => expect( stderr().trim().split( '\n' ) ).toHaveLength( 2 ) );
		const lines = stderr().trim().split( '\n' ).map( ( l ) => JSON.parse( l ) );
		expect( lines.map( ( l ) => [ l.event, l.tool, l.login, l.ok, l.google ] ) ).toEqual( [ [ 'tool', 'sites', 'local', true, 200 ], [ 'tool', 'search_analytics', 'local', true, 200 ] ] );
		expect( stderr() ).not.toMatch( /google-token|PRIVATE KEY/ );
	} );

	it( 'reads the key from the variable itself when it holds the JSON', async () => {
		const { client } = await start( { GOOGLE_SERVICE_ACCOUNT_KEY: keyJson } );
		const sites = await client.callTool( { name: 'sites', arguments: {} } );
		expect( sites.isError ).toBeFalsy();
	} );

	it( 'refuses a site the service account cannot read, and asks Google nothing about it', async () => {
		const { client } = await start( { GOOGLE_SERVICE_ACCOUNT_KEY: keyFile } );
		const result = await client.callTool( { name: 'search_analytics', arguments: { siteUrl: 'sc-domain:other.com' } } );
		expect( result.isError ).toBe( true );
		expect( result.content[ 0 ].text ).toMatch( /^Refused\. siteUrl: "sc-domain:other\.com" is not a property this service account can read.*It can read: sc-domain:example\.com, https:\/\/shop\.example\.org\/\./ );
		expect( sent() ).toEqual( [ 'POST https://oauth2.googleapis.com/token', 'GET https://www.googleapis.com/webmasters/v3/sites' ] );
	} );

	it( 'keeps sitemaps_delete off unless ALLOW_WRITES=true', async () => {
		const off = await start( { GOOGLE_SERVICE_ACCOUNT_KEY: keyFile } );
		const refused = await off.client.callTool( { name: 'sitemaps_delete', arguments: { siteUrl: 'sc-domain:example.com', feedpath: 'https://example.com/sitemap.xml', confirm: true } } );
		expect( refused.content[ 0 ].text ).toMatch( /switched off in this deployment/ );

		const on = await start( { GOOGLE_SERVICE_ACCOUNT_KEY: keyFile, ALLOW_WRITES: 'true' } );
		expect( ( await on.client.listTools() ).tools.map( ( t ) => t.name ) ).toContain( 'sitemaps_delete' );
		const done = await on.client.callTool( { name: 'sitemaps_delete', arguments: { siteUrl: 'sc-domain:example.com', feedpath: 'https://example.com/sitemap.xml', confirm: true } } );
		expect( JSON.parse( done.content[ 0 ].text ) ).toEqual( { siteUrl: 'sc-domain:example.com', deleted: 'https://example.com/sitemap.xml' } );
	} );
} );

describe( 'sitesignals with ga4 on', () => {
	it( 'lists only the modules MODULES names, and runs a report on a property it can read', async () => {
		const { client } = await start( { GOOGLE_SERVICE_ACCOUNT_KEY: keyFile, MODULES: 'search-console,ga4' } );
		const names = ( await client.listTools() ).tools.map( ( t ) => t.name );
		expect( names ).toEqual( [ ...SEARCH_CONSOLE_TOOLS, ...GA4_TOOLS, 'access' ] );
		const report = await client.callTool( { name: 'ga4_run_report', arguments: { property: 'properties/123456', dimensions: [ { name: 'country' } ], metrics: [ { name: 'sessions' } ] } } );
		expect( report.isError ).toBeFalsy();
		expect( JSON.parse( report.content[ 0 ].text ) ).toMatchObject( { rowCount: 1, asked: { dimensions: [ { name: 'country' } ], metrics: [ { name: 'sessions' } ], dateRanges: [ { startDate: '28daysAgo', endDate: 'yesterday' } ] } } );
		const refused = await client.callTool( { name: 'ga4_metadata', arguments: { property: 'properties/999' } } );
		expect( refused.content[ 0 ].text ).toMatch( /^Refused\. property: "properties\/999" is not a GA4 property this service account can read/ );
		expect( sent() ).toEqual( [
			'POST https://oauth2.googleapis.com/token',
			'GET https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=200',
			'POST https://analyticsdata.googleapis.com/v1beta/properties/123456:runReport',
			// Not in the list it kept, so the list is read again before refusing.
			'GET https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=200',
		] );
	} );
} );

describe( 'sitesignals with postmaster on', () => {
	it( 'lists the sending domains, queries one it can read and refuses one it cannot', async () => {
		const { client } = await start( { GOOGLE_SERVICE_ACCOUNT_KEY: keyFile, MODULES: 'postmaster' } );
		expect( ( await client.listTools() ).tools.map( ( t ) => t.name ) ).toEqual( [ ...POSTMASTER_TOOLS, 'access' ] );
		const metricDefinitions = [ { name: 'spam', baseMetric: { standardMetric: 'SPAM_RATE' } } ];
		const stats = await client.callTool( { name: 'postmaster_query_stats', arguments: { domain: 'domains/example.com', metricDefinitions, aggregationGranularity: 'DAILY', pageSize: 200 } } );
		expect( stats.isError ).toBeFalsy();
		const answer = JSON.parse( stats.content[ 0 ].text );
		expect( answer.domainStats[ 0 ] ).toMatchObject( { metric: 'spam', value: { floatValue: 0.0004 } } );
		// Sent as given; only timeQuery, left out, was filled in.
		expect( answer.asked ).toMatchObject( { metricDefinitions, aggregationGranularity: 'DAILY', pageSize: 200 } );
		expect( Object.keys( answer.asked ).sort() ).toEqual( [ 'aggregationGranularity', 'metricDefinitions', 'pageSize', 'timeQuery' ] );
		const status = await client.callTool( { name: 'postmaster_compliance_status', arguments: { domain: 'domains/example.com' } } );
		expect( JSON.parse( status.content[ 0 ].text ).complianceData.rowData ).toHaveLength( 2 );
		const refused = await client.callTool( { name: 'postmaster_query_stats', arguments: { domain: 'domains/other.com', metricDefinitions } } );
		expect( refused.content[ 0 ].text ).toMatch( /^Refused\. domain: "domains\/other\.com" is not a sending domain this service account can read/ );
		expect( sent() ).toEqual( [
			'POST https://oauth2.googleapis.com/token',
			'GET https://gmailpostmastertools.googleapis.com/v2/domains?pageSize=200',
			'POST https://gmailpostmastertools.googleapis.com/v2/domains/example.com/domainStats:query',
			'GET https://gmailpostmastertools.googleapis.com/v2/domains/example.com/complianceStatus',
			// Not in the list it kept, so the list is read again before refusing.
			'GET https://gmailpostmastertools.googleapis.com/v2/domains?pageSize=200',
		] );
	} );

	it( 'starts with no sending domain: the list is empty and access says what to run', async () => {
		const { client } = await start( { GOOGLE_SERVICE_ACCOUNT_KEY: keyFile, MODULES: 'postmaster', FAKE_GOOGLE_POSTMASTER_EMPTY: 'true' } );
		expect( JSON.parse( ( await client.callTool( { name: 'postmaster_domains', arguments: {} } ) ).content[ 0 ].text ) ).toEqual( { domains: [] } );
		const access = JSON.parse( ( await client.callTool( { name: 'access', arguments: {} } ) ).content[ 0 ].text );
		expect( access.modules[ 0 ] ).toMatchObject( { module: 'postmaster', on: true, resource: 'domain', listTool: 'postmaster_domains', canRead: [] } );
		expect( access.modules[ 0 ].howToAdd ).toContain( 'sitesignals setup --postmaster-domain example.com' );
	} );
} );

describe( 'sitesignals with crux on', () => {
	it( 'takes GOOGLE_API_KEY, sends it to Google in no URL, and writes it in no log line', async () => {
		const { client, stderr } = await start( { GOOGLE_SERVICE_ACCOUNT_KEY: keyFile, MODULES: 'crux', GOOGLE_API_KEY: 'MADE-UP-API-KEY-MARKER' } );
		expect( ( await client.listTools() ).tools.map( ( t ) => t.name ) ).toEqual( [ 'crux_query', 'crux_history', 'access' ] );
		const result = await client.callTool( { name: 'crux_query', arguments: { origin: 'https://example.com' } } );
		expect( result.isError ).toBeFalsy();
		// The fake answers only when the key came in the header.
		expect( JSON.parse( result.content[ 0 ].text ) ).toMatchObject( { record: { key: { origin: 'https://example.com' } } } );
		expect( sent() ).toEqual( [ 'POST https://chromeuxreport.googleapis.com/v1/records:queryRecord' ] );
		await vi.waitFor( () => expect( stderr() ).toContain( '"tool":"crux_query"' ) );
		expect( stderr() ).not.toContain( 'API-KEY-MARKER' );
	} );
} );

describe( 'sitesignals with pagespeed on', () => {
	it( 'runs with no API key, signed in as the service account, and gives the compact answer', async () => {
		const { client } = await start( { GOOGLE_SERVICE_ACCOUNT_KEY: keyFile, MODULES: 'pagespeed' } );
		expect( ( await client.listTools() ).tools.map( ( t ) => t.name ) ).toEqual( [ 'pagespeed_run', 'access' ] );
		const result = await client.callTool( { name: 'pagespeed_run', arguments: { url: 'https://example.com/', category: [ 'PERFORMANCE', 'SEO' ] } } );
		expect( result.isError ).toBeFalsy();
		expect( JSON.parse( result.content[ 0 ].text ) ).toEqual( { id: 'https://example.com/', lighthouseResult: { categories: { performance: { id: 'performance', score: 0.93 } }, audits: { 'unused-javascript': { id: 'unused-javascript', score: 0.5, metricSavings: { LCP: 450 } } } } } );
		expect( sent() ).toEqual( [ 'POST https://oauth2.googleapis.com/token', 'GET https://pagespeedonline.googleapis.com/pagespeedonline/v5/runPagespeed?url=https%3A%2F%2Fexample.com%2F&category=PERFORMANCE&category=SEO' ] );
	} );
} );

describe( 'sitesignals started wrongly', () => {
	it.each( [
		[ 'no key', {}, /GOOGLE_SERVICE_ACCOUNT_KEY is not set/ ],
		[ 'a path that is not there', { GOOGLE_SERVICE_ACCOUNT_KEY: '/nowhere/key.json' }, /neither a JSON key nor a file that can be read \(ENOENT\)/ ],
		[ 'JSON that is not a key', { GOOGLE_SERVICE_ACCOUNT_KEY: '{"type":"service_account"}' }, /no client_email or private_key/ ],
		[ 'a module this version does not have', { GOOGLE_SERVICE_ACCOUNT_KEY: 'KEYFILE', MODULES: 'merchant' }, /MODULES: "merchant" is not a module of this version/ ],
		[ 'crux without an API key', { GOOGLE_SERVICE_ACCOUNT_KEY: 'KEYFILE', MODULES: 'search-console,crux' }, /MODULES has crux, which needs GOOGLE_API_KEY/ ],
	] )( 'stops with what to fix: %s', ( _name, extra, message ) => {
		const settings = extra.GOOGLE_SERVICE_ACCOUNT_KEY === 'KEYFILE' ? { ...extra, GOOGLE_SERVICE_ACCOUNT_KEY: keyFile } : extra;
		const result = run( [], settings );
		expect( result.status ).toBe( 1 );
		expect( result.stderr ).toMatch( message );
		expect( result.stderr.startsWith( 'sitesignals: ' ) ).toBe( true );
		// Nothing on stdout: that channel is the protocol's.
		expect( result.stdout ).toBe( '' );
	} );

	it( 'answers --version and --help without a key', () => {
		expect( run( [ '--version' ], {} ) ).toMatchObject( { status: 0, stdout: `${ PACKAGE.version }\n` } );
		const help = run( [ '--help' ], {} );
		expect( help.status ).toBe( 0 );
		expect( help.stdout ).toMatch( /GOOGLE_SERVICE_ACCOUNT_KEY {3}required/ );
		expect( help.stdout ).toMatch( /GOOGLE_API_KEY {15}an API key, for crux/ );
		// It points to setup for the property's access, and to the README for the rest.
		expect( help.stdout ).toMatch( /sitesignals setup --domain example\.com also gives/ );
		expect( help.stdout ).toContain( 'https://github.com/Performant-Web/sitesignals#readme' );
		expect( run( [ '--nope' ], {} ) ).toMatchObject( { status: 1, stderr: 'sitesignals: unknown option --nope. See --help.\n' } );
	} );
} );
