// Only your own web app may call these functions from a browser.
// Set the allowed origins as a server secret (comma-separated), for example:
//   supabase secrets set ALLOWED_ORIGINS=https://app.yourdomain.lk,http://localhost:5173
// With no secret set the functions answer any origin, which is fine while developing and should not stay that way.
export function corsFor(req: Request): Record<string, string> {
  const allowed = (Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  const origin = req.headers.get('Origin') ?? ''
  const allow = allowed.length === 0 ? '*' : allowed.includes(origin) ? origin : allowed[0]
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  }
}
