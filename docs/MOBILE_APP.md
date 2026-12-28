# Mobile app: what is ready and what is left

The parent portal is the app. It is responsive, installable from the browser today, and every parent
feature runs on the JSON API in `docs/API.md`.

## Ready
- **Token sign-in.** Every request carries `Authorization: Bearer <Firebase ID token>`. No cookies.
- **Movable API address.** Build with `VITE_API_BASE_URL=https://<site>`; all calls go through `apiUrl()` in `src/lib/api.ts`. Empty on the website.
- **Origin allow-list.** Set `APP_ORIGINS` on the server to the app's exact origins, for example
  `capacitor://localhost,https://localhost` (iOS, Android). Only client APIs answer; staff APIs never do. `*` is ignored.
- **Phone layout.** Bottom tabs, safe areas for the notch and home bar, 44px targets, 16px inputs (iOS does not zoom).
- **Live data.** Screens reload when the app returns to the front, reconnects, and every 30 seconds while open (`useLiveRefresh`).

## Rules for the app
1. Parent features only. Staff screens stay on the staff site.
2. One backend. The app calls the same API; it never writes to the database directly.
3. Show `stage`, `documents`, `notices` and `swimmers[].enrolmentStatus` from `GET /api/parent/overview`. Never work the stage out again in the app.
4. Labels and checks come from `src/shared/onboarding.ts` and `src/shared/formTemplates.ts`.
5. Health data is not cached on the device or put in notifications or analytics.

## Left to do in the app project
- **Google sign-in must be native.** `signInWithPopup` does not work inside an app web view. Use a native Firebase
  sign-in plugin and pass its credential to Firebase. iOS also requires Sign in with Apple beside Google.
- **Account deletion in the app.** Both stores require it. Today only a superadmin can delete an account, so a parent request flow has to be built.
- **Push notifications.** Needs a device-token table and a sender. Notices are read in the app until then.
- **Store items:** privacy policy URL, data-safety answers (children's and health data), icons, screenshots, developer accounts.
