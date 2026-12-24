// The Markdown the site's pages are written in, as HTML: headings, paragraphs,
// lists, tables, code blocks, bold, code and links. Our own files only, so it
// covers what they use and no more; anything else comes out as text.

export const escape = ( s ) => String( s ).replace( /[&<>"]/g, ( c ) => ( { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } )[ c ] );

// The id GitHub gives a heading, so links work there and here.
export const slug = ( s ) => s.toLowerCase().replace( /[^\p{L}\p{N}\s_-]/gu, '' ).trim().replace( /\s/g, '-' );

const plainLink = /^\[([^\]]+)\]\(([^)\s]+)\)$/;

export function inline( source, link ) {
	// Code first: nothing inside it is Markdown.
	return source.split( /(`[^`]+`)/ ).map( ( part ) => {
		if ( /^`[^`]+`$/.test( part ) ) {
			return `<code>${ escape( part.slice( 1, -1 ) ) }</code>`;
		}
		return escape( part );
	} ).join( '' )
		.replace( /\*\*(.+?)\*\*/g, '<strong>$1</strong>' )
		.replace( /\[([^\]]+)\]\(([^)\s]+)\)/g, ( _, label, href ) => `<a href="${ link( href ) }">${ label }</a>` );
}

const cells = ( row ) => row.trim().replace( /^\||\|$/g, '' ).split( '|' ).map( ( c ) => c.trim() );

function table( rows, link ) {
	const [ head, , ...body ] = rows.map( cells );
	const th = head.map( ( c ) => `<th scope="col">${ inline( c, link ) }</th>` ).join( '' );
	const trs = body.map( ( r ) => `<tr>${ r.map( ( c, i ) => `<td data-label="${ escape( head[ i ] ?? '' ) }"><div>${ inline( c, link ) }</div></td>` ).join( '' ) }</tr>` );
	return `<table>\n<thead><tr>${ th }</tr></thead>\n<tbody>\n${ trs.join( '\n' ) }\n</tbody>\n</table>`;
}

function paragraph( lines, link ) {
	const text = lines.join( '\n' );
	const parts = text.split( ' · ' );
	// A paragraph that is only links is a row of buttons.
	if ( parts.every( ( p ) => plainLink.test( p ) ) ) {
		return `<p class="buttons">${ inline( parts.join( ' ' ), link ) }</p>`;
	}
	// A → b → c is the diagram of how it works.
	const steps = text.split( ' → ' );
	if ( steps.length > 2 ) {
		return `<ol class="flow">${ steps.map( ( s ) => `<li>${ inline( s[ 0 ].toUpperCase() + s.slice( 1 ), link ) }</li>` ).join( '' ) }</ol>`;
	}
	// A bold line with its answer under it: a question.
	const question = /^\*\*([^*]+)\*\*$/.exec( lines[ 0 ] );
	if ( question && lines.length > 1 ) {
		return `<div class="question"><h3 id="${ slug( question[ 1 ] ) }">${ inline( question[ 1 ], link ) }</h3>\n<p>${ inline( lines.slice( 1 ).join( '\n' ), link ) }</p></div>`;
	}
	return `<p>${ inline( text, link ) }</p>`;
}

export function render( source, link = ( href ) => href ) {
	const lines = source.split( '\n' );
	const out = [];
	let i = 0;
	const item = /^(\d+\.|-) +/;
	while ( i < lines.length ) {
		const line = lines[ i ];
		if ( ! line.trim() || line.startsWith( '<!-- ' ) ) { // a page's title and description, one line each
			i++;
		} else if ( line.startsWith( '```' ) ) {
			const code = [];
			for ( i++; i < lines.length && ! lines[ i ].startsWith( '```' ); i++ ) {
				code.push( lines[ i ] );
			}
			i++;
			// Focusable, so a keyboard can scroll it.
			out.push( `<pre tabindex="0"><code>${ escape( code.join( '\n' ) ) }</code></pre>` );
		} else if ( /^#{1,6} /.test( line ) ) {
			const [ , hashes, text ] = /^(#+) (.*)$/.exec( line );
			out.push( `<h${ hashes.length } id="${ slug( text ) }">${ inline( text, link ) }</h${ hashes.length }>` );
			i++;
		} else if ( line.startsWith( '|' ) ) {
			const rows = [];
			for ( ; i < lines.length && lines[ i ].startsWith( '|' ); i++ ) {
				rows.push( lines[ i ] );
			}
			out.push( table( rows, link ) );
		} else if ( item.test( line ) ) {
			const tag = /^\d/.test( line ) ? 'ol' : 'ul';
			const items = [];
			while ( i < lines.length && item.test( lines[ i ] ) ) {
				const width = item.exec( lines[ i ] )[ 0 ].length;
				const own = [ lines[ i ].slice( width ) ];
				const inside = ' '.repeat( width );
				for ( i++; i < lines.length; i++ ) {
					if ( lines[ i ].startsWith( inside ) ) {
						own.push( lines[ i ].slice( width ) );
					} else if ( ! lines[ i ].trim() && lines[ i + 1 ]?.startsWith( inside ) ) {
						own.push( '' );
					} else {
						break;
					}
				}
				const html = render( own.join( '\n' ), link );
				items.push( `<li>${ /^<p>[^]*<\/p>$/.test( html ) && html.indexOf( '<p>', 1 ) < 0 ? html.slice( 3, -4 ) : html }</li>` );
			}
			out.push( `<${ tag }>\n${ items.join( '\n' ) }\n</${ tag }>` );
		} else {
			const text = [];
			for ( ; i < lines.length && lines[ i ].trim() && ! /^(```|\||#{1,6} )/.test( lines[ i ] ) && ! item.test( lines[ i ] ); i++ ) {
				text.push( lines[ i ] );
			}
			out.push( paragraph( text, link ) );
		}
	}
	return out.join( '\n' );
}

// The text of some Markdown, with no marks: for structured data.
export const plain = ( source ) => source.replace( /\[([^\]]+)\]\([^)]+\)/g, '$1' ).replace( /\*\*|`/g, '' ).replace( /\s+/g, ' ' ).trim();
