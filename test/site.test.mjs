// The site at sitesignals.app, built as a person builds it, then read back.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AVAILABLE } from '../dist/core/index.js';
import { render } from '../site/markdown.mjs';

const ROOT = fileURLToPath( new URL( '..', import.meta.url ) );
let out;
let pages;

beforeAll( () => {
	out = mkdtempSync( join( tmpdir(), 'sitesignals-site-' ) );
	const result = spawnSync( process.execPath, [ join( ROOT, 'site/build.mjs' ), '--out', out ], { encoding: 'utf8' } );
	expect( result.stderr ).toBe( '' );
	expect( result.status ).toBe( 0 );
	pages = Object.fromEntries( readdirSync( out ).filter( ( f ) => f.endsWith( '.html' ) ).map( ( f ) => [ f, readFileSync( join( out, f ), 'utf8' ) ] ) );
} );
afterAll( () => rmSync( out, { recursive: true, force: true } ) );

const data = ( file ) => JSON.parse( /<script type="application\/ld\+json">(.*?)<\/script>/.exec( pages[ file ] )[ 1 ] );

describe( 'the site', () => {
	it( 'has every page, each with one h1 and a title and description of its own', () => {
		expect( Object.keys( pages ).sort() ).toEqual( [ '404.html', 'capabilities.html', 'connect.html', 'faq.html', 'get-started.html', 'index.html', 'security.html' ] );
		const all = Object.values( pages );
		for ( const html of all ) {
			expect( html.match( /<h1[ >]/g ) ).toHaveLength( 1 );
		}
		expect( new Set( all.map( ( h ) => /<title>(.+)<\/title>/.exec( h )[ 1 ] ) ).size ).toBe( all.length );
		expect( new Set( all.map( ( h ) => /name="description" content="(.+)"/.exec( h )[ 1 ] ) ).size ).toBe( all.length );
	} );

	it( 'has no link to a page, a file or a heading that is not there', () => {
		for ( const [ from, html ] of Object.entries( pages ) ) {
			for ( const [ , href ] of html.matchAll( /(?:href|src)="([^"]*)"/g ) ) {
				if ( href.startsWith( 'https://' ) ) {
					continue;
				}
				const [ path, hash ] = href.split( '#' );
				const file = path === '' ? from : path === '/' ? 'index.html' : [ path.slice( 1 ), `${ path.slice( 1 ) }.html` ].find( ( f ) => existsSync( join( out, f ) ) );
				expect( file, `${ from }: ${ href }` ).toBeTruthy();
				if ( hash ) {
					expect( pages[ file ], `${ from }: ${ href }` ).toContain( `id="${ hash }"` );
				}
			}
		}
	} );

	it( 'has no id twice on a page', () => {
		for ( const [ file, html ] of Object.entries( pages ) ) {
			const ids = [ ...html.matchAll( / id="([^"]+)"/g ) ].map( ( m ) => m[ 1 ] );
			expect( ids.filter( ( id, i ) => ids.indexOf( id ) !== i ), file ).toEqual( [] );
		}
	} );

	it( 'runs no script and loads nothing from anywhere else', () => {
		for ( const html of Object.values( pages ) ) {
			expect( html.split( '<script' ).slice( 1 ).filter( ( rest ) => ! rest.startsWith( ' type="application/ld+json">' ) ) ).toEqual( [] );
			expect( html ).not.toMatch( /<(?:img|iframe|source)[^>]+src="https?:/ );
			expect( html ).not.toMatch( /<link rel="(?:stylesheet|preload|icon)"[^>]+href="https?:/ );
		}
		expect( readFileSync( join( out, 'style.css' ), 'utf8' ) ).not.toMatch( /https?:/ );
	} );

	it( 'names every tool and every field of this version on Capabilities', () => {
		for ( const make of Object.values( AVAILABLE ) ) {
			for ( const tool of make( { credential: { email: '' }, allowWrites: true, apiKey: 'none' } ).tools ) {
				expect( pages[ 'capabilities.html' ] ).toContain( `<h4 id="${ tool.name }">` );
				for ( const name of Object.keys( tool.inputSchema.properties ?? {} ) ) {
					expect( pages[ 'capabilities.html' ] ).toContain( `<code>${ name }</code>` );
				}
			}
		}
	} );

	it( 'leaves no Markdown unrendered', () => {
		for ( const [ file, html ] of Object.entries( pages ) ) {
			// What is between code and structured data, where these marks are allowed.
			const text = html.split( /<(?:pre|code|script)[^]*?<\/(?:pre|code|script)>/ ).join( ' ' );
			expect( text, file ).not.toMatch( /\*\*|\]\(|```|\| *---/ );
		}
	} );

	it( 'gives search engines every question of the FAQ and every step of the setup', () => {
		const faq = data( 'faq.html' ).mainEntity;
		expect( faq ).toHaveLength( pages[ 'faq.html' ].match( /class="question"/g ).length );
		expect( faq.every( ( q ) => q.acceptedAnswer.text ) ).toBe( true );
		for ( const { url } of data( 'get-started.html' ).step ) {
			expect( pages[ 'get-started.html' ] ).toContain( `id="${ url.split( '#' )[ 1 ] }"` );
		}
		expect( data( 'get-started.html' ).step ).toHaveLength( 4 );
	} );

	it( 'gives agents each page as Markdown, listed in llms.txt', () => {
		for ( const [ , file ] of readFileSync( join( out, 'llms.txt' ), 'utf8' ).matchAll( /sitesignals\.app\/([\w-]+\.md)/g ) ) {
			expect( readFileSync( join( out, file ), 'utf8' ) ).toMatch( /^# / );
		}
	} );
} );

describe( 'site/markdown.mjs', () => {
	it( 'escapes HTML, in text and in code', () => {
		expect( render( 'a <b> & `<i>`' ) ).toBe( '<p>a &lt;b&gt; &amp; <code>&lt;i&gt;</code></p>' );
	} );

	it( 'keeps a code block and a paragraph inside their list item', () => {
		expect( render( '1. One:\n\n   ```\n   x  y\n   ```\n\n   more\n2. Two' ) ).toBe( '<ol>\n<li><p>One:</p>\n<pre tabindex="0"><code>x  y</code></pre>\n<p>more</p></li>\n<li>Two</li>\n</ol>' );
	} );
} );
