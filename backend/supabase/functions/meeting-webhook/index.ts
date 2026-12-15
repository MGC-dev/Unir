// Calendly and Fireflies call this. No login: each firm's address carries a random key (?k=), and each call is checked.
//   POST ?src=calendly&k=…   invitee.created / invitee.canceled, signed with the firm's Calendly signing key
//   POST ?src=fireflies&k=…  meeting.transcribed (V2) or "Transcription completed" (V1). Signed when the firm set a
//                            signing secret in Fireflies; either way we only act on the transcript we fetch ourselves
//                            from the firm's own Fireflies account, so a forged call can't inject anything.
//   POST ?src=test + x-runner-secret { meeting_id, transcript }   MGC only: runs the automation on a given transcript
// A booking creates or finds the ticket. A transcript is matched to the ticket and handed to the automation, which
// runs after we answer (Fireflies wants a reply within 30 seconds).
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { HttpError, admin, json } from '../_shared/core.ts'
import { activity, automationOf, memberEmails, moveStage } from '../_shared/esign.ts'
import { isConsult, processMeeting } from '../_shared/automation.ts'
import { hmacHex, verifySigned } from '../_shared/stripe.ts'
import type { LeadRow } from '../_shared/messaging.ts'

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined
const later = (p: Promise<unknown>) => { if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(p); else p.catch(console.error) }
const HOUR = 36e5

interface Conn { firm_id: string; provider: string; data: Record<string, string>; connected_by: string | null }

/* ---------- Calendly ---------- */

interface Invitee {
  uri: string; name: string; email: string; text_reminder_number?: string | null; status?: string
  questions_and_answers?: { question: string; answer: string }[]
  scheduled_event?: { uri: string; name: string; start_time: string; end_time: string; event_memberships?: { user_email?: string; user_name?: string }[] }
}

const phoneFrom = (inv: Invitee) => inv.text_reminder_number
  || inv.questions_and_answers?.find(q => /phone|mobile|cell|number/i.test(q.question) && /\d{6,}/.test(q.answer.replace(/\D/g, '')))?.answer || ''

async function calendly(db: SupabaseClient, c: Conn, raw: string, req: Request) {
  if (!c.data.signing_key || !(await verifySigned(req.headers.get('calendly-webhook-signature'), raw, c.data.signing_key, 180))) throw new HttpError(401, 'Bad signature')
  const evt = JSON.parse(raw) as { event: string; payload: Invitee }
  const inv = evt.payload, se = inv?.scheduled_event
  if (!inv?.uri || !se) return json({ ignored: true })
  const firmId = c.firm_id
  const email = (inv.email ?? '').trim().toLowerCase()

  if (evt.event === 'invitee.canceled') {
    const { data: m } = await db.from('meetings').update({ status: 'canceled' }).eq('calendly_invitee', inv.uri).select('id, lead_id, starts_at').maybeSingle()
    if (m?.lead_id) {
      await db.from('tasks').delete().eq('lead_id', m.lead_id).eq('type', 'meeting').eq('due_at', m.starts_at).eq('done', false)
      await activity(db, { firm_id: firmId, lead_id: m.lead_id }, { type: 'meeting', cls: 'bad', title: 'Consultation cancelled in Calendly', text: `${se.name}, ${new Date(se.start_time).toUTCString()}.` })
    }
    return json({ ok: true })
  }
  if (evt.event !== 'invitee.created') return json({ ignored: true })

  const auto = await automationOf(db, firmId)
  const consult = isConsult(auto, se.name)
  // The firm member hosting the call owns the ticket; else whoever connected Calendly.
  const hostEmail = se.event_memberships?.[0]?.user_email?.toLowerCase()
  let owner = c.connected_by
  if (hostEmail) {
    const hit = (await memberEmails(db, firmId)).find(u => u.email === hostEmail)
    if (hit) owner = hit.user_id
  }

  // The ticket: the newest one with this email, or a new one.
  let lead: LeadRow | null = null
  if (email) lead = (await db.from('leads').select('*').eq('firm_id', firmId).ilike('email', email).neq('stage', 'lost').order('created_at', { ascending: false }).limit(1).maybeSingle<LeadRow>()).data
  const qa = (inv.questions_and_answers ?? []).filter(q => q.answer?.trim())
  const notes = qa.map(q => `${q.question}: ${q.answer}`).join('\n')
  if (!lead) {
    const { data, error } = await db.from('leads').insert({
      firm_id: firmId, name: inv.name || email || 'Calendly booking', email, phone: phoneFrom(inv), source: 'calendly', stage: consult ? 'consult' : 'contacted',
      owner_id: owner, notes: notes ? `From the Calendly booking:\n${notes}` : '',
    }).select('*').single<LeadRow>()
    if (error || !data) throw new HttpError(500, error?.message ?? 'Could not add the ticket')
    lead = data
    await activity(db, { firm_id: firmId, lead_id: lead.id }, { type: 'enquiry', cls: 'auto', title: 'Booked a consultation in Calendly', text: `${se.name}. Added as a new ticket.` })
  } else {
    const fill: Record<string, unknown> = {}
    if (!lead.phone && phoneFrom(inv)) fill.phone = phoneFrom(inv)
    if (!lead.owner_id && owner) fill.owner_id = owner
    if (Object.keys(fill).length) await db.from('leads').update(fill).eq('id', lead.id)
    if (consult && (lead.stage === 'new' || lead.stage === 'contacted')) await moveStage(db, lead, 'consult', 'Moved to Consultation', 'They booked a consultation in Calendly.')
  }

  const { error: mErr } = await db.from('meetings').upsert({
    firm_id: firmId, lead_id: lead.id, calendly_event: se.uri, calendly_invitee: inv.uri, event_type: se.name, is_consult: consult,
    title: se.name, starts_at: se.start_time, ends_at: se.end_time, invitee_name: inv.name, invitee_email: email || null, invitee_phone: phoneFrom(inv) || null,
    answers: qa, status: 'booked',
  }, { onConflict: 'calendly_invitee' })
  if (mErr) throw new HttpError(500, mErr.message)
  await db.from('tasks').insert({ firm_id: firmId, type: 'meeting', title: `${se.name}: ${lead.name}`, due_at: se.start_time, assigned_to: lead.owner_id ?? owner, lead_id: lead.id, notes })
  await activity(db, { firm_id: firmId, lead_id: lead.id }, { type: 'meeting', cls: 'auto', title: `${consult ? 'Consultation' : 'Meeting'} booked: ${se.name}`,
    text: `${new Date(se.start_time).toUTCString()}${notes ? `\n\n${notes}` : ''}` })
  return json({ ok: true, lead_id: lead.id })
}

/* ---------- Fireflies ---------- */

interface FfTranscript {
  id: string; title: string; date: number | null; organizer_email: string | null; participants: string[] | null
  meeting_attendees: { email?: string | null; name?: string | null; displayName?: string | null }[] | null
  summary: { overview?: string | null; action_items?: string | null } | null
  sentences: { speaker_name?: string | null; text?: string | null }[] | null
}

async function fireflies(db: SupabaseClient, c: Conn, raw: string, req: Request) {
  // Fireflies only signs when the firm set a signing secret there.
  const sig = req.headers.get('x-hub-signature')
  if (sig && c.data.secret) {
    const want = `sha256=${await hmacHex(c.data.secret, raw)}`
    if (sig.trim().toLowerCase() !== want) throw new HttpError(401, 'Bad signature')
  }
  const evt = JSON.parse(raw) as { event?: string; eventType?: string; meeting_id?: string; meetingId?: string }
  const id = evt.meeting_id ?? evt.meetingId
  const kind = evt.event ?? evt.eventType ?? ''
  if (!id || !/transcribed|transcription completed/i.test(kind)) return json({ ignored: true })
  const { data: seen } = await db.from('meetings').select('id').eq('fireflies_id', id).maybeSingle()
  if (seen) return json({ ok: true, duplicate: true })
  later(handleTranscript(db, c, id))
  return json({ ok: true })
}

async function handleTranscript(db: SupabaseClient, c: Conn, id: string) {
  const res = await fetch('https://api.fireflies.ai/graphql', {
    method: 'POST', headers: { Authorization: `Bearer ${c.data.api_key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: `query T($id: String!) { transcript(id: $id) { id title date organizer_email participants
      meeting_attendees { email name displayName } summary { overview action_items } sentences { speaker_name text } } }`, variables: { id } }),
  })
  const body = await res.json().catch(() => ({}))
  const t = body?.data?.transcript as FfTranscript | undefined
  if (!res.ok || !t) { console.error('fireflies fetch failed', id, body?.errors ?? res.status); return }
  const firmId = c.firm_id

  // Who was on the call, other than the firm.
  const ours = new Set<string>((await memberEmails(db, firmId)).map(u => u.email))
  if (t.organizer_email) ours.add(t.organizer_email.toLowerCase())
  const emails = [...new Set([...(t.participants ?? []), ...(t.meeting_attendees ?? []).map(a => a.email ?? '')]
    .flatMap(e => String(e).split(',')).map(e => e.trim().toLowerCase()).filter(e => e.includes('@') && !ours.has(e)))]
  const when = t.date ? new Date(t.date) : new Date()

  // The booking this call belongs to: a Calendly consultation with one of these people, around this time.
  const { data: booked } = await db.from('meetings').select('id, lead_id, invitee_email, starts_at, fireflies_id')
    .eq('firm_id', firmId).is('fireflies_id', null).in('status', ['booked'])
    .gte('starts_at', new Date(+when - 12 * HOUR).toISOString()).lte('starts_at', new Date(+when + 12 * HOUR).toISOString())
  const meeting = (booked ?? []).find(m => m.invitee_email && emails.includes(m.invitee_email.toLowerCase()))
  // No booking: an open ticket with one of these emails.
  let leadId = meeting?.lead_id ?? null
  if (!meeting && emails.length) {
    const { data: l } = await db.from('leads').select('id').eq('firm_id', firmId).in('email', emails).neq('stage', 'lost').order('created_at', { ascending: false }).limit(1).maybeSingle()
    leadId = l?.id ?? null
  }

  const text = (t.sentences ?? []).map(s => `${s.speaker_name ?? 'Speaker'}: ${s.text ?? ''}`).join('\n')
  const fields = { fireflies_id: t.id, title: t.title ?? '', status: 'transcribed' }
  let meetingId: string
  if (meeting) {
    await db.from('meetings').update(fields).eq('id', meeting.id)
    meetingId = meeting.id
  } else {
    const { data, error } = await db.from('meetings').insert({ firm_id: firmId, lead_id: leadId, starts_at: when.toISOString(), invitee_email: emails[0] ?? null, ...fields }).select('id').single()
    if (error || !data) { console.error('meeting insert failed', error); return }
    meetingId = data.id
  }
  await processMeeting(db, meetingId, {
    title: t.title ?? 'Call', date: when.toISOString(), overview: t.summary?.overview ?? undefined, actionItems: t.summary?.action_items ?? undefined, text,
  })
}

Deno.serve(async req => {
  if (req.method !== 'POST') return json({ error: 'Use POST' }, 405)
  try {
    const url = new URL(req.url)
    const src = url.searchParams.get('src'), k = url.searchParams.get('k') ?? ''
    const db = admin()
    // MGC only (the runner secret): run the automation on a meeting with a given transcript, to test or replay it
    // without a real call. POST ?src=test { meeting_id, transcript: { title, text, overview? } }
    if (src === 'test') {
      const { data: ok } = await db.rpc('check_runner_secret', { t: req.headers.get('x-runner-secret') ?? '' })
      if (!ok) throw new HttpError(401, 'Not allowed')
      const b = await req.json() as { meeting_id?: string; transcript?: { title?: string; text?: string; overview?: string } }
      if (!b.meeting_id || !b.transcript?.text) throw new HttpError(400, 'Send meeting_id and transcript.text')
      return json(await processMeeting(db, b.meeting_id, { title: b.transcript.title ?? 'Test call', text: b.transcript.text, overview: b.transcript.overview }) ?? {})
    }
    if (!/^[0-9a-f]{36}$/.test(k) || (src !== 'calendly' && src !== 'fireflies')) throw new HttpError(404, 'Unknown address')
    const { data: c } = await db.from('connector_secrets').select('firm_id, provider, data, connected_by').eq('hook', k).eq('provider', src).maybeSingle<Conn>()
    if (!c) throw new HttpError(404, 'Unknown address')
    const raw = await req.text()
    return src === 'calendly' ? await calendly(db, c, raw, req) : await fireflies(db, c, raw, req)
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500
    if (status >= 500) console.error(e)
    return json({ error: e instanceof Error ? e.message : 'Something went wrong' }, status)
  }
})
