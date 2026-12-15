// After a consultation call: the firm's agent reads the transcript together with the Calendly booking, takes out the
// client's details, the services agreed and what each contract document needs, then prepares the contract. With
// "Review before sending" on it waits on the ticket as a draft; otherwise it goes straight out for signature.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { audit, env } from './core.ts'
import type { FirmRow, LeadRow } from './messaging.ts'
import type { PacketItem } from './contract.ts'
import { type Automation, type Packet, PACKET_COLS, activity, automationOf, formatMoney, moveStage, sendLink, tellOwner } from './esign.ts'

const MODELS: Record<string, string> = {
  fast: Deno.env.get('MODEL_FAST') || 'claude-haiku-5-5',
  balanced: Deno.env.get('MODEL_BALANCED') || 'claude-sonnet-5-5',
  advanced: Deno.env.get('MODEL_ADVANCED') || 'claude-opus-5-5',
}
/** Stages where a new contract still makes sense. */
const BEFORE_CONTRACT = ['new', 'contacted', 'consult']
const SOURCES: Record<string, string> = { web: 'Website form', email: 'Email', text: 'Text', manual: 'Phone or walk-in', referral: 'Referral', ads: 'Google Ads', calendly: 'Calendly booking' }

interface DocField { id: string; label: string; source: string; kind: string; required?: boolean }
interface Doc { id: string; name: string; active: boolean; fields: DocField[] }
interface Service { id: string; name: string; practice: string; description: string; pricing_model: string; price: number; retainer: number }
export interface Meeting {
  id: string; firm_id: string; lead_id: string | null; title: string; starts_at: string | null; event_type: string | null; is_consult: boolean
  invitee_name: string | null; invitee_email: string | null; invitee_phone: string | null; answers: { question: string; answer: string }[]; status: string
}
export interface Transcript { title: string; date?: string | null; overview?: string; actionItems?: string; text: string }

/** What the agent hands back. */
interface Extracted {
  proceed: boolean
  reason: string
  summary: string
  client: { name?: string; email?: string; phone?: string; matter?: string; practice?: string }
  service_ids: string[]
  documents: { document_id: string; values: { field_id: string; value: string }[] }[]
}

/**
 * The answer's shape, enforced by structured outputs (output_config.format). Every field is required and every object
 * closed, as strict schemas need: values that weren't said come back as "".
 */
const str = { type: 'string' }
const SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['proceed', 'reason', 'summary', 'client', 'service_ids', 'documents'],
  properties: {
    proceed: { type: 'boolean', description: 'true if the client agreed (or clearly wants) to go ahead with the firm, so a contract should be sent. false if they declined, were undecided, the call was not a consultation with this client, or there is too little to go on.' },
    reason: { type: 'string', description: 'One sentence: why proceed is true or false.' },
    summary: { type: 'string', description: 'A short factual summary of the call for the ticket (3–6 sentences): the matter, what was agreed, fees discussed, next steps.' },
    client: { type: 'object', additionalProperties: false, required: ['name', 'email', 'phone', 'matter', 'practice'],
      description: 'The client’s details as stated in the call or booking; "" for anything not stated.',
      properties: { name: { type: 'string', description: 'Full legal name' }, email: str, phone: str,
        matter: { type: 'string', description: 'A short name for the matter, e.g. "Divorce with children"' }, practice: { type: 'string', description: 'Practice area' } } },
    service_ids: { type: 'array', items: str, description: 'Ids of the firm’s services the client agreed to take. Only ids from the services list.' },
    documents: { type: 'array', description: 'For each contract document, the values of its inputs that you can fill from the call or booking.', items: {
      type: 'object', additionalProperties: false, required: ['document_id', 'values'], properties: {
        document_id: str,
        values: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['field_id', 'value'], properties: { field_id: str, value: str } } },
      } } },
  },
}

/** The value an input gets from the ticket (the same rules as sending from the portal). */
function fromTicket(f: DocField, lead: LeadRow, firm: FirmRow, owner: string, services: string, currency: string) {
  switch (f.source) {
    case 'name': return lead.name
    case 'email': return lead.email
    case 'phone': return lead.phone
    case 'matter': return lead.matter
    case 'practice': return lead.practice
    case 'fee': return formatMoney(Number(lead.value), currency)
    case 'owner': return owner
    case 'source': return SOURCES[lead.source] ?? lead.source
    case 'services': return services
    case 'today': return new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
    case 'firm': return firm.name
    default: return ''
  }
}

async function ask(model: string, system: string, user: string): Promise<{ out: Extracted; usage: { input_tokens?: number; output_tokens?: number }; model: string }> {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': env('ANTHROPIC_API_KEY'), 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model, max_tokens: 16000, system, messages: [{ role: 'user', content: user }], output_config: { format: { type: 'json_schema', schema: SCHEMA } } }),
  })
  const data = await res.json()
  if (!res.ok) throw new Error(`Claude: ${data?.error?.message ?? res.statusText}`)
  if (data.stop_reason === 'refusal') throw new Error('Claude declined to read this call')
  if (data.stop_reason === 'max_tokens') throw new Error('The call was too long to read in one go')
  const text = (data.content ?? []).filter((b: { type: string }) => b.type === 'text').map((b: { text: string }) => b.text).join('')
  let out: Extracted
  try { out = JSON.parse(text) } catch { throw new Error('Claude did not return the contract details') }
  return { out, usage: data.usage ?? {}, model: data.model ?? model }
}

const setMeeting = (db: SupabaseClient, id: string, patch: Record<string, unknown>) => db.from('meetings').update(patch).eq('id', id)

/**
 * Prepares (and maybe sends) the contract for a meeting whose transcript has arrived. Notes every outcome on the
 * meeting and the ticket; never throws.
 */
export async function processMeeting(db: SupabaseClient, meetingId: string, t: Transcript) {
  const { data: m } = await db.from('meetings').select('*').eq('id', meetingId).single<Meeting>()
  if (!m) return
  const skip = async (note: string, extra: Record<string, unknown> = {}) => { await setMeeting(db, m.id, { status: 'skipped', note, ...extra }); return { status: 'skipped', note } }
  try {
    const auto = await automationOf(db, m.firm_id)
    if (!auto?.enabled) return await skip('The automation is switched off.')
    if (!m.lead_id) return await skip('No ticket matches anyone on this call.')
    if (!m.is_consult) return await skip('Not a consultation event type.')

    const [{ data: lead }, { data: firm }, { data: docsRaw }, { data: svcRaw }, { data: open }, { data: bot }] = await Promise.all([
      db.from('leads').select('*').eq('id', m.lead_id).single<LeadRow>(),
      db.from('firms').select('*').eq('id', m.firm_id).single<FirmRow>(),
      db.from('documents').select('id, name, active, fields').eq('firm_id', m.firm_id).in('id', auto.documents.length ? auto.documents : ['00000000-0000-0000-0000-000000000000']),
      db.from('services').select('id, name, practice, description, pricing_model, price, retainer').eq('firm_id', m.firm_id).eq('active', true),
      db.from('engagement_packets').select('id, status').eq('lead_id', m.lead_id).in('status', ['draft', 'sent', 'signed']).limit(1),
      auto.bot_id ? db.from('bots').select('id, name, instructions, model, active').eq('id', auto.bot_id).maybeSingle() : Promise.resolve({ data: null }),
    ])
    if (!lead || !firm) return await skip('The ticket was removed.')
    const docs = ((docsRaw ?? []) as Doc[]).filter(d => d.active)
    const services = (svcRaw ?? []) as Service[]

    // The call summary goes on the ticket whatever happens next.
    const reasonNot = open?.length ? 'The ticket already has documents out for signature.'
      : !BEFORE_CONTRACT.includes(lead.stage) ? `The ticket is already at ${lead.stage}.`
      : !docs.length ? 'No contract documents are chosen in Settings → Automation (or they aren’t active).' : null

    const { data: owner } = lead.owner_id ? await db.from('firm_members').select('full_name').eq('firm_id', m.firm_id).eq('user_id', lead.owner_id).maybeSingle() : { data: null }
    const system = [
      `You work for ${firm.name}, a law firm. A consultation call with a prospective client has just ended. Read the booking details and the call transcript, then answer with the contract details.`,
      bot?.instructions?.trim() ? `Your standing instructions from the firm (follow them where they apply):\n${bot.instructions}` : '',
      'Only use facts stated in the booking or the call. Never invent names, amounts, dates, addresses or ID numbers: leave a value out if it was not said. Use the client’s full legal name if they gave it. Amounts as plain numbers with the currency, e.g. "5,000 USD" or "R 5 000".',
      'Pick services only from the firm’s services list, by id, and only ones the client agreed to.',
    ].filter(Boolean).join('\n\n')
    const user = [
      `# Ticket\n${JSON.stringify({ name: lead.name, email: lead.email, phone: lead.phone, matter: lead.matter, practice: lead.practice, stage: lead.stage, notes: lead.notes })}`,
      `# Booking (Calendly)\n${JSON.stringify({ event: m.event_type, starts_at: m.starts_at, name: m.invitee_name, email: m.invitee_email, phone: m.invitee_phone, answers: m.answers })}`,
      `# The firm's services\n${JSON.stringify(services.map(s => ({ id: s.id, name: s.name, practice: s.practice, description: s.description, pricing: s.pricing_model, price: s.price, retainer: s.retainer })))}`,
      `# Contract documents and their inputs\n${JSON.stringify(docs.map(d => ({ document_id: d.id, name: d.name, inputs: d.fields.map(f => ({ field_id: f.id, label: f.label, kind: f.kind, filled_from_ticket: f.source !== 'manual', required: !!f.required })) })))}`,
      `# Call: ${t.title}${t.date ? ` (${t.date})` : ''}`,
      t.overview ? `## Notetaker summary\n${t.overview}` : '',
      t.actionItems ? `## Action items\n${t.actionItems}` : '',
      `## Transcript\n${t.text.slice(0, 120_000)}`,
    ].filter(Boolean).join('\n\n')

    const model = MODELS[bot?.model ?? 'balanced'] ?? MODELS.balanced
    const { out, usage, model: used } = await ask(model, system, user)
    await audit({ firmId: m.firm_id, actorType: bot ? 'agent' : 'system', botId: bot?.id, action: 'automation.meeting.read', table: 'meetings', recordId: m.id,
      meta: { model: used, input_tokens: usage.input_tokens, output_tokens: usage.output_tokens, proceed: out.proceed } })
    if (bot) await db.rpc('bump_bot_runs', { p_bot: bot.id })

    await activity(db, { firm_id: m.firm_id, lead_id: lead.id }, { type: 'meeting', cls: 'auto', title: 'Consultation call summarised', text: `${out.summary}${bot ? `\n\nRead by ${bot.name}.` : ''}` })
    const extracted = { ...out }
    if (reasonNot) return await skip(reasonNot, { summary: out.summary, extracted })
    if (!out.proceed) {
      await activity(db, { firm_id: m.firm_id, lead_id: lead.id }, { type: 'auto', cls: 'bad', title: 'No contract sent after the call', text: out.reason })
      return await skip(out.reason, { summary: out.summary, extracted })
    }

    // Fill gaps on the ticket from the call (never overwrite what someone typed in).
    const c = out.client ?? {}
    const patch: Record<string, unknown> = {}
    if (c.email && !lead.email && /^\S+@\S+\.\S+$/.test(c.email)) patch.email = c.email.trim()
    if (c.phone && !lead.phone) patch.phone = c.phone.trim()
    if (c.matter && !lead.matter) patch.matter = c.matter.trim()
    if (c.practice && !lead.practice) patch.practice = c.practice.trim()
    const picked = (out.service_ids ?? []).filter(id => services.some(s => s.id === id))
    const { data: has } = await db.from('lead_services').select('service_id').eq('lead_id', lead.id)
    if (picked.length && !has?.length) {
      await db.from('lead_services').insert(picked.map(id => ({ lead_id: lead.id, service_id: id, firm_id: m.firm_id })))
      patch.value = picked.reduce((sum, id) => sum + Number(services.find(s => s.id === id)!.price), 0)
    }
    if (Object.keys(patch).length) { await db.from('leads').update(patch).eq('id', lead.id); Object.assign(lead, patch) }
    const chosen = (has?.length ? has.map(h => h.service_id) : picked).map(id => services.find(s => s.id === id)?.name).filter(Boolean).join(', ')

    // The documents, filled in: from the ticket where the input says so, otherwise from the call.
    const missing: string[] = []
    const items: PacketItem[] = docs.map(d => {
      const said = new Map((out.documents ?? []).find(x => x.document_id === d.id)?.values?.map(v => [v.field_id, String(v.value ?? '').trim()]) ?? [])
      const values: Record<string, string> = {}
      for (const f of d.fields) {
        const v = f.source === 'manual' ? (said.get(f.id) ?? '') : fromTicket(f, lead, firm, owner?.full_name ?? '', chosen, auto.currency) || (said.get(f.id) ?? '')
        values[f.id] = v
        if (f.required && !v) missing.push(`${d.name}: ${f.label}`)
      }
      return { templateId: d.id, name: d.name, values }
    })

    const { data: made, error } = await db.from('engagement_packets').insert({
      firm_id: m.firm_id, lead_id: lead.id, status: 'draft', items, auto: true, meeting_id: m.id,
    }).select(PACKET_COLS).single<Packet>()
    if (error || !made) throw new Error(error?.message ?? 'Could not save the contract')
    await setMeeting(db, m.id, { packet_id: made.id, summary: out.summary, extracted })
    if (lead.stage === 'new' || lead.stage === 'contacted') await moveStage(db, lead, 'consult', 'Moved to Consultation', 'The consultation call took place.')

    if (auto.review_first || missing.length) {
      const why = missing.length ? `Some required inputs weren’t said on the call: ${missing.join('; ')}. Fill them in, then send.` : 'Check it, then send it to the client from the ticket.'
      await activity(db, made, { type: 'doc', cls: 'auto', title: 'Contract ready for review', text: `${items.map(i => i.name).join(', ')}, prepared from the call. ${why}` })
      await setMeeting(db, m.id, { status: 'drafted', note: missing.length ? `Missing: ${missing.join('; ')}` : null })
      await tellOwner(db, firm, lead, `Contract ready to check: ${lead.name}`, `The contract for ${lead.name} was prepared from today’s consultation call.\n\n${why}\n\nCall summary:\n${out.summary}`)
      return { status: 'drafted' }
    }
    const r = await sendLink(db, made, null)
    await setMeeting(db, m.id, { status: r.status === 'sent' ? 'sent' : 'failed', note: r.status === 'sent' ? null : r.reason })
    return { status: r.status }
  } catch (e) {
    console.error('meeting automation failed', m.id, e)
    const note = e instanceof Error ? e.message : 'Something went wrong'
    await setMeeting(db, m.id, { status: 'failed', note })
    if (m.lead_id) await activity(db, { firm_id: m.firm_id, lead_id: m.lead_id }, { type: 'auto', cls: 'bad', title: 'Couldn’t prepare the contract from the call', text: note })
    return { status: 'failed', note }
  }
}

/** Whether a Calendly event type counts as a consultation for this firm. */
export const isConsult = (auto: Automation | null, eventType: string) =>
  !auto?.consult_events?.length || auto.consult_events.some(n => eventType.toLowerCase().includes(n.toLowerCase().trim()))
