// Built-in e-signature: the client gets a private link by email, opens the signing page in the portal (/sign/<token>),
// checks the filled documents, types their name and signs. The signed PDF is kept with a record of the signature,
// the ticket moves to Signed, and the client and the ticket's owner get an email.
//
//   POST { action: 'send', packet_id, firm_id? }   (signed in)    emails the link; sending again makes the old link stop working
//   POST { action: 'view', token }                 (public)       what the signing page shows; marks the documents as opened
//   POST { action: 'pdf', token }                  (public)       the documents as a PDF (the signed copy once signed)
//   POST { action: 'sign', token, name, agree }    (public)       signs
//   POST { action: 'remind' } + x-runner-secret    (pg_cron)      reminder emails for links not signed after 3 days (at most 2)
// Deploy with verify_jwt = false: clients have no login. The link's token is the key: an HMAC of the packet id and its
// link_version, signed with the sign_link_secret in Vault, so links are never stored.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { HttpError, admin, audit, body, caller, env, handle, json } from '../_shared/core.ts'
import { type FirmRow, type LeadRow, brandOf, emailBlocked, fromAddress, renderEmail, sendEmail } from '../_shared/messaging.ts'
import { type PacketItem, buildPacket, loadDocs, sha256 } from '../_shared/contract.ts'
import { toBase64 } from '../_shared/pdf.ts'

const LINK_DAYS = 30
const REMIND_AFTER_DAYS = 3
const MAX_REMINDERS = 2
const EARLY_STAGES = ['new', 'contacted', 'consult', 'contract']
const DAY = 864e5

interface Packet {
  id: string; firm_id: string; lead_id: string; status: string; items: PacketItem[]; sent_at: string; signed_at: string | null; signed_by: string | null
  link_version: number; link_expires_at: string | null; sent_to: string | null; reminders: number; viewed_at: string | null; signed_file_path: string | null
}
const PACKET_COLS = 'id, firm_id, lead_id, status, items, sent_at, signed_at, signed_by, link_version, link_expires_at, sent_to, reminders, viewed_at, signed_file_path'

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
async function tokenFor(db: SupabaseClient, packetId: string, version: number) {
  return `${packetId.replace(/-/g, '')}.${await mac(db, packetId, version)}`
}
const linkFor = (token: string) => `${env('SITE_URL').replace(/\/$/, '')}/sign/${token}`
const same = (a: string, b: string) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0 }

/** The packet a link points at, if the link is genuine, current and not expired. */
async function fromToken(db: SupabaseClient, token: unknown): Promise<Packet> {
  const m = typeof token === 'string' ? token.match(/^([0-9a-f]{32})\.([A-Za-z0-9_-]{43})$/) : null
  if (!m) throw new HttpError(404, 'This signing link isn’t complete. Open it from the email again.')
  const h = m[1], id = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
  const { data: p } = await db.from('engagement_packets').select(PACKET_COLS).eq('id', id).maybeSingle<Packet>()
  if (!p || !p.link_version || !same(await mac(db, p.id, p.link_version), m[2])) throw new HttpError(404, 'This signing link isn’t valid any more. A newer link may have been sent: check your email, or contact the firm.')
  if (p.status === 'void') throw new HttpError(410, 'These documents were withdrawn. Contact the firm if you think this is a mistake.')
  // Signed copies stay available from the same link; unsigned links expire.
  if (p.status !== 'signed' && p.link_expires_at && Date.parse(p.link_expires_at) < Date.now()) throw new HttpError(410, 'This signing link has expired. Contact the firm for a new one.')
  return p
}

/* ---------- shared ---------- */

const first = (name: string) => name.trim().split(/\s+/)[0] || name
const docNames = (items: PacketItem[]) => {
  const n = items.map(i => i.name)
  return n.length <= 1 ? (n[0] ?? 'your documents') : `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`
}
async function context(db: SupabaseClient, p: Packet) {
  const [{ data: lead }, { data: firm }] = await Promise.all([
    db.from('leads').select('*').eq('id', p.lead_id).single<LeadRow>(),
    db.from('firms').select('*').eq('id', p.firm_id).single<FirmRow>(),
  ])
  if (!lead || !firm) throw new HttpError(404, 'These documents are no longer available')
  return { lead, firm }
}

/** Emails the client and records it in Messages. Returns how it went. */
async function emailClient(db: SupabaseClient, firm: FirmRow, lead: LeadRow, to: string, subject: string, text: string, opts: { action?: { label: string; url: string }; attachments?: { filename: string; content: string }[]; by?: string | null; packetId: string }) {
  const blocked = emailBlocked(firm)
  let providerId: string | null = null, error: string | null = blocked
  if (!blocked) {
    const designed = renderEmail(brandOf(firm), text, { action: opts.action })
    try {
      providerId = await sendEmail({ from: fromAddress(firm), to, subject, text: designed.text, html: designed.html, attachments: opts.attachments, tags: [{ name: 'firm', value: firm.id }, { name: 'packet', value: opts.packetId }] })
    } catch (e) { error = e instanceof Error ? e.message : 'Send failed' }
  }
  const status = providerId ? 'sent' : blocked ? 'held' : 'failed'
  await db.from('messages').insert({
    firm_id: firm.id, lead_id: lead.id, channel: 'Email', status, provider: 'resend', provider_id: providerId, to_address: to,
    from_address: firm.domain ? fromAddress(firm) : null, subject, body: opts.action ? `${text}\n\n${opts.action.label}: [private signing link]` : text, error, created_by: opts.by ?? null,
  })
  return { status, error }
}

const activity = (db: SupabaseClient, p: Packet, a: { type: string; cls?: string; title: string; text?: string; by?: string | null }) =>
  db.from('lead_activities').insert({ firm_id: p.firm_id, lead_id: p.lead_id, type: a.type, cls: a.cls ?? '', title: a.title, text: a.text ?? null, created_by: a.by ?? null })

const pdfHeaders = {
  'Access-Control-Allow-Origin': Deno.env.get('ALLOWED_ORIGIN') ?? '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Content-Type': 'application/pdf',
  'Cache-Control': 'private, no-store',
}

/* ---------- actions ---------- */

/** Emails the signing link (again). The firm's own email domain must be verified, or the email is held. */
async function send(req: Request, b: { packet_id?: string; firm_id?: string }) {
  const me = await caller(req, b.firm_id)
  if (!b.packet_id) throw new HttpError(400, 'Send packet_id')
  // Read as the caller first, so row level security proves the packet is in their firm.
  const { data: mine } = await me.db.from('engagement_packets').select('id').eq('id', b.packet_id).eq('firm_id', me.firmId).maybeSingle()
  if (!mine) throw new HttpError(404, 'Those documents weren’t found')
  const db = admin()
  const { data: p } = await db.from('engagement_packets').select(PACKET_COLS).eq('id', b.packet_id).single<Packet>()
  if (!p) throw new HttpError(404, 'Those documents weren’t found')
  if (p.status === 'signed') throw new HttpError(409, 'These documents are already signed')
  if (p.status === 'void') throw new HttpError(409, 'These documents were withdrawn')
  if (!p.items?.length) throw new HttpError(400, 'There are no documents to sign')
  const { lead, firm } = await context(db, p)
  if (!lead.email) throw new HttpError(400, `${lead.name} has no email address. Add one to the ticket first.`)

  const again = p.link_version > 0
  const version = p.link_version + 1
  const { error: upd } = await db.from('engagement_packets').update({
    link_version: version, link_expires_at: new Date(Date.now() + LINK_DAYS * DAY).toISOString(), sent_to: lead.email,
    last_emailed_at: new Date().toISOString(), reminders: 0,
  }).eq('id', p.id)
  if (upd) throw new HttpError(500, upd.message)

  const url = linkFor(await tokenFor(db, p.id, version))
  const subject = `Please review and sign: ${docNames(p.items)}`
  const text = `Hi ${first(lead.name)},\n\n${firm.name} has sent you ${p.items.length > 1 ? `${p.items.length} documents` : 'a document'} to review and sign: ${docNames(p.items)}.\n\nOpen the link below to read ${p.items.length > 1 ? 'them' : 'it'} and sign online. It takes a minute and works on your phone.\n\nThe link is private to you and works for ${LINK_DAYS} days.`
  const r = await emailClient(db, firm, lead, lead.email, subject, text, { action: { label: 'Review and sign', url }, by: me.user.id, packetId: p.id })

  if (r.status === 'sent') {
    if (again) await activity(db, p, { type: 'doc', cls: 'auto', title: 'Signing link sent again', text: `Emailed to ${lead.email} by ${me.name}. Earlier links no longer work.`, by: me.user.id })
  } else {
    await activity(db, p, { type: 'email', cls: 'bad', title: 'Signing link not sent', text: r.error ?? 'The email could not be sent', by: me.user.id })
  }
  await audit({ firmId: p.firm_id, actorType: 'user', actorId: me.user.id, action: `esign.link.${r.status}`, table: 'engagement_packets', recordId: p.id, meta: { to: lead.email, again } })
  if (r.status === 'failed') throw new HttpError(502, r.error ?? 'Send failed')
  return json({ status: r.status, reason: r.error, to: lead.email })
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
  if (EARLY_STAGES.includes(lead.stage)) {
    await db.from('leads').update({ stage: 'signed', lost_reason: null }).eq('id', lead.id)
    const now = at.toISOString()
    await db.from('tasks').update({ done: true, completed_at: now }).eq('lead_id', lead.id).eq('auto', true).eq('done', false)
    await activity(db, p, { type: 'stage', cls: 'good', title: 'Moved to Signed', text: 'Moved automatically when the client signed. Next step: request the retainer payment.' })
  }
  await audit({ firmId: p.firm_id, actorType: 'system', action: 'esign.signed', table: 'engagement_packets', recordId: p.id, meta: { lead_id: lead.id, signed_by: name, ip, hash } })

  // A copy for the client, and a note to the ticket's owner. Neither stops the signature if it fails.
  const attachment = [{ filename: `Signed - ${p.items.map(i => i.name).join(', ').slice(0, 80)}.pdf`, content: toBase64(bytes) }]
  try {
    await emailClient(db, firm, lead, p.sent_to ?? lead.email, `Signed: ${docNames(p.items)}`,
      `Hi ${first(lead.name)},\n\nThank you for signing ${docNames(p.items)}. Your signed copy is attached for your records.\n\n${firm.name} will be in touch about the next step.`,
      { attachments: attachment, packetId: p.id })
  } catch (e) { console.error('client copy failed', e) }
  try {
    if (lead.owner_id && !emailBlocked(firm)) {
      const { data: u } = await db.auth.admin.getUserById(lead.owner_id)
      const to = u?.user?.email
      if (to) {
        const designed = renderEmail(brandOf(firm), `${lead.name} signed ${docNames(p.items)} just now.\n\nThe ticket has moved to Signed and the signed copy is attached and saved on the ticket.`, { action: { label: 'Open the ticket', url: `${env('SITE_URL').replace(/\/$/, '')}/dashboard/pipeline` } })
        await sendEmail({ from: fromAddress(firm), to, subject: `${lead.name} signed`, text: designed.text, html: designed.html, attachments: attachment, tags: [{ name: 'firm', value: firm.id }] })
      }
    }
  } catch (e) { console.error('owner note failed', e) }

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
  return json({ checked: list?.length ?? 0, sent })
}

handle(async req => {
  const b = await body<{ action?: string; packet_id?: string; firm_id?: string; token?: string; name?: string; agree?: boolean }>(req)
  switch (b.action) {
    case 'send': return await send(req, b)
    case 'view': return await view(b)
    case 'pdf': return await pdf(b)
    case 'sign': return await sign(req, b)
    case 'remind': return await remind(req)
    default: throw new HttpError(400, 'Unknown action')
  }
})
