# Deploying NowSell to the Google Play Store

This covers building the Android app and submitting it. The backend keeps
running wherever you already deployed it (Cloud Run — see
`GOOGLE_CLOUD_DEPLOY.md`); this doc is purely about the native app.

**What I configured for you** (already committed, on `deploy-googlecloud`):
- `frontend/app.json` — app name "NowSell", package `online.nowsell.app`
  (also set as the iOS bundle ID for later), `versionCode: 1`. These were
  still the Expo scaffold defaults before; Play Store rejects submissions
  without a real package name, and it **cannot be changed after you
  publish**, so this was worth locking in correctly now.
- `frontend/eas.json` — build profiles for Expo's cloud build service (EAS).
- Fixed an actual branding inconsistency already in the code: the onboarding
  screen said "Welcome to QuickStore" while your domain/landing page say
  "NowSell" — now consistent.

**What I can't do from here:** actually produce the `.aab` file. That needs
either Expo's cloud build (EAS — free tier exists, just needs your own Expo
account) or a local machine with Android Studio. There's no Android SDK in
this sandbox and I have no Expo account credentials to use on your behalf.
Everything below is the exact path to get that file yourself, end to end.

---

## 1. One-time setup

### Expo / EAS account (free)

```bash
cd frontend
npx eas login          # creates an expo.dev account if you don't have one
npx eas build:configure --platform android
```

The second command links this project to your Expo account and adds an
`extra.eas.projectId` to `app.json` — commit that change once it's added.

### Google Play Developer account

1. Go to [play.google.com/console](https://play.google.com/console) and sign
   up. **Use a dedicated Google account for the business**, not a personal
   one — you can't transfer an app between accounts later without Google
   support involvement.
2. Pay the one-time **$25 USD registration fee**.
3. Complete the developer profile (organization or individual) and identity
   verification. This can take anywhere from minutes to a few days —
   Google sometimes asks for a government ID or business documents. Start
   this early; it's the step most likely to cause a delay.

---

## 2. Build the Android App Bundle

```bash
cd frontend
npx eas build --platform android --profile production
```

- First run, EAS asks whether to generate a signing keystore or upload your
  own — **let EAS generate and manage it** unless you have a specific
  reason not to. Google also offers "Play App Signing" (recommended,
  Google re-signs your upload with its own key and keeps the original safe)
  — accept it when prompted during your first Play Console upload.
- This builds on Expo's servers (free tier: a build queue, usually
  10–20 minutes). When it finishes, the command prints a URL to download
  the resulting `.aab` — that's the file Play Console wants.
- `versionCode` in `app.json` must go up by 1 on every subsequent Play
  Store upload (`eas.json`'s `"autoIncrement": true` on the production
  profile already handles this for you automatically).

---

## 3. Before you submit: things that will otherwise get you rejected or stuck in review

### App access for reviewers

Play reviewers must be able to actually sign into the app to review it.
Your sign-in flow requires a phone number + OTP — reviewers can't receive a
real SMS. Two options:

- **Simplest**: before submitting, go to `/admin` → Settings and make sure
  the OTP provider is set to **dev mode** (fixed code `123456` for any
  phone number) for your submission, then in the Play Console "App access"
  section provide a test phone number and note *"OTP code is always
  123456"*. Switch back to Twilio/live SMS after the app is approved and
  live, if you want.
- Alternative: keep Twilio live, but give reviewers a specific real phone
  number they can text-verify. More fragile — reviewers sometimes review
  outside normal hours. Dev mode is the reliable option.

### Privacy policy (required)

Play Console requires a **public, hosted privacy policy URL** before you can
publish — not optional for an app that collects phone numbers and personal
info, which this one does (seller phone/address, buyer name/mobile/address
in orders). Host a real page at e.g. `https://nowsell.online/privacy` and
link it in the store listing. I can draft the text for you if you want —
just ask; a privacy policy carries legal weight so I'd rather write it
deliberately with you than hand you boilerplate unasked.

### Data Safety form

Play Console has a questionnaire about what data the app collects and why.
Based on what this app actually does:
- **Personal info collected**: name, phone number, physical address (seller
  profile + buyer orders).
- **Shared with third parties**: Twilio (SMS delivery, if live mode is on),
  your cloud storage provider (uploaded images).
- **Purpose**: account management, order fulfillment, app functionality.
- Not collected: financial/payment info (no in-app purchase is wired up
  yet — see `SUBSCRIPTIONS.md`), precise location (Maps links are just
  seller-entered URLs, not device location access).

Answer this honestly based on your actual setup at submission time — it's a
compliance document, not something to copy from a template.

### Content rating questionnaire

Answer Google's IARC questionnaire (in-console, a few minutes) — a
shopping/catalog app with no user-generated public content typically rates
as "Everyone" or close to it.

### Target audience

You'll be asked the app's target age group. Since this app is a business
tool for sellers (not aimed at children), pick the older age bands/general
audience option, not anything implying child-directed content — that
triggers a whole separate, much stricter policy regime (Families Policy)
you don't want here.

---

## 4. New developer accounts: closed testing requirement

Since late 2023, Google requires **new personal Play Console accounts** to
run a **closed test with at least 20 opted-in testers, for 14 continuous
days**, before they can publish to Production for most app categories. If
your account is new, budget for this — it's not optional and can't be
skipped by paying more or asking support, in most cases.

Practically:
1. Create an **Internal testing** release first (near-instant, no review
   wait) — upload the `.aab`, add yourself and a few people as testers via
   email, verify the app actually installs and works end to end on a real
   device.
2. Once that's solid, create a **Closed testing** track, get 20+ testers
   opted in (a Google Group or an email list works for managing testers),
   and leave it running for 14 days.
3. After that period, Play Console unlocks the option to promote to
   **Production**.

If your account is an existing/established one, this requirement may not
apply — Play Console tells you directly whether you're gated by it.

---

## 5. Submit

Once you have a `.aab` and have created the app's store listing (name,
description, icon, screenshots, feature graphic, privacy policy link, data
safety answers, content rating):

**Option A — manual upload** (simplest first time): Play Console → your
app → Release → the track you're using (Internal/Closed/Production) →
Create new release → upload the `.aab` from step 2 → fill release notes →
Save → Review → Roll out.

**Option B — scripted, once you're comfortable**:

```bash
npx eas submit --platform android --profile production
```

This needs a Google Cloud **service account** with access to the Play
Developer API: Play Console → Setup → API access → create/link a service
account in your GCP project, grant it the "Release Manager" permission for
this app, download its JSON key, and point `eas submit` at it (`eas submit`
prompts for the key path the first time, or set
`GOOGLE_SERVICE_ACCOUNT_KEY_PATH`).

---

## 6. Store listing assets checklist

Required before Play Console will let you publish:

| Asset | Spec |
|---|---|
| App icon | 512×512 PNG, already have `assets/images/icon.png` as a base — check it's square and high-res |
| Feature graphic | 1024×500 PNG/JPG — not generated yet, you'll need to create one |
| Phone screenshots | At least 2, PNG/JPG, 16:9 or 9:16 — take these from a real build (simulator or device) once you have one running |
| Short description | ≤80 characters |
| Full description | ≤4000 characters |
| Privacy policy URL | See section 3 above |
| Category | Shopping or Business fits this app |
| Contact email | A real, monitored address |

---

## Summary of what's left for you to actually do

1. `cd frontend && npx eas login && npx eas build:configure --platform android` (one-time).
2. Set OTP to dev mode for review, or arrange a real test number.
3. Write/host a privacy policy.
4. `npx eas build --platform android --profile production` → wait for the `.aab`.
5. Create the Play Console app, fill the store listing, screenshots, data safety, content rating.
6. Internal testing release first → closed testing (if your account requires it) → production.
