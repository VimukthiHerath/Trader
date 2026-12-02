import { Link, NavLink } from 'react-router-dom'
import { LogOut, Settings, TriangleAlert } from 'lucide-react'
import { useApp } from '@/lib/app.tsx'
import { refIssues } from '@/lib/refStatus.ts'
import { cn } from '@/lib/utils.ts'

export function Logo({ dark }: { dark?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <img src="/favicon.svg" alt="" className="h-7 w-7" />
      <span className={cn('text-[15px] font-semibold tracking-tight', dark ? 'text-white' : 'text-ink')}>TradeFlow AI</span>
    </span>
  )
}

export function Layout({ children }: { children: React.ReactNode }) {
  const { live, email, signOut, ref, isAdmin } = useApp()
  // Data freshness is for whoever runs TradeFlow, not for the agents using it. (Demo Mode has no live data to update.)
  const issues = live && isAdmin ? refIssues(ref) : []
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-line bg-white/85 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-[1280px] items-center justify-between px-5">
          <div className="flex items-center gap-6">
            <Link to="/" aria-label="Shipments">
              <Logo />
            </Link>
            {!live && (
              <span className="rounded-full bg-warn-soft px-2.5 py-0.5 text-xs font-medium text-warn ring-1 ring-inset ring-warn-line" title="Sample data only. Your files are not read or uploaded.">
                Demo mode
              </span>
            )}
          </div>
          <nav className="flex items-center gap-1 text-sm">
            <NavLink
              to="/settings"
              className={({ isActive }) =>
                cn('flex h-8 items-center gap-1.5 rounded-lg px-3 text-ink-2 transition-colors hover:bg-ink/5', isActive && 'bg-ink/5 text-ink')
              }
            >
              <Settings className="h-4 w-4" /> Settings
            </NavLink>
            <button
              onClick={() => void signOut()}
              className="flex h-8 items-center gap-1.5 rounded-lg px-3 text-ink-2 transition-colors hover:bg-ink/5"
              title={email ?? 'Sign out'}
            >
              <LogOut className="h-4 w-4" /> Sign out
            </button>
          </nav>
        </div>
      </header>
      {issues.length > 0 && (
        <div className={cn('border-b text-[13px]', issues.some((i) => i.level === 'bad') ? 'border-bad-line bg-bad-soft text-bad' : 'border-warn-line bg-warn-soft text-warn')}>
          <div className="mx-auto flex max-w-[1280px] items-center gap-2 px-5 py-2">
            <TriangleAlert className="h-4 w-4 shrink-0" />
            <span className="flex-1">{issues[0].message}{issues.length > 1 ? ` (+${issues.length - 1} more)` : ''}</span>
            <Link to="/settings" className="font-medium underline underline-offset-2">Details</Link>
          </div>
        </div>
      )}
      <main className="mx-auto max-w-[1280px] px-5 py-8">{children}</main>
    </div>
  )
}
