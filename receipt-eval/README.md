# Receipt test kit

Measures how accurately the AI reads your receipts, so you can compare models
and check whether a change (photo handling, instructions) actually helps.

Your receipt photos and answers stay on your computer: everything in `cases/`
except the `example-*` files is git-ignored, and so is `results/`.

## 1. Add receipts

Put photos in `receipt-eval/cases/` (JPEG, PNG or WEBP), for example
`sheng-siong-1.jpg`. 5–10 real receipts of different kinds give a useful
picture: long and short, faded, crumpled, different stores.

iPhone photos are often HEIC. Export them as JPEG first, or set the camera to
"Most Compatible" in Settings → Camera → Formats.

## 2. Write the correct answers

Each photo needs an answer sheet with the same name, e.g. `sheng-siong-1.json`
(see `cases/example-fairprice.json`):

```json
{
  "store": "Sheng Siong",
  "date": "2026-11-12",
  "total": "24.35",
  "items": [
    { "name": "Magnolia Fresh Milk 1L", "total": "6.90" },
    { "name": "Member discount", "total": "1.00", "discount": true }
  ]
}
```

- `total` on each item is the line's amount as printed (2 milk at 3.45 = `"6.90"`).
- Discounts and vouchers: positive amount plus `"discount": true`.
- Leave out subtotal, GST-included notes, payment and change lines.
- Item names just need to be recognisable; spelling doesn't need to match exactly.

To save typing, let the AI write a first draft for every photo without one:

```bash
npm run eval:receipts -- --draft
```

This creates `<name>.draft.json`. **Check every value against the paper
receipt**, fix the mistakes, delete the `_check` line, and rename it to
`<name>.json`.

## 3. Run the test

```bash
npm run eval:receipts
```

Compare models (separate them with commas; `azure` means Azure Document Intelligence):

```bash
npm run eval:receipts -- --models azure,qwen3.6:35b,qwen3-vl:32b
```

Other options:

- `--verbose`: list every wrong or missing line.
- `--only sheng`: run only photos whose name contains "sheng".
- By default, photos go through the same scanner as the app (find the edges,
  straighten, crop, remove shadows), so scores match what you see in the app.
- `--no-scanner`: skip the scanner and only resize (longest side 2000px), to
  compare with and without it.
- `--original`: send photos completely unchanged.
- `--save`: also save the images that were sent to `receipt-eval/results/sent/`,
  so you can see what the reader saw.

Each run prints a score per receipt and a summary per model, and saves every
line the AI read to `receipt-eval/results/`.

## How the score works

Each receipt scores 0–100:

- **Half for the header:** store name, date and total.
- **Half for the items:** each line is worth 1 point if both name and price are
  right, and ½ if only one is. Each line the AI invented costs ½.
