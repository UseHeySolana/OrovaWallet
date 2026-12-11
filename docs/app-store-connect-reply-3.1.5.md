# App Store Connect Reply — Orova

Paste this into Resolution Center after a new iOS binary is uploaded. The photo-library purpose string is compiled into the app, so an over-the-air update is not enough.

Submission: 7ed64b4a-de96-41a2-ac44-ceeb216d0f3f

---

Dear App Review Team,

Thank you for the additional feedback. We have addressed each guideline in a new build.

## Guideline 4.8 — Login Services

Sign in with Apple is an equivalent login option on the same Login and Create Account screens as Google, email, and phone.

It meets the Guideline 4.8 requirements because:
- It limits data collection to the user’s name and email address.
- Hide My Email lets the user keep their email private from all parties.
- It does not collect interactions with the app for advertising purposes without consent.

How to verify: On Login or Create Account, tap the **Apple logo** button (Sign in with Apple). It sits beside the Google logo, is the same size, and comes first.

## Guideline 5.1.1(ii) — Photo Library Purpose String

The photo library purpose string now states how the photo is used and gives a specific example:

“Orova uses a photo you choose from your library as your profile picture, shown next to your username on the account screen. For example, select a photo of yourself and it replaces the default avatar. The same permission lets you attach a screenshot when you contact support, or an ID photo if you choose to verify an account.”

## Guideline 2.1(a) — AI Wallet Start button

On iPad, tapping Start could be swallowed by a full-screen decorative layer, and the session could also exit silently when the microphone permission result was not applied. Start now begins the AI Wallet session. If microphone access is denied, the session opens in chat and the user can type a message.

Tested path: sign in, open AI Wallet, tap Start. The session starts. With microphone access off, chat input appears.

Thank you for your review.
