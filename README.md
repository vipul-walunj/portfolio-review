# Portfolio Review

A small website on this Mac for reviewing clients' mutual fund portfolios, with a **Client view** and a **Wealth manager** view.

**Start:** double-click `Start Portfolio Review.command`. Keep the window it opens; close it to stop the app. The site opens at http://127.0.0.1:8766.

**Home page:** the firm name, tagline, ARN and contact details are edited under *Wealth manager → Settings* (stored in `config/site.json`). It says "Your Firm" until you change it.

**Client view:** the client's portfolio in plain words: a summary, a health check of the seven checks, a goals and risk questionnaire, and statement upload. It shows no fund comparisons, models or notes.

**Wealth manager view:**
- *Clients*: every client, sorted by what needs attention (checks needing review, an old review, unanswered goals).
- Each client has a summary of saved reviews compared with the one before, their goals answers, private notes and contact details.
- *Review*: the full review, including fund comparisons. Choose a model portfolio for the client to add band checks and a rebalancing plan; with no model, those checks only describe the portfolio.
- *Clients* also lists what is coming up: reviews due (every 3, 6 or 12 months, set per client) and agreed actions with due dates. Each client has an *Actions* tab; actions can also be added from a review.
- *Households*: give clients the same household name in their *Details* tab to see them together and review their latest statements as one portfolio.
- *Returns* (a tab in the review, and *My returns* for clients): the XIRR of every payment in and out, beside what the same payments would have earned in a Nifty 50 index fund (with a liquid fund for the non-equity part) and in the average fund of the same categories. It needs a CAMS + KFintech detailed CAS.
- *Client report*: a printable page from the review (or the client view's *Report* tab). Use *Print or save as PDF*.
- *Backtest* (a tab in the review): what the top 2 funds by our score would have earned beside the funds held, after tax and exit load, under the *improved rule* or the *current score*. The improved rule was chosen on data up to November 2022 and checked on the months after: it held up for hybrid funds (most consistent quartile, then hold) and debt funds (best 3-year return, then hold), but not for equity. Fund comparisons therefore rank hybrid and debt funds with it, and mark equity ranks as information only. It also shows how the rule has done from every starting month since November 2016. The client view does not show it.
- *Model portfolios* and *Settings*.

**Client records are encrypted** (AES-256) in `data/vault/` with the password set the first time the wealth manager view is opened. The password is not stored anywhere: **if it is forgotten, the records cannot be recovered**. Back up `data/vault/` with the rest of the folder. A statement is saved only when you save its review to a client.

**Each review:** open the client's CAMS + KFintech **detailed** CAS PDF, covering the first investment to today. A CDSL or NSDL statement works too, but it has no purchase dates, so tax is not worked out.

**Each month:** refresh Fund Finder (from the 3rd), then restart this app and press *Update* on the Backtest tab. After the 10th, use *Stock overlap* to download new stock lists.

## The checks
| Check | Flagged when |
|---|---|
| Allocation | An asset class is over 5 points, or a category over 3 points, from the model |
| Performance | The fund is below its category average over two or more of 1, 3 and 5 years |
| Stock overlap | Two funds have 40% or more in the same stocks |
| Quartile shift | The quartile is worse than a year ago and the 1-year return is below the category average |
| Core and satellite | The satellite share is over 5 points from the model |
| Hedge | Gold and silver, or debt and arbitrage, is below its band |
| Tax harvesting | Long-term gains fit in the tax-free limit, or losses would cut this year's tax |

Bands, the overlap limit, and the core/satellite list are edited on the *Model portfolios* page.

## Stock lists
Downloaded automatically: PPFAS, Nippon India, DSP, Groww, Baroda BNP Paribas, Helios, Capitalmind. For other AMCs, download the monthly portfolio file from their website and import it.

## Files
- `app/static/engine.js`: every review, tax and rebalancing rule
- `app/cas.py`: reads the CAS and tracks purchase lots
- `app/holdings.py`: downloads and reads AMC portfolio files
- `app/schemes.py`: matches each scheme to its category and Fund Finder peer
- `app/static/calc.js`, `app/amfi.py`: copied from Fund Finder; repeat any change made there
- `config/models.json`: your models and limits; back this up
- `app/history.py`: downloads month-end NAVs since October 2013 from AMFI, with closed and merged funds, into `data/history/`, and daily NAVs of the two comparison funds since April 2006 into `data/benchmarks/`
- `app/static/backtest.js`: every backtest rule, including the improved rule (`IMPROVED`)
- `app/static/returns.js`: XIRR and the same-money comparisons
- `app/vault.py`: the encrypted client records
- `app/static/app.js`: the website

Tax rates are set at the top of `engine.js` (`TAX`) for 2026-27. Check them after each Budget.

## Checks on the code
`node --test tests/*.test.js`, `.venv/bin/python tests/test_cas.py` and `.venv/bin/python tests/test_vault.py` and `.venv/bin/python tests/test_household.py`
