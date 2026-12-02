import * as React from 'react'
import type { AgentSettings, HsHistoryRow, ReferenceData } from '@core/types.ts'
import { isLive, supabase } from './supabase.ts'
import { localStore } from './localStore.ts'
import { resetCompanyCache, supabaseStore } from './supabaseStore.ts'
import type { Store } from './types.ts'

interface AppState {
  store: Store
  live: boolean
  signedIn: boolean
  /** Platform admin: sees Customs-data freshness and how to update it. Company users never do. */
  isAdmin: boolean
  email: string | null
  booting: boolean
  settings: AgentSettings
  ref: ReferenceData | null
  history: HsHistoryRow[]
  saveSettings: (s: AgentSettings) => Promise<void>
  refreshHistory: () => Promise<void>
  signIn: (email: string, password: string) => Promise<string | null>
  signUp: (email: string, password: string, company: string) => Promise<string | null>
  enterDemo: () => void
  signOut: () => Promise<void>
  toast: (message: string) => void
}

const Ctx = React.createContext<AppState | null>(null)
export const useApp = () => {
  const v = React.useContext(Ctx)
  if (!v) throw new Error('useApp outside provider')
  return v
}

const DEMO_FLAG = 'tradeflow.demo.in'
const EMPTY_SETTINGS: AgentSettings = { agent_name: '', agent_tin: '', office_of_entry: 'Colombo', export_format: 'xlsx' }

export function AppProvider({ children }: { children: React.ReactNode }) {
  const store = isLive ? supabaseStore : localStore
  const [signedIn, setSignedIn] = React.useState(false)
  const [email, setEmail] = React.useState<string | null>(null)
  const [isAdmin, setIsAdmin] = React.useState(false)
  const [booting, setBooting] = React.useState(true)
  const [settings, setSettings] = React.useState<AgentSettings>(EMPTY_SETTINGS)
  const [ref, setRef] = React.useState<ReferenceData | null>(null)
  const [history, setHistory] = React.useState<HsHistoryRow[]>([])
  const [toastMsg, setToastMsg] = React.useState<string | null>(null)

  const toast = React.useCallback((m: string) => {
    setToastMsg(m)
    window.setTimeout(() => setToastMsg((cur) => (cur === m ? null : cur)), 2600)
  }, [])

  const loadData = React.useCallback(async () => {
    try {
      const [s, r, h, admin] = await Promise.all([store.getSettings(), store.reference(), store.history(), store.isAdmin().catch(() => false)])
      setIsAdmin(admin)
      setSettings(s)
      setRef(r)
      setHistory(h)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not load your settings.')
    }
  }, [store, toast])

  React.useEffect(() => {
    let cancelled = false
    async function boot() {
      if (isLive && supabase) {
        const { data } = await supabase.auth.getSession()
        if (cancelled) return
        if (data.session) {
          setSignedIn(true)
          setEmail(data.session.user.email ?? null)
          await loadData()
        }
        supabase.auth.onAuthStateChange((_e, session) => {
          setSignedIn(!!session)
          setEmail(session?.user.email ?? null)
          if (!session) resetCompanyCache()
        })
      } else {
        let inDemo = false
        try { inDemo = localStorage.getItem(DEMO_FLAG) === '1' } catch { /* ignore */ }
        if (inDemo) {
          setSignedIn(true)
          await loadData()
        }
      }
      if (!cancelled) setBooting(false)
    }
    void boot()
    return () => { cancelled = true }
  }, [loadData])

  const value: AppState = {
    store,
    live: isLive,
    signedIn,
    isAdmin,
    email,
    booting,
    settings,
    ref,
    history,
    async saveSettings(s) {
      await store.saveSettings(s)
      setSettings(s)
    },
    async refreshHistory() {
      setHistory(await store.history())
    },
    async signIn(e, p) {
      if (!supabase) return 'Sign-in is not configured.'
      const { error } = await supabase.auth.signInWithPassword({ email: e, password: p })
      if (error) return error.message
      resetCompanyCache()
      setSignedIn(true)
      setEmail(e)
      await loadData()
      return null
    },
    async signUp(e, p, company) {
      if (!supabase) return 'Sign-up is not configured.'
      const { data, error } = await supabase.auth.signUp({ email: e, password: p, options: { data: { company_name: company } } })
      if (error) return error.message
      if (!data.session) return 'Check your email to confirm your account, then sign in.'
      resetCompanyCache()
      setSignedIn(true)
      setEmail(e)
      await loadData()
      return null
    },
    enterDemo() {
      try { localStorage.setItem(DEMO_FLAG, '1') } catch { /* ignore */ }
      setSignedIn(true)
      void loadData()
    },
    async signOut() {
      if (isLive && supabase) await supabase.auth.signOut()
      else {
        try { localStorage.removeItem(DEMO_FLAG) } catch { /* ignore */ }
      }
      setSignedIn(false)
      setEmail(null)
    },
    toast,
  }

  return (
    <Ctx.Provider value={value}>
      {children}
      {toastMsg && (
        <div className="rise fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-lg bg-ink px-4 py-2.5 text-sm text-white shadow-pop" role="status">
          {toastMsg}
        </div>
      )}
    </Ctx.Provider>
  )
}
