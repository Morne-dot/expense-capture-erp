# Code Signing Policy – Expense Capture ERP

This project uses **free code signing provided by SignPath.io**, with the code-signing certificate issued by the **SignPath Foundation**.

## Maintainer
- **Name**: Morne Rossouw
- **Email**: temp3361846@gmail.com
- **GitHub**: https://github.com/Morne-dot

## Build system
- GitHub Actions on `windows-latest` (EXE) and `ubuntu-latest` (APK).
- Build artifacts are produced on trusted GitHub-hosted runners.

## What is signed
- Windows executable (`release/expense-capture-erp-win-unsigned.exe`).
- Android APK (`android/app/build/outputs/apk/release/*.apk`).

## Signing policy acceptance
- The maintainer has enabled MFA on GitHub.
- The project is open source under the `MIT` license.
- No proprietary/non-open-source code is included (system libraries excepted).