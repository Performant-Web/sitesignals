// Loaded before bin/stdio.mjs and bin/verify.mjs in the tests (node
// --import): Google is answered here, so the program under test is the real
// one and nothing reaches the network. Every request is appended to
// FAKE_GOOGLE_LOG. FAKE_GOOGLE_UNVERIFIED=true makes the Site Verification
// API, and Postmaster Tools' own verification, answer as they do before the
// DNS record is live.

import { appendFileSync } from 'node:fs';
import process from 'node:process';

const json = ( body, status = 200 ) => new Response( JSON.stringify( body ), { status, headers: { 'Content-Type': 'application/json' } } );

// What the Admin API lists for the ga4 module: one account, one property.
const ACCOUNT_SUMMARIES = [ { name: 'accountSummaries/1001', account: 'accounts/1001', displayName: 'Example', propertySummaries: [ { property: 'properties/123456', displayName: 'example.com', propertyType: 'PROPERTY_TYPE_ORDINARY', parent: 'accounts/1001' } ] } ];

const SITES = [
	{ siteUrl: 'sc-domain:example.com', permissionLevel: 'siteRestrictedUser' },
	{ siteUrl: 'https://shop.example.org/', permissionLevel: 'siteFullUser' },
];

// What Postmaster Tools lists for the postmaster module: one verified sending
// domain. FAKE_GOOGLE_POSTMASTER_EMPTY=true starts with none, as a new
// service account does; domains.create and domains.verify then change the
// list for the rest of the process.
const POSTMASTER = 'https://gmailpostmastertools.googleapis.com/v2';
const senders = process.env.FAKE_GOOGLE_POSTMASTER_EMPTY === 'true' ? [] : [ { name: 'domains/example.com', permission: 'OWNER', verificationState: 'VERIFIED', createTime: '2026-12-01T00:00:00Z' } ];

function postmaster( method, url, init ) {
	const path = url.slice( POSTMASTER.length );
	const domain = senders.find( ( d ) => path.startsWith( `/${ d.name }` ) && /^[:/]/.test( path.slice( d.name.length + 1 ) ) );
	if ( method === 'GET' && path.startsWith( '/domains?' ) ) {
		return json( { domains: senders } );
	}
	if ( method === 'POST' && path === '/domains' ) {
		const made = { name: `domains/${ JSON.parse( init.body ).domainId }`, permission: 'OWNER', verificationState: 'UNVERIFIED' };
		senders.push( made );
		return json( made );
	}
	if ( ! domain ) {
		return json( { error: { code: 404, message: 'Requested entity was not found.', status: 'NOT_FOUND' } }, 404 );
	}
	if ( method === 'POST' && path.endsWith( ':verify' ) ) {
		if ( process.env.FAKE_GOOGLE_UNVERIFIED === 'true' ) {
			return json( { error: { code: 400, message: 'The verification record could not be found.', status: 'FAILED_PRECONDITION' } }, 400 );
		}
		domain.verificationState = 'VERIFIED';
		return json( {} );
	}
	if ( method === 'GET' && path.includes( '/verificationToken?' ) ) {
		return json( { name: `${ domain.name }/verificationToken`, token: 'google-site-verification=made-up-postmaster-token', verificationMethod: 'TXT' } );
	}
	if ( method === 'POST' && path.endsWith( '/domainStats:query' ) ) {
		return json( { domainStats: [ { name: `${ domain.name }/domainStats/made-up`, metric: 'spam', date: { year: 2026, month: 12, day: 18 }, value: { floatValue: 0.0004 } } ], asked: JSON.parse( init.body ) } );
	}
	if ( method === 'GET' && path.endsWith( '/complianceStatus' ) ) {
		return json( { name: `${ domain.name }/complianceStatus`, complianceData: { domainId: domain.name.slice( 8 ), rowData: [ { requirement: 'SPF', status: { status: 'COMPLIANT' } }, { requirement: 'DMARC_POLICY', status: { status: 'NEEDS_WORK' } } ] } } );
	}
	return json( { error: { code: 404, message: `the test does not answer ${ method } ${ url }`, status: 'NOT_FOUND' } }, 404 );
}

globalThis.fetch = async ( input, init = {} ) => {
	const url = String( input );
	const method = init.method ?? 'GET';
	if ( process.env.FAKE_GOOGLE_LOG ) {
		appendFileSync( process.env.FAKE_GOOGLE_LOG, `${ method } ${ url }\n` );
	}
	if ( url === 'https://oauth2.googleapis.com/token' ) {
		return json( { access_token: 'google-token', expires_in: 3600, token_type: 'Bearer' } );
	}
	if ( url.startsWith( `${ POSTMASTER }/` ) ) {
		return postmaster( method, url, init );
	}
	if ( url === 'https://www.googleapis.com/webmasters/v3/sites' ) {
		return json( { siteEntry: SITES } );
	}
	if ( url.startsWith( 'https://analyticsadmin.googleapis.com/v1beta/accountSummaries?' ) ) {
		return json( { accountSummaries: ACCOUNT_SUMMARIES } );
	}
	if ( method === 'POST' && url.startsWith( 'https://analyticsdata.googleapis.com/v1beta/properties/123456:runReport' ) ) {
		return json( { dimensionHeaders: [ { name: 'country' } ], metricHeaders: [ { name: 'sessions', type: 'TYPE_INTEGER' } ], rows: [ { dimensionValues: [ { value: 'Canada' } ], metricValues: [ { value: '42' } ] } ], rowCount: 1, asked: JSON.parse( init.body ) } );
	}
	if ( method === 'POST' && url === 'https://chromeuxreport.googleapis.com/v1/records:queryRecord' ) {
		// As Google does: no key in the header, no answer.
		const key = init.headers?.[ 'X-Goog-Api-Key' ];
		return key
			? json( { record: { key: JSON.parse( init.body ), metrics: { largest_contentful_paint: { percentiles: { p75: 1890 } } } } } )
			: json( { error: { code: 403, message: 'Permission denied on the service.', status: 'PERMISSION_DENIED' } }, 403 );
	}
	if ( method === 'GET' && url.startsWith( 'https://pagespeedonline.googleapis.com/pagespeedonline/v5/runPagespeed?' ) ) {
		// As Google does: a signed-in run, and the whole answer.
		if ( ! /^Bearer /.test( init.headers?.Authorization ?? '' ) ) {
			return json( { error: { code: 429, message: 'Quota exceeded for quota metric \'Queries\' and limit \'Queries per day\'.', status: 'RESOURCE_EXHAUSTED' } }, 429 );
		}
		return json( { id: new URL( url ).searchParams.get( 'url' ), lighthouseResult: { fullPageScreenshot: { screenshot: { data: 'data:image/webp;base64,AAAA' } }, categories: { performance: { id: 'performance', score: 0.93, auditRefs: [ { id: 'unused-javascript' } ] } }, audits: { 'unused-javascript': { id: 'unused-javascript', score: 0.5, metricSavings: { LCP: 450 }, details: { items: [ { url: 'https://example.com/app.js' } ] } } } } } );
	}
	if ( url.endsWith( '/searchAnalytics/query' ) ) {
		const body = JSON.parse( init.body );
		return json( { rows: [ { keys: [ 'wp cron' ], clicks: 1, impressions: 9, ctr: 0.11, position: 4 } ], asked: body } );
	}
	if ( method === 'DELETE' && url.includes( '/sitemaps/' ) ) {
		return new Response( null, { status: 204 } );
	}
	if ( method === 'POST' && url === 'https://www.googleapis.com/siteVerification/v1/token' ) {
		const { verificationMethod } = JSON.parse( init.body );
		return json( { method: verificationMethod, token: verificationMethod === 'META' ? '<meta name="google-site-verification" content="made-up-token" />' : 'google-site-verification=made-up-token' } );
	}
	if ( method === 'POST' && url.startsWith( 'https://www.googleapis.com/siteVerification/v1/webResource?' ) ) {
		const { site } = JSON.parse( init.body );
		return process.env.FAKE_GOOGLE_UNVERIFIED === 'true'
			? json( { error: { code: 400, message: 'The necessary verification token could not be found on your site.', status: 'INVALID_ARGUMENT' } }, 400 )
			: json( { id: encodeURIComponent( site.identifier ), site, owners: [ 'reader@example.iam.gserviceaccount.com' ] } );
	}
	// sites.add: the URL ends with the property, where sitemaps go deeper.
	if ( method === 'PUT' && /\/webmasters\/v3\/sites\/[^/]+$/.test( url ) ) {
		return new Response( null, { status: 204 } );
	}
	return json( { error: { code: 404, message: `the test does not answer ${ method } ${ url }`, status: 'NOT_FOUND' } }, 404 );
};
