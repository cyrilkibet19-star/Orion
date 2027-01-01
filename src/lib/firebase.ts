import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  getMultiFactorResolver,
  GoogleAuthProvider,
  multiFactor,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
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
/** Any email with a password, for clients who do not use Google. Staff keep Google and their authenticator app. */
export const signInWithEmail = (email: string, password: string) => signInWithEmailAndPassword(auth, email, password);
export async function createWithEmail(email: string, password: string) {
  const { user } = await createUserWithEmailAndPassword(auth, email, password);
  await sendEmailVerification(user).catch(() => {}); // they can start at once and confirm later
}
export const resetPassword = (email: string) => sendPasswordResetEmail(auth, email).catch((e) => { if (e?.code !== 'auth/user-not-found') throw e; });
export const sendConfirmation = async () => { if (auth.currentUser) await sendEmailVerification(auth.currentUser); };
/** After the link in the email is opened, the sign-in must be refreshed to show it. */
export async function refreshConfirmation() {
  const user = auth.currentUser;
  if (!user || user.emailVerified) return;
  await user.reload().catch(() => {});
  if (auth.currentUser?.emailVerified) await auth.currentUser.getIdToken(true);
}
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
