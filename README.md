# Breadcrumb

**The grocery list that remembers the way.**

**[breadcrumbapp.netlify.app](https://breadcrumbapp.netlify.app)**

Breadcrumb is a Progressive Web App that learns your store's layout from the order you check items off on real
trips, then sorts the next list along the path you actually walk. No aisle editor, no store setup, no
configuration — the check-off order is the input, and every trip makes the next one shorter.

It is built for one-handed use while moving: big touch targets, obvious state, no decoration, and five ways to
get an item onto the list so nothing waits on typing.

<p align="center">
  <img src="docs/screenshots/list-phone.png" width="300" alt="A shopping list sorted into store sections on a phone">
</p>


## What it does

- **Learns your route.** Check-off sequence becomes travel data. A list you have shopped five times comes back
  ordered like your store, not alphabetically.
- **Takes items five ways.** Type, dictate, photograph a handwritten list, scan a barcode, or paste a recipe and
  get ingredients with quantities.
- **Shares one list between two phones**, optionally, through a Google Sheet you own.
- **Installs to the home screen** and works from a cold start in a supermarket car park.

### Input methods

| Method | What happens |
| --- | --- |
| Typing | Instant add, input clears, keyboard stays up for the next item |
| Voice | Hands-free entry that parses quantities ("three apples") |
| Photo OCR | Photograph a list and review the extracted items before adding them. Choose OpenRouter (default), OpenCode, Codex (OpenAI), or Claude (Anthropic) in Settings → Scanning. |
| Barcode | UPC/EAN from the camera with manual entry as fallback, plus brand and category recognition |
| Recipe | Paste recipe text, set servings, get scaled ingredients with units; duplicates combined |

### Google Sheets sync (optional)

Two people shopping one list is the feature; Google Sheets is just the transport, so the data stays in an account
you control.

- Local edits trigger a sync after a one-second pause. While the app is visible and online, it checks for remote
  changes after 15 seconds, then 30 and 60 seconds if the list stays unchanged. Changes reset the delay to 15 seconds.
- Sign-in happens **once per device**: authorization code + PKCE with `access_type=offline`, exchanged by
  `netlify/functions/oauth-exchange.mts` (a browser cannot exchange a code without the client secret). The device
  keeps its own refresh token and renews against `/api/oauth/token` on later launches — no consent screen, no
  popup, no user gesture.
- One batch read fetches both tabs. Content changes use `updatedAt` and check marks use `checkedAt`.
  If multiple rows have the same ID, the next sync combines their latest edits and clears extra copies.
  If an append loses its response, the next sync reads the sheet before deciding whether to append again.
- The append-only `Deletions` tab records deleted IDs before the corresponding grocery rows are cleared.
  Undo sets `revivedAt` on the grocery row so a later restore can supersede the deletion.

## How the learning works

1. **Check-off order is the signal.** When items are checked, the app records a trip: each item's position in the
   sequence.
2. **Neighbours become relationships.** Consecutive items in a trip get a relationship score; repeat occurrences
   strengthen it.
3. **Bulk check-offs are discounted.** Six or more items checked inside a ~2s window is someone clearing the list
   at the till, not walking a route — those pairs are skipped and smaller bursts are scaled by `1/burstSize`.
4. **Ordering** uses each item's average pickup position after two trips. The app indexes first sightings
   per trip and stores relationships in both directions for quick lookups.
5. **Category suggestions** can move a grocery after two appearances when a different section scores at
   least 0.6 and at least 1.5 times the base category's score. Manual choices take priority. Old lists
   retain their saved categories because older versions stored automatic and manual choices identically.
   Choose **Automatic** on an item to let the app place it again.
6. **Duplicate trips are dropped.** Only newly saved trips contribute to automatic brand training.
   Manual corrections still take effect immediately.

Item names are normalised before learning — lowercased, trimmed, plurals stripped safely — with exceptions so the
result stays idempotent and still matches category keywords (`gas`, `swiss`, `hummus`).

## Tech stack

| Layer | Choice |
| --- | --- |
| App | React 19 + TypeScript, Vite 7, Tailwind with Radix primitives |
| State | Local-first `localStorage`, no server-side account or database |
| Sync | Google Sheets API through Netlify Functions (`oauth-*`, `sheets-relay`) |
| OCR | Direct requests to OpenRouter, OpenAI, or Anthropic. OpenCode uses a relay that can hold its key server-side. See [provider setup](SETUP.md#-ocr-providers). |
| Tests | Vitest + Testing Library |
| Hosting | Netlify — `npm run build`, publish `dist`, Node 22 |

## Quick start

```bash
npm install
npm run dev            # http://localhost:5173
```

Production build and preview:

```bash
npm run build          # tsc + vite build → dist/
npm run preview        # serve the build locally
```

Google Sheets sync needs a Google OAuth client of your own; `SETUP.md` walks through the Cloud Console steps and
`GOOGLE_SHEETS_SETUP.md` covers the sheet side.

### Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Dev server on :5173 |
| `npm run dev:5173` / `npm run dev:5000` | Dev server bound to `127.0.0.1` on a fixed port |
| `npm run build` | Run the type check and create the production bundle |
| `npm run typecheck` | Check TypeScript without emitting files |
| `npm run preview` | Serve `dist/` |
| `npm run lint` | Check JavaScript, TypeScript and React hooks with ESLint |
| `npm run test` | Vitest, single run |
| `npm run test:watch` | Vitest in watch mode |
| `npm run test:coverage` | Vitest with coverage |
| `npm run generate-icons` | Regenerate PWA icons |

### Environment

| Variable | Where | Purpose |
| --- | --- | --- |
| `VITE_GOOGLE_CLIENT_ID` | `.env.local` (build time) | OAuth client id used by the browser |
| `GOOGLE_CLIENT_ID` | Netlify environment | Token exchange in `oauth-exchange.mts` |
| `GOOGLE_CLIENT_SECRET` | Netlify environment | Token exchange — never in the bundle |
| `OPENCODE_API_KEY` | Netlify environment (optional) | Server-side key for the OpenCode OCR relay |

## Deploying

Netlify builds `main`: `npm run build` → publish `dist`, with `NODE_VERSION=22` declared in `netlify.toml` because
Vite 7 requires `^20.19.0 || >=22.12.0`. The build keys are load-bearing — without `publish = "dist"` the site
serves the repository root and the app never boots. `privacy` and `terms` are static rewrites kept in step with the
service worker's `navigateFallbackDenylist`.

## Repo map

| Path | What lives there |
| --- | --- |
| `src/lib/learning-algorithm.ts` | Route learning: trip recording, relationship scores, ordering |
| `src/lib/sync-engine.ts`, `src/lib/sync-model.ts` | Per-field merges, duplicate repair and deletions |
| `src/lib/ocr-provider.ts`, `ocr-openrouter.ts`, `ocr-opencode.ts`, `ocr-vision.ts` | Switchable OCR providers |
| `src/lib/category-mapper.ts`, `brand-recognition.ts`, `section-visibility.ts` | Categorisation and sections |
| `src/hooks/use-shopping-list.ts`, `use-sections.ts` | Shopping actions, trip recording and section layout |
| `src/hooks/use-google-sheets-sync.ts`, `use-sheets-auth.ts` | Sheet synchronization and authentication |
| `netlify/functions/*.mts` | OAuth exchange and token renewal, sheets relay, OCR relay |
| `PRODUCT.md`, `PRD.md`, `DESIGN.md`, `SETUP.md`, `HANDOFF.md` | Product intent, requirements, design system, setup, handoff notes |

## Known limits

- Offline edits are stored on the device until sync resumes. Clearing site data before syncing can lose those edits.
- Conflict handling resolves correctly but has no side-by-side "keep mine / keep theirs" view.
- Accessibility has no formal target yet — contrast and touch targets are handled, screen-reader passes are not.
- While the Google OAuth consent screen is in Testing, refresh tokens expire after 7 days, so a device re-signs in
  weekly.
