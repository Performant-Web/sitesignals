// bin/verify.mjs as a person runs it: the real program, on the built core,
// with Google answered by test/fixtures/fake-google.mjs.

import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

const ROOT = fileURLToPath( new URL( '..', import.meta.url ) );
const BIN = join( ROOT, 'bin/verify.mjs' );
const FAKE = join( ROOT, 'test/fixtures/fake-google.mjs' );
const EMAIL = 'reader@example.iam.gserviceaccount.com';
const VERIFY = 'https://www.googleapis.com/siteVerification/v1';

let dir;
let keyFile;
let privateKey;
let requests;

beforeAll( () => {
	dir = mkdtempSync( join( tmpdir(), 'sitesignals-verify-' ) );
	( { privateKey } = generateKeyPairSync( 'rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } } ) );
	keyFile = join( dir, 'key.json' );
	writeFileSync( keyFile, JSON.stringify( { type: 'service_account', client_email: EMAIL, private_key: privateKey } ) );
	requests = join( dir, 'requests.log' );
} );

afterEach( () => rmSync( requests, { force: true } ) );
afterAll( () => rmSync( dir, { recursive: true, force: true } ) );

const run = ( args, extra = {} ) => spawnSync( process.execPath, [ '--import', FAKE, BIN, ...args ], { env: { PATH: process.env.PATH ?? '', FAKE_GOOGLE_LOG: requests, ...extra }, encoding: 'utf8', timeout: 20_000 } );
const sent = () => readFileSync( requests, 'utf8' ).trim().split( '\n' );
// What the program said, to check that the key is in none of it.
const said = ( result ) => `${ result.stdout }${ result.stderr }`;
const keyBody = () => privateKey.split( '\n' )[ 1 ];

describe( 'bin/verify.mjs', () => {
	it( 'prints the TXT record, verifies the domain and adds the property to the account\'s list', () => {
		const result = run( [ '--key', keyFile, '--domain', 'example.com' ] );
		expect( result.status ).toBe( 0 );
		expect( result.stdout ).toContain( 'Add this TXT record at the DNS host for example.com' );
		expect( result.stdout ).toContain( 'google-site-verification=made-up-token' );
		expect( result.stdout ).toContain( `Verified: ${ EMAIL } is now an owner of example.com.` );
		expect( result.stdout ).toContain( 'Added sc-domain:example.com to the account\'s Search Console properties' );
		expect( sent() ).toEqual( [
			'POST https://oauth2.googleapis.com/token',
			`POST ${ VERIFY }/token`,
			`POST ${ VERIFY }/webResource?verificationMethod=DNS_TXT`,
			'POST https://oauth2.googleapis.com/token',
			'PUT https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Aexample.com',
		] );
		expect( said( result ) ).not.toContain( keyBody() );
	} );

	it( 'does the same with a meta tag for a URL-prefix property', () => {
		const result = run( [ '--key', keyFile, '--url', 'https://example.com/' ] );
		expect( result.status ).toBe( 0 );
		expect( result.stdout ).toContain( 'Add this tag inside <head> on https://example.com/' );
		expect( result.stdout ).toContain( '<meta name="google-site-verification" content="made-up-token" />' );
		expect( sent() ).toContain( `POST ${ VERIFY }/webResource?verificationMethod=META` );
		expect( sent().at( -1 ) ).toBe( 'PUT https://www.googleapis.com/webmasters/v3/sites/https%3A%2F%2Fexample.com%2F' );
	} );

	it( 'says to run it again while Google cannot see the record, and adds nothing', () => {
		const result = run( [ '--key', keyFile, '--domain', 'example.com' ], { FAKE_GOOGLE_UNVERIFIED: 'true' } );
		expect( result.status ).toBe( 2 );
		expect( result.stdout ).toContain( 'google-site-verification=made-up-token' );
		expect( result.stdout ).toContain( 'Not verified yet: siteVerification.insert: Google answered 400 INVALID_ARGUMENT: The necessary verification token could not be found on your site.' );
		expect( result.stdout ).toContain( 'run the same command again' );
		expect( sent().some( ( line ) => line.startsWith( 'PUT ' ) ) ).toBe( false );
	} );

	it.each( [
		[ 'nothing', [], /usage: node bin\/verify\.mjs --key/ ],
		[ 'a key and no site', [ '--key', 'KEY' ], /usage: node bin\/verify\.mjs --key/ ],
		[ 'a key file that is not there', [ '--key', '/nowhere/key.json', '--domain', 'example.com' ], /no key file at \/nowhere\/key\.json/ ],
		[ 'a file that is not a key', [ '--key', 'NOTAKEY', '--domain', 'example.com' ], /GOOGLE_SERVICE_ACCOUNT_KEY is not JSON/ ],
	] )( 'stops with what is wrong when given %s, before asking Google anything', ( _, args, message ) => {
		const notAKey = join( dir, 'not-a-key.json' );
		writeFileSync( notAKey, 'not json' );
		const result = run( args.map( ( a ) => ( a === 'KEY' ? keyFile : a === 'NOTAKEY' ? notAKey : a ) ) );
		expect( result.status ).toBe( 1 );
		expect( result.stderr ).toMatch( message );
		expect( () => sent() ).toThrow();
	} );
} );
