import { ref, readonly } from 'vue'
import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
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

/** Firebase Auth のエラーコードを日本語メッセージへ */
export function authErrorMessage(e: unknown): string {
  const code =
    typeof e === 'object' && e !== null && 'code' in e
      ? String((e as { code: unknown }).code)
      : ''
  switch (code) {
    case 'auth/email-already-in-use':
      return 'このメールアドレスは既に登録されています。ログインしてください'
    case 'auth/invalid-email':
      return 'メールアドレスの形式が正しくありません'
    case 'auth/weak-password':
      return 'パスワードは6文字以上にしてください'
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'メールアドレスまたはパスワードが正しくありません'
    case 'auth/too-many-requests':
      return '試行回数が多すぎます。しばらく待ってからやり直してください'
    case 'auth/popup-closed-by-user':
      return 'サインインがキャンセルされました'
    default:
      return e instanceof Error ? e.message : 'サインインに失敗しました'
  }
}

export function useAuth() {
  const signInWithGoogle = async (): Promise<void> => {
    const provider = new GoogleAuthProvider()
    await signInWithPopup(auth, provider)
  }

  /** メール/パスワードでサインアップ（誰でも登録可能。DESIGN.md §6） */
  const signUpWithEmail = async (email: string, password: string): Promise<void> => {
    await createUserWithEmailAndPassword(auth, email, password)
  }

  /** メール/パスワードでログイン */
  const signInWithEmail = async (email: string, password: string): Promise<void> => {
    await signInWithEmailAndPassword(auth, email, password)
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
    signInWithGoogle,
    signUpWithEmail,
    signInWithEmail,
    signInAsTestUser,
    signOut
  }
}
