# iOS Shortcuts Setup — Auto-Log Apple Pay Taps

Repeat these steps once on **each household member's iPhone** (about 2 minutes per phone). Each person uses their own `X-Ingest-Token` so the app automatically records who made the purchase.

> **Important iOS limitation:** Apple's native **Transaction** trigger fires automatically on **physical contactless NFC Apple Pay taps** (iPhone & Apple Watch). It does **not** fire on in-app or Safari checkouts (e.g., Uber, DoorDash, online stores) — use **Quick Add** in the app for those.

## Prerequisites

- Deployed `ingest-apple-pay` Supabase Edge Function URL:  
  `https://<YOUR_PROJECT_REF>.supabase.co/functions/v1/ingest-apple-pay`
- Your personal member ingest token (`X-Ingest-Token`) — you can now generate and copy a one-time 256-bit `bg_...` token directly inside the app's **Connect Apple Wallet** popup (shown once on first launch when no Shortcut taps have arrived yet, or anytime under **Settings → Apple Wallet & Shortcuts**). Only the SHA-256 hash is stored in `public.members.ingest_token_hash` via the `auth.uid()`-bound `rotate_my_ingest_token` RPC.

## Easiest Setup — Built-In `Log Apple Pay Tap` Action (`v1.5.0+`, ~20 seconds)

Starting in **`v1.5.0`**, Budget App exposes a native iOS `AppIntent` (**`Log Apple Pay Tap`**) backed by your iPhone's **Keychain** (`kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`) and a local Write-Ahead Log (`pending-taps.json`). Your private key stays unchanged in Keychain (and on the server) even if you sign out of the app so taps keep logging to your private `To Sort` inbox until you sign back in to categorise them. If your iPhone is offline or has poor reception when you pay, taps are queued locally on-device with a deterministic `client_event_id` and sync automatically on your next tap or whenever Budget App opens (even before signing in). Keychain credentials are only cleared if a different household member signs in on the same iPhone (after flushing your queued taps first) or if you tap **Remove key from this iPhone** under Troubleshooting. **No URL, no token, no headers, and no JSON** needed inside Shortcuts:

1. In Budget App, open **Settings → Apple Wallet & Shortcuts → Connect Apple Wallet** and tap **Generate Personal Token** (automatically saved into your iPhone Keychain).
2. Open Apple **Shortcuts → Automation → `+` → Transaction** (or **Wallet**), pick your cards, choose **Run Immediately**, tap **Next**, then **New Blank Automation**.
3. Tap **Add Action**, search **Budget App**, and select **Log Apple Pay Tap**.
4. Tap **Amount** → `Shortcut Input → Amount`, tap **Merchant** → `Shortcut Input → Merchant` *(optional: expand to connect `Card or Pass` and `Name (Fallback)`)*.
5. Tap **Done**.

> Note: If you sideload with a free 7-day certificate and let the app expire before refreshing, the built-in action pauses until refreshed. The webhook alternative below runs inside Apple Shortcuts directly so it works even while unsigned/expired.

## Alternative: 1-Action Webhook (`Get Contents of URL`, ~45 seconds)

You only need **one action** (`Get Contents of URL`). Do **not** add `Format Date` or `Content-Type` — the server stamps the exact tap time in `Australia/Sydney` local date automatically, and Shortcuts adds `Content-Type: application/json` automatically for JSON bodies.

1. Open the Apple **Shortcuts** app on iPhone and tap the **Automation** tab at the bottom.
2. Tap **+** (New Automation) and choose **Transaction** (labeled **Wallet** on some iOS versions). Pick the cards you pay with.
3. Select **Run Immediately** (do **not** leave "Run After Confirmation" selected).
   - Optional: toggle **Notify When Run** off for silent background logging.
4. Tap **Next**, then choose **New Blank Automation**.
5. Add **Get Contents of URL**:
   - **URL:** `https://<YOUR_PROJECT_REF>.supabase.co/functions/v1/ingest-apple-pay`
   - **Method:** `POST`
   - **Headers (1 header only):**
     - `X-Ingest-Token`: `<YOUR_MEMBER_INGEST_TOKEN>`
   - **Request Body:** `JSON` (**2 Text fields only**):
     - `merchant`: `Shortcut Input → Merchant` (server also accepts `name` fallback)
     - `amount`: `Shortcut Input → Amount`
     - *(Optional)* `card_label`: `Shortcut Input → Card or Pass`
6. Tap **Done**.

## Ready-to-Paste AI Prompt (Apple Intelligence / Shortcuts AI)

Inside the app (**Settings → Apple Wallet & Shortcuts → Step 2**), tap **Copy Shortcut Prompt** to copy this pre-filled with your webhook URL (paste into **Shortcuts → Describe a Shortcut** on Apple Intelligence iPhones):

```text
Create a shortcut called "Log to Budget App" that receives a Wallet Transaction as Shortcut Input and has one action: Get Contents of URL.
- URL: https://<YOUR_PROJECT_REF>.supabase.co/functions/v1/ingest-apple-pay
- Method: POST
- Header: X-Ingest-Token = <PASTE_YOUR_X_INGEST_TOKEN>
- Request Body: JSON with two Text fields:
  - merchant = Shortcut Input (Merchant)
  - amount = Shortcut Input (Amount)
  - (Optional) card_label = Shortcut Input (Card or Pass)
Do not add Format Date or Content-Type header — the server sets the timestamp automatically and JSON body sets Content-Type.
```

## Sharing with Household Members (1-Tap iCloud Link)

Apple blocks importing unsigned `.shortcut` files generated without an iCloud-signed macOS session. To give the rest of your household a 1-tap install:

1. On one iPhone, create the single action above as a regular named shortcut (`Log to Budget App`).
2. Tap **Share → Copy iCloud Link** (remove your personal `X-Ingest-Token` first or add an Import Question so each member pastes their own).
3. Everyone else installs it in 1 tap and sets their `Wallet → Transaction` automation to **Run Shortcut → Log to Budget App** (passing `Shortcut Input`).
4. Optional: set `EXPO_PUBLIC_SHORTCUT_ICLOUD_URL=https://www.icloud.com/shortcuts/<id>` in GitHub Actions Variables to show a 1-tap **Install Ready-Made Shortcut** button right inside the app.

## Quick Test (Without Spending Money)

Test from PowerShell using a throwaway `$0.01` entry (or dismiss it under **Transactions → To Sort** afterward):

```powershell
$headers = @{
  "Content-Type"   = "application/json"
  "X-Ingest-Token" = "<YOUR_MEMBER_INGEST_TOKEN>"
}
$body = @{
  merchant    = "Test Coffee Shop"
  amount      = "$4.50"
  card_label  = "Everyday Visa"
  occurred_at = (Get-Date).ToUniversalTime().ToString("o")
} | ConvertTo-Json

Invoke-RestMethod -Uri "https://<YOUR_PROJECT_REF>.supabase.co/functions/v1/ingest-apple-pay" `
  -Method Post -Headers $headers -Body $body
```

Sending the exact same payload twice should return `201` on the first call and `200` (`deduplicated: true`) on the second call, creating **only 1** unsorted transaction.
