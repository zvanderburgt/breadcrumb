# Breadcrumb - Setup Guide

This document explains how to get the **Breadcrumb** app running locally and configured for Google Sheets sync between devices.

---

## 🚀 Quick Start (Local Development)

### Prerequisites

- **Node.js** v18+ (recommended: v20+)
- **npm** v9+ (comes with Node.js)
- A **Google account** (for Google Sheets sync feature)

### Installation

```bash
# Navigate to project directory
cd /Users/zack/Projects/breadcrumb-main

# Install dependencies (already done if node_modules exists)
npm install

# Start development server
npm run dev
```

The app will be available at **http://localhost:5173**

### Available Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Start dev server on port 5173 |
| `npm run dev:5000` | Start dev server on port 5000 |
| `npm run dev:5173` | Start dev server on port 5173 (explicit host) |
| `npm run build` | Build for production (runs TypeScript check + Vite build) |
| `npm run preview` | Preview production build locally |
| `npm run lint` | Run ESLint |
| `npm run test` | Run unit tests with Vitest |
| `npm run test:watch` | Run tests in watch mode |
| `npm run test:coverage` | Run tests with coverage report |
| `npm run generate-icons` | Generate PWA icons |
| `npm run kill` | Kill process on port 5000 |

---

## ☁️ Google Sheets Sync Setup (Required for Multi-Device Sync)

The app uses Google Sheets as a sync backend to share grocery lists between devices (e.g., you and your wife's phones). This is optional but recommended.

### 1. Google Cloud Console Setup

1. Go to [Google Cloud Console](https://console.cloud.google.com/)
2. Create a new project or select existing one
3. **Enable Google Sheets API**:
   - Navigate to **APIs & Services** → **Library**
   - Search for "Google Sheets API" → Click **Enable**
4. **Create OAuth 2.0 Client ID**:
   - Go to **APIs & Services** → **Credentials**
   - Click **+ Create Credentials** → **OAuth client ID**
   - Application type: **Web application**
   - Name: "Breadcrumb"
   - **Authorized JavaScript origins**:
     - `http://localhost:5173` (for local dev)
     - Add your production domain (e.g., `https://your-app.netlify.app`)
   - **Authorized redirect URIs**:
     - `http://localhost:5173`
     - Add your production domain
   - Click **Create** and copy the **Client ID**

### 2. Configure Environment Variable

The project already has a `.env` file with a Client ID:

```bash
# .env (already exists in project root)
VITE_GOOGLE_CLIENT_ID=600675453918-ohm8ocf92huis1lg91t9r1puen9olh8f.apps.googleusercontent.com
```

> **Note**: The `VITE_` prefix is required for Vite to expose the variable to the client. If you create your own OAuth credentials, replace the value above.

### 3. Create & Configure Google Sheet

1. Go to [Google Sheets](https://sheets.google.com)
2. Create a **new blank spreadsheet**
3. Name it "Shared Grocery List" (or any name you prefer)
4. **Optionally set up column headers** in Row 1 (columns A–K). The app writes
   them itself the first time it connects; if you type them by hand, use exactly:

   | A | B | C | D | E | F | G | H | I | J | K |
   |---|---|---|---|---|---|---|---|---|---|---|
   | id | name | checked | checkedAt | addedAt | category | quantity | updatedAt | updatedBy | isTombstone | revivedAt |

   Copy-paste version:
   ```
   id	name	checked	checkedAt	addedAt	category	quantity	updatedAt	updatedBy	isTombstone	revivedAt
   ```

   The app also creates a second tab, **`Deletions`** (`id`, `deletedAt`,
   `deviceId`). That tab is the deletion ledger — it is what keeps a delete (or
   a whole cleared list) from being resurrected by the other phone. Leave it in
   place; rows are append-only and harmless if you read them.
   
   Don't reorder or rename columns: a header mismatch is reported in Settings
   rather than silently rewritten, but writes assume this column order.

5. **Share the sheet** with both Google accounts:
   - Click **Share** (top-right)
   - Add both email addresses
   - Set permission to **Editor** (not Viewer or Commenter)
   - Click **Send**

6. **Copy the Sheet ID** from the URL:
   ```
   https://docs.google.com/spreadsheets/d/{SHEET_ID_HERE}/edit
   ```
   The Sheet ID is the 44-character string between `/d/` and `/edit`

#### How syncing behaves

- Every sync reads the item tab and the `Deletions` tab, merges per field, then
  writes **only the rows that changed** (one batched request). Nothing is
  cleared and rewritten, so there is no window where the shared sheet is empty
  and two phones can sync at the same time without erasing each other.
- `checked`/`checkedAt` and `name`/`quantity`/`category` are merged
  independently: checking an item on one phone no longer discards a rename made
  on the other.
- Ties are broken deterministically, so both devices end up with the same value
  rather than each keeping its own.
- Deletes — single or "Clear completed"/"Clear list" — are recorded in
  `Deletions` and propagate everywhere. Undo works even after the deletion has
  reached the sheet.
- Cells are written with `RAW` value input, so an item named `1/2` stays text,
  and nothing you type is interpreted as a formula.
- While offline, changes stay local (they are remembered across reloads) and
  push automatically when the network or the tab returns.

### 4. Connect in the App

1. Open the app (http://localhost:5173)
2. Click the **gear icon ⚙️** (Settings) in the header
3. Scroll to **"Google Sheets Sync"** section
4. Paste the **Sheet ID** in the input field
5. Click **Connect** button
6. Sign in with your Google account
7. Grant permission: "See and edit your Google Sheets"
8. Click **Sync Now** to perform initial sync
9. Wait for "Synced" status (green badge)

---

## 📱 PWA Features

The app is a **Progressive Web App** with:

- ✅ **Offline support** – Works without internet (localStorage primary)
- ✅ **Installable** – "Add to Home Screen" on mobile
- ✅ **Auto-update** – Service worker handles updates
- ✅ **Background sync** – Syncs when app reopens

### To Install on Mobile:
1. Open http://localhost:5173 (or your deployed URL) on phone
2. iOS: Safari → Share → "Add to Home Screen"
3. Android: Chrome menu → "Install app" or "Add to Home Screen"

---

## 🏗️ Project Structure

```
breadcrumb-main/
├── src/
│   ├── App.tsx              # Main app component
│   ├── main.tsx             # Entry point
│   ├── components/          # React components
│   │   ├── ui/              # Shadcn UI components
│   │   ├── *.tsx            # Feature components
│   ├── hooks/               # Custom React hooks
│   │   ├── use-google-sheets-sync.ts
│   │   ├── use-grocery-items.ts
│   │   ├── use-local-storage.ts
│   │   ├── use-pwa-state.ts
│   │   ├── use-sections.ts
│   │   ├── use-voice-commands.ts
│   │   └── use-voice-input.ts
│   ├── lib/                 # Core logic
│   │   ├── learning-algorithm.ts   # Smart list organization
│   │   ├── brand-learning.ts       # Brand recognition
│   │   ├── category-mapper.ts      # Item categorization
│   │   ├── google-sheets.ts        # Google Sheets API
│   │   ├── sync-engine.ts          # Sync logic
│   │   ├── types.ts                # TypeScript types
│   │   └── utils.ts                # Utility functions
│   ├── test/                # Unit tests
│   └── styles/              # CSS styles
├── public/                  # Static assets
├── dist/                    # Production build output
├── .env                     # Environment variables (VITE_GOOGLE_CLIENT_ID)
├── package.json
├── vite.config.ts
├── tsconfig.json
├── tailwind.config.js
├── PRD.md                   # Product Requirements
├── DESIGN.md                # Design specifications
├── GOOGLE_SHEETS_SETUP.md   # Detailed Google Sheets setup
└── SETUP.md                 # This file
```

---

## 🧪 Running Tests

```bash
# Run all tests once
npm run test

# Run tests in watch mode (re-runs on file changes)
npm run test:watch

# Run with coverage report
npm run test:coverage
```

---

## 📦 Production Build

```bash
# Build for production
npm run build

# Preview production build locally
npm run preview
```

The production build outputs to the `dist/` directory, ready for static hosting (Netlify, Vercel, GitHub Pages, etc.).

---

## 👁️ OCR Providers

Choose a provider in **Settings → Scanning**. Each scan sends your photo to the
selected service. Review the results before adding them to your list.

### Codex and Claude

Choose **Codex** for the [OpenAI Responses API](https://developers.openai.com/api/docs/guides/images-vision)
or **Claude** for the [Anthropic Messages API](https://platform.claude.com/docs/en/build-with-claude/vision).
Both work directly from the browser without a relay. Each requires its own API
key and may incur API charges. Signing into a chat app or CLI does not configure Breadcrumb.

1. Create an [OpenAI API key](https://platform.openai.com/api-keys) or an
   [Anthropic API key](https://platform.claude.com/settings/keys).
2. Select the matching provider, paste your key, and choose **Save Key**.
3. Keep the default model or choose another model available to your API account.
   Codex defaults to `gpt-6.2-sol`, the [recommended replacement for GPT-5.3-Codex](https://developers.openai.com/api/docs/deprecations).
   You can also select `gpt-5.3-codex` while available. Claude defaults to `claude-haiku-5-5`.

The browser keeps these keys in the current tab's session storage. Use a trusted
device and deployment. Choose **Clear** to remove a key. After the session ends,
enter it again in Settings or when the scanner prompts you. Backups include the
provider and model choices and exclude all API keys.

### OpenRouter (default)

Direct browser calls, no server needed. Paste an OpenRouter key in Settings and
either pick a free vision model or leave **Auto-select** on to try the free
catalog until one answers.

### OpenCode

Routes scans through the OpenCode gateway (opencode.ai Zen/Go), which supports
models like `glm-5.3-flash`, `deepseek-v4.1-flash`, `minimax-m3`. This needs a
relay, because the gateway returns no CORS headers and requires an
`x-opencode-session` header — a browser cannot call it directly.

**Local development** — already wired up, nothing to deploy:

```bash
# .env.local (git-ignored)
OPENCODE_GO_API_KEY=your-opencode-key
npm run dev
```

The dev server proxies `/api/opencode` → `https://opencode.ai/zen/go/v1` and
injects the key, so the endpoint default and an empty API key field both work.

**Netlify** — the repo ships a function that does the same job at the same path
the app already defaults to, so there is nothing to configure in the app:

```bash
# Netlify UI -> Site configuration -> Environment variables
OPENCODE_API_KEY=your-opencode-key
```

`netlify/functions/opencode-ocr.mts` plus the `/api/opencode/*` rewrite in
`netlify.toml` serve `/api/opencode/chat/completions` same-origin, and the key
stays on the server. Leave the app's API key field empty in that case.

**Other static hosts** — deploy the relay in `relay/` (Cloudflare Worker, one
file, free tier):

```bash
npx wrangler secret put OPENCODE_API_KEY
npx wrangler deploy
```

Then set **Endpoint** to the Worker URL in Settings and leave the API key blank —
the Worker holds it. Full instructions: [`relay/README.md`](relay/README.md).

Notes:

- Model discovery (`GET /models`) is fetched straight from
  `https://opencode.ai/zen/go/v1/models`, never through the relay: that endpoint
  is public and CORS-enabled, and routing it through the relay made a deployment
  without one report "no image-capable models" instead of showing the catalog.
- The list is filtered to models whose `modalities.input` includes an `image/*`
  type. A model that exists but takes no image is reported as such, which is a
  different message from "not in the list".
- Reasoning models spend output tokens before answering. The client asks for 2048
  `max_tokens` to leave room; if a model still returns an empty answer the app
  says so instead of silently returning zero items.

---

## 🚀 Deployment

### Netlify / Vercel / Static Hosting

1. Connect your repository to the hosting platform
2. Add environment variable: `VITE_GOOGLE_CLIENT_ID` (your OAuth Client ID)
3. Add your production domain to **OAuth authorized origins** in Google Cloud Console
4. Deploy – the build command is `npm run build`, output directory is `dist`

### Important Notes for Production

- The app is a **static PWA** – no backend server needed
- Google OAuth only works on HTTPS (or localhost)
- Add your production domain to authorized origins in Google Cloud Console
- The service worker (`sw.js`) is auto-generated by `vite-plugin-pwa`

---

## 🔧 Troubleshooting

| Issue | Solution |
|-------|----------|
| **Port 5173 in use** | Run `npm run kill` or change port in `vite.config.ts` |
| **"Google Sign-In not configured"** | `VITE_GOOGLE_CLIENT_ID` was missing at build time. Locally: put it in `.env` and restart the dev server. Hosted: set it in the platform's environment variables — it is baked in at build time, so a redeploy is required. Hosted builds now fail fast instead of shipping a dead Connect button. |
| **"Please enter a Google Sheet ID first"** | Paste Sheet ID in Settings before clicking Connect |
| **"Connection failed" / "Sync failed"** | Check browser console; verify Sheet shared as Editor; verify Sheets API enabled |
| **"Invalid Sheet ID"** | Ensure you copied the 44-char ID from URL correctly |
| **Changes not syncing** | Click **Sync Now** manually; check both devices online; verify Editor access |
| **Items duplicated** | Clear learning data (Settings → Data Management) and re-sync |

### Debug Tools

- **Diagnostics Panel**: Available in app Settings → Shows sync status, errors, localStorage data
- **Browser Console**: Check for detailed error messages
- **Google Cloud Console**: APIs → Sheets API → Metrics for quota usage

---

## 📚 Key Documentation Files

| File | Purpose |
|------|---------|
| `PRD.md` | Product Requirements Document – all features & specs |
| `DESIGN.md` | Design system – colors, fonts, components, animations |
| `GOOGLE_SHEETS_SETUP.md` | Detailed Google Sheets sync setup guide |
| `SECURITY.md` | Security considerations |
| `components.json` | Shadcn UI component config |

---

## 💡 How It Works (Architecture)

```
┌─────────────────────────────────────────────────────────────┐
│                     React App (PWA)                         │
├─────────────────────────────────────────────────────────────┤
│  useGoogleSheetsSync Hook                                   │
│  ├─ localStorage (primary, instant)                        │
│  ├─ Google Sheets API (sync backend)                       │
│  │   ├─ OAuth2 (GIS) - user auth                           │
│  │   ├─ Read/Write sheets.googleapis.com                   │
│  │   └─ Batch updates for efficiency                       │
│  └─ Sync Engine (last-write-wins merge)                    │
└─────────────────────────────────────────────────────────────┘
```

### Core Features

- **Smart List Organization** – Learns your store layout from check-off order
- **Photo OCR** – Scan handwritten or printed lists with your selected cloud provider
- **Barcode Scanning** – Add items by scanning product barcodes
- **Recipe Import** – Paste recipe text, extracts ingredients with quantities
- **Voice Input** – Add items hands-free via Web Speech API
- **Smart Suggestions** – Suggests items frequently bought together
- **Statistics & Trip History** – View learning progress and patterns
- **Google Sheets Sync** – Share lists between devices in real-time

---

## 🔁 Server relay (sync without a Google session in the page)

Google sign-in only works in a first-class browser tab. Inside an iframe Google
refuses to serve its consent screen (`x-frame-options: DENY`), and inside an
Android webview the consent screen opens in the system browser, so the token
ends up in a browser the app can never read. Anything embedded — a Home
Assistant dashboard card, a kiosk tablet — therefore cannot sign in.

The relay sidesteps all of that: a Netlify Function holds a Google **refresh
token** and forwards Sheets calls for the app. The page only ever talks to its
own origin, so framing stops mattering. The app detects the relay through
`/api/sheets-relay/health`; when that answers, every device syncs with no
sign-in step and the sheet id comes from the server. When it does not answer,
nothing changes — Google sign-in is still used.

**One-time setup**

1. Google Cloud Console → APIs & Services → Credentials → your **Web
   application** OAuth client → Authorized redirect URIs → add:

   ```
   https://breadcrumbapp.netlify.app/api/relay-setup
   ```

2. Netlify → Site configuration → Environment variables → add
   `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (Credentials page → the client
   → Download JSON, or copy the secret shown there), then redeploy so the
   functions see them.

3. Open `https://breadcrumbapp.netlify.app/api/relay-setup` in a normal
   browser, sign in with the account that owns the sheet, approve, and copy the
   refresh token it prints.

4. Back in Netlify, add:

   | Variable | Value |
   | --- | --- |
   | `GOOGLE_REFRESH_TOKEN` | the token from step 3 |
   | `SHEET_ID` | the spreadsheet id from its URL |
   | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | from step 2 |

5. Redeploy, then check `https://breadcrumbapp.netlify.app/api/sheets-relay/health`
   returns `{"ok":true,"sheetId":"..."}`.

**Password gate**

Without it, anyone who visits the site can read and write that spreadsheet
through the relay. Setting `APP_PASSWORD` closes that: every relay call then
needs a token from `POST /api/auth/login`, which is just the shared password.

| Variable | Value |
| --- | --- |
| `APP_PASSWORD` | the password you and your household type on each device |

How it behaves:

- Each device prompts once in Settings → Google Sheets Sync, then remembers the
  token in that origin's `localStorage` for 90 days. A cookie would be blocked in
  the cross-origin Home Assistant iframe; storage in the frame's own partition
  is not.
- The signing key is derived from `APP_PASSWORD`, so **changing the password
  signs every device out** — that is the only revocation mechanism. To lock a
  lost device out, change the password.
- Wrong passwords are throttled per IP (8 per 10 minutes).
- Leave `APP_PASSWORD` unset and the relay stays open, which is what earlier
  deploys did.

**What the relay will and will not do**

- It serves exactly one spreadsheet (`SHEET_ID`) and refuses any other path.
- It accepts only `GET`/`POST`/`PUT`, and refuses cross-site callers via
  `sec-fetch-site`.
- The credential is a Google refresh token: whoever holds it can read and write
  that account's spreadsheets until it is revoked at
  `myaccount.google.com/permissions`. Keep it in Netlify env vars only.
- Revoking it breaks sync for relay devices until a new token is minted.

---

## 🔐 Security Notes

- **OAuth tokens** stored in memory only (not localStorage)
- **Sheet ID** stored in localStorage (not sensitive)
- **Client-side by default**, with an opt-in server relay that holds a Google
  refresh token and can reach exactly one spreadsheet (see above)
- **Scope limited** to `spreadsheets` only
- **Two-user model** – only shared accounts can access the sheet

---

## 📝 License

MIT License – see `LICENSE` file for details.

---

## 🆘 Need Help?

1. Check browser DevTools console for errors
2. Verify all setup steps in `GOOGLE_SHEETS_SETUP.md`
3. Check Google Cloud Console → APIs → Sheets API → Metrics
4. The app uses minimal API calls (batch reads/writes, 30s polling)

*Last updated: 2026-07-30*