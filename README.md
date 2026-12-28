# Expense Capture ERP

Capture scanned expense slips or photos, read them with OCR, confirm the supplier, date, amount and expense account, then post the line to a shared register. Each posted slip keeps a stamped PDF copy. Duplicate files are blocked; matching supplier/date/amount lines ask for confirmation. Google sign-in connects Drive and Sheets so the Windows app and the Android app share one register and one receipt store.

## What is in this project

| Part | Path | Purpose |
| --- | --- | --- |
| Web app | `src/` | OCR capture inbox, review popup with expense account drop-down, register with month/supplier/account filters, Excel export, PDF viewer, settings |
| Data helpers | `src/lib/ocr.ts`, `parse.ts`, `stamp.ts`, `excel.ts`, `google.ts`, `idb.ts`, `hash.ts` | Tesseract OCR for images and scanned PDFs, field parsing, PROCESSED stamp, XLSX export, Google Drive/Sheets sync, local file storage, SHA-256 hashing |
| Windows app | `desktop/` | Electron shell: drop files/folders, choose watch folder and PDF archive folder, auto-pickup new scans, write stamped PDF to the archive and remove the original from the inbox |
| Android app | `capacitor.config.ts`, `android/` | Capacitor wrapper that opens the phone camera to scan slips; uses the same web app, Google Sheet and Drive folder |
| Backend / sync | Google Drive + Google Sheets + on-device storage | Drive folder holds stamped PDFs, Google Sheet holds the register, IndexedDB/localStorage keeps an offline copy |

## Run the web app

```bash
npm install
npm run dev
```

Open `http://localhost:3000`. Without a Google client ID, use **Continue in local mode**. Slips, PDFs and settings stay on this device.

## Enable Google sign-in, Drive and Sheets

1. In Google Cloud Console create (or pick) a project.
2. Enable **Google Drive API** and **Google Sheets API**.
3. Configure the OAuth consent screen. Add your own Gmail as a test user if the app is in testing mode.
4. Create an OAuth client ID of type **Web application**. Add `http://localhost:3000` (and your deployed URL) to authorised JavaScript origins. For the Windows app, also add `http://localhost:47823`.
5. Copy `.env.example` to `.env` and set `VITE_GOOGLE_CLIENT_ID` to that client ID. You can also set `VITE_GOOGLE_CLIENT_ID` as a project secret.
6. Restart `npm run dev` (or rebuild) and use **Continue with Google**.

On first use the app creates the Drive folder named in Settings (default `ExpenseERP`), uploads each stamped PDF there, creates a spreadsheet called **Expense Capture Register** and writes all posted lines to its `Register` sheet. Every new post, correction and the **Sync Google** button rewrite the sheet and upload missing PDFs.

Google access tokens last about one hour. The app renews the token without a click when it is near expiry and retries once when Google rejects a token with 401. If Google requires a new sign-in (for example after a password change or consent removal), the sidebar shows **Google session expired** and Settings shows **Reconnect Google**.

### Troubleshooting: "origin mismatch" on Google sign-in

If Google shows **Error 400: origin_mismatch** ("You can't sign in to this app because it doesn't comply with Google's OAuth 2.0 policy"), the page address is not in the OAuth client's authorised JavaScript origins.

In the VM preview the hostname changes each time the VM is rebuilt. The old address stops working and Google rejects it. Copy the current address from the Browser panel address bar, use only the base part (`https://<host>` without a path or trailing slash), add it under **Authorised JavaScript origins** in Google Cloud Console, save, and wait about one minute. `http://localhost:3000` stays as a separate origin for local use.

When the hostname changes, keep the old entry or remove it, then add the new one. The client ID and `VITE_GOOGLE_CLIENT_ID` do not change.

## Build the Windows app

```bash
npm install
npm run build
cd desktop
npm install
npm start          # test the desktop app
npm run dist       # build the NSIS installer into ../release
```

The Windows app loads the built `dist` folder from a small local web server at `http://localhost:47823` (127.0.0.1 only). This gives the app a normal web origin, so Google sign-in, Drive, Sheets and the camera work the same as in the browser. Add `http://localhost:47823` to the OAuth client's authorised JavaScript origins once; the port is fixed and does not change between runs. If another program already uses port 47823, the app shows an error and you must close that program and start the app again. In Settings choose:

- **Watch folder**: where your scanner (or you) drops new receipts. New image/PDF files are picked up automatically.
- **PDF archive folder**: where stamped PDFs are written after you confirm a slip. The original is then removed from the watch folder.

The first-run defaults are `Pictures\ExpenseCapture\Inbox` and `Pictures\ExpenseCapture\Filed PDFs`.

## Build the Android app

Requires Android Studio / Android SDK and Java 17.

```bash
npm install
npm run build
npx cap sync android
npx cap open android   # or: cd android && ./gradlew assembleDebug
```

In the Android app the **Scan with camera** button opens the phone camera. The captured photo goes through OCR and the same review popup. The Android app uses the same Google account, Drive folder and Google Sheet as the Windows app. Stamped PDFs are stored in the app and uploaded to Drive when Google is connected.

## How the capture flow works

1. **Drop or scan** files in the Capture Inbox. Images and PDFs are accepted. Folders are read recursively.
2. **Duplicate check at intake**: SHA-256 hash of each file. A file with the same hash as an existing slip is rejected and reported.
3. **OCR on device**: Tesseract.js reads images; scanned PDFs are rendered with PDF.js and read page by page (first 3 pages).
4. **Field extraction**: supplier (early header lines, stops for addresses and receipt keywords), date (several formats), total (lines such as TOTAL, AMOUNT DUE, GRAND TOTAL; falls back to the largest amount).
5. **Review popup**: check supplier, date and amount, then choose an expense account. If a posted line has the same supplier, date and amount, a warning appears and you must tick a box before posting.
6. **Post**: the app stamps the original with a PROCESSED stamp (date, reference, supplier, amount, account number) and files it as a PDF. Images are converted to an A4 PDF with the stamp. A new line is added to the register.
7. **Sync**: the stamped PDF is uploaded to Drive and the shared Google Sheet is updated. On Windows, the PDF is also written to the archive folder.

## Register

Filter by month, supplier or expense account number. View or download each filed PDF, open it in Google Drive when synced, correct a posted line, and export the filtered list to an `.xlsx` file. The Excel file has columns for date, month, supplier, account number, account name, amount, currency, source, filed PDF, file hash, processed timestamp and posting details, plus a total row.

## Auto commit and pull

Run this once in each clone to enable the git hooks:

```bash
npm run git:setup
```

`npm install` also runs this setup. If git is not installed, setup skips without an error. After setup, every `git commit` pulls with rebase automatically. It does not push.

To commit all current changes and pull in one step:

```bash
npm run git:auto
npm run git:auto -- -m "Your message"
```

To push the commits to the remote, run this separate command:

```bash
npm run git:push
```

If a pull finds a conflict, the hook stops and prints the steps. Fix the conflict, then run `git rebase --continue`.

## Notes

- The Windows app does not control the scanner. It watches a folder, so any scanner or phone upload that writes there is processed.
- Duplicate file detection is exact (hash). Same supplier + date + amount is a soft warning, so a genuine second expense can still be posted.
- Google API calls run directly from the app with the signed-in user's OAuth token. No secret key is stored in the app.
- The original Convex-based code was not present in this workspace; this build is a complete standalone app on the same feature spec, using Google Drive and Sheets as the shared store.

## Code of Conduct

This project adheres to the [Contributor Covenant](CODE_OF_CONDUCT.md). By contributing, you agree to its terms.

