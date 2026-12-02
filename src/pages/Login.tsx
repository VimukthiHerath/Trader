import * as React from 'react'
import { ArrowRight, FileCheck2, ScanText, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button.tsx'
import { Input, Label, Spinner } from '@/components/ui/primitives.tsx'
import { Logo } from '@/components/Layout.tsx'
import { useApp } from '@/lib/app.tsx'

export function LoginPage() {
  const { live, signIn, signUp, enterDemo } = useApp()
  const [mode, setMode] = React.useState<'in' | 'up'>('in')
  const [email, setEmail] = React.useState('')
  const [password, setPassword] = React.useState('')
  const [company, setCompany] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [msg, setMsg] = React.useState<string | null>(null)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setMsg(null)
    const err = mode === 'in' ? await signIn(email, password) : await signUp(email, password, company)
    setMsg(err)
    setBusy(false)
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.05fr_1fr]">
      <div className="relative hidden overflow-hidden bg-ink p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="pointer-events-none absolute -right-32 -top-32 h-[420px] w-[420px] rounded-full bg-accent/30 blur-3xl" />
        <Logo dark />
        <div className="relative max-w-md">
          <h1 className="text-[34px] font-semibold leading-tight">Your shipment documents, ready to key into ASYCUDA.</h1>
          <ul className="mt-8 space-y-4 text-[15px] text-white/80">
            <li className="flex gap-3"><ScanText className="mt-0.5 h-5 w-5 shrink-0 text-white" /> Reads the invoice, packing list and bill of lading for you.</li>
            <li className="flex gap-3"><FileCheck2 className="mt-0.5 h-5 w-5 shrink-0 text-white" /> Checks the figures add up and shows only what needs a look.</li>
            <li className="flex gap-3"><ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-white" /> Prepares the data only. You still lodge the entry in ASYCUDA yourself.</li>
          </ul>
        </div>
        <p className="relative text-xs text-white/50">Built for clearing and forwarding agents in Sri Lanka.</p>
      </div>

      <div className="flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-sm">
          <div className="mb-8 lg:hidden"><Logo /></div>
          {live ? (
            <form onSubmit={submit} className="space-y-4">
              <div>
                <h2 className="text-2xl font-semibold">{mode === 'in' ? 'Sign in' : 'Create your account'}</h2>
                <p className="mt-1 text-sm text-ink-mute">{mode === 'in' ? 'Welcome back.' : 'Your shipments stay private to your company.'}</p>
              </div>
              {mode === 'up' && (
                <div>
                  <Label htmlFor="company">Company name</Label>
                  <Input id="company" value={company} onChange={(e) => setCompany(e.target.value)} required autoComplete="organization" />
                </div>
              )}
              <div>
                <Label htmlFor="email">Email</Label>
                <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
              </div>
              <div>
                <Label htmlFor="pw">Password</Label>
                <Input id="pw" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} autoComplete={mode === 'in' ? 'current-password' : 'new-password'} />
              </div>
              {msg && <p className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">{msg}</p>}
              <Button type="submit" size="lg" className="w-full" disabled={busy}>
                {busy ? <Spinner className="text-white" /> : mode === 'in' ? 'Sign in' : 'Create account'}
              </Button>
              <button type="button" className="w-full text-center text-sm text-accent hover:underline" onClick={() => { setMode(mode === 'in' ? 'up' : 'in'); setMsg(null) }}>
                {mode === 'in' ? 'New here? Create an account' : 'Already have an account? Sign in'}
              </button>
            </form>
          ) : (
            <div className="space-y-5">
              <div>
                <h2 className="text-2xl font-semibold">Try TradeFlow AI</h2>
                <p className="mt-1 text-sm text-ink-mute">This is a demo with made-up shipments. Nothing you upload is read or sent anywhere.</p>
              </div>
              <Button size="lg" className="w-full" onClick={enterDemo}>
                Open the demo <ArrowRight className="h-4 w-4" />
              </Button>
              <p className="text-xs leading-relaxed text-ink-mute">
                Reading real documents isn't switched on in this copy yet.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
