import { ref, readonly } from 'vue'
import {
  GoogleAuthProvider,
  signInWithPopup,
  signOut as fbSignOut,
  onAuthStateChanged,
  type User
} from 'firebase/auth'
import { auth } from './firebase'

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

  const signOut = async (): Promise<void> => {
    await fbSignOut(auth)
  }

  return {
    user: readonly(currentUser),
    authReady: readonly(authReady),
    signIn,
    signOut
  }
}
