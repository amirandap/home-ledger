# Connecting to mail-to-data

Documents uploaded by hand (statements, bills, receipts) are read by a separate service. `lib/file-parsing-client.js` is the only door: nothing is extracted from a PDF here.

Variables: `FILE_PARSING_SERVICE_URL` (without it, uploading a document returns 503) and `FILE_PARSING_SERVICE_API_KEY` if the service requires it.

- `POST /v1/parse`: multipart with `file`, `module`, `parser`, `template`, `strategy` and `options` as JSON. Selectors default to `auto`.
- `GET /v1/modules`: available modules, parsers and templates.
- **PDF passwords**: sent per request in `options.password`. `PDF_PWD` is only the default on this side. The service opens the file to read it; the original is stored here unmodified.
- **Response**: `module`, `parser`, `template`, `data`, `needsReview` and `warnings`. Amounts come in their original currency.
- **Failures**: the service's error code and HTTP status are preserved. A statement flagged for review (`needsReview`) is not imported: it returns 422.

File uploads, bill documents and `npm run import` use it. Saving, resolving the account, reconciling and categorizing belong to this repo.

These do not go through it: the Amazon orders CSV (read in this repo) and card-notification emails (sent by your automation, already parsed by mail-to-data).

The contract tests run without a database: `npm test`.
