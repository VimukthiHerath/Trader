import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

/** Live mode needs both values. Without them the app runs in Demo Mode. */
export const isLive = Boolean(url && key && !url.includes('YOUR-PROJECT'))

export const supabase: SupabaseClient | null = isLive ? createClient(url as string, key as string) : null
