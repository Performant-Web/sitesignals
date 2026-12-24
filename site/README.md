# The site at sitesignals.app

Static pages with no scripts, no cookies and no analytics. This is not part of anyone's own sitesignals server: that is the `wrangler.jsonc` in the folder above.

- **The words** are in [docs/site](../docs/site/README.md). Edit them there.
- **Capabilities** is made by the build, from the Modules section of the main [README](../README.md) and the tools' own fields, so it matches the code.
- `build.mjs` makes the pages, `markdown.mjs` turns the words into HTML, and `static/` is copied as it is.
- `static/card.png` is the picture shown when the site is shared.
- The typeface is [Geist](https://github.com/vercel/geist-font), served from the site itself, under the SIL Open Font License (`static/fonts/LICENSE.txt`).

## See it on your computer

```
npm ci
node site/build.mjs
npx wrangler dev -c site/wrangler.jsonc
```

After a change to a tool, run `npm run build:lib` before the build.

## Put it live

First go through "Before any of this goes live" in [docs/site/README.md](../docs/site/README.md). Then:

```
npm run build:lib && node site/build.mjs && npx wrangler deploy -c site/wrangler.jsonc
```

The first time, add the domain in Cloudflare: the `sitesignals-site` Worker, Settings, Domains & Routes, Add, Custom domain, `sitesignals.app`. Afterwards, submit `https://sitesignals.app/sitemap.xml` in Search Console.
