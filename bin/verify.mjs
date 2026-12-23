#!/usr/bin/env node
// bin/verify.mjs: make the service account an owner of a Search Console
// property by verifying the site itself, through Google's Site Verification
// API. For when Search Console's "Add user" answers "email not found" for a
// new service account (a Google-side bug seen since April 2026).
//
//   node bin/verify.mjs --key ~/Downloads/key.json --domain example.com
//       prints the DNS TXT record to add at the domain's DNS host; run it
//       again once the record is live and it completes the verification.
//   node bin/verify.mjs --key ~/Downloads/key.json --url https://example.com/
//       the same with the HTML meta tag, for a URL-prefix property.
//
// Needs the Site Verification API enabled in the key's Cloud project
// (APIs & Services → Library → "Site Verification API").

import { readFile } from 'node:fs/promises';
import process from 'node:process';
import { added, target, verifier, where } from './lib/verify.mjs';

function stop( message ) {
	process.stderr.write( `sitesignals verify: ${ message }\n` );
	process.exit( 1 );
}

function args() {
	const out = {};
	const argv = process.argv.slice( 2 );
	for ( let i = 0; i < argv.length; i++ ) {
		if ( argv[ i ].startsWith( '--' ) ) {
			out[ argv[ i ].slice( 2 ) ] = argv[ i + 1 ];
			i++;
		}
	}
	return out;
}

async function loadCore() {
	try {
		return await import( '../dist/core/index.js' );
	} catch ( error ) {
		if ( error.code === 'ERR_MODULE_NOT_FOUND' && String( error.message ).includes( 'dist' ) ) {
			stop( 'not built yet. In a clone of the repo, run: npm ci' );
		}
		throw error;
	}
}

const { key, domain, url } = args();
if ( ! key || ( ! domain && ! url ) ) {
	stop( 'usage: node bin/verify.mjs --key <service-account.json> (--domain example.com | --url https://example.com/)' );
}
const t = target( { domain, url } );

const { googleApi, serviceAccount } = await loadCore();
let credential;
try {
	credential = serviceAccount( await readFile( key, 'utf8' ) );
} catch ( error ) {
	stop( error.code === 'ENOENT' ? `no key file at ${ key }` : error.message );
}
const v = verifier( { credential, googleApi } );

process.stdout.write( where( t, await v.token( t ) ) );

try {
	const owned = await v.verify( t );
	process.stdout.write( `Verified: ${ v.email } is now an owner of ${ owned }.\n` );
	await v.add( t );
	process.stdout.write( added( t ) );
} catch ( error ) {
	process.stdout.write( `Not verified yet: ${ error.message }\nAdd the record, wait for DNS (a few minutes), then run the same command again.\n` );
	process.exit( 2 );
}
