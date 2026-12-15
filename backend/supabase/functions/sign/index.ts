// Built-in e-signature: the client gets a private link by email, opens the signing page in the portal (/sign/<token>),
// checks the filled documents, types their name and signs. The signed PDF is kept with a record of the signature,
// the ticket moves to Signed, and the client and the ticket's owner get an email.
//
//   POST { action: 'send', packet_id, firm_id? }   (signed in)    emails the link; sending again makes the old link stop working
//   POST { action: 'view', token }                 (public)       what the signing page shows; marks the documents as opened
//   POST { action: 'pdf', token }                  (public)       the documents as a PDF (the signed copy once signed)
//   POST { action: 'sign', token, name, agree }    (public)       signs
//   POST { action: 'pay', token }                  (public)       { url } of a Stripe Checkout page for the payment asked for after signing
//   POST { action: 'request_payment', packet_id }  (signed in)    asks for the payment now (when it wasn't sent automatically)
//   POST { action: 'remind' } + x-runner-secret    (pg_cron)      reminders for links not signed, and payments not made, after 3 days (at most 2)
// Deploy with verify_jwt = false: clients have no login. The link's token is the key: an HMAC of the packet id and its
// link_version, signed with the sign_link_secret in Vault, so links are never stored.
import { HttpError, admin, audit, body, caller, handle, json } from '../_shared/core.ts'
import { emailBlocked } from '../_shared/messaging.ts'
import { buildPacket, loadDocs, sha256 } from '../_shared/contract.ts'
import { toBase64 } from '../_shared/pdf.ts'
import { EARLY_STAGES, type Packet, PACKET_COLS, activity, context, docNames, emailClient, first, formatMoney, fromToken, linkFor, moveStage, requestPayment, sendLink, tellOwner, tokenFor } from '../_shared/esign.ts'
import { stripe } from '../_shared/stripe.ts'

const REMIND_AFTER_DAYS = 3
const MAX_REMINDERS = 2
const DAY = 864e5

const pdfHeaders = {
  'Access-Control-Allow-Origin': Deno.env.get('ALLOWED_ORIGIN') ?? '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Content-Type': 'application/pdf',
  'Cache-Control': 'private, no-store',
}

/* ---------- actions ---------- */

/** Emails the signing link (again), or sends a contract the automation left for review. */
async function send(req: Request, b: { packet_id?: string; firm_id?: string }) {
  const me = await caller(req, b.firm_id)
  if (!b.packet_id) throw new HttpError(400, 'Send packet_id')
  // Read as the caller first, so row level security proves the packet is in their firm.
  const { data: mine } = await me.db.from('engagement_packets').select('id').eq('id', b.packet_id).eq('firm_id', me.firmId).maybeSingle()
  if (!mine) throw new HttpError(404, 'Those documents weren’t found')
  const db = admin()
  const { data: p } = await db.from('engagement_packets').select(PACKET_COLS).eq('id', b.packet_id).single<Packet>()
  if (!p) throw new HttpError(404, 'Those documents weren’t found')
  const r = await sendLink(db, p, { id: me.user.id, name: me.name })
  if (r.status === 'failed') throw new HttpError(502, r.reason ?? 'Send failed')
  if (p.meeting_id && p.status === 'draft' && r.status === 'sent') await db.from('meetings').update({ status: 'sent' }).eq('id', p.meeting_id)
  return json(r)
}

/** What the signing page shows. The first open is noted on the ticket. */
async function view(b: { token?: string }) {
  const db = admin()
  const p = await fromToken(db, b.token)
  const { lead, firm } = await context(db, p)
  if (!p.viewed_at && p.status !== 'signed') {
    const { data: firstOpen } = await db.from('engagement_packets').update({ viewed_at: new Date().toISOString() }).eq('id', p.id).is('viewed_at', null).select('id')
    if (firstOpen?.length) await activity(db, p, { type: 'doc', cls: 'auto', title: `Documents opened by ${first(lead.name)}`, text: 'They have the signing page open.' })
  }
  const docs = await loadDocs(db, p.firm_id, p.items)
  return json({
    firm: { name: firm.name, logo: firm.email_logo_url ?? null, color: firm.email_brand_color ?? null, footer: firm.email_footer ?? null },
    client: { name: lead.name },
    documents: p.items.map(i => ({
      name: i.name,
      details: (docs.get(i.templateId)?.fields ?? []).map(f => ({ label: f.label, value: i.values?.[f.id] ?? '' })),
    })),
    status: p.status === 'signed' ? 'signed' : 'waiting',
    signed: p.status === 'signed' ? { by: p.signed_by, at: p.signed_at } : null,
    expires_at: p.link_expires_at,
    payment: p.payment_status === 'none' ? null : { status: p.payment_status, amount: Number(p.amount ?? 0), currency: p.currency ?? 'usd', label: formatMoney(Number(p.amount ?? 0), p.currency ?? 'usd'), paid_at: p.paid_at },
  })
}

/** The documents as one PDF: filled in while waiting, the signed copy once signed. */
async function pdf(b: { token?: string }) {
  const db = admin()
  const p = await fromToken(db, b.token)
  if (p.status === 'signed' && p.signed_file_path) {
    const { data, error } = await db.storage.from('documents').download(p.signed_file_path)
    if (error || !data) throw new HttpError(404, 'The signed copy isn’t available right now')
    return new Response(data, { headers: { ...pdfHeaders, 'Content-Disposition': 'inline; filename="signed.pdf"' } })
  }
  const { lead, firm } = await context(db, p)
  const { bytes } = await buildPacket(db, { firmId: p.firm_id, firmName: firm.name, clientName: lead.name, items: p.items, sentAt: new Date(p.sent_at) })
  return new Response(bytes, { headers: { ...pdfHeaders, 'Content-Disposition': 'inline; filename="documents.pdf"' } })
}

/** Signs: builds the signed copy, keeps it, records it, moves the ticket and lets everyone know. */
async function sign(req: Request, b: { token?: string; name?: string; agree?: boolean }) {
  const db = admin()
  const p = await fromToken(db, b.token)
  if (p.status === 'signed') throw new HttpError(409, 'These documents are already signed')
  const name = (b.name ?? '').replace(/\s+/g, ' ').trim()
  if (name.length < 2 || name.length > 120) throw new HttpError(400, 'Type your full name to sign')
  if (b.agree !== true) throw new HttpError(400, 'Tick the box to agree to sign electronically')
  const { lead, firm } = await context(db, p)

  const at = new Date()
  const ip = (req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim()
  const device = req.headers.get('user-agent') ?? ''
  const base = { firmId: p.firm_id, firmName: firm.name, clientName: lead.name, items: p.items, sentAt: new Date(p.sent_at) }
  const hash = await sha256((await buildPacket(db, base)).bytes)
  const { bytes } = await buildPacket(db, { ...base, signature: { name, email: p.sent_to ?? lead.email, at, ip, device, packetId: p.id, hash } })

  const path = `${p.firm_id}/signed/${p.id}.pdf`
  const { error: up } = await db.storage.from('documents').upload(path, bytes, { contentType: 'application/pdf', upsert: true })
  if (up) throw new HttpError(500, `Couldn’t save the signed copy: ${up.message}`)

  // Only one signature counts, even if the page was open twice.
  const { data: won } = await db.from('engagement_packets').update({
    status: 'signed', signed_at: at.toISOString(), signed_by: name, signed_ip: ip || null, signed_user_agent: device.slice(0, 400) || null,
    document_hash: hash, signed_file_path: path,
  }).eq('id', p.id).neq('status', 'signed').select('id')
  if (!won?.length) throw new HttpError(409, 'These documents are already signed')

  await activity(db, p, { type: 'signed', cls: 'good', title: `Signed by ${name}`, text: 'Signed online through the signing link. The signed copy is on this ticket.' })
  if (EARLY_STAGES.includes(lead.stage)) await moveStage(db, lead, 'signed', 'Moved to Signed', 'Moved automatically when the client signed. Next step: request the retainer payment.')
  await audit({ firmId: p.firm_id, actorType: 'system', action: 'esign.signed', table: 'engagement_packets', recordId: p.id, meta: { lead_id: lead.id, signed_by: name, ip, hash } })

  // A copy for the client, and a note to the ticket's owner. Neither stops the signature if it fails.
  const attachment = [{ filename: `Signed - ${p.items.map(i => i.name).join(', ').slice(0, 80)}.pdf`, content: toBase64(bytes) }]
  try {
    await emailClient(db, firm, lead, p.sent_to ?? lead.email, `Signed: ${docNames(p.items)}`,
      `Hi ${first(lead.name)},\n\nThank you for signing ${docNames(p.items)}. Your signed copy is attached for your records.\n\n${firm.name} will be in touch about the next step.`,
      { attachments: attachment, packetId: p.id })
  } catch (e) { console.error('client copy failed', e) }
  await tellOwner(db, firm, lead, `${lead.name} signed`, `${lead.name} signed ${docNames(p.items)} just now.\n\nThe ticket has moved to Signed and the signed copy is attached and saved on the ticket.`, attachment)
  // Automation: the payment link goes out straight after signing.
  await requestPayment(db, { ...p, status: 'signed' })

  return json({ ok: true, signed: { by: name, at: at.toISOString() } })
}

/** Reminder emails for links that haven't been signed. */
async function remind(req: Request) {
  const db = admin()
  const { data: ok } = await db.rpc('check_runner_secret', { t: req.headers.get('x-runner-secret') ?? '' })
  if (!ok) throw new HttpError(401, 'Not allowed')
  const due = new Date(Date.now() - REMIND_AFTER_DAYS * DAY).toISOString()
  const { data: list } = await db.from('engagement_packets').select(PACKET_COLS)
    .eq('status', 'sent').not('sent_to', 'is', null).gt('link_version', 0).lt('reminders', MAX_REMINDERS)
    .lt('last_emailed_at', due).gt('link_expires_at', new Date().toISOString()).limit(50)
  let sent = 0
  for (const p of (list ?? []) as Packet[]) {
    try {
      // Claim it first, so two runs never remind twice.
      const { data: mine } = await db.from('engagement_packets').update({ reminders: p.reminders + 1, last_emailed_at: new Date().toISOString() })
        .eq('id', p.id).eq('reminders', p.reminders).eq('status', 'sent').select('id')
      if (!mine?.length) continue
      const { lead, firm } = await context(db, p)
      if (emailBlocked(firm) || !p.sent_to) continue
      const url = linkFor(await tokenFor(db, p.id, p.link_version))
      const r = await emailClient(db, firm, lead, p.sent_to, `Reminder: ${docNames(p.items)} ready to sign`,
        `Hi ${first(lead.name)},\n\nJust a reminder that ${docNames(p.items)} from ${firm.name} ${p.items.length > 1 ? 'are' : 'is'} still waiting for your signature.\n\nIf you have any questions, reply to this email.`,
        { action: { label: 'Review and sign', url }, packetId: p.id })
      if (r.status === 'sent') { sent++; await activity(db, p, { type: 'doc', cls: 'auto', title: 'Signing reminder sent', text: `Reminder ${p.reminders + 1} of ${MAX_REMINDERS}, to ${p.sent_to}.` }) }
    } catch (e) { console.error('reminder failed', p.id, e) }
  }
  // Payments asked for but not made.
  const { data: unpaid } = await db.from('engagement_packets').select(PACKET_COLS)
    .eq('status', 'signed').eq('payment_status', 'requested').lt('payment_reminders', MAX_REMINDERS).lt('payment_requested_at', due).limit(50)
  for (const p of (unpaid ?? []) as Packet[]) {
    try {
      const { data: mine } = await db.from('engagement_packets').update({ payment_reminders: p.payment_reminders + 1, payment_requested_at: new Date().toISOString() })
        .eq('id', p.id).eq('payment_reminders', p.payment_reminders).eq('payment_status', 'requested').select('id')
      if (!mine?.length) continue
      const { lead, firm } = await context(db, p)
      if (emailBlocked(firm)) continue
      const total = formatMoney(Number(p.amount ?? 0), p.currency ?? 'usd')
      const url = `${linkFor(await tokenFor(db, p.id, p.link_version))}?pay=1`
      const r = await emailClient(db, firm, lead, p.sent_to ?? lead.email, `Reminder: your payment to ${firm.name}`,
        `Hi ${first(lead.name)},\n\nJust a reminder that the payment of ${total} to ${firm.name} is still open. You can pay securely online with the link below.\n\nIf you have already paid, or have any questions, reply to this email.`,
        { action: { label: `Pay ${total}`, url }, packetId: p.id })
      if (r.status === 'sent') { sent++; await activity(db, p, { type: 'auto', cls: 'auto', title: 'Payment reminder sent', text: `Reminder ${p.payment_reminders + 1} of ${MAX_REMINDERS}, for ${total}.` }) }
    } catch (e) { console.error('payment reminder failed', p.id, e) }
  }
  return json({ checked: (list?.length ?? 0) + (unpaid?.length ?? 0), sent })
}

/** A Stripe Checkout page on the firm's own Stripe account, made fresh each time the client clicks Pay. */
async function pay(b: { token?: string }) {
  const db = admin()
  const p = await fromToken(db, b.token)
  if (p.payment_status === 'paid') throw new HttpError(409, 'This is already paid. Thank you!')
  if (p.status !== 'signed' || p.payment_status !== 'requested' || !(Number(p.amount) > 0)) throw new HttpError(409, 'There’s no payment waiting here.')
  const { data: conn } = await db.from('connector_secrets').select('data').eq('firm_id', p.firm_id).eq('provider', 'stripe').maybeSingle()
  if (!conn?.data?.account) throw new HttpError(503, 'Online payment isn’t available right now. Please contact the firm.')
  const { lead, firm } = await context(db, p)
  const back = linkFor(String(b.token))
  const session = await stripe<{ id: string; url: string }>('POST', '/v1/checkout/sessions', {
    mode: 'payment',
    line_items: { 0: { quantity: 1, price_data: { currency: p.currency ?? 'usd', unit_amount: Math.round(Number(p.amount) * 100),
      product_data: { name: `${firm.name}: ${lead.matter || 'Legal services'}`.slice(0, 250), description: docNames(p.items).slice(0, 500) } } } },
    customer_email: p.sent_to ?? lead.email ?? undefined,
    success_url: `${back}?paid=1`, cancel_url: back,
    metadata: { packet_id: p.id, firm_id: p.firm_id, lead_id: p.lead_id },
    payment_intent_data: { metadata: { packet_id: p.id, firm_id: p.firm_id }, description: `${lead.name}: ${lead.matter || 'Legal services'}`.slice(0, 300) },
  }, conn.data.account)
  await db.from('engagement_packets').update({ stripe_session_id: session.id }).eq('id', p.id)
  return json({ url: session.url })
}

/** Asks for the payment from the ticket (when the automation didn't, e.g. Stripe was connected later). */
async function requestPaymentNow(req: Request, b: { packet_id?: string; firm_id?: string }) {
  const me = await caller(req, b.firm_id)
  const { data: mine } = await me.db.from('engagement_packets').select('id').eq('id', b.packet_id ?? '').eq('firm_id', me.firmId).maybeSingle()
  if (!mine) throw new HttpError(404, 'Those documents weren’t found')
  const db = admin()
  const { data: p } = await db.from('engagement_packets').select(PACKET_COLS).eq('id', mine.id).single<Packet>()
  if (!p || p.status !== 'signed' || !p.link_version) throw new HttpError(409, 'The client has to sign online first')
  if (p.payment_status !== 'none') throw new HttpError(409, p.payment_status === 'paid' ? 'This is already paid' : 'The payment link was already sent')
  await requestPayment(db, p, true)
  const { data: after } = await db.from('engagement_packets').select('payment_status').eq('id', p.id).single()
  if (after?.payment_status !== 'requested') throw new HttpError(409, 'The payment link wasn’t sent: see the ticket’s timeline for why')
  return json({ ok: true })
}

handle(async req => {
  const b = await body<{ action?: string; packet_id?: string; firm_id?: string; token?: string; name?: string; agree?: boolean }>(req)
  switch (b.action) {
    case 'send': return await send(req, b)
    case 'view': return await view(b)
    case 'pdf': return await pdf(b)
    case 'sign': return await sign(req, b)
    case 'remind': return await remind(req)
    case 'pay': return await pay(b)
    case 'request_payment': return await requestPaymentNow(req, b)
    default: throw new HttpError(400, 'Unknown action')
  }
})
