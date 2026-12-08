# Building, Installing & Updating via FlareStore (Unsigned `.ipa` from GitHub)

Apple requires macOS + Xcode to compile iOS binaries into an `.ipa`. This repository's GitHub Actions workflow ([`.github/workflows/build-ios-ipa.yml`](../.github/workflows/build-ios-ipa.yml)) automatically builds an unsigned **arm64 Release `.ipa`** on `macos-latest` whenever app code is pushed to `main` (or when triggered manually), publishes a **GitHub Release**, and updates an AltStore/FlareStore-compatible **`source.json`** feed.

> **Security note on public repos:** `AndyChenHub/budgetv2` is public so FlareStore can download releases and `source.json` without auth tokens (and macOS Actions minutes are unlimited). Never commit `.env`, `service_role`, `GCP_PRIVATE_KEY`, `SYNC_WORKER_SECRET`, or member `X-Ingest-Token` values. Because MVP v0 currently defers Supabase Auth (`mvp_v0_*` `anon` read policies), enable Supabase Auth login UI + [enable_auth_rls.sql](../supabase/hardening/enable_auth_rls.sql) before relying on a public-repo `.ipa` for private real-world data.

---

## Step 1 — Configure the 3 Public App Variables on GitHub (One-Time)

In your GitHub repo (**Settings → Secrets and variables → Actions → Variables** or **Secrets**), add:

| Name | Value |
|---|---|
| `EXPO_PUBLIC_SUPABASE_URL` | `https://evjfkesmesbqnlxzdnip.supabase.co` |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | Your `sb_publishable_...` key from `apps/mobile/.env` |
| `EXPO_PUBLIC_HOUSEHOLD_ID` | `00000000-0000-4000-8000-000000000001` |

*(Pushes to `main` automatically skip the Mac build cleanly until these are added.)*

---

## Step 2 — Run (or Wait for) Your First Release Build

1. Open **Actions → Build iOS Unsigned IPA → Run workflow** (keep `demo_mode` unchecked and `publish_release` checked).
2. Wait ~8–12 minutes. Each build stamps `ios.buildNumber = github.run_number` automatically and publishes:
   - **Direct `.ipa` (always latest):** `https://github.com/AndyChenHub/budgetv2/releases/latest/download/BudgetApp-unsigned.ipa`
   - **FlareStore Source URL:** `https://github.com/AndyChenHub/budgetv2/releases/latest/download/source.json`

---

## Step 3 — Install & Auto-Update with FlareStore

### Best Way: Add the FlareStore Source Once
1. Open **FlareStore** on your iPhone → go to **Sources** → **Add Source**.
2. Paste:
   ```text
   https://github.com/AndyChenHub/budgetv2/releases/latest/download/source.json
   ```
   *(You can also 1-tap copy this URL inside **Budget App → Settings → App Updates → FlareStore Source URL**.)*
3. Install **Budget App** straight from the source.
4. On future pushes to `main`, GitHub Actions publishes a new build automatically and FlareStore surfaces an **Update** button right in your library.

### Updating Straight From In-App Settings
Because iOS sandboxing prevents any app from replacing its own `.ipa` binary natively:
1. Open **Budget App → Settings → App Updates (FlareStore)**.
2. Tap **Check for Updates**.
3. If a newer build exists on GitHub, tap **Download .ipa** (then **Share → FlareStore**) or **Copy .ipa URL** and import it into FlareStore to sign and install over your existing app. Your transactions and budgets stay safely stored in Supabase + Google Sheets.

### First-Time iPhone Trust Steps (If Needed)
- **Settings → General → VPN & Device Management** → trust your signing certificate / Apple ID.
- **Settings → Privacy & Security → Developer Mode** → toggle **ON** if prompted (iOS 16+).
- Open **Budget App → Settings** → verify **`Connected to Supabase`** and pick **Andrew (`AC`)** or **Annie (`AQ`)**.

*(AltStore, SideStore, Feather, and ESign also accept the exact same `source.json` URL; Sideloadly works by dragging `BudgetApp-unsigned.ipa` over USB.)*
