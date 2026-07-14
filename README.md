# Raksha — Safety Companion (PWA)

A installable web app with:

- **SOS beacon** — hold 3 seconds to alert contacts, with 5 selectable message templates
- **Quick SOS** — tap-tap (double confirm) alternative to the hold gesture
- **Contact groups** — Family / Friends / Office / Neighbours / College Friends / Other; alert one group or all
- **Emergency contacts** manager with optional email per contact
- **5 siren types** — Police, Ambulance, Loud Alarm, Whistle, Emergency Horn (all synthesized, no audio files)
- **Fake incoming call** with 7 preset callers (Mom, Dad, Brother, Sister, Friend, Police, Office) + add your own
- **Fake WhatsApp chat**, **fake incoming SMS**, and **fake meeting notification** as alternate ways to exit a situation
- **Nearby help** — one-tap Maps search for Police/Hospital/Pharmacy/Petrol Pump/Taxi Stand near you
- **Safety timer** (10/30/60/120 min) — auto-sends SOS if you don't check in as safe
- **Medical info** and **Profile** (name, photo, age, blood group, address, emergency contact) stored on-device
- **Safe places** — save a location by label, one tap to navigate there
- **Emergency history** — private log of past alerts with date/time/location/contacts/type
- **Battery / network / GPS status** chips on Home
- **Emergency PIN** — locks Contacts, Settings, Profile, and Medical Info; the latter two are also encrypted at rest once a PIN is set (see below)
- **4 themes** (Dark/Light/Pink/Blue) and **5 languages** (English/Kannada/Hindi/Telugu/Tamil) for the core UI
- **Voice trigger** (say "help me", "SOS", "save me", "emergency") and **shake-to-trigger**, both hands-free
- **Flashlight control** (slow/fast blink, Morse SOS) and **audio/video recording**, saved as a downloadable file
- **Live tracking link** — instead of a one-time coordinate, share a link that updates in real time as you move, for contacts to watch without installing anything (needs free Firebase setup, see below)
- **Auto-send email** — optional, sends the alert email automatically with no tap (needs free EmailJS setup, see below)
- **Delivery status** — Emergency History has a "Check" button showing whether a contact has opened your tracking link
- **Duress PIN** — a second PIN that unlocks the app looking totally normal, but silently sends an alert in the background. Give this one out if someone forces you to unlock your phone.
- **Route watch** — pick a saved place as your destination; if you drift far off the direct path there without confirming you're fine, SOS fires automatically — no timer needed, no button press
- **Backup & restore** — since all data lives only on this device, export it to a file and restore it later (new phone, reset, browser data cleared)
- **First-run setup guide** and **update notifications** so you're prompted to add a contact on first open, and know when a newer version has loaded
- **Nearby responder alerts (Beta)** — optionally broadcast your SOS to other opted-in nearby users, and/or opt in to being notified of theirs; off by default, see caveats below before enabling

No build tools, servers, or accounts required — it's plain HTML/CSS/JS.

## What's new in this update

- **Contact verification** — a "Test" button next to each saved contact opens a pre-filled test SMS/email so you can confirm their number/email actually reaches them, instead of finding out during a real emergency.
- **Offline-first SOS** — if the phone has no internet when SOS fires, the app automatically opens the SMS option first (texts only need cell signal, not data) instead of leaving you stuck on an email option that can't send.
- **Full safety-tip translations** — all 5 categories are now translated across all 5 languages (previously only nav labels were).
- **Failed alert retry queue** — if an auto-sent email fails (no signal, EmailJS hiccup), it's queued and silently retried when back online or every 5 minutes, instead of just failing once.
- **Check-in labels** — the safety timer now accepts an optional note (e.g. "Walking home") that's included in the auto-SOS message if you don't check in.
- **Expanded helpline directory** — Quick Dial now includes Fire (101), Child Helpline (1098), Cyber Crime Helpline (1930), and the national Women's Helpline (181) alongside Police/Ambulance/112.
- **Adjustable shake sensitivity** and a **custom voice trigger word**, both in the Home tab's hands-free panels.
- **Export history as PDF** — a button on the Emergency History screen opens a print-formatted view you can save as PDF or hand to authorities.
- **Home-screen shortcuts** — long-press the installed app icon for a "Quick SOS" or "Fake Call" shortcut (Android; needs the PWA to be installed, see Option A below).
- **Accessibility pass** — tab bar and toast now expose proper ARIA roles/labels for screen readers.

- **Encryption at rest for Profile & Medical Info** — once you set an Emergency PIN, these two are now encrypted (AES-256-GCM) instead of stored as plain JSON. A random key actually encrypts the data; that key is then wrapped separately under your real PIN and your duress PIN (if you set one), so either PIN unlocks identical data — necessary so a duress unlock still looks completely normal. See "How the encryption actually works" below for what this does and doesn't protect against.
- **Nearby responder alerts (Beta)** — a new Settings section lets you optionally broadcast your SOS to other nearby users of this same app who've opted in to "listen," and separately lets you opt in to being notified about others' alerts. This is experimental and worth reading the caveats below before turning on.

### Still worth adding later
- Push notifications for responder alerts (currently foreground-poll only — see caveats below) would need a real backend/push service, which is a bigger project on its own.

## How the Profile/Medical Info encryption actually works

Once you set an Emergency PIN, Profile and Medical Info are encrypted with AES-256-GCM instead of sitting as plain JSON in `localStorage`. The design, briefly:

- A random data key is generated once and actually encrypts your Profile/Medical content.
- That data key is never stored raw. It's *wrapped* (encrypted) separately under a key derived from your real PIN (via PBKDF2, 250,000 iterations), and separately again under your duress PIN if you set one — so either PIN unwraps the exact same data key and decrypts identical data. This is what lets the duress PIN keep looking like a completely normal unlock.
- Setting your first PIN encrypts any existing plaintext data automatically. Changing your PIN re-wraps the same data key under the new one (it asks for your current PIN first). Removing your PIN decrypts everything back to plain storage before removing it, so data is never orphaned.
- Profile is now PIN-gated too (previously it wasn't) — this had to change, since there's no key to decrypt it with otherwise.

**Be clear-eyed about what this protects against and what it doesn't.** A 4-digit PIN has only 10,000 possible values. The PBKDF2 iteration count slows down each individual guess, but it cannot turn a 4-digit PIN into strong protection against someone who has actually extracted the encrypted blob (e.g. from a stolen device's browser storage, or a synced backup file) and is willing to brute-force offline — 10,000 guesses is not a lot, even slowed down. What this *does* raise the bar against: someone glancing at your browser's local storage in devtools, a browser extension scanning storage for readable JSON, a backup file opened casually in a text editor. That's a real improvement over plain JSON, but it's not a vault. If your browser doesn't support the Web Crypto API (very old browsers, or non-HTTPS), the app tells you and falls back to plain storage rather than pretending to protect anything.

## How nearby responder alerts work (Beta — read this before turning it on)

This feature has two independent, opt-in toggles in Settings, both off by default:

- **Broadcast my SOS to nearby responders** — when your SOS fires, in addition to alerting your own contacts, it writes a small alert (your location rounded to roughly a 1km grid, plus your live-tracking link if that's active) that other users can check for.
- **Notify me about nearby SOS alerts** — opts *you* in to checking for those alerts, within a radius you pick (1/3/5/10 km), while your tab is open in the foreground.

**Read this part carefully — it's the core trade-off, not a minor footnote.** There is no registry of "who counts as a responder," no identity verification, and no background check of any kind. Anyone who has this same app installed and flips the "notify me" switch will see the alert. That means: no guarantee anyone capable or trustworthy sees it, no guarantee anyone responds, and — because there's no vetting — someone could turn this on purely to learn the rough location of anyone nearby who broadcasts. To limit that risk, only a coarse ~1km area is ever shared this way, never your name or exact position; the exact location stays behind the same live-tracking link mechanism already used for your saved contacts, so a "responder" only gets it if you were also sharing live tracking for that alert. This is realistically best suited to a small trusted deployment (e.g. everyone in a family, hostel, or community group installing the same self-hosted copy of this app) rather than a general public safety net — think of it as "also ping whoever nearby is listening," not "dispatch a verified responder."

There's also no push infrastructure, so "notify me" only works by polling once a minute while the app's tab is open and visible — it cannot wake your phone or alert you with the screen off or the tab closed. Both toggles also need the same free Firebase project set up as live tracking (see below); without that, they stay visibly disabled in Settings.

## Honest limitations to know about

A few features depend on what the phone/browser allows a website to do, so they're best-effort:

- **Flashlight/torch control** only works on browsers that expose `torch` capability on the camera (some Android/Chrome versions do; many don't). If unsupported, the app tells you rather than failing silently.
- **Voice trigger** and **recording** only run while the app tab is open and in the foreground — a browser can't listen or record in the background or with the screen off, for privacy/security reasons built into the platform.
- **Battery status** API is unsupported on some browsers; the chip will show "N/A" there.
- **SMS/email sending** always opens the Messages/Mail app pre-filled rather than silently auto-sending, by design — see below.
- **Duress PIN** can only silently notify contacts via auto-email (needs EmailJS set up, see below) and/or live tracking (needs Firebase). Without either configured, entering it still unlocks the app normally and logs the event to your History, but no one else gets notified — SMS can't be sent silently, since it always has to open a visible app.
- **Route watch** uses your device's location updates (checked every ~10s) and a straight-line approximation between start and destination — it won't account for roads/buildings, so a slightly winding street is normal and fine; it's meant to catch large, sustained deviations, not minor ones.
- Only the core navigation strings are translated across the 5 languages so far (tab names, headings, buttons). Longer content like the safety tips remains in English — a good next expansion.

If you want true background operation (e.g. real background voice detection, silent SMS auto-send, or a lock-screen widget), that needs a native Android app rather than a browser-based one — the Capacitor path below can get you there with added native plugins.

---

## Setting up live tracking (optional, free)

Without this, SOS still works — it just sends a one-time coordinate instead of a live-updating link. To enable live tracking:

1. Go to **console.firebase.google.com** → sign in with any Google account → **Add project** → give it any name → skip Google Analytics if asked → Create.
2. In the project, click **Build → Firestore Database → Create database** → choose **Start in test mode** (fine for personal use; the README's data is not sensitive account data, just location pings) → pick any region → Enable.
3. Click the **gear icon → Project settings** → scroll to "Your apps" → click the **</> (web)** icon → register an app (any nickname, no need for hosting) → it shows a `firebaseConfig` object with `apiKey`, `authDomain`, etc.
4. Open `firebase-config.js` in this project and paste those values in — copy each field exactly.
5. Re-deploy/re-upload the project (or just refresh if using Live Server). The SOS confirm sheet will now show a **"Share live tracking link"** button, and Emergency History will let you check whether contacts opened it.

The free tier (50K reads/20K writes per day) is far more than personal use needs.

This same Firebase project also backs the **Nearby responder alerts** feature above, using a second collection (`responder_alerts`) that anyone with a valid alert's rough location can query. "Test mode" means the whole database is open to anyone with your `firebaseConfig` (which ships in this project's public files) — fine for a small trusted deployment, but worth knowing if you're handing this app out to a large or untrusted group. Firestore security rules can lock this down further; that's a deliberate next step left to whoever deploys this at larger scale, not something this project sets up for you.

## Setting up auto-send email (optional, free)

Without this, the SOS sheet's "Open Email" button opens your Mail app pre-filled — you tap send yourself. To make it send automatically instead:

1. Go to **emailjs.com** → sign up free → **Add New Service** → connect Gmail/Outlook/etc. → note the **Service ID**.
2. **Email Templates → Create New Template.** Use variables `{{to_email}}`, `{{subject}}`, `{{message}}`, `{{tracking_link}}` in the template body/subject. Note the **Template ID**.
3. **Account → General** → copy your **Public Key**.
4. Open `emailjs-config.js` in this project and paste in `publicKey`, `serviceId`, `templateId`.
5. Re-deploy. Go to the app's **Settings** screen → turn on **"Auto-send email."** SOS will now email contacts immediately, no tap.

Free tier is 200 emails/month — plenty for personal use, and a clear warning appears if you hit the limit (emails just won't send; nothing else breaks).

---

## Option A — Install it on Android as a PWA (fastest, no coding)

1. Put this whole folder on a webserver. Easiest free options:
   - **GitHub Pages**: create a repo, upload these files, enable Pages in Settings → Pages.
   - **Netlify Drop**: go to app.netlify.com/drop and drag this folder in — you get a live URL instantly.
   - **Vercel**, **Cloudflare Pages**, or any static host also work.
   - HTTPS is required for geolocation and the SOS features to work — all the hosts above give you HTTPS automatically.
2. Open the live URL on the Android phone in Chrome.
3. Tap the **⋮ menu → "Add to Home screen" / "Install app"**.
4. It now behaves like a normal app: its own icon, full-screen, works offline.

This is the quickest path and is enough for personal use or testing.

## Option B — Turn it into a real installable `.apk` file

Use **[Capacitor](https://capacitorjs.com/)** (by the Ionic team) to wrap this exact code into a native Android app:

```bash
npm install -g @capacitor/cli
mkdir raksha-native && cd raksha-native
npm init -y
npm install @capacitor/core @capacitor/android
npx cap init "Raksha" "com.yourname.raksha"
# copy index.html, style.css, app.js, manifest.json, icons/ into a "www" folder here
npx cap add android
npx cap open android
```

This opens the project in **Android Studio**, where you press ▶ Run, or **Build → Generate Signed Bundle/APK** to get a distributable `.apk`/`.aab` for the Play Store.

Because this app only uses standard web APIs (Geolocation, Web Audio, vibration, SMS/tel links, Web Share), it will work inside Capacitor's WebView with no code changes. If you want native-feeling background SOS (works even if the app is closed) or actual auto-sent SMS (instead of opening the Messages app for confirmation), that needs native Android plugins — happy to help wire those up in Capacitor if you want to go that route.

## Customizing

- **Emergency numbers**: edit the `DIAL_NUMBERS` array near the top of `app.js`.
- **App name/icon/colors**: edit `manifest.json` and the icons in `icons/`.
- **Contacts**: added by the user inside the app itself (Contacts tab); stored locally on their phone.

## Notes on the SMS / email behavior

For safety and platform reasons, browsers can't silently send an SMS or email in the background. When you hold the beacon, a sheet pops up with "Open Messages" and "Open Email" buttons — tapping one opens the phone's Messages or Mail app pre-filled with the emergency text and location link to everyone in the selected group, and you just tap send. This keeps a human confirming the message and is the standard, App-Store/Play-Store-safe way to do this in a web app.

## Contact groups

Add each contact with a group (Family/Friends/Work/Other) and an optional email. On the Home tab, the "Alerting" dropdown lets you choose whether SOS should message everyone, or just one group — handy if, say, you only want your family alerted on a night out but everyone alerted if things go seriously wrong.
