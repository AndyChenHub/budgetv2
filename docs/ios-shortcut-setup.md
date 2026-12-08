# iOS Shortcuts Setup — Auto-Log Apple Pay Taps

Repeat these steps once on **each household member's iPhone** (about 2 minutes per phone). Each person uses their own `X-Ingest-Token` so the app automatically records who made the purchase.

> **Important iOS limitation:** Apple's native **Transaction** trigger fires automatically on **physical contactless NFC Apple Pay taps** (iPhone & Apple Watch). It does **not** fire on in-app or Safari checkouts (e.g., Uber, DoorDash, online stores) — use **Quick Add** in the app for those.

## Prerequisites

- Deployed `ingest-apple-pay` Supabase Edge Function URL:  
  `https://<YOUR_PROJECT_REF>.supabase.co/functions/v1/ingest-apple-pay`
- Your personal member ingest token (`X-Ingest-Token`) — you can now generate and copy a one-time 256-bit `bg_...` token directly inside the app's **Connect Apple Wallet** popup (shown once on first launch when no Shortcut taps have arrived yet, or anytime under **Settings → Apple Wallet & Shortcuts**). Only the SHA-256 hash is stored in `public.members.ingest_token_hash` via the `auth.uid()`-bound `rotate_my_ingest_token` RPC.

## Step-by-Step Automation

1. Open the Apple **Shortcuts** app on iPhone and tap the **Automation** tab at the bottom.
2. Tap **+** (New Automation) and choose **Transaction** (labeled **Wallet** on some iOS versions).
3. Under **Card or Pass**, select the everyday cards you want to track.
4. Select **Run Immediately** (do **not** leave "Run After Confirmation" selected).
   - Optional: toggle **Notify When Run** off for silent background logging.
5. Tap **Next**, then select **Create New Shortcut** (blank automation).
6. Add action **Get Details of Shortcut Input** (or tap *Shortcut Input* directly inside the Dictionary below) to read the Transaction object properties:
   - `Amount`
   - `Merchant` (or `Name` if `Merchant` is empty)
   - `Card or Pass`
7. Add action **Format Date** on `Current Date` → format `ISO 8601` (include time).
8. Add action **Get Contents of URL**:
   - **URL:** `https://<YOUR_PROJECT_REF>.supabase.co/functions/v1/ingest-apple-pay`
   - **Method:** `POST`
   - **Headers:**
     - `Content-Type`: `application/json`
     - `X-Ingest-Token`: `<YOUR_MEMBER_INGEST_TOKEN>`
   - **Request Body:** `JSON`
     - `merchant` (Text): `Shortcut Input → Merchant` (fallback `Name`)
     - `amount` (Text): `Shortcut Input → Amount`
     - `card_label` (Text): `Shortcut Input → Card or Pass`
     - `occurred_at` (Text): `Formatted Date` (ISO 8601)
9. Tap **Done**.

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
