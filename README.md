# Bookmarklet Selector Manager

Manage bookmarklets with JavaScript editors and export a standalone selector for your browser bookmarks. Each Cloudflare Worker serves the admin and API on one origin and uses one D1 database.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https%3A%2F%2Fgithub.com%2Fnaoto-aoki-fy%2Fbookmarklet-selector-manager)

## Deploy and enable Access

1. Use the button to create the Worker and D1 database in your Cloudflare account. Keep the build and deploy commands. For a CLI deployment, run `npm ci`, then `npx wrangler login` and `npx wrangler d1 create bookmarklet-selector`. Add the returned `database_id` to the `DB` binding in `wrangler.jsonc`, then run `npm run deploy -- --name <worker-name>` with your chosen Worker name. The deploy script applies migrations to the bound database.
2. In **Workers & Pages → your Worker → Access**, enable Cloudflare Access for the Worker. Set up Zero Trust if prompted and create an Allow policy for the people who should manage the bookmarklets. Worker-level Access covers the admin, assets, and API on every hostname for the Worker. The app returns HTTP 403 if Cloudflare does not authenticate the request.
3. Open the Worker URL and sign in. Add or edit entries, then use **Copy URL** and paste the result into a browser bookmark's URL field. Run that bookmark on a web page. The selector filters using the current URL and accepts search, arrow keys, Enter, and mouse selection. Regenerate and replace your saved URL when you change entries.

[Cloudflare Access setup](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) · [Deploy button configuration](https://developers.cloudflare.com/workers/platform/deploy-buttons/)

## Local development

Use Node.js 22.19 or later. Install dependencies with `npm ci`, then run `npm run db:migrate:local` and `npm run dev`. At `http://localhost:8787`, requests return 403 with the default configuration.

To use the admin locally, copy `wrangler.jsonc` to the ignored `wrangler.local.jsonc` in the same directory. Add the following top-level setting to the copy, then run `npm run dev -- --config wrangler.local.jsonc`.

```json
"access": {
  "dev": { "aud": "bookmarklet-selector-local" }
}
```

Run `npm run typecheck`, `npm run build:worker`, and `npm test` for type, build, and integration checks. Run `npm run test:browser` with Chrome installed. Set `CHROME_BIN` if Chrome uses a different executable name.

## Import an existing SQLite database

Back up the legacy `bookmarklets.db` file (or the database specified by `--db-path`). Use a fresh, migrated D1 database so the original IDs can be imported. From this repository, run the following with the SQLite CLI installed.

```sh
sqlite3 -readonly /path/to/bookmarklets.db < scripts/export-bookmarklets.sql > bookmarklets-data.sql
npx wrangler d1 execute DB --remote --file=bookmarklets-data.sql
```

Use `--local` in place of `--remote` to rehearse the import into local D1. The export preserves entries, IDs, positions, and timestamps. Check the list and regenerate the bookmarklet after import. Keep the SQL export private because it contains your stored JavaScript.

[Cloudflare D1 import and export](https://developers.cloudflare.com/d1/best-practices/import-export-data/)
