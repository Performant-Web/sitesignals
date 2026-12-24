#!/usr/bin/env node
// Builds sitesignals.app into site/dist: static pages, no script on any.
//
//   npm run build:lib && node site/build.mjs [--out <folder>]
//
// The words are docs/site/*.md. Capabilities is made here, from the Modules
// section of README.md and the tools' own schemas in dist/core, so it says
// what this version of the code does.

import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { AVAILABLE } from '../dist/core/index.js';
import { escape, plain, render } from './markdown.mjs';

const ROOT = fileURLToPath( new URL( '..', import.meta.url ) );
const SITE = 'https://sitesignals.app';
const REPO = 'https://github.com/Performant-Web/sitesignals';
const outArg = process.argv.indexOf( '--out' );
const OUT = outArg > 0 ? resolve( process.argv[ outArg + 1 ] ) : join( ROOT, 'site/dist' );
const read = ( path ) => readFileSync( join( ROOT, path ), 'utf8' );

const PAGES = [
	{ name: 'home', path: '/', nav: 'Home' },
	{ name: 'get-started', path: '/get-started', nav: 'Get started' },
	{ name: 'connect', path: '/connect', nav: 'Connect' },
	{ name: 'capabilities', path: '/capabilities', nav: 'Capabilities' },
	{ name: 'security', path: '/security', nav: 'Security' },
	{ name: 'faq', path: '/faq', nav: 'FAQ' },
];
const PATHS = Object.fromEntries( PAGES.map( ( p ) => [ `${ p.name }.md`, p.path ] ) );

// Another page's file becomes its address. One that does not exist stops the build.
const siteLink = ( href ) => {
	if ( /^(https:\/\/|#)/.test( href ) ) {
		return href;
	}
	const [ file, hash ] = href.split( '#' );
	if ( ! PATHS[ file ] ) {
		throw new Error( `A link to ${ href }, which is not a page of the site.` );
	}
	return PATHS[ file ] + ( hash ? `#${ hash }` : '' );
};

const TITLES = { 'search-console': 'Search Console', ga4: 'Google Analytics', crux: 'Real-user speed (CrUX)', pagespeed: 'PageSpeed (Lighthouse)' };

const typeOf = ( schema ) => {
	const one = schema.type ?? ( schema.anyOf ?? schema.oneOf ?? [] ).map( typeOf ).join( ' or ' );
	return ( Array.isArray( one ) ? one.join( ' or ' ) : one ) || 'any';
};

// A cell: one line, and no pipe to end it early.
const cell = ( s ) => String( s ).replace( /\s+/g, ' ' ).replace( /\|/g, '/' );

function capabilities() {
	const readme = read( 'README.md' );
	const modules = /^## Modules\n([^]*?)^## /m.exec( readme )[ 1 ];
	const parts = Object.entries( AVAILABLE ).map( ( [ name, make ] ) => {
		const section = new RegExp( `^### ${ name }\\n([^]*?)(?=^### )`, 'm' ).exec( modules );
		if ( ! section ) {
			throw new Error( `README.md has no "### ${ name }" under Modules.` );
		}
		// Only to read the tools' names and schemas: nothing is called. Writes
		// on, so that the tools that are off by default are described too.
		const module = make( { credential: { email: '' }, allowWrites: true, apiKey: 'none' } );
		const fields = module.tools.map( ( tool ) => {
			const required = tool.inputSchema.required ?? [];
			const rows = Object.entries( tool.inputSchema.properties ?? {} ).map( ( [ field, schema ] ) => `| \`${ field }\` | ${ typeOf( schema ) }${ required.includes( field ) ? ', required' : '' } | ${ cell( schema.description ?? '' ) } |` );
			return `#### ${ tool.name }\n\n${ rows.length ? `| Field | Type | What it is |\n|---|---|---|\n${ rows.join( '\n' ) }` : 'It takes no fields.' }`;
		} );
		const ask = module.question ? `**Answers:** ${ module.question.ask }\n\n` : '';
		return `## ${ TITLES[ name ] ?? name }\n\n${ ask }${ section[ 1 ].trim() }\n\n### ${ TITLES[ name ] ?? name }: every field\n\n${ fields.join( '\n\n' ) }`;
	} );
	// The README's links to its own sections lead back to it.
	const body = parts.join( '\n\n' ).replace( /\]\(#/g, `](${ REPO }#` );
	return `<!-- title: What sitesignals can read: every tool and its limits -->
<!-- description: Every sitesignals tool for Search Console, Google Analytics, CrUX and PageSpeed: what it reads, its fields, and Google's limits. -->

# Capabilities

Every tool your AI agent gets, what it reads, and where Google sets a limit. You never need to know these names: ask in your own words, and your agent picks the tool.

${ body }
`;
}

const field = ( source, name ) => {
	const found = new RegExp( `^<!-- ${ name }: (.*) -->$`, 'm' ).exec( source );
	if ( ! found ) {
		throw new Error( `A page has no ${ name }.` );
	}
	return found[ 1 ];
};

// The text up to the first h2, then one part per h2.
const sections = ( source ) => source.split( /^(?=## )/m );

// The one picture: what an answer looks like. The numbers are made up, and it says so.
const EXAMPLE = [ [ '/pricing', -212 ], [ '/blog/site-speed', -148 ], [ '/features', -61 ], [ '/guides/seo', 97 ], [ '/', 184 ] ];
const picture = () => `<figure class="example">
<p class="ask">Which pages gained and lost the most clicks this month?</p>
<div class="answer">
<p><b>/pricing</b> lost the most: 212 fewer clicks than the month before. Your home page gained the most.</p>
<svg viewBox="0 0 560 170" role="img" aria-label="Two lines: clicks this month falling below the month before in the second half"><path class="grid" d="M0 20H560M0 70H560M0 120H560"/><path class="before" d="M0 92C40 78 62 84 96 66S160 82 196 60 262 74 300 54 372 66 410 46 500 58 560 34"/><path class="now" d="M0 84C36 70 64 78 98 56S158 74 198 50 258 72 296 74 366 104 408 98 494 132 560 122"/><circle class="dot" cx="555" cy="122" r="6"/><text x="0" y="160">Clicks, day by day</text><text x="548" y="26" text-anchor="end">the month before</text><text x="548" y="150" text-anchor="end">this month</text></svg>
<ul>${ EXAMPLE.map( ( [ page, n ] ) => `<li class="${ n < 0 ? 'down' : 'up' }"><span>${ page }</span><i class="w${ Math.round( Math.abs( n ) / 212 * 10 ) }"></i><b>${ n < 0 ? '−' : '+' }${ Math.abs( n ) }</b></li>` ).join( '' ) }</ul>
</div>
<figcaption>An example. The numbers are made up.</figcaption>
</figure>`;

function structured( name, source, title, description ) {
	const base = { '@context': 'https://schema.org' };
	if ( name === 'home' ) {
		return { ...base, '@type': 'SoftwareApplication', name: 'sitesignals', url: `${ SITE }/`, description, applicationCategory: 'BusinessApplication', operatingSystem: 'Cloudflare Workers, macOS, Windows, Linux', license: `${ REPO }/blob/main/LICENSE`, sameAs: REPO, offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' } };
	}
	if ( name === 'faq' ) {
		const questions = [ ...source.matchAll( /^\*\*(.+)\*\*\n([^]+?)(?=\n\n|\n*$(?![^]))/gm ) ];
		return { ...base, '@type': 'FAQPage', mainEntity: questions.map( ( [ , q, a ] ) => ( { '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: plain( a ) } } ) ) };
	}
	if ( name === 'get-started' ) {
		const steps = [ ...source.matchAll( /^## Step \d+: (.+)$/gm ) ];
		return { ...base, '@type': 'HowTo', name: title, description, step: steps.map( ( [ , step ], i ) => ( { '@type': 'HowToStep', position: i + 1, name: step, url: `${ SITE }/get-started#step-${ i + 1 }-${ step.toLowerCase() }` } ) ) };
	}
	return undefined;
}

function page( { name, path }, source, footer ) {
	const title = field( source, 'title' );
	const description = field( source, 'description' );
	let [ first, ...rest ] = sections( source ).map( ( part ) => render( part, siteLink ) );
	if ( name === 'faq' ) {
		// No h2 on this page: only its h1 goes in the band at the
		// top, and the questions are the h2s.
		const end = first.indexOf( '</h1>' ) + 5;
		rest = [ first.slice( end ).replace( /(<\/?h)3/g, '$12' ) ];
		first = first.slice( 0, end );
	}
	const home = name === 'home';
	const id = ( html ) => /<h2 id="([^"]+)"/.exec( html )[ 1 ];
	const toc = ! home && name !== 'faq' && rest.length > 2 ? `<nav class="toc" aria-label="On this page"><ul>${ rest.map( ( s ) => `<li><a href="#${ id( s ) }">${ /<h2[^>]*>(.*?)<\/h2>/.exec( s )[ 1 ] }</a></li>` ).join( '' ) }</ul></nav>` : '';
	const body = home
		? `<div class="hero band"><div class="wrap">\n<div>${ first }</div>\n${ picture() }\n</div></div>\n${ rest.map( ( s, i ) => `<section class="band s${ i + 1 }"><div class="wrap">\n${ s }\n</div></section>` ).join( '\n' ) }`
		: `<div class="top band"><div class="wrap">\n${ first }\n</div></div>\n<div class="band"><div class="wrap doc${ toc ? ' with-toc' : '' }">${ toc }<div class="text">\n${ rest.join( '\n' ) }\n</div></div></div>`;
	const data = structured( name, source, title, description );
	const url = SITE + path;
	const nav = PAGES.slice( 1 ).map( ( p ) => `<a href="${ p.path }"${ p.path === path ? ' aria-current="page"' : '' }>${ p.nav }</a>` ).join( '' );
	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${ escape( title ) }</title>
<meta name="description" content="${ escape( description ) }">
${ name === '404' ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${ url }">
<link rel="alternate" type="text/markdown" href="/${ name }.md">
<meta property="og:type" content="website">
<meta property="og:site_name" content="sitesignals">
<meta property="og:url" content="${ url }">
<meta property="og:title" content="${ escape( title ) }">
<meta property="og:description" content="${ escape( description ) }">
<meta property="og:image" content="${ SITE }/card.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">` }
<meta name="color-scheme" content="light dark">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preload" href="/fonts/geist.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/style.css">
${ data ? `<script type="application/ld+json">${ JSON.stringify( data ).replace( /</g, '\\u003c' ) }</script>\n` : '' }</head>
<body>
<a class="skip" href="#main">Skip to the content</a>
<header class="band"><div class="wrap"><a class="brand" href="/">sitesignals</a><nav aria-label="Site">${ nav }<a href="${ REPO }">GitHub</a></nav></div></header>
<main id="main">
${ body }
</main>
<footer class="band"><div class="wrap">${ footer }<p><a href="${ REPO }">GitHub</a> <a href="${ REPO }/blob/main/LICENSE">License</a> <a href="${ REPO }/issues">Report a problem</a> <a href="/llms.txt">For AI agents</a></p></div></footer>
</body>
</html>
`;
}

const [ homeText, footText ] = read( 'docs/site/home.md' ).split( /^---$/m );
const footer = render( footText, siteLink );
const sources = Object.fromEntries( PAGES.map( ( { name } ) => [ name, name === 'home' ? homeText : name === 'capabilities' ? capabilities() : read( `docs/site/${ name }.md` ) ] ) );

rmSync( OUT, { recursive: true, force: true } );
mkdirSync( OUT, { recursive: true } );
cpSync( join( ROOT, 'site/static' ), OUT, { recursive: true } );
const write = ( file, text ) => writeFileSync( join( OUT, file ), text );

for ( const p of PAGES ) {
	write( p.name === 'home' ? 'index.html' : `${ p.name }.html`, page( p, sources[ p.name ], footer ) );
	// The same page as Markdown, for agents, with links that work anywhere.
	write( `${ p.name }.md`, sources[ p.name ].replace( /^<!--.*-->\n+/gm, '' ).replace( /\]\(([^)\s]+)\)/g, ( _, href ) => {
		const to = siteLink( href );
		return `](${ to.startsWith( '/' ) ? SITE + to : to })`;
	} ) );
}
write( '404.html', page( { name: '404', path: '/404' }, '<!-- title: Page not found: sitesignals -->\n<!-- description: This page does not exist. -->\n\n# Page not found\n\nThere is nothing at this address.\n\n[Home](home.md) · [Get started](get-started.md)\n', footer ) );
write( 'sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${ PAGES.map( ( p ) => `<url><loc>${ SITE }${ p.path }</loc></url>` ).join( '\n' ) }\n</urlset>\n` );
write( 'robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${ SITE }/sitemap.xml\n` );
write( 'llms.txt', `# sitesignals\n\n> ${ field( homeText, 'description' ) }\n\n${ PAGES.map( ( p ) => `- [${ p.nav }](${ SITE }/${ p.name }.md): ${ field( sources[ p.name ], 'description' ) }` ).join( '\n' ) }\n- [Source code](${ REPO })\n` );
process.stdout.write( `Built ${ PAGES.length } pages in ${ OUT }\n` );
