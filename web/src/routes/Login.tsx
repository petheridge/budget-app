import { type FormEvent, useState } from 'react'
import { Navigate } from 'react-router-dom'
import { Header } from '../components/Header'
import { useSignedIn } from '../components/RequireAuth'
import { pb } from '../lib/pb'

/** Only blames the email and password when the server has turned them down. */
function signInProblem(status?: number): string {
  if (status === 400) return 'Could not sign in. Check your email and password.'
  if (status === 429) return 'Too many attempts. Wait a minute, then try again.'
  return "Couldn't reach the server. Please try again."
}

export function Login() {
  const signedIn = useSignedIn()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  if (signedIn) return <Navigate to="/" replace />

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await pb.collection('users').authWithPassword(email, password)
    } catch (error) {
      setError(signInProblem((error as { status?: number }).status))
      setBusy(false)
    }
  }

  const field = 'mt-1 w-full rounded-xl border border-line bg-surface px-3 py-3 text-base'

  return (
    <div className="flex h-full flex-col">
      <Header title="Tally" />
      <form onSubmit={submit} className="flex flex-col gap-4 p-4">
        <label className="text-sm text-muted">
          Email
          <input
            className={`${field} text-text`}
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        <label className="text-sm text-muted">
          Password
          <input
            className={`${field} text-text`}
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {error && <p className="text-sm text-expense">{error}</p>}
        <button
          type="submit"
          disabled={busy}
          className="press rounded-xl button-fill [--fill:var(--color-action)] py-3 font-bold disabled:opacity-60"
        >
          Sign in
        </button>
      </form>
    </div>
  )
}
