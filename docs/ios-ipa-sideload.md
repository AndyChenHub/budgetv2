# Building & Installing the Free Unsigned `.ipa` on iPhone (from Windows)

Apple requires macOS + Xcode to compile iOS binaries into an `.ipa`. This repository includes a ready-to-run **GitHub Actions** workflow ([`.github/workflows/build-ios-ipa.yml`](../.github/workflows/build-ios-ipa.yml)) that compiles a standalone **arm64 Release unsigned `.ipa`** on GitHub's cloud Mac runner (`macos-latest`) — **no `$99/year` Apple Developer account required**.

> **Quota note:** Public GitHub repos get unlimited free macOS build minutes. Private repos on GitHub Free get ~200 macOS minutes/month (~15–20 `.ipa` builds/month). The workflow runs **only manually** (`Run workflow`) or when you push a `v*` tag so normal commits never spend macOS minutes.

---

## Step 1 — Push This Repo to GitHub (One-Time)

1. Create a new **private** repository on https://github.com/new (e.g. `budget-app` — leave README / `.gitignore` unchecked).
2. In PowerShell inside `c:\Users\chena\.source\budget-app`:

```powershell
git remote add origin https://github.com/<YOUR_GITHUB_USER>/budget-app.git
git push -u origin main
```

*(Your local `apps/mobile/.env` is gitignored and will NOT be pushed. Never commit private keys, `service_role` keys, or GCP JSON files.)*

---

## Step 2 — Add the 3 Public App Variables on GitHub (One-Time)

In your GitHub repo, go to **Settings → Secrets and variables → Actions → Variables → New repository variable** and add these **3** public client variables (copy the exact values from your local `apps/mobile/.env`):

| Variable Name | Value |
|---|---|
| `EXPO_PUBLIC_SUPABASE_URL` | `https://evjfkesmesbqnlxzdnip.supabase.co` |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | Your `sb_publishable_...` key from `apps/mobile/.env` |
| `EXPO_PUBLIC_HOUSEHOLD_ID` | `00000000-0000-4000-8000-000000000001` |

*(You must NEVER add `service_role`, `GCP_PRIVATE_KEY`, `SYNC_WORKER_SECRET`, or member `X-Ingest-Token` values here — those stay strictly on Supabase Edge Functions.)*

---

## Step 3 — Build & Download `BudgetApp-unsigned.ipa`

1. In your GitHub repo, open the **Actions** tab.
2. Click **Build iOS Unsigned IPA** in the left sidebar.
3. Click **Run workflow** → leave `demo_mode` unchecked → click **Run workflow**.
4. Wait ~8–12 minutes for the green checkmark.
5. Scroll to the bottom **Artifacts** section and download **`BudgetApp-unsigned`** (unzip `BudgetApp-unsigned.zip` once to get **`BudgetApp-unsigned.ipa`**).

---

## Step 4 — Install the `.ipa` on Your iPhone (Windows)

Pick **either** Sideloadly (easiest 1-click install) **or** AltStore / SideStore (auto-refreshes over Wi-Fi so it doesn't stop opening after 7 days):

### Option A — Sideloadly (Simplest)
1. Download and install **Sideloadly** on Windows (https://sideloadly.io/) along with non-Microsoft-Store **iTunes** + **iCloud** (if prompted on Windows).
2. Connect your iPhone to your PC via USB and tap **Trust** on the iPhone.
3. Drag **`BudgetApp-unsigned.ipa`** into Sideloadly, enter your free Apple ID email, and click **Start** (enter your Apple ID password / 2FA code when prompted — Sideloadly signs locally with Apple).
4. Optional: turn on **Wi-Fi automatic refresh** in Sideloadly daemon settings so it silently re-signs every few days when your iPhone & PC share Wi-Fi.

### Option B — AltStore / SideStore (Auto-Refresh Without USB)
- **AltStore** (https://altstore.io/) runs a tiny tray app on Windows and refreshes apps automatically over local Wi-Fi.
- **SideStore** (https://sidestore.io/) refreshes directly on-device over Wi-Fi without needing your PC powered on after initial setup.
- Transfer `BudgetApp-unsigned.ipa` to your iPhone (iCloud Drive / Files) → open AltStore/SideStore → **My Apps → `+`** → pick `BudgetApp-unsigned.ipa`.

### First-Time iPhone Trust Steps (Required Once per iPhone)
1. **Trust developer certificate:** Open iPhone **Settings → General → VPN & Device Management** → tap your Apple ID → **Trust**.
2. **Enable Developer Mode (iOS 16+):** Open **Settings → Privacy & Security → Developer Mode** → toggle **ON** → restart iPhone when prompted.
3. Open **Budget App** → go to **Settings** tab → confirm it says **`Connected to Supabase`** and select **Andrew (`AC`)** on your phone (and **Annie (`AQ`)** on Annie's phone).

---

## Important Note on Free Apple ID Signing (7-Day Expiry)
- Apple limits free Apple ID sideloaded apps to **3 active apps per iPhone** and a **7-day signing window**. Refreshing does **not** wipe your data (everything lives in Supabase + Google Sheets anyway!).
- Install once on Annie's iPhone using **Annie's** own Apple ID (or yours).
- If you later want **1-year installs / TestFlight** with zero 7-day refreshes, upgrade to a paid Apple Developer account (`$99 USD/year`) and build via `eas build --platform ios --profile production`.
