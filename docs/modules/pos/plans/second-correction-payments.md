# Correcting a bill again shows only what it is paid by now (POS-10, D-159, D-164)

| | |
|---|---|
| **Issue** | none (branch `fix/second-correction-payments`) |
| **Module** | `packages/domain` (`sale-correction.ts`), the API's corrections, the back office's *Correct a bill* and *Correct a return* |
| **Status** | Reported by the owner (2027-01-01): a bill paid by bank transfer, corrected to JazzCash, opened for correction again with two payments of the same amount. "Fix it" in chat the same day. A bug fix: one PR, this plan in its first commit |
| **Refs** | W2-50, W2-54, posting rules §4.6 and §4.7 |
| **Size** | about ½ day |

## The problem

When a transfer is taken off a bill, the page asks whether the bank received it. *Yes, given back in cash at the desk* stores three payments: JazzCash +1,200, the bank +1,200 and cash −1,200. That is right for the books. The next correction went wrong:

- The page hid the −1,200 but kept the bank's +1,200, so the transfer looked like a second payment. The payments came to twice the bill, and nothing could be saved, not even a change of the note.
- With the transfer removed, the bank was asked about again. *No* this time told the desk to collect Rs 1,200 from a customer who owed nothing.
- Bank transfer corrected to **cash**: the cash and the give-back cancelled out, so the page showed only the transfer.
- A return did the same: a Raast refund of 1,200, with the extra 1,200 collected back, opened as a refund of 2,400.

A give-back **by transfer** was right: it nets to nothing at its own bank. Only that case had a test.

## The change

**Bank money given back another way is settled.** The correction that settled it asked about it, and later corrections leave it alone.

- `paidNow` (`packages/domain`) splits a version's stored payments into what it is paid by now and the settled pairs. A pair is the bank amount and its give-back, which `correctedPayments` always stores one after the other at the end. So bills already corrected are read right, with no change to the data.
- `saleVersionChanges` and `returnVersionChanges` compare the new tenders with what the old version is paid by now.
- `correctedPayments` takes the old version's payments (`before`) and stores its settled pairs again, so the bank and the desk keep the same figures.
- **Paid by that same bank again:** the bank already has that money, so the give-back is undone first, and the desk collects the cash it gave back. This is how it worked before.
- Both pages open with `paidNow`. No new text and no new box.

## Tests

- Golden cases for a second correction (bill and return), and two properties: corrected again with the same payment, nothing is asked and the money is the same; corrected twice, a bank keeps what it has unless the answer is *No* or the customer paid it more.
- Both pages' working: what it opens with, a change of the note alone, and back to the first bank.
- The API: transfer → JazzCash → a note → back to the transfer, with the entries and the rebuild; and a Raast refund corrected twice.
