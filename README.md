# Prime Gym

An admin-only mobile app for running a small gym: subscribers, attendance, payments, programs, equipment, contacts and locker keys in one place. Gym members don't use it. It is built with Expo and React Native, reads from a local SQLite database so it keeps working offline, and syncs with Cloud Firestore so several admin phones can share the same data.

Amounts are in Philippine pesos and dates follow Philippine time.

## Screenshots

| Dashboard | Subscribers | Attendance |
| :---: | :---: | :---: |
| <img src="docs/screenshots/dashboard.png" alt="Dashboard" width="240"> | <img src="docs/screenshots/subscribers.png" alt="Subscribers list" width="240"> | <img src="docs/screenshots/attendance.png" alt="Attendance check-ins" width="240"> |

| Finance | Reports |
| :---: | :---: |
| <img src="docs/screenshots/finance.png" alt="Finance summary" width="240"> | <img src="docs/screenshots/reports.png" alt="Subscriber reports" width="240"> |

Taken from the web build with made-up sample data, placed in an iPhone frame.

## Features

- **Subscribers**: add, edit, search and remove members, with plan, payment and expiry date. Each one shows as Active, Expired or Inactive.
- **Attendance**: check members in with a locker key, check them out, and see each member's visit history. Add at least one locker key first.
- **Finance**: total and monthly earnings, a breakdown by plan, and a payment list filtered by period, plan or search text.
- **Reports**: subscriber counts by status and plan, and how many expire in the next 7 days.
- **Exercises and programs**: keep an exercise library, group exercises into programs, and assign programs to active subscribers.
- **Equipment, contacts and locker keys**: simple records with their own status or category.
- **Recent activity**: an audit log of changes, shown on the Dashboard.
- **Inbox and alerts**: notices for subscriptions ending soon or just expired, plus a daily summary of check-ins and earnings.
- **Accounts**: email and password sign-up and sign-in, password reset, password change and profile name editing.
- **Settings**: gym profile, membership plans, CSV export of subscribers and payments, and dark mode.

## Tech stack

| Area | Used |
| --- | --- |
| App | Expo, React Native, TypeScript |
| Navigation | React Navigation (bottom tabs) |
| UI | React Native Paper, NativeWind (Tailwind CSS), Poppins |
| Local data | `expo-sqlite`, AsyncStorage |
| Cloud | Firebase Authentication, Cloud Firestore |
| Alerts | `expo-notifications` |
| Builds | EAS Build |

Exact versions are in [package.json](package.json).

## How it works

```
Screens  ->  ViewModels (hooks)  ->  Repository<T>  ->  SQLite  <->  Firestore
```

The app follows an MVVM layout. Screens call ViewModel hooks, and those depend only on a `Repository` interface, so they don't know whether a table is synced.

Syncing is handled by [SyncedRepository](repositories/SyncedRepository.ts):

- Every change is saved to SQLite first, then sent to Firestore in the background.
- When two copies of a record differ, the newest `date_updated` wins and replaces the whole record.
- Removals leave a tombstone in Firestore, so other phones delete the record too.
- Most syncs download only what changed since the last one. A full comparison runs on first sync and then weekly.
- Sync runs on launch, when the app returns to the foreground, and every 5 minutes while it is open.

The inbox, membership plans, gym profile and app settings stay on each phone.

## Project structure

```
App.tsx          Entry component: fonts, theme, sign-in gate
routes/          Tab navigator and screens
components/      Cards, forms, headers, inputs, pills, templates
viewmodels/      Hooks that hold screen logic
repositories/    SQLite, Firestore and sync layers
models/          Data types
db/              SQLite schema and migrations
firebase/        Firebase setup
utils/           Dates, currency, finance, notifications, theme
scripts/         Sample data seeding
```

## Getting started

### Requirements

- Node.js 22.13 or later (see Expo's `engines` field for the supported ranges)
- A Firebase project
- A phone or emulator that can run this Expo SDK

### 1. Install

```bash
git clone https://github.com/MLNR20/Prime-Gym-Mobile.git
cd Prime-Gym-Mobile
npm install
```

### 2. Set up Firebase

1. Create a project in the [Firebase console](https://console.firebase.google.com/).
2. Enable **Authentication > Email/Password**.
3. Create a **Cloud Firestore** database.
4. Add a web app and copy its configuration.
5. Copy `.env.example` to `.env` and fill in the `EXPO_PUBLIC_FIREBASE_*` values.

### 3. Secure Firestore

Security rules are not part of this repository, so set them in the Firebase console.

The app is for the admins of a single gym: every signed-in device reads and writes the same collections. The app still has a sign-up screen that anyone can use, so a rule that only checks `request.auth != null` would let any new account see your data. Limit access to your admin accounts instead, for example:

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /{document=**} {
      allow read, write: if request.auth != null
        && request.auth.uid in ['ADMIN_USER_UID'];
    }
  }
}
```

Replace `ADMIN_USER_UID` with the IDs shown under **Authentication > Users**.

### 4. Run

```bash
npm start
```

Then open the app from the Expo CLI on your device or emulator. `npm run android`, `npm run ios` and `npm run web` target one platform.

### Sample data (optional)

```bash
npm run seed:subscribers
```

This writes 10 sample subscribers straight to Firestore. The script does not sign in, so rules like the ones above will reject it. Use it only against a throwaway development project.

### Tests

```bash
npm test
```

The [sync tests](tests/syncedRepository.test.mjs) run the real sync and Firestore wrapper code against an in-memory Firestore, covering conflicts, offline edits and removals, incremental and weekly full syncs, and overlapping uploads. They need Node.js 22.15 or later and no Firebase project.

### Android build

```bash
npx eas-cli build --profile preview --platform android
```

The `preview` profile produces an installable APK. You need your own Expo account.

## Current limitations

- Each subscriber stores only their latest payment, so earnings totals are not a full payment history.
- Alerts are created while the app is running. There are no server-sent push notifications.
- Cloud Backup, Payment Methods, Language, and Terms & Privacy in Settings are placeholders.
- Parts of the Profile and Dashboard cards show fixed sample details.
- The app is admin-only, but its sign-up screen is still open. Firestore rules are what keep data private.
- Automated tests cover syncing only, not the screens or the SQLite layer.
