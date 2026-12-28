import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  getMultiFactorResolver,
  GoogleAuthProvider,
  multiFactor,
  signInWithPopup,
  signOut,
  TotpMultiFactorGenerator,
  type MultiFactorResolver,
  type TotpSecret,
} from 'firebase/auth';
import { apiUrl } from './api';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();

export const signInWithGoogle = () => signInWithPopup(auth, googleAuthProvider);
export const logOut = () => signOut(auth);

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('User must be signed in.');
  }
  const token = await user.getIdToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(apiUrl(input), { ...init, headers });
}

// ---------------------------------------------------------------------------
// Staff sign-in with a second factor (TOTP authenticator app).
// Requires Firebase Authentication with Identity Platform and TOTP MFA enabled for the project.
// The server accepts staff only when the ID token carries `firebase.sign_in_second_factor`.
// ---------------------------------------------------------------------------
export type StaffSignInResult = { status: 'signed_in' } | { status: 'mfa_required'; resolver: MultiFactorResolver };

export async function signInStaffWithGoogle(): Promise<StaffSignInResult> {
  try {
    await signInWithPopup(auth, googleAuthProvider);
    return { status: 'signed_in' };
  } catch (err) {
    if ((err as { code?: string })?.code === 'auth/multi-factor-auth-required') {
      return { status: 'mfa_required', resolver: getMultiFactorResolver(auth, err as never) };
    }
    throw err;
  }
}

export async function completeTotpSignIn(resolver: MultiFactorResolver, code: string): Promise<void> {
  const hint = resolver.hints.find((h) => h.factorId === TotpMultiFactorGenerator.FACTOR_ID);
  if (!hint) throw new Error('No authenticator app is enrolled for this account.');
  const assertion = TotpMultiFactorGenerator.assertionForSignIn(hint.uid, code.trim());
  await resolver.resolveSignIn(assertion);
}

export interface TotpEnrollment {
  secret: TotpSecret;
  secretKey: string;
  otpauthUrl: string;
}

export async function startTotpEnrollment(): Promise<TotpEnrollment> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in first.');
  const session = await multiFactor(user).getSession();
  const secret = await TotpMultiFactorGenerator.generateSecret(session);
  return {
    secret,
    secretKey: secret.secretKey,
    otpauthUrl: secret.generateQrCodeUrl(user.email ?? 'staff', 'Orion Aquatics'),
  };
}

export async function finishTotpEnrollment(secret: TotpSecret, code: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in first.');
  const assertion = TotpMultiFactorGenerator.assertionForEnrollment(secret, code.trim());
  await multiFactor(user).enroll(assertion, 'Authenticator app');
}

export function enrolledSecondFactors(): number {
  const user = auth.currentUser;
  return user ? multiFactor(user).enrolledFactors.length : 0;
}
