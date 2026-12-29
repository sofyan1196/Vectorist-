import { auth } from '../firebase';

/**
 * Returns an Authorization header containing the signed-in user's fresh
 * Firebase ID token (kept only in memory by the Firebase SDK).
 * Returns an empty object when no user is signed in.
 */
export async function getFirebaseAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) return {};
  try {
    const token = await user.getIdToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}
