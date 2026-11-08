# GradeBook Mobile — Build & Install Guide

The teacher's phone app for daily class participation: open a class, tap how each
student did today (4 Excellent, 3 Good, 2 Fair, 1 Weak, 0 None, or ABS for absent), add a
one-tap remark. Marks go straight into the class's gradebook.

Built the same way as FamilyHub's phone app: locally with Android Studio's toolchain, no
Expo account, no cloud service, no Play Store.

Teachers and administrators sign in with the same login ID and password as the website
(the server address is prefilled with the school's GradeBook and can be changed under
"Use a different server"). Parents and students use the website.

---

## Before a class can be used

Participation is recorded as an ordinary assignment in the class's gradebook, one per day,
inside a category called **Participation**. So the class needs:

1. a gradebook, and
2. a category named **Participation** in it, with the weight the school wants it to carry.

If either is missing the class shows "Needs setting up" in the app and says which. The app
never creates a category by itself, because a new category would change how the grade is
worked out.

---

## Prerequisites (one-time)

Same as FamilyHub: Node.js 20+, Android Studio with the Android SDK, `ANDROID_HOME` set.

## Build the APK

```powershell
cd mobile
npm install

# First time only (and whenever app.json changes): generate the native project
npx expo prebuild --platform android

cd android
$env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
.\gradlew.bat assembleDebug
```

The APK is at:

```
C:\android-build\gradebook\app\outputs\apk\debug\app-debug.apk
```

Build output is redirected outside the OneDrive-synced project folder by
`android.buildBase` in `android/local.properties` (the same fix FamilyHub needs: Gradle
fails on cloud-placeholder `.so` files). `local.properties` is machine-specific and is
not committed, so on a new machine create it with:

```
android.buildBase=C:/android-build/gradebook
sdk.dir=C\:\\Users\\<you>\\AppData\\Local\\Android\\Sdk
```

`android/build.gradle` and `android/app/build.gradle` carry two hand edits made after
`expo prebuild`: the `subprojects { buildDir = … }` redirect, and `debuggableVariants = []`
(so the debug APK embeds its JavaScript and runs with no dev server on the phone). If you
ever delete `android/` and re-run prebuild, re-apply both (copy them from FamilyHub's
`mobile/android`).

## Install on a phone

Copy `app-debug.apk` to the phone (the SFTP distribution server, USB, email) and open it.
Android asks once to allow installing from that source. To update, install the new APK
over the old one; the sign-in is kept.

Bump `version` and `android.versionCode` in `app.json` for each release, then re-run
`npx expo prebuild --platform android --no-install` — which regenerates `android/` — or
edit `versionCode` / `versionName` in `android/app/build.gradle` to match. (FamilyHub keeps
the two in step by hand.)

---

## Troubleshooting

| Problem | Fix |
|---|---|
| `JAVA_HOME is not set` | Use Android Studio's bundled Java: `C:\Program Files\Android\Android Studio\jbr` |
| `SDK location not found` | Create `android/local.properties` with `sdk.dir` (above) |
| Gradle fails on a `.so` file | `android.buildBase` is missing from `local.properties` |
| App says "No connection" | The phone cannot reach the server address; check signal and the address |
| "Needs setting up" on a class | Add a gradebook, or a category named Participation, on the website |
| Signed out unexpectedly | The session was revoked (a password change signs out every device); sign in again |
