// Stripe Connect: MGC's platform account acts for each firm's own connected Stripe account, so clients pay the firm
// directly. Secrets: STRIPE_SECRET_KEY (platform), STRIPE_CLIENT_ID (Connect OAuth), STRIPE_WEBHOOK_SECRET (the Connect webhook).
import { HttpError, env } from './core.ts'

/** Stripe's form encoding, with nested keys: { a: { b: 1 } } → a[b]=1, arrays as a[0][b]. */
function form(obj: Record<string, unknown>, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue
    const key = prefix ? `${prefix}[${k}]` : k
    if (typeof v === 'object') form(v as Record<string, unknown>, key, out)
    else out.append(key, String(v))
  }
  return out
}

/** Calls Stripe's API, as the platform or (with `account`) as a connected firm. */
export async function stripe<T = Record<string, unknown>>(method: 'GET' | 'POST' | 'DELETE', path: string, params: Record<string, unknown> = {}, account?: string): Promise<T> {
  const headers: Record<string, string> = { Authorization: `Bearer ${env('STRIPE_SECRET_KEY')}`, 'Stripe-Version': '2024-06-20' }
  if (account) headers['Stripe-Account'] = account
  const q = form(params)
  let url = `https://api.stripe.com${path}`
  let body: string | undefined
  if (method === 'GET') { if ([...q].length) url += `?${q}` } else { body = q.toString(); headers['Content-Type'] = 'application/x-www-form-urlencoded' }
  const res = await fetch(url, { method, headers, body })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new HttpError(502, `Stripe: ${data?.error?.message ?? res.statusText}`)
  return data as T
}

/** Exchanges the Connect OAuth code for the firm's account id. */
export async function connectToken(code: string): Promise<{ stripe_user_id: string }> {
  const res = await fetch('https://connect.stripe.com/oauth/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, client_secret: env('STRIPE_SECRET_KEY') }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || !data.stripe_user_id) throw new HttpError(502, `Stripe: ${data?.error_description ?? data?.error ?? res.statusText}`)
  return data
}

/** Disconnects a firm's account from the platform. */
export const deauthorize = (account: string) => fetch('https://connect.stripe.com/oauth/deauthorize', {
  method: 'POST', headers: { Authorization: `Bearer ${env('STRIPE_SECRET_KEY')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ client_id: env('STRIPE_CLIENT_ID'), stripe_user_id: account }),
}).catch(() => {})

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('')
export async function hmacHex(secret: string, data: string) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return hex(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(data)))
}

/**
 * Checks a "t=…,v1=…" signature header (Stripe and Calendly use the same scheme): HMAC-SHA256 of "<t>.<body>",
 * no older than `tolerance` seconds.
 */
export async function verifySigned(header: string | null, raw: string, secret: string, tolerance = 300) {
  if (!header) return false
  const parts = Object.fromEntries(header.split(',').map(s => s.trim().split('=') as [string, string]).filter(x => x.length === 2))
  const sigs = header.split(',').map(s => s.trim()).filter(s => s.startsWith('v1=')).map(s => s.slice(3))
  const t = Number(parts.t)
  if (!t || !sigs.length || Math.abs(Date.now() / 1000 - t) > tolerance) return false
  const want = await hmacHex(secret, `${t}.${raw}`)
  return sigs.some(s => s.length === want.length && [...s].reduce((d, c, i) => d | (c.charCodeAt(0) ^ want.charCodeAt(i)), 0) === 0)
}
