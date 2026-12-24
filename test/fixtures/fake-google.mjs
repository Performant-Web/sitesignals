// Loaded before bin/stdio.mjs and bin/verify.mjs in the tests (node
// --import): Google is answered here, so the program under test is the real
// one and nothing reaches the network. Every request is appended to
// FAKE_GOOGLE_LOG. FAKE_GOOGLE_UNVERIFIED=true makes the Site Verification
// API answer as it does before the DNS record is live.

import { appendFileSync } from 'node:fs';
import process from 'node:process';

const json = ( body, status = 200 ) => new Response( JSON.stringify( body ), { status, headers: { 'Content-Type': 'application/json' } } );

// What the Admin API lists for the ga4 module: one account, one property.
const ACCOUNT_SUMMARIES = [ { name: 'accountSummaries/1001', account: 'accounts/1001', displayName: 'Example', propertySummaries: [ { property: 'properties/123456', displayName: 'example.com', propertyType: 'PROPERTY_TYPE_ORDINARY', parent: 'accounts/1001' } ] } ];

const SITES = [
	{ siteUrl: 'sc-domain:example.com', permissionLevel: 'siteRestrictedUser' },
	{ siteUrl: 'https://shop.example.org/', permissionLevel: 'siteFullUser' },
];

globalThis.fetch = async ( input, init = {} ) => {
	const url = String( input );
	const method = init.method ?? 'GET';
	if ( process.env.FAKE_GOOGLE_LOG ) {
		appendFileSync( process.env.FAKE_GOOGLE_LOG, `${ method } ${ url }\n` );
	}
	if ( url === 'https://oauth2.googleapis.com/token' ) {
		return json( { access_token: 'google-token', expires_in: 3600, token_type: 'Bearer' } );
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
