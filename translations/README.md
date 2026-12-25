# Adding a language to NowSell

You can add a language from the admin panel. It needs no developer and no new
app release. One sheet covers both the seller app and the shop pages.

## Files here

| File | What it is |
|---|---|
| `nowsell-labels.csv` | Every label in English, with an empty Translation column. Give this to a translator. |
| `nowsell-labels-hindi.csv` | The same sheet with the Hindi filled in, as an example. |

These copies are from the day they were made. The admin panel always gives you
the current sheet: **Admin > Languages > Download the empty label sheet**.

## Steps

1. Go to **Admin > Languages > Add a language**. Enter the name as its speakers
   write it (ગુજરાતી) and its two-letter code (gu). Common codes: gu Gujarati,
   mr Marathi, ta Tamil, te Telugu, bn Bengali, kn Kannada, ml Malayalam,
   pa Punjabi, or Odia, ne Nepali, es Spanish, fr French, id Indonesian.
2. Tap **Download sheet** on that language, or use `nowsell-labels.csv`.
3. Open it in Google Sheets (File > Import) or Excel and fill in the
   **Translation** column.
4. Save it as CSV. In Google Sheets: File > Download > Comma-separated values.
   In Excel: Save As > **CSV UTF-8**. Plain "CSV" in Excel loses the letters.
5. **This is where you upload it: Admin > Languages > Upload**, on that
   language's card. You see how many translations are ready and any rows with a
   problem. Tap **Save** to keep them.
6. Turn on the switch next to the language. It now appears for sellers under
   **Settings > Language**.

You can turn a language on before it's finished. Missing words show in English.

## Rules for the translator

- Change only the Translation column. The English column is how NowSell finds
  the right place, so a row with changed English is ignored.
- Keep `{0}`, `{1}` exactly as they are. A name, number or amount goes there.
  They can move: `Pay {0} to {1}` is `{1} को {0} का पेमेंट करें` in Hindi.
- Keep names such as NowSell, WhatsApp, UPI, GST, GSTIN, HSN and PIN.
- Buttons are small, so keep them short.
- An apostrophe before `+` or `-` stops Excel treating the cell as a sum. Leave
  it or remove it; both work.

## Changing something later

Upload a sheet with only the rows you want to change. Rows you leave out or leave
empty keep what they have. This works for Hindi too. The app picks up changes the
next time it's opened.

When a new version of NowSell adds words, the language's card shows fewer done
than the total. Download its sheet, fill in the empty rows and upload it again.

## What sellers and buyers choose

- **App language:** Settings > Language, on each phone. It's also on the sign-up
  screen.
- **Shop language:** the same screen. The seller picks the shop's main language
  and which others buyers can switch to. Buyers then see a language menu at the
  top of the shop. Staff can't change this; managers can.

## Not translated

- Product names, descriptions and anything else a seller types.
- Invoices, the downloadable PDF quotation, phone notifications and SMS.
- The website (home, help, FAQ, privacy, terms) and the admin panel.
- Right-to-left languages such as Arabic and Urdu can't be added yet, because the
  screens need layout work first.

## For developers

After changing words in the app or the shop pages:

```
cd frontend && node scripts/find-labels.js   # lists app words not in app.json
python backend/labels/build.py               # updates labels.json and the app's Hindi
```

`backend/tests/test_languages.py` fails if the label files are out of date.
