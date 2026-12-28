# SignPath Application – Field Guidance

Application page: https://signpath.org/apply

## Form Fields

| Field | Value |
|-------|-------|
| **Project Name** | `Expense Capture ERP` |
| **Repository URL** | `https://github.com/Morne-dot/expense-capture-erp` (must be public) |
| **Homepage URL** | `https://github.com/Morne-dot/expense-capture-erp` |
| **Download / Release URL** | `https://github.com/Morne-dot/expense-capture-erp/releases/tag/v0.1.0-unsigned` |
| **Privacy Policy URL** | `https://github.com/Morne-dot/expense-capture-erp/blob/main/PRIVACY.md` |
| **Tagline** | `Windows .exe + Android .apk expense slip capture with OCR, LAN sync, Excel export` |
| **Description** | Expense capture ERP app with OCR (tesseract.js), voice capture (Web Speech + Whisper), duplicate detection, LAN sync, Excel export with Dashboard sheet, PDF stamping, cloud MySQL sync. |
| **License** | `MIT` (or `Apache-2.0`) – OSI-approved, no commercial dual-licensing |
| **Code signing policy URL** | `https://github.com/Morne-dot/expense-capture-erp/blob/main/CODE_SIGNING_POLICY.md` |
| **Build system** | `GitHub Actions` (`.github/workflows/build.yml`) |
| **What is signed** | `Windows .exe (electron-builder)`, `Android .apk (gradle assembleRelease)` |
| **Maintainer name & email** | Your name + `temp3361846@gmail.com` |
| **Reputation items** | List any media/blog coverage, download stats, community discussion. |
| **First Name / Last Name** | Your real names (required) |
| **Email** | Your GitHub-registered email |
| **Primary Discovery Channel** | e.g. `GitHub`, `Twitter`, `Word of mouth` |
| **Code of Conduct acceptance** | Check the box / state acceptance |

## Privacy Policy URL
After committing `PRIVACY.md` to the repo, the URL is:
```
https://github.com/Morne-dot/expense-capture-erp/blob/main/PRIVACY.md
```

## Terms & Conditions
SignPath's own terms: https://signpath.org/terms.html. You do not need to write your own T&C for the application. But add a `CODE_OF_CONDUCT.md` (e.g. Contributor Covenant) and check the box.

## Checklist Before Applying
1. Public repo – already public.
2. OSI-approved license – add a `LICENSE` file with `MIT` or `Apache-2.0`.
3. At least one released version – upload an unsigned `.exe` and `.apk` to a GitHub Release.
4. Documentation – `README.md` must describe what the app does.
5. Code signing policy – `CODE_SIGNING_POLICY.md` with the exact phrase, linked from `README.md`.
6. Privacy policy – `PRIVACY.md` and add its URL to the form.
7. MFA – enable two-factor authentication on GitHub (required).
8. First/last name – fill the form's name fields with your real names.