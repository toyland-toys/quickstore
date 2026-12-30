# Subscriptions (Apple / Google Play)

> **How sellers pay today:** UPI in India (they send the reference number and an
> admin approves it), PayPal or Stripe elsewhere (automatic), or by contacting
> us. Paying is **on the website only**: the phone app shows the plan and "Contact
> us", with no prices or payment, because of Google's and Apple's rules (see
> `frontend/src/screens/PlansBilling.tsx`), and so are the admin panel's plans,
> coupons, payments and revenue (`frontend/src/screens/admin/`). All of it is set up in the admin panel under Payment settings; see
> `backend/plan_payments.py` and `backend/payments.py`. The Apple and Google
> purchase code described below is kept but not used by the app.

Mobile-only billing: there is no web checkout. Every seller is auto-enrolled
in a 10-day, unlimited-products Free trial at signup. Paid plans are only
ever purchased as a native Apple or Google subscription from the app, then
verified against this backend.

| Plan | Products | Price (India) | Extras |
|---|---|---|---|
| Free | Unlimited | — (10 days) | — |
| Standard | 100 | ₹299/mo, billed ₹3,588/yr | — |
| Business | 500 | ₹490/mo, billed ₹5,880/yr | Visitor analytics (limited) |
| Enterprise | 2000 | ₹1190/mo, billed ₹14,280/yr | Visitor analytics (full), custom domain, priority support |

Non-India storefronts: set an equivalent USD price per territory manually in
each store's pricing UI — don't rely on their auto-converted suggestion, it
drifts from real exchange rates over time.

The full catalogue (including per-tier product limits and the `extras` list
consumed by the backend) lives in `backend/plans.py` — that file, not this
doc, is the source of truth if the two ever disagree.

## How enforcement works

- **Product cap**: `POST /api/products` is blocked (`402`) once a seller's
  product count reaches their plan's limit. Nothing else is affected — the
  seller can still edit/view/delete existing products, view orders, etc.
- **Expired entitlement** (trial ended, or a paid subscription lapsed and
  wasn't renewed): the public storefront (`/api/storefront/{handle}`,
  `/api/shop/{handle}`, and placing an order) returns `503` instead of the
  normal page. The seller's own app keeps working so they can still manage
  their catalog and upgrade — only the buyer-facing storefront goes dark.
- **Visitor analytics** (`GET /api/visitors`): `402` on Free/Standard;
  Business sees the most recent 50 visitors, Enterprise sees the full
  history. See `VISITOR_HISTORY_LIMIT` in `backend/server.py`.

Expiry is computed live on every request (`backend/entitlement.py`), by
comparing `subscription.period_end` to now — there's no cron job, and
nothing can go stale.

## Backend setup

### 1. Apple (StoreKit2 + App Store Server Notifications V2)

1. In App Store Connect, create one auto-renewable subscription product per
   paid plan. **The product ID must contain the plan's key as an
   underscore-separated segment** — `standard`, `business`, or
   `enterprise` — e.g. `com.quicksell.app.standard_annual`. That's how
   `plans.plan_from_store_product_id()` maps a purchase back to a plan; no
   separate config table to keep in sync.
2. Download Apple's own G3 root certificate — **do not** trust a copy from
   anywhere else, including this repo:
   ```bash
   curl -o AppleRootCA-G3.cer https://www.apple.com/certificateauthority/AppleRootCA-G3.cer
   openssl x509 -inform der -in AppleRootCA-G3.cer -out AppleRootCA-G3.pem
   ```
   Put `AppleRootCA-G3.pem` somewhere the backend container can read it, and
   set `APPLE_ROOT_CA_PATH` to that path.
3. Set `APPLE_BUNDLE_ID` to your app's bundle ID.
4. In App Store Connect → your app → App Information → App Store Server
   Notifications, set the Production and Sandbox URLs to
   `https://<your-backend>/api/billing/apple/notifications`, version 2.

### 2. Google Play (Play Billing + Real-Time Developer Notifications)

1. In Play Console, create the matching subscription products with the same
   product-ID-contains-the-plan-key convention, e.g.
   `com.quicksell.app.standard_annual`.
2. Play Console → Setup → API access → create a service account, grant it
   **Finance** (view financial data) access to the app, download its JSON
   key. Set `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` to the *contents* of that file
   (not a path), and `GOOGLE_PLAY_PACKAGE_NAME` to your app's package name.
3. Play Console → Monetization setup → create a Pub/Sub topic, and grant
   `google-play-developer-notifications@system.gserviceaccount.com`
   Pub/Sub Publisher on it. Create a push subscription on that topic pointing
   at `https://<your-backend>/api/billing/google/notifications`.

### 3. Verify it's wired up

`GET /api/billing/plans` and `GET /api/billing/me` (authenticated) work with
no configuration at all — they're what the app's Plans & Billing screen
reads. The verify/webhook endpoints (`/api/billing/apple/verify`,
`/api/billing/google/verify`, and the two `/notifications` webhooks) need the
setup above before they'll do anything but reject with a clear `400`.

## Testing without Apple/Google (development only)

`POST /api/billing/dev/subscribe` `{"plan": "standard"}` grants a plan
instantly with no purchase at all, and `GET /api/billing/me` reports
`dev_mode: true` whenever `APP_ENV` isn't `production`. The Plans & Billing
screen uses that flag automatically: its "Upgrade" button calls this endpoint
directly instead of showing the native-purchase placeholder, so the whole
catalogue — trial banner, product caps, storefront shutoff, visitor-analytics
gating — can be exercised end-to-end before any store product exists.

This is hard-blocked server-side (`403`) the moment `APP_ENV=production`,
regardless of what the app sends — there is no client-side flag that can
reopen it. Don't rely on this being disabled only because the app's UI hides
the shortcut; the backend check is what actually matters.

## What's NOT done yet

This backend can verify a purchase once the app hands it one, and can react
to Apple/Google's own renewal/cancellation webhooks. **The app itself does
not yet call StoreKit2 or Play Billing** — `app/plans-billing.tsx`'s "Upgrade"
button currently shows a placeholder alert instead of starting a real
purchase. That needs:

1. A native purchase library (`react-native-iap` is the most mature) added to
   `frontend/package.json`.
2. Switching the frontend from Expo's managed workflow to a custom dev
   client / prebuild (`expo prebuild`), since in-app-purchase libraries need
   native code that the managed workflow doesn't support.
3. Wiring the purchase result to `POST /api/billing/apple/verify` /
   `POST /api/billing/google/verify`.
4. Testing against real sandbox testers in App Store Connect and a Play
   Console internal test track — this genuinely cannot be exercised outside
   those two consoles, there is no local substitute for "did the purchase
   flow actually complete."

Also worth knowing before you ship: the Apple JWS chain verification in
`backend/apple_iap.py` is a from-scratch implementation (chain walk + ES256
signature check), verified here against a self-generated test certificate
rather than Apple's real one (this environment has no network path to
Apple's cert server to confirm against). Cross-check it against Apple's
official
[app-store-server-library](https://github.com/apple/app-store-server-library)
before relying on it for real transactions.
