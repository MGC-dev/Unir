// Stripe calls this (the platform's Connect webhook, "events on connected accounts"), checked with STRIPE_WEBHOOK_SECRET.
//   checkout.session.completed (paid) / checkout.session.async_payment_succeeded → the packet is paid: the ticket moves to
//     Onboarding and the client gets the onboarding email
//   account.updated → whether the firm's account can take payments yet
//   account.application.deauthorized → the firm disconnected the portal from Stripe
import { HttpError, admin, env, json } from '../_shared/core.ts'
import { markPaid } from '../_shared/esign.ts'
import { verifySigned } from '../_shared/stripe.ts'

interface Session { id: string; payment_status: string; payment_intent: string | null; amount_total: number | null; currency: string | null; metadata?: Record<string, string> }

Deno.serve(async req => {
  if (req.method !== 'POST') return json({ error: 'Use POST' }, 405)
  try {
    const raw = await req.text()
    if (!(await verifySigned(req.headers.get('stripe-signature'), raw, env('STRIPE_WEBHOOK_SECRET')))) throw new HttpError(400, 'Bad signature')
    const evt = JSON.parse(raw) as { type: string; account?: string; data: { object: Record<string, unknown> } }
    const db = admin()

    if (evt.type === 'checkout.session.completed' || evt.type === 'checkout.session.async_payment_succeeded') {
      const s = evt.data.object as unknown as Session
      const packetId = s.metadata?.packet_id
      if (!packetId || s.payment_status !== 'paid') return json({ ignored: true })
      // The session must come from the Stripe account this firm connected.
      const { data: p } = await db.from('engagement_packets').select('firm_id').eq('id', packetId).maybeSingle()
      const { data: conn } = p ? await db.from('connector_secrets').select('data').eq('firm_id', p.firm_id).eq('provider', 'stripe').maybeSingle() : { data: null }
      if (!p || !conn || conn.data?.account !== evt.account) return json({ ignored: true })
      const r = await markPaid(db, packetId, { session: s.id, intent: s.payment_intent, amount: s.amount_total != null ? s.amount_total / 100 : null, currency: s.currency })
      return json({ ok: true, ...r })
    }

    if ((evt.type === 'account.updated' || evt.type === 'account.application.deauthorized') && evt.account) {
      const { data: rows } = await db.from('connector_secrets').select('firm_id').eq('provider', 'stripe').eq('data->>account', evt.account)
      for (const r of rows ?? []) {
        if (evt.type === 'account.application.deauthorized') {
          await db.from('connector_secrets').delete().eq('firm_id', r.firm_id).eq('provider', 'stripe')
          await db.from('integrations').update({ enabled: false, settings: {} }).eq('firm_id', r.firm_id).eq('provider', 'stripe')
        } else {
          const { data: i } = await db.from('integrations').select('settings').eq('firm_id', r.firm_id).eq('provider', 'stripe').maybeSingle()
          await db.from('integrations').update({ settings: { ...(i?.settings ?? {}), charges_enabled: !!evt.data.object.charges_enabled } }).eq('firm_id', r.firm_id).eq('provider', 'stripe')
        }
      }
    }
    return json({ ok: true })
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500
    if (status >= 500) console.error(e)
    return json({ error: e instanceof Error ? e.message : 'Something went wrong' }, status)
  }
})
