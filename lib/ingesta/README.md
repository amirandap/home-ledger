# Ingestion

Everything that enters the app from outside. No document is read here: parsing services do that; this folder receives the result and stores it.

| Input | Route | Goes to |
|---|---|---|
| Card notification by email (your automation) | `POST /parsing-api/email/ingest` → `aviso.js` | `avisos` |
| Bank statement by email | `POST /parsing-api/email/ingest-statement` → `estado.js` | `files`, `movimientos` |
| File uploaded by hand | `POST /api/importar`, `npm run import` → `subir.js` | same, plus the original via `lib/archivos.js` |
| PDF receipt | same, if it is not a statement → `comprobante.js` | `files`, `file_links` |

The three statement paths end in `persistir.js`: `leerEstado` (account, terminal, rules) → `guardarEstado` (one transaction) → `cerrar` (links payments, reconciles notifications).

## Contract

Authenticate with `INGEST_API_KEY` in `X-API-Key` or `Authorization: Bearer`. Without the variable the server returns 503; wrong key, 401. JSON up to 2 MB. Every error is `{ ok: false, error }`.

**`/email/ingest`**, the `/email-transaction` response plus the email:

```json
{ "email": { "messageId": "<…>", "from": "", "subject": "", "date": "", "account": "" },
  "matched": true, "reason": null, "template": { "id": "", "banco": "" },
  "transaction": { "fecha": "DD/MM/YYYY", "concepto": "", "monto": -1.5, "moneda": "DOP", "banco": "", "tarjeta_cuenta": "" } }
```

- 201 `{ ok, duplicate: false, trackId, status: "parsed", avisoId, kind, inserted }`
- 201 `{ …, status: "skipped", reason, movimientoId: null, inserted: false }` if the parser did not recognize it
- 200 `{ ok, duplicate: true, trackId, status, movimientoId, inserted: false }` if already stored
- 400 without `email.messageId`, or if the transaction has no valid date and amount

**`/email/ingest-statement`**, `{ file: { name }, email?, pipeline: { banco, cuenta, fecha_corte, billing, rows } }`:

- 201 `{ ok, duplicate: false, trackId, status: "statement-imported", estadoId, inserted, banco, terminalResuelto, viaResolucion, cuenta, cuentaId, cuentaNombre, mesEstado, rows, billInstance }`. `inserted` is a number for PDF and `{ inserted, skipped, watermarkSkipped }` for CSV and Excel
- 200 `{ ok, duplicate: true, trackId, status, estadoId, inserted: 0 }`
- 400 without `file.name`, with an extension that is not imported, or without `rows`

`GET /health` answers without a key.

## Decisions

**Retries.** The key is `message_id` (for statements, `message_id#file`: one email can carry several attachments). Only what was stored correctly is answered as a duplicate. A failed one stays in `error` with its reason and the next attempt processes it again.

**Identical charges.** The unique index `(fecha, concepto, monto, tarjeta_cuenta, banco)` cannot tell apart two equal rides on the same day. Instead of `INSERT IGNORE`, which silently lost the second, `separarNuevas()` counts: if the file has three equal ones and the database has one, two are missing. Added rows are numbered: `UBER TRIP`, `UBER TRIP (2)`, `UBER TRIP (3)`.

- Reimporting the same file, or the CSV and PDF of the same month, adds nothing.
- The bank's description is stored. The common merchant name goes only in `concepto_norm`, which reports group by.
- Comparison is by account, not by terminal: renewing a card does not duplicate its history.
- Known limit: if two different statements carry the same charge on the same date, it counts as one.
- For notifications the difference is the email time: more than a minute apart means two purchases; less, the same notification delivered twice.

**The same statement twice.** Recognized by account, format and cut-off date (or date range), not by file name: banks repeat names every month.

**Unassigned card.** It gets its own terminal (`VISA-1234`), never the bank name: that is the savings account terminal. Assign it under Cuentas → Terminales.

**Unreadable lines.** Lines without a valid date or amount are not stored and do not stop the rest. The count is reported.
