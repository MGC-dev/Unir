// What the signing page, the meeting automation and payments share: the private client links, emailing the client,
// the ticket's timeline, and the three steps the automation takes on its own (send for signature, ask for payment,
// welcome with the onboarding link).
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { HttpError, audit, env } from './core.ts'
import { type FirmRow, type LeadRow, brandOf, emailBlocked, fromAddress, renderEmail, sendEmail } from './messaging.ts'
import type { PacketItem } from './contract.ts'

export const LINK_DAYS = 30
const DAY = 864e5
/** Stages before Signed: signing moves these on. */
export const EARLY_STAGES = ['new', 'contacted', 'consult', 'contract']

export interface Packet {
  id: string; firm_id: string; lead_id: string; status: string; items: PacketItem[]; sent_at: string; signed_at: string | null; signed_by: string | null
  link_version: number; link_expires_at: string | null; sent_to: string | null; reminders: number; viewed_at: string | null; signed_file_path: string | null
  auto: boolean; meeting_id: string | null; payment_status: 'none' | 'requested' | 'paid'; amount: number | null; currency: string | null
  payment_requested_at: string | null; payment_reminders: number; paid_at: string | null; stripe_session_id: string | null
}
export const PACKET_COLS = 'id, firm_id, lead_id, status, items, sent_at, signed_at, signed_by, link_version, link_expires_at, sent_to, reminders, viewed_at, signed_file_path, auto, meeting_id, payment_status, amount, currency, payment_requested_at, payment_reminders, paid_at, stripe_session_id'

export interface Automation {
  firm_id: string; enabled: boolean; bot_id: string | null; consult_events: string[]; documents: string[]; review_first: boolean
  payment_enabled: boolean; payment_amount: 'services' | 'retainer'; currency: string
  onboarding_enabled: boolean; onboarding_link: string; onboarding_subject: string; onboarding_body: string
}
export const automationOf = async (db: SupabaseClient, firmId: string) =>
  (await db.from('firm_automations').select('*').eq('firm_id', firmId).maybeSingle<Automation>()).data

/* ---------- links ---------- */

let secret: CryptoKey | null = null
async function key(db: SupabaseClient) {
  if (secret) return secret
  const { data, error } = await db.rpc('sign_link_secret')
  if (error || !data) throw new HttpError(500, 'Signing isn’t set up on the server yet')
  secret = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(data)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return secret
}
const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
async function mac(db: SupabaseClient, packetId: string, version: number) {
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', await key(db), new TextEncoder().encode(`${packetId}:${version}`))))
}
export async function tokenFor(db: SupabaseClient, packetId: string, version: number) {
  return `${packetId.replace(/-/g, '')}.${await mac(db, packetId, version)}`
}
export const site = () => env('SITE_URL').replace(/\/$/, '')
export const linkFor = (token: string) => `${site()}/sign/${token}`
export const same = (a: string, b: string) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0 }

/** The packet a link points at, if the link is genuine, current and not expired. */
export async function fromToken(db: SupabaseClient, token: unknown): Promise<Packet> {
  const m = typeof token === 'string' ? token.match(/^([0-9a-f]{32})\.([A-Za-z0-9_-]{43})$/) : null
  if (!m) throw new HttpError(404, 'This signing link isn’t complete. Open it from the email again.')
  const h = m[1], id = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
  const { data: p } = await db.from('engagement_packets').select(PACKET_COLS).eq('id', id).maybeSingle<Packet>()
  if (!p || !p.link_version || !same(await mac(db, p.id, p.link_version), m[2])) throw new HttpError(404, 'This signing link isn’t valid any more. A newer link may have been sent: check your email, or contact the firm.')
  if (p.status === 'void') throw new HttpError(410, 'These documents were withdrawn. Contact the firm if you think this is a mistake.')
  // Signed copies (and payment) stay available from the same link; unsigned links expire.
  if (p.status !== 'signed' && p.link_expires_at && Date.parse(p.link_expires_at) < Date.now()) throw new HttpError(410, 'This signing link has expired. Contact the firm for a new one.')
  return p
}

/* ---------- helpers ---------- */

export const first = (name: string) => name.trim().split(/\s+/)[0] || name
export const docNames = (items: PacketItem[]) => {
  const n = items.map(i => i.name)
  return n.length <= 1 ? (n[0] ?? 'your documents') : `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`
}
export const formatMoney = (n: number, currency = 'usd') => {
  try { return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency.toUpperCase() }).format(n) } catch { return `${n.toFixed(2)} ${currency.toUpperCase()}` }
}
export async function context(db: SupabaseClient, p: { lead_id: string; firm_id: string }) {
  const [{ data: lead }, { data: firm }] = await Promise.all([
    db.from('leads').select('*').eq('id', p.lead_id).single<LeadRow>(),
    db.from('firms').select('*').eq('id', p.firm_id).single<FirmRow>(),
  ])
  if (!lead || !firm) throw new HttpError(404, 'These documents are no longer available')
  return { lead, firm }
}

/** Emails the client and records it in Messages (the private link itself is never stored). Returns how it went. */
export async function emailClient(db: SupabaseClient, firm: FirmRow, lead: LeadRow, to: string, subject: string, text: string, opts: { action?: { label: string; url: string; private?: boolean }; attachments?: { filename: string; content: string }[]; by?: string | null; packetId: string }) {
  const blocked = emailBlocked(firm)
  let providerId: string | null = null, error: string | null = blocked
  if (!blocked) {
    const designed = renderEmail(brandOf(firm), text, { action: opts.action })
    try {
      providerId = await sendEmail({ from: fromAddress(firm), to, subject, text: designed.text, html: designed.html, attachments: opts.attachments, tags: [{ name: 'firm', value: firm.id }, { name: 'packet', value: opts.packetId }] })
    } catch (e) { error = e instanceof Error ? e.message : 'Send failed' }
  }
  const status = providerId ? 'sent' : blocked ? 'held' : 'failed'
  const shown = opts.action ? `${text}\n\n${opts.action.label}: ${opts.action.private === false ? opts.action.url : '[private link]'}` : text
  await db.from('messages').insert({
    firm_id: firm.id, lead_id: lead.id, channel: 'Email', status, provider: 'resend', provider_id: providerId, to_address: to,
    from_address: firm.domain ? fromAddress(firm) : null, subject, body: shown, error, created_by: opts.by ?? null,
  })
  return { status, error }
}

export const activity = (db: SupabaseClient, p: { firm_id: string; lead_id: string }, a: { type: string; cls?: string; title: string; text?: string; by?: string | null }) =>
  db.from('lead_activities').insert({ firm_id: p.firm_id, lead_id: p.lead_id, type: a.type, cls: a.cls ?? '', title: a.title, text: a.text ?? null, created_by: a.by ?? null })

/** Moves the ticket, closes the steps booked for the old stage, and notes it on the timeline. */
export async function moveStage(db: SupabaseClient, lead: LeadRow, stage: string, title: string, text: string) {
  if (lead.stage === stage) return
  await db.from('leads').update({ stage, lost_reason: null }).eq('id', lead.id)
  await db.from('tasks').update({ done: true, completed_at: new Date().toISOString() }).eq('lead_id', lead.id).eq('auto', true).eq('done', false)
  await db.from('lead_activities').insert({ firm_id: lead.firm_id, lead_id: lead.id, type: 'stage', cls: 'good', title, text })
  lead.stage = stage
}

/** Emails the ticket's owner (when it has one and the firm can send email). Never throws. */
export async function tellOwner(db: SupabaseClient, firm: FirmRow, lead: LeadRow, subject: string, text: string, attachments?: { filename: string; content: string }[]) {
  try {
    if (!lead.owner_id || emailBlocked(firm)) return
    const { data: u } = await db.auth.admin.getUserById(lead.owner_id)
    const to = u?.user?.email
    if (!to) return
    const designed = renderEmail(brandOf(firm), text, { action: { label: 'Open the ticket', url: `${site()}/dashboard/pipeline` } })
    await sendEmail({ from: fromAddress(firm), to, subject, text: designed.text, html: designed.html, attachments, tags: [{ name: 'firm', value: firm.id }] })
  } catch (e) { console.error('owner note failed', e) }
}

/* ---------- step 1: send for signature ---------- */

/**
 * Emails the client a new signing link (older ones stop working). A draft becomes sent. `by` is the person sending,
 * or null when the automation sends it.
 */
export async function sendLink(db: SupabaseClient, p: Packet, by: { id: string; name: string } | null) {
  if (p.status === 'signed') throw new HttpError(409, 'These documents are already signed')
  if (p.status === 'void') throw new HttpError(409, 'These documents were withdrawn')
  if (!p.items?.length) throw new HttpError(400, 'There are no documents to sign')
  const { lead, firm } = await context(db, p)
  if (!lead.email) throw new HttpError(400, `${lead.name} has no email address. Add one to the ticket first.`)

  const again = p.link_version > 0
  const version = p.link_version + 1
  const now = new Date().toISOString()
  const { error: upd } = await db.from('engagement_packets').update({
    status: 'sent', ...(p.status === 'draft' ? { sent_at: now } : {}),
    link_version: version, link_expires_at: new Date(Date.now() + LINK_DAYS * DAY).toISOString(), sent_to: lead.email,
    last_emailed_at: now, reminders: 0,
  }).eq('id', p.id)
  if (upd) throw new HttpError(500, upd.message)

  const url = linkFor(await tokenFor(db, p.id, version))
  const subject = `Please review and sign: ${docNames(p.items)}`
  const text = `Hi ${first(lead.name)},\n\n${firm.name} has sent you ${p.items.length > 1 ? `${p.items.length} documents` : 'a document'} to review and sign: ${docNames(p.items)}.\n\nOpen the link below to read ${p.items.length > 1 ? 'them' : 'it'} and sign online. It takes a minute and works on your phone.\n\nThe link is private to you and works for ${LINK_DAYS} days.`
  const r = await emailClient(db, firm, lead, lead.email, subject, text, { action: { label: 'Review and sign', url }, by: by?.id ?? null, packetId: p.id })

  if (r.status === 'sent') {
    if (again) await activity(db, p, { type: 'doc', cls: 'auto', title: 'Signing link sent again', text: `Emailed to ${lead.email}${by ? ` by ${by.name}` : ''}. Earlier links no longer work.`, by: by?.id })
    else if (!by) await activity(db, p, { type: 'doc', cls: 'auto', title: 'Contract sent for signature', text: `${docNames(p.items)}, emailed to ${lead.email} automatically after the call.` })
    else if (p.status === 'draft') await activity(db, p, { type: 'doc', cls: 'auto', title: 'Contract sent for signature', text: `${docNames(p.items)}, checked and sent to ${lead.email} by ${by.name}.`, by: by.id })
    if (['new', 'contacted', 'consult'].includes(lead.stage)) await moveStage(db, lead, 'contract', 'Moved to Contract Sent', 'Moved automatically when the documents were sent for signature.')
  } else {
    await activity(db, p, { type: 'email', cls: 'bad', title: 'Signing link not sent', text: r.error ?? 'The email could not be sent', by: by?.id })
  }
  await audit({ firmId: p.firm_id, actorType: by ? 'user' : 'system', actorId: by?.id, action: `esign.link.${r.status}`, table: 'engagement_packets', recordId: p.id, meta: { to: lead.email, again, auto: !by } })
  return { status: r.status, reason: r.error, to: lead.email }
}

/* ---------- step 2: ask for payment ---------- */

/** What the client pays: the services' fees (or retainers) on the ticket, else the ticket's fee. */
async function amountFor(db: SupabaseClient, lead: LeadRow, kind: 'services' | 'retainer') {
  const { data } = await db.from('lead_services').select('services(name, price, retainer)').eq('lead_id', lead.id)
  const rows = (data ?? []).map(r => (r as unknown as { services: { name: string; price: number; retainer: number } }).services).filter(Boolean)
  const sum = rows.reduce((t, s) => t + Number(kind === 'retainer' ? s.retainer : s.price), 0)
  return { amount: Math.round((sum > 0 ? sum : Number(lead.value)) * 100) / 100, names: rows.map(s => s.name) }
}

/**
 * After signing: emails the client a link to pay through the firm's own Stripe account, and moves the ticket to
 * Payment Pending. Does nothing unless the firm switched payment on. Never throws: it notes problems on the ticket.
 */
export async function requestPayment(db: SupabaseClient, p: Packet, manual = false) {
  try {
    const auto = await automationOf(db, p.firm_id)
    if (p.payment_status !== 'none' || (!manual && (!auto?.enabled || !auto.payment_enabled))) return
    const kind = auto?.payment_amount ?? 'services', currency = auto?.currency ?? 'usd'
    const { lead, firm } = await context(db, p)
    const { data: stripe } = await db.from('connector_secrets').select('data').eq('firm_id', p.firm_id).eq('provider', 'stripe').maybeSingle()
    if (!stripe?.data?.account) {
      await activity(db, p, { type: 'auto', cls: 'bad', title: 'Payment link not sent', text: 'Stripe isn’t connected. Connect it in Integrations, then send the payment request from the ticket.' })
      return
    }
    const { amount } = await amountFor(db, lead, kind)
    if (!(amount > 0)) {
      await activity(db, p, { type: 'auto', cls: 'bad', title: 'Payment link not sent', text: 'There’s no amount to charge: add the services (with their fees) to the ticket.' })
      return
    }
    const { data: claimed } = await db.from('engagement_packets').update({
      payment_status: 'requested', amount, currency, payment_requested_at: new Date().toISOString(), payment_reminders: 0,
    }).eq('id', p.id).eq('payment_status', 'none').select('id')
    if (!claimed?.length) return
    const to = p.sent_to ?? lead.email
    const url = `${linkFor(await tokenFor(db, p.id, p.link_version))}?pay=1`
    const total = formatMoney(amount, currency)
    const r = await emailClient(db, firm, lead, to, `Your payment to ${firm.name}: ${total}`,
      `Hi ${first(lead.name)},\n\nThank you for signing. The next step is the payment of ${total} for ${lead.matter ? `your ${lead.matter.toLowerCase()}` : 'our services'}.\n\nYou can pay securely online by card with the link below. You’ll get a receipt by email.`,
      { action: { label: `Pay ${total}`, url }, packetId: p.id })
    await activity(db, p, r.status === 'sent'
      ? { type: 'auto', cls: 'auto', title: `Payment link sent: ${total}`, text: `Emailed to ${to}. Paid through ${firm.name}’s Stripe account.` }
      : { type: 'email', cls: 'bad', title: 'Payment link not sent', text: r.error ?? 'The email could not be sent' })
    if (r.status === 'sent' && lead.stage === 'signed') await moveStage(db, lead, 'payment', 'Moved to Payment Pending', `Waiting for the payment of ${total}.`)
    await audit({ firmId: p.firm_id, actorType: 'system', action: `payment.requested.${r.status}`, table: 'engagement_packets', recordId: p.id, meta: { amount, currency, manual } })
  } catch (e) { console.error('payment request failed', p.id, e) }
}

/* ---------- step 3: paid → onboarding ---------- */

/** Fills {first}, {matter}, {firm} and {link} in the onboarding email. */
const fillOnboarding = (s: string, lead: LeadRow, firm: FirmRow, link: string) =>
  s.replace(/\{first\}/g, first(lead.name)).replace(/\{matter\}/g, (lead.matter || 'matter').toLowerCase()).replace(/\{firm\}/g, firm.name).replace(/\{link\}/g, link)

/** Records the payment (once), moves the ticket to Onboarding and sends the onboarding email. */
export async function markPaid(db: SupabaseClient, packetId: string, pay: { session?: string; intent?: string | null; amount?: number | null; currency?: string | null }) {
  const { data: won } = await db.from('engagement_packets').update({
    payment_status: 'paid', paid_at: new Date().toISOString(), stripe_session_id: pay.session ?? null, stripe_payment_intent: pay.intent ?? null,
  }).eq('id', packetId).neq('payment_status', 'paid').select(PACKET_COLS)
  const p = won?.[0] as Packet | undefined
  if (!p) return { already: true }
  const { lead, firm } = await context(db, p)
  const total = formatMoney(pay.amount ?? Number(p.amount ?? 0), pay.currency ?? p.currency ?? 'usd')
  await activity(db, p, { type: 'auto', cls: 'good', title: `Paid ${total}`, text: 'Paid online through Stripe.' })
  if (['signed', 'payment', ...EARLY_STAGES].includes(lead.stage)) await moveStage(db, lead, 'onboarding', 'Moved to Onboarding', 'Moved automatically when the payment came in.')
  await audit({ firmId: p.firm_id, actorType: 'system', action: 'payment.paid', table: 'engagement_packets', recordId: p.id, meta: { amount: pay.amount, currency: pay.currency, session: pay.session } })

  const auto = await automationOf(db, p.firm_id)
  if (auto?.enabled && auto.onboarding_enabled) {
    if (!auto.onboarding_link) {
      await activity(db, p, { type: 'auto', cls: 'bad', title: 'Onboarding email not sent', text: 'No onboarding booking link is set in Settings → Automation.' })
    } else {
      try {
        const r = await emailClient(db, firm, lead, p.sent_to ?? lead.email, fillOnboarding(auto.onboarding_subject, lead, firm, auto.onboarding_link),
          fillOnboarding(auto.onboarding_body, lead, firm, auto.onboarding_link), { action: { label: 'Book your onboarding call', url: auto.onboarding_link, private: false }, packetId: p.id })
        await activity(db, p, r.status === 'sent'
          ? { type: 'email', cls: 'auto', title: 'Onboarding email sent', text: `With the link to book the onboarding call, to ${p.sent_to ?? lead.email}.` }
          : { type: 'email', cls: 'bad', title: 'Onboarding email not sent', text: r.error ?? 'The email could not be sent' })
      } catch (e) { console.error('onboarding email failed', e) }
    }
  }
  await tellOwner(db, firm, lead, `${lead.name} paid ${total}`, `${lead.name} paid ${total} just now.\n\nThe ticket has moved to Onboarding${auto?.enabled && auto.onboarding_enabled && auto.onboarding_link ? ' and they’ve been sent the link to book their onboarding call' : ''}.`)
  return { already: false }
}

/** The firm's people and their sign-in emails (for matching meeting hosts and attendees). */
export async function memberEmails(db: SupabaseClient, firmId: string): Promise<{ user_id: string; email: string }[]> {
  const { data } = await db.from('firm_members').select('user_id').eq('firm_id', firmId)
  const out: { user_id: string; email: string }[] = []
  for (const m of data ?? []) {
    const { data: u } = await db.auth.admin.getUserById(m.user_id)
    if (u?.user?.email) out.push({ user_id: m.user_id, email: u.user.email.toLowerCase() })
  }
  return out
}
