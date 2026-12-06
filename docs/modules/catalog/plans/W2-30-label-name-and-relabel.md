# W2-30 Item labels: a long name prints whole, and a relabel starts with no supplier abbreviation

| | |
|---|---|
| **Issue** | #279 |
| **Module** | catalog (`apps/backoffice/src/catalog/LabelsScreen.tsx`, `apps/api/src/catalog/labels.ts`, `packages/domain/src/labels.ts`). **Not** `apps/pos` or `packages/ui` |
| **Status** | Accepted by the owner in chat (2026-12-06): the fit below; one PR, this plan its first commit. D-142 |
| **Refs** | CAT-08; D-106 (the legacy label, amended here); D-019 (the supplier abbreviation); W1-17 plan, owner answer 3 |
| **Size** | half a day |

## The problem

The owner, 2026-12-06:

1. **A long name is cut off.** W1-17 copied the legacy label: the name on one line at 6 pt, centred, a long one cut at both ends. *CLUSTER BEARING SALOON 1.6 (16620-22010) …* prints as *USTER BEARING SALOON 1.6 (16620-22010) C*.
2. **A relabel from the items page fills in a supplier abbreviation** (the last purchase supplier, else the default one). The owner wants it empty, to type when needed.

Names in the local catalog (`erp_dev`, 19,552 items): at most 50 characters, median 29. Roughly 78% fit on one line at 6 pt, 14% need to shrink, 8% need two lines; none needs "…".

## Design

### 1. The name fits the label (owner, 2026-12-06)

In this order, for each label:

1. **It fits at 6 pt:** one line, as today.
2. **Too long:** one line, smaller, just enough to fit, **never below 5 pt**.
3. **Too long at 5 pt:** two lines at 5 pt, centred. The bars give up the room (about 2 mm of height); their width, which is what the scanner reads, doesn't change.
4. **Too long for two lines:** the second line ends with "…".

- The width is measured with the label's own font (`'Arial Narrow', Arial`) in a canvas, so the preview and the printed roll use the same answer, including the labels past the preview's 60.
- The choice is a small pure function, `nameFit(widthMm, measure)` → `{ pt, lines }`, tested with a fake measure; the label applies it.
- Where no canvas is available (tests), the name prints as case 1.

### 2. A relabel starts with no supplier abbreviation (owner, 2026-12-06)

- `itemLabels` (domain) starts every line with no abbreviation and **no warning**; the API stops looking up the last or default supplier.
- The abbreviation box stays, so one can be typed before printing.
- *No supplier abbreviation* shows only for a goods receipt's lines, where one is expected.
- Labels from a goods receipt don't change: the receipt's supplier.

## Tests (first)

- Domain: a relabel line has `supplierAbbr: null` and no warnings, whatever it is given.
- `nameFit`: 6 pt one line; shrinks to fit; never under 5 pt; two lines at 5 pt; the measure is asked with the label's width less its margins.
- Component: a long name gets the smaller size or the two-line class; a relabel shows no warning; a receipt line without an abbreviation still does.
- Integration (`labels.int.test.ts`): a relabel returns no abbreviation and no warning for every item.
- Visual, before done: a print preview of the owner's example and a 50-character name; a test print at 5 pt on the GX420t (the owner).

## Risks

- **5 pt on a thermal label:** readable on the GX420t at 203 dpi, but checked on paper before go-live; the floor is one constant if it must be 5.5.
- **Arial Narrow missing on a PC:** the browser falls back to Arial for both the measure and the print, so the fit stays right; the name is simply smaller.

## As built (2026-12-06)

- `catalog/labelName.ts`: `nameFit` (quarter-point steps) and `measureName` (a canvas in the label's font). The label keeps 0.5 mm clear of the name's ends so the measure and the print never differ by a cut letter. Two lines are a CSS line clamp (`data-lines="2"`), which adds the "…".
- Measured in Edge with Arial Narrow over the 19,552 names in `erp_dev`: **15,881 at 6 pt, 2,651 smaller on one line, 1,020 on two lines, none cut**. The widest is 54.6 mm at 6 pt.
- Checked as printed (the browser's PDF of 40 × 28 mm pages): the owner's example takes two lines at 5 pt, whole; the bars lose about 2 mm of height, not their width.
- The relabel's API no longer reads the last or default supplier; `itemLabels` starts every line empty, without a warning.
- Left: a test print at 5 pt on the GX420t (the owner).
