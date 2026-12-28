# Privacy Policy – Expense Capture ERP

## What data do we collect?
- **Local capture**: Images (slip photos) and audio recordings are stored **only on your device** (phone or PC). They are never sent to us unless you choose cloud sync.
- **LAN sync**: Transactions are exchanged over your local network between your phone and PC. No data leaves your local network.
- **Cloud MySQL sync**: If you enable cloud sync, the following data is sent to the MySQL host you configure:
  - Transaction date, amount, supplier, text (OCR-extracted),
  - Transaction number, analysis fields, contra account,
  - Captured image filename (if you opted to attach a photo).
  - Your MySQL credentials are stored **encrypted in GitHub Actions secrets**, not in the app.
- **OCR**: Image data is processed by `tesseract.js` in the browser / Electron renderer. No image data is transmitted to a third-party server.
- **Voice capture**: Audio is captured via the Web Speech API (online) or Whisper (local ONNX). No audio is stored or transmitted unless you explicitly start a recording.

## How do we use the data?
- To display and manage your expense slips.
- To generate Excel exports and PDF-stamped receipts.
- To synchronize transactions between your phone and PC when you enable sync.
- For duplicate detection (file-hash + supplier+date+amount check).

## Do we share data with third parties?
- **No**, except:
  - The MySQL host you specify (you control the host IP/access).
  - Optional: If you integrate Gmail/Drive/OneDrive, those services handle their own data per their policies.

## Your rights
- You can disable cloud sync at any time; local data remains on your device.
- You can delete stored slips from the Inbox/Register.
- You can review and edit any transaction before it is posted.

## Changes to this policy
- We will post any policy changes on this page. Your continued use of the app means you accept the updated policy.

## Contact
- For privacy questions, email `temp3361846@gmail.com`.
EOF