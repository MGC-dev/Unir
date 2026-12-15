// Connecting the accounts the meeting automation needs. Admins only. Tokens go to public.connector_secrets
// (service role only); the portal sees what's connected through public.integrations.
//   POST { action: 'status' }                         → each provider's state, Fireflies' webhook address, Calendly event types
//   POST { action: 'calendly', token }                → checks the personal access token and subscribes to bookings
//   POST { action: 'fireflies', api_key }             → checks the API key; returns the webhook address and signing secret to paste in Fireflies
//   POST { action: 'stripe' }                         → { url } of Stripe's Connect page
//   GET  ?code&state                                  (Stripe's redirect) → stores the firm's Stripe account, back to Integrations
//   POST { action: 'disconnect', provider }
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { HttpError, admin, audit, body, caller, env, json } from '../_shared/core.ts'
import { connectToken, deauthorize, stripe } from '../_shared/stripe.ts'

type Provider = 'calendly' | 'fireflies' | 'stripe'
const PROVIDERS: Provider[] = ['calendly', 'fireflies', 'stripe']
const NAME: Record<Provider, string> = { calendly: 'Calendly', fireflies: 'Fireflies', stripe: 'Stripe' }
const cors = {
  'Access-Control-Allow-Origin': Deno.env.get('ALLOWED_ORIGIN') ?? '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
}
const hookUrl = (src: Provider, hook: string) => `${env('SUPABASE_URL')}/functions/v1/meeting-webhook?src=${src}&k=${hook}`
const randomHex = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map(b => b.toString(16).padStart(2, '0')).join('')
const back = (status: string, detail?: string) => {
  const u = new URL('/dashboard/integrations', env('SITE_URL'))
  u.searchParams.set('stripe', status)
  if (detail) u.searchParams.set('detail', detail.slice(0, 200))
  return Response.redirect(u.toString(), 302)
}

/* ---------- signed OAuth state (the sign_link_secret, so no extra secret is needed) ---------- */

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
async function hmac(db: SupabaseClient, data: string) {
  const { data: s } = await db.rpc('sign_link_secret')
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(`oauth:${s}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(data))))
}
async function signState(db: SupabaseClient, p: Record<string, unknown>) {
  const data = b64url(new TextEncoder().encode(JSON.stringify(p)))
  return `${data}.${await hmac(db, data)}`
}
async function readState(db: SupabaseClient, s: string): Promise<{ firm: string; user: string; at: number } | null> {
  const [data, sig] = s.split('.')
  if (!data || !sig || (await hmac(db, data)) !== sig) return null
  const p = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(data.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))))
  return Date.now() - p.at > 15 * 60_000 ? null : p
}

/* ---------- helpers ---------- */

async function save(db: SupabaseClient, firmId: string, provider: Provider, data: Record<string, unknown>, settings: Record<string, unknown>, by: string, given?: string) {
  const { data: old } = await db.from('connector_secrets').select('hook').eq('firm_id', firmId).eq('provider', provider).maybeSingle()
  const hook = given ?? old?.hook ?? randomHex(18)
  const now = new Date().toISOString()
  const { error } = await db.from('connector_secrets').upsert({ firm_id: firmId, provider, data, hook, connected_by: by, connected_at: now }, { onConflict: 'firm_id,provider' })
  if (error) throw new HttpError(500, error.message)
  const { error: e2 } = await db.from('integrations').upsert({ firm_id: firmId, provider, enabled: true, settings, connected_at: now }, { onConflict: 'firm_id,provider' })
  if (e2) throw new HttpError(500, e2.message)
  await audit({ firmId, actorType: 'user', actorId: by, action: `integration.${provider}.connected`, table: 'integrations', recordId: provider, meta: settings })
  return hook
}

async function calendlyApi<T>(token: string, method: string, path: string, payload?: unknown): Promise<T> {
  const res = await fetch(path.startsWith('http') ? path : `https://api.calendly.com${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: payload ? JSON.stringify(payload) : undefined,
  })
  if (res.status === 204) return {} as T
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const msg = data?.message ?? data?.title ?? res.statusText
    throw new HttpError(res.status === 401 ? 400 : 502, res.status === 401 ? 'Calendly didn’t accept that token. Create a new personal access token and paste it again.'
      : res.status === 403 ? `Calendly: ${msg}. Booking notifications need a paid Calendly plan (Standard or higher).` : `Calendly: ${msg}`)
  }
  return data as T
}

const fireflies = (key: string, query: string) => fetch('https://api.fireflies.ai/graphql', {
  method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query }),
}).then(r => r.json()).catch(() => ({}))

/* ---------- actions ---------- */

async function status(req: Request, firmId?: string) {
  const me = await caller(req, firmId)
  const db = admin()
  const [{ data: secrets }, { data: integ }] = await Promise.all([
    db.from('connector_secrets').select('provider, hook, data').eq('firm_id', me.firmId),
    me.db.from('integrations').select('provider, enabled, settings').eq('firm_id', me.firmId).in('provider', PROVIDERS),
  ])
  const out: Record<string, unknown> = {}
  for (const p of PROVIDERS) {
    const s = secrets?.find(x => x.provider === p), i = integ?.find(x => x.provider === p)
    out[p] = { connected: !!s && !!i?.enabled, ...(i?.settings ?? {}),
      // Fireflies is set up by pasting these two into Fireflies; only admins see them.
      ...(p === 'fireflies' && s && me.role === 'admin' ? { webhook_url: hookUrl('fireflies', s.hook), secret: s.data?.secret } : {}) }
  }
  out.stripe_available = !!Deno.env.get('STRIPE_SECRET_KEY') && !!Deno.env.get('STRIPE_CLIENT_ID')
  return json(out)
}

async function connectCalendly(req: Request, b: { token?: string; firm_id?: string }) {
  const me = await caller(req, b.firm_id)
  if (me.role !== 'admin') throw new HttpError(403, 'Only admins can connect Calendly')
  const token = (b.token ?? '').trim()
  if (token.length < 20) throw new HttpError(400, 'Paste your Calendly personal access token')
  const db = admin()
  const { resource: u } = await calendlyApi<{ resource: { uri: string; name: string; email: string; current_organization: string } }>(token, 'GET', '/users/me')

  // Replace any earlier subscription, then subscribe to bookings and cancellations.
  const { data: old } = await db.from('connector_secrets').select('data, hook').eq('firm_id', me.firmId).eq('provider', 'calendly').maybeSingle()
  if (old?.data?.webhook && old.data.token) await calendlyApi(old.data.token, 'DELETE', old.data.webhook).catch(() => {})
  const hook = old?.hook ?? randomHex(18)
  const signing_key = randomHex(24)
  const sub = { url: hookUrl('calendly', hook), events: ['invitee.created', 'invitee.canceled'], organization: u.current_organization, signing_key }
  let webhook: string
  try {
    webhook = (await calendlyApi<{ resource: { uri: string } }>(token, 'POST', '/webhook_subscriptions', { ...sub, scope: 'organization' })).resource.uri
  } catch {
    // Not a Calendly organization admin: the person's own bookings only.
    webhook = (await calendlyApi<{ resource: { uri: string } }>(token, 'POST', '/webhook_subscriptions', { ...sub, scope: 'user', user: u.uri })).resource.uri
  }
  const types = await calendlyApi<{ collection: { name: string; active: boolean }[] }>(token, 'GET', `/event_types?user=${encodeURIComponent(u.uri)}&count=100`).catch(() => ({ collection: [] }))
  await save(db, me.firmId, 'calendly', { token, signing_key, webhook, user: u.uri, organization: u.current_organization },
    { email: u.email, name: u.name, event_types: types.collection.filter(t => t.active !== false).map(t => t.name) }, me.user.id, hook)
  return json({ ok: true, email: u.email })
}

async function connectFireflies(req: Request, b: { api_key?: string; firm_id?: string }) {
  const me = await caller(req, b.firm_id)
  if (me.role !== 'admin') throw new HttpError(403, 'Only admins can connect Fireflies')
  const key = (b.api_key ?? '').trim()
  if (key.length < 20) throw new HttpError(400, 'Paste your Fireflies API key')
  const r = await fireflies(key, '{ user { email name } }')
  const u = r?.data?.user
  if (!u?.email) throw new HttpError(400, 'Fireflies didn’t accept that API key. Copy it again from Fireflies → Integrations → Fireflies API.')
  const db = admin()
  const { data: old } = await db.from('connector_secrets').select('data').eq('firm_id', me.firmId).eq('provider', 'fireflies').maybeSingle()
  const secret = old?.data?.secret ?? randomHex(24)
  const hook = await save(db, me.firmId, 'fireflies', { api_key: key, secret }, { email: u.email, name: u.name ?? '' }, me.user.id)
  return json({ ok: true, email: u.email, webhook_url: hookUrl('fireflies', hook), secret })
}

async function startStripe(req: Request, firmId?: string) {
  const me = await caller(req, firmId)
  if (me.role !== 'admin') throw new HttpError(403, 'Only admins can connect Stripe')
  if (!Deno.env.get('STRIPE_CLIENT_ID') || !Deno.env.get('STRIPE_SECRET_KEY')) throw new HttpError(503, 'Stripe payments aren’t switched on for the portal yet. MGC needs to add its Stripe platform keys.')
  const state = await signState(admin(), { firm: me.firmId, user: me.user.id, at: Date.now(), n: crypto.randomUUID() })
  const u = new URL('https://connect.stripe.com/oauth/authorize')
  u.search = new URLSearchParams({ response_type: 'code', client_id: env('STRIPE_CLIENT_ID'), scope: 'read_write', state,
    redirect_uri: `${env('SUPABASE_URL')}/functions/v1/connect`, 'stripe_user[email]': me.user.email ?? '' }).toString()
  return json({ url: u.toString() })
}

async function stripeCallback(url: URL) {
  const db = admin()
  const st = await readState(db, url.searchParams.get('state') ?? '').catch(() => null)
  if (url.searchParams.get('error')) return back('cancelled', url.searchParams.get('error_description') ?? undefined)
  const code = url.searchParams.get('code')
  if (!code || !st) return back('error', 'The Stripe link expired. Try connecting again.')
  const { stripe_user_id: account } = await connectToken(code)
  const a = await stripe<{ id: string; email?: string; business_profile?: { name?: string }; settings?: { dashboard?: { display_name?: string } }; charges_enabled?: boolean; default_currency?: string }>('GET', `/v1/accounts/${account}`)
  await save(db, st.firm, 'stripe', { account }, {
    account, email: a.email ?? '', name: a.settings?.dashboard?.display_name ?? a.business_profile?.name ?? '', charges_enabled: !!a.charges_enabled, currency: a.default_currency ?? '',
  }, st.user)
  return back('connected', a.settings?.dashboard?.display_name ?? a.business_profile?.name ?? account)
}

async function disconnect(req: Request, b: { provider?: string; firm_id?: string }) {
  const me = await caller(req, b.firm_id)
  if (me.role !== 'admin') throw new HttpError(403, 'Only admins can disconnect integrations')
  const p = b.provider as Provider
  if (!PROVIDERS.includes(p)) throw new HttpError(400, 'Unknown integration')
  const db = admin()
  const { data: s } = await db.from('connector_secrets').select('data').eq('firm_id', me.firmId).eq('provider', p).maybeSingle()
  if (p === 'calendly' && s?.data?.webhook && s.data.token) await calendlyApi(s.data.token, 'DELETE', s.data.webhook).catch(() => {})
  if (p === 'stripe' && s?.data?.account && Deno.env.get('STRIPE_CLIENT_ID')) await deauthorize(s.data.account)
  await db.from('connector_secrets').delete().eq('firm_id', me.firmId).eq('provider', p)
  await db.from('integrations').upsert({ firm_id: me.firmId, provider: p, enabled: false, settings: {}, connected_at: null }, { onConflict: 'firm_id,provider' })
  await audit({ firmId: me.firmId, actorType: 'user', actorId: me.user.id, action: `integration.${p}.disconnected`, table: 'integrations', recordId: p })
  return json({ ok: true, name: NAME[p] })
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    if (req.method === 'GET') return await stripeCallback(new URL(req.url))
    if (req.method !== 'POST') return json({ error: 'Use POST' }, 405)
    const b = await body<{ action?: string; firm_id?: string; token?: string; api_key?: string; provider?: string }>(req)
    switch (b.action) {
      case 'status': return await status(req, b.firm_id)
      case 'calendly': return await connectCalendly(req, b)
      case 'fireflies': return await connectFireflies(req, b)
      case 'stripe': return await startStripe(req, b.firm_id)
      case 'disconnect': return await disconnect(req, b)
      default: throw new HttpError(400, 'Unknown action')
    }
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500
    if (status >= 500) console.error(e)
    if (req.method === 'GET') return back('error', e instanceof Error ? e.message : 'Something went wrong')
    return json({ error: e instanceof Error ? e.message : 'Something went wrong' }, status)
  }
})
