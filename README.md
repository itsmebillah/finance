# Masum Personal Finance

An installable personal finance dashboard (PWA): income, expenses, budget, investments, loans and a separate daan fund, all live from Google Sheets.

**Live app:** https://itsmebillah.github.io/finance/

## Login

The app asks for a password before showing anything. The password lives in the private Google Sheet's **Settings** tab (cell B1) — it is never in this repo. Change it from the app after login (header → Change password), or edit B1 in the Sheet directly if you forget it.

## What it shows

- Monthly income, expenses and savings, with a savings rate
- Budget tracking by category, with daily spendable amounts
- Investments: Shanta SIP and BRAC EPL shares, with live gain/loss
- Loans: who owes you, and who you owe
- Daan fund: 20 taka/day auto-donation to As Sunnah Foundation from a separate City Bank account, never counted in the main balance
- Recent transactions, weekly and monthly reports
- Coming Up (SIP and dividend dates) also runs in the reminder line at the bottom

## Install

Open the live link on your phone, then **Install app** (Android/Chrome) or **Add to Home Screen**. It opens as a full-screen app.

## How it works

Data lives in a private Google Sheet. A Google Apps Script web app reads the sheet and serves the dashboard. This page is a thin installable shell that frames the live dashboard, so the numbers are always live and the login gate applies everywhere. The app itself stores no financial data.

- `index.html` — installable shell framing the live dashboard
- `manifest.json` + `sw.js` — makes it installable and offline-ready (app shell cached, live data never cached)
- `icon.svg` — app icon

## Privacy

All figures come from my own Google Sheet through my own Apps Script. Nothing is sent anywhere else.

Built with Google Sheets + Apps Script.
