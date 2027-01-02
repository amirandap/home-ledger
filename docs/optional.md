# Optional extras

[← Back to the README](../README.md)

## Automatic ingestion (optional)

`POST /parsing-api/email/ingest` receives already-parsed notifications, authenticated with `INGEST_API_KEY`. The contract is in [lib/ingesta/README.md](../lib/ingesta/README.md).

## AI (optional)

With `ANTHROPIC_API_KEY`, the "Sugerir con IA" button sends transaction descriptions to Anthropic. Without the key nothing is sent.
