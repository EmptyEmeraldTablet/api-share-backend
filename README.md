# API Share Backend

Cloudflare Workers + D1 backend for the API Share project.

## Prerequisites
- Node.js 18+ (20+ recommended)
- Cloudflare account with D1 enabled
- Wrangler CLI (use `npx wrangler`)

## Setup

1. Install dependencies:
```bash
npm install
```

2. Create a D1 database:
```bash
npx wrangler d1 create api-share-db
```

3. Configure `wrangler.jsonc`:
```jsonc
{
  "$schema": "node_modules/wrangler/config-schema.json",
  "name": "api-share-backend",
  "main": "src/index.ts",
  "compatibility_date": "2026-03-12",
  "compatibility_flags": ["nodejs_compat"],
  "vars": {
    "CORS_ORIGIN": "*"
  },
  "d1_databases": [
    {
      "binding": "DB",
      "database_name": "api-share-db",
      "database_id": "<your-database-id>",
      "migrations_dir": "migrations"
    }
  ],
  "triggers": {
    "crons": ["0 3 * * *"]
  }
}
```

An example file is available at `wrangler.jsonc.example`.

4. Apply migrations:
```bash
npx wrangler d1 migrations apply api-share-db --local
npx wrangler d1 migrations apply api-share-db
```

## Development
```bash
npm run dev
```

## Deploy
```bash
npm run deploy
```

## Notes
- Set `CORS_ORIGIN` to your frontend domain for production.
- After changing bindings in `wrangler.jsonc`, run:
```bash
npm run cf-typegen
```
