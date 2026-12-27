# Interface guide

How a screen is built in Home Ledger. Tokens live in `src/index.css`; components in `src/components/`.

## The idea

The app is a **payment schedule**: ruled rows, the date in its own column, each section under a thick ink line. No cards, no shadows, no background colors behind content. Only menus, panels and notices float.

- Color informs. Blue: you can touch it. Green: money coming in, something resolved. Amber: review. Red: something is wrong (overdue, over budget, error). A normal expense is ink, not red.
- A status is never color alone: it carries a word (`Status`).
- A screen answers one question. If the title can be the answer, that beats a name.
- No emojis. Icons come from `lucide-react` and accompany text or have an `aria-label`.

## Copy

- The UI is in Spanish, informal "tú", short. Sentence case. No internal jargon.
- A button says what happens: "Marcar pagada", not "Aceptar". A confirmation repeats the verb.
- An empty state explains what goes there and how to start. An error says what happened and what to do; the server message is ready to show.
- Do not explain the interface with paragraphs.
- Dates and amounts only through `src/lib/format.js`: `fecha`, `fechaCorta`, `fechaDia`, `enDias`, `money`, `moneyShort`, `bimoneda`, `plural`. RD$ without cents in summaries and with cents in transactions.
- RD$ and US$ are never added silently: use `TwoCurrency` or a note with the rate.

## A screen

```jsx
const TABS = [{ key: 'saldos', label: 'Saldos' }, { key: 'tarjetas', label: 'Tarjetas', n: 3 }]

export default function Cuentas() {
  const tab = useTab(TABS)
  return (
    <>
      <PageHeader title="Cuentas" actions={<Button variant="primary" icon={Plus}>Agregar cuenta</Button>} />
      <UrlTabs items={TABS} />
      {tab === 'saldos' && <Saldos />}
    </>
  )
}

function Saldos() {
  const q = useApi('/cuentas')
  return <Async query={q} rows={6}>{d => <Section title="Bancos">…</Section>}</Async>
}
```

- Read: `useApi(path, params)`. Write: `useAction(fn, { ok: 'Guardado' })`, which notifies, shows the error and refreshes what is on screen. Do not use `fetch` or `useQuery` directly.
- Tabs, filters, page and sort live in the URL (`useUrlFilters`, `UrlTabs`). `useState` is for what is not worth sharing.
- A page file over ~300 lines is split into `src/pages/<screen>/*.jsx`.
- Sections carry no icon or description unless they say something the title does not.

## Components

| For | Use |
|---|---|
| Button, link styled as button | `ui/Button`: `variant` primary (one per view), secondary, ghost, danger; `size="sm"`; `to`, `icon`, `loading` |
| Form | `ui/Field`: `Field`, `Input`, `Textarea`, `Select`, `Checkbox`, `Segmented` (2 to 5 short options) |
| Pick from a long list | `ui/Combobox`; for categories, `CategoryPicker` |
| Edit or create | `Sheet` (side panel) from `ui/Dialog`; `Dialog` only for something brief |
| Confirm, notify | `useFeedback()` → `confirm({ title, body, action, danger })`, `toast(text, { action })`. Confirm only what cannot be undone |
| Loading, error, empty | `Async`, `Skeleton`, `ErrorState`, `Empty` from `ui/Feedback` |
| Status, tag | `ui/Status` |
| Header, sections, figures | `ui/Page`: `PageHeader`, `Section`, `UrlTabs`, `Figures` + `Figure` |
| Money | `ui/Amount`: `Amount` (transaction, signed), `TwoCurrency` (balance) |
| Action menu, hover help | `ui/Menu`: `Menu`, `Hint` |
| Table | `DataTable`, see below |
| Transactions | `TransactionsTable` with `filters`; the detail behind a figure, `DrilldownPanel` |

## Tables

`DataTable` is the only table. It draws rows as a table or as two-line cards according to the width of **its container**, not the window.

- `meta.mobile` says where each cell goes in the card: `title`, `value`, `sub` (the default) or `hide`.
- Inside a cell, `fila-tarjeta:` and `fila-tabla:` follow how the row was drawn. `md:` is wrong there: it looks at the window.
- Cards have no headers: a lone figure needs its word (`<span className="fila-tabla:hidden">Salió </span>`).
- `cell` is called as a function, so it cannot use hooks. If it needs them, return a component.
- `onRowClick` already adds the keyboard button that opens the row.

## Charts

In-house SVG in `src/components/charts/`: `LineChart`, `ColumnChart`, `BarList`, `Sparkline`, always inside `ChartFrame` (legend and "Ver tabla").

- One axis. Never two scales in one chart.
- Series in fixed order `--series-1`, `--series-2`…; from the eighth on, "Otros" with `--series-rest`. Color follows the series, not its position. The palette is validated for color blindness in both themes.
- A single series needs no legend if the title names it. Text is ink, never the series color.
- Incomplete data looks different: an open month is hatched, a forecast is dotted.

## Accessibility and sizes

- Everything works with the keyboard and focus is visible. Every field has a label. AA contrast in light and dark.
- A panel returns focus to what opened it; `Sheet` and `Dialog` already do.
- Test at 390 px and 1440 px, light and dark. Nothing scrolls sideways except a wide table inside its container.
- A `min-w-0` on the flexible child avoids most overflows.
