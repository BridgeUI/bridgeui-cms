import { ref, readonly } from 'vue'
import {
  GoogleAuthProvider,
  signInWithPopup,
  signInWithCredential,
  signOut as fbSignOut,
  onAuthStateChanged,
  type User
} from 'firebase/auth'
import { auth, useEmulators } from './firebase'

const currentUser = ref<User | null>(null)
const authReady = ref(false)

onAuthStateChanged(auth, (user) => {
  currentUser.value = user
  authReady.value = true
})

export function useAuth() {
  const signIn = async (): Promise<void> => {
    const provider = new GoogleAuthProvider()
    await signInWithPopup(auth, provider)
  }

  /**
   * エミュレータ専用: ポップアップなしで任意のメールアドレスの
   * テストユーザーとしてサインインする（Auth エミュレータは未署名の
   * ダミー ID トークンを受け付ける）。本番では何もしない。
   */
  const signInAsTestUser = async (email: string): Promise<void> => {
    if (!useEmulators) return
    const credential = GoogleAuthProvider.credential(
      JSON.stringify({ sub: email, email, email_verified: true })
    )
    await signInWithCredential(auth, credential)
  }

  const signOut = async (): Promise<void> => {
    await fbSignOut(auth)
  }

  return {
    user: readonly(currentUser),
    authReady: readonly(authReady),
    signIn,
    signInAsTestUser,
    signOut
  }
}
