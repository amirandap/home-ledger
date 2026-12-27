# Home Ledger

Self-hosted personal finance app for a single user: how much you have, what you have to pay and where the money goes. It runs on your own server, so your data stays there.

React + Vite + Tailwind on the front, Express 5 behind it, MariaDB or MySQL underneath. It was built for banks in the Dominican Republic, and the interface is in Spanish.

## Install with Docker

You need Docker and, to reach it from the internet, a domain pointing to your server.

```bash
cp .env.example .env
```

In `.env` set `DOMINIO` (your domain), `DB_PASSWORD`, `DB_ROOT_PASSWORD`, `APP_USERNAME`, `APP_PASSWORD`, `APP_SESSION_SECRET` and `INGEST_API_KEY`. Generate long keys with `openssl rand -hex 32`.

```bash
docker compose up -d --build
```

Open `https://YOUR_DOMAIN` (with `localhost` the certificate is local and the browser will warn you).

## Before entering real data

- Use a long, unique password. There is one user and no second factor.
- `.env` stores keys in plain text: `chmod 600 .env`.
- Documents and the database are not encrypted at rest. Encrypt the server disk.
- Back up, for example: `docker compose exec db sh -c 'mariadb-dump -uroot -p"$MARIADB_ROOT_PASSWORD" home_ledger' > ~/backup.sql`. Back up the `documentos` volume too.
- Do not expose the app or database ports; only Caddy's.
- If you run it without Docker behind a reverse proxy, set `TRUST_PROXY=1`.

## Reading documents (optional)

The app does not read PDFs. To upload bank statements, connect [mail-to-data](https://github.com/amirandap/mail-to-data) with `FILE_PARSING_SERVICE_URL` and `FILE_PARSING_SERVICE_API_KEY`. Without it you can enter data by hand and import the Amazon CSV.

## Automatic ingestion (optional)

`POST /parsing-api/email/ingest` receives already-parsed notifications, authenticated with `INGEST_API_KEY`. The contract is in [lib/ingesta/README.md](lib/ingesta/README.md).

## AI (optional)

With `ANTHROPIC_API_KEY`, the "Sugerir con IA" button sends transaction descriptions to Anthropic. Without the key nothing is sent.

## Development

Node 26 (`.nvmrc`) and a local database called `home_ledger_dev`.

```bash
npm ci
cp .env.example .env
npm run db:dev     # wipes the local database and fills it with made-up data
npm run dev        # http://localhost:5180
npm run validate   # lint, tests and build
```

## License

[AGPL-3.0](LICENSE).
