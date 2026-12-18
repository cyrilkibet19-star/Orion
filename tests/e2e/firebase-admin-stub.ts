// TEST ONLY. tests/e2e/run.sh copies the repo to a scratch folder and drops this file over
// src/lib/firebase-admin.ts so the real server can be exercised without Firebase.
export const adminAuth = {
  async verifyIdToken(token: string) {
    if (!token.startsWith('test:')) throw new Error('invalid token');
    return JSON.parse(Buffer.from(token.slice(5), 'base64').toString('utf8'));
  },
};
