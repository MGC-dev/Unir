// Chat and Agents: answers a message with Claude, using the firm's own data. The general Chat only reads; agents can
// propose changes for a person to approve (approval is handled by chat-action), and learn their job from the chat:
// what the person tells them is saved as their instructions (update_instructions). With bot_id it answers as that agent: its instructions, model, and
// only the tools and actions switched on for it. Every message, the model used and its token counts are stored, and
// each exchange is written to the audit log.
// POST { message, conversation_id?, bot_id?, firm_id? }
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { HttpError, admin, audit, body, caller, env, handle, json } from '../_shared/core.ts'

const MODELS: Record<string, string> = {
  fast: Deno.env.get('MODEL_FAST') || 'claude-haiku-5-5',
  balanced: Deno.env.get('MODEL_BALANCED') || 'claude-sonnet-5-5',
  advanced: Deno.env.get('MODEL_ADVANCED') || 'claude-opus-5-5',
}
const ALL_TOOLS = ['leads', 'tasks', 'documents', 'campaigns', 'messages', 'services']
const STAGES = ['new', 'contacted', 'consult', 'contract', 'signed', 'payment', 'onboarding', 'delivered', 'lost']
const TOOL_STEP: Record<string, string> = { leads: 'Read leads', tasks: 'Read tasks', documents: 'Read documents', campaigns: 'Read campaigns', messages: 'Read messages', services: 'Read services' }

/** What the assistant can propose. Nothing happens until a person approves it in the chat. */
const ACTION_TOOLS: Record<string, { description: string; input_schema: Record<string, unknown> }> = {
  create_lead: { description: 'Propose adding a new enquiry to the pipeline.', input_schema: { type: 'object', required: ['name'], properties: {
    name: { type: 'string' }, phone: { type: 'string' }, email: { type: 'string' }, matter: { type: 'string' }, practice: { type: 'string' }, notes: { type: 'string' } } } },
  move_stage: { description: 'Propose moving a lead to another pipeline stage.', input_schema: { type: 'object', required: ['lead_name', 'stage'], properties: {
    lead_name: { type: 'string' }, stage: { type: 'string', enum: STAGES }, reason: { type: 'string', description: 'Why it was lost, when stage is lost' } } } },
  book_task: { description: 'Propose booking a call, meeting, follow-up, task or deadline.', input_schema: { type: 'object', required: ['title', 'due_at'], properties: {
    title: { type: 'string' }, type: { type: 'string', enum: ['task', 'call', 'meeting', 'follow_up', 'deadline'] }, due_at: { type: 'string', description: 'ISO 8601 date and time' },
    lead_name: { type: 'string' }, notes: { type: 'string' } } } },
  send_text: { description: 'Propose texting a lead.', input_schema: { type: 'object', required: ['lead_name', 'body'], properties: { lead_name: { type: 'string' }, body: { type: 'string' } } } },
  set_services: { description: 'Propose setting the services a lead takes, by service id.', input_schema: { type: 'object', required: ['lead_name', 'service_ids'], properties: {
    lead_name: { type: 'string' }, service_ids: { type: 'array', items: { type: 'string' } } } } },
}

/** Agents learn their job in their chat: this saves what they were told as their standing instructions, straight away. */
const LEARN_TOOL = {
  name: 'update_instructions',
  description: 'Save your standing instructions. Call it when the person tells you what your job is, how to behave, or asks you to change that ("from now on…"). Not for one-off requests.',
  input_schema: { type: 'object', required: ['instructions', 'description'], properties: {
    instructions: { type: 'string', description: 'Your complete new instructions, written to yourself: keep what still applies from the old ones and add or change what you were just told.' },
    description: { type: 'string', description: 'One short sentence saying what you are for, shown in the agents list.' },
  } },
}

/** Agents can run on their own: this sets when, and emails each report to the person asking (optionally as a PDF). */
const SCHEDULE_TOOL = {
  name: 'set_schedule',
  description: 'Set when you run on your own. At that time you follow your instructions with the firm data, and your answer is emailed from the firm’s address to the person you are talking with, optionally attached as a PDF. Call it when asked to send, report or check something regularly, or to stop.',
  input_schema: { type: 'object', required: ['enabled'], properties: {
    enabled: { type: 'boolean', description: 'false stops the schedule' },
    days: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 6 }, description: '0 = Sunday … 6 = Saturday. Every day: [0,1,2,3,4,5,6]. Weekdays: [1,2,3,4,5].' },
    time: { type: 'string', description: '24-hour local time, "HH:MM"' },
    timezone: { type: 'string', description: 'IANA time zone, e.g. Africa/Johannesburg for SAST. Default Africa/Johannesburg.' },
    pdf: { type: 'boolean', description: 'Attach the report to the email as a PDF' },
  } },
}
/** Agents set up the firm's meeting-to-onboarding automation from chat. */
const AUTOMATION_TOOL = {
  name: 'set_automation',
  description: 'Set up or change the firm’s automatic flow after consultations: when a Calendly-booked consultation call ends and Fireflies has the transcript, you read it, fill in the contract documents and send them for signature (or leave them for review); once signed the client gets a Stripe payment link; once paid the ticket moves to Onboarding and the client gets an onboarding email with the firm’s Calendly link. Only include what the person asked to set or change.',
  input_schema: { type: 'object', properties: {
    enabled: { type: 'boolean', description: 'Switch the whole flow on or off' },
    documents: { type: 'array', items: { type: 'string' }, description: 'Names of documents from the document library to send after the call' },
    review_first: { type: 'boolean', description: 'true: the contract waits on the ticket for a person to check and send. false: send it to the client straight away' },
    consult_events: { type: 'array', items: { type: 'string' }, description: 'Calendly event type names that count as consultations. Empty list: every booking' },
    payment: { type: 'boolean', description: 'Email a Stripe payment link once the client signs' },
    payment_amount: { type: 'string', enum: ['services', 'retainer'], description: 'Charge the services’ fees, or their retainers' },
    currency: { type: 'string', description: 'Three-letter currency code, e.g. usd, zar, gbp' },
    onboarding: { type: 'boolean', description: 'Email the onboarding booking link once paid' },
    onboarding_link: { type: 'string', description: 'The firm’s Calendly link for the onboarding call (https://…)' },
    onboarding_subject: { type: 'string', description: 'Subject of the onboarding email. May use {first}, {matter}, {firm}' },
    onboarding_message: { type: 'string', description: 'Body of the onboarding email (the booking button is added below it). May use {first}, {matter}, {firm}' },
  } },
}
const PROVIDER_NAMES: Record<string, string> = { calendly: 'Calendly', fireflies: 'Fireflies', stripe: 'Stripe' }

/** How the automation and its connections stand, for the agent to explain and set up. */
async function automationState(db: SupabaseClient, firmId: string) {
  const [{ data: auto }, { data: integ }, { data: docs }] = await Promise.all([
    db.from('firm_automations').select('*').eq('firm_id', firmId).maybeSingle(),
    db.from('integrations').select('provider, enabled, settings').eq('firm_id', firmId).in('provider', ['calendly', 'fireflies', 'stripe']),
    db.from('documents').select('id, name, active').eq('firm_id', firmId),
  ])
  const on = (p: string) => integ?.find(i => i.provider === p && i.enabled)
  const chosen = (auto?.documents ?? []).map((id: string) => docs?.find(d => d.id === id)?.name).filter(Boolean)
  const missing = ['calendly', 'fireflies', ...(auto?.payment_enabled !== false ? ['stripe'] : [])].filter(p => !on(p)).map(p => PROVIDER_NAMES[p])
  const text = [
    `Meeting-to-onboarding automation: ${auto?.enabled ? 'ON' : 'off'}.`,
    `Connected: ${['calendly', 'fireflies', 'stripe'].map(p => `${PROVIDER_NAMES[p]} ${on(p) ? 'yes' : 'no'}`).join(', ')}.${missing.length ? ` Still to connect (an admin does it in Integrations; never ask for keys or tokens in chat): ${missing.join(', ')}.` : ''}`,
    `Calendly event types: ${(on('calendly')?.settings?.event_types ?? []).join(', ') || 'unknown'}. Counted as consultations: ${auto?.consult_events?.length ? auto.consult_events.join(', ') : 'every booking'}.`,
    `Documents sent after the call: ${chosen.length ? chosen.join(', ') : 'none chosen'}. Library: ${(docs ?? []).map(d => `${d.name}${d.active ? '' : ' (inactive, needs a file)'}`).join(', ') || 'empty'}.`,
    `Review before sending: ${auto ? (auto.review_first ? 'yes' : 'no, sent straight away') : 'yes'}. Payment link after signing: ${auto?.payment_enabled === false ? 'off' : `on, ${auto?.payment_amount ?? 'services'} fees in ${(auto?.currency ?? 'usd').toUpperCase()}`}. Onboarding email: ${auto?.onboarding_enabled === false ? 'off' : `on, link ${auto?.onboarding_link || 'NOT SET'}`}.`,
  ].join('\n')
  return { auto, docs: docs ?? [], text, missing }
}

const DAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const daysText = (d: number[]) => { const s = [...d].sort().join(); return s === '0,1,2,3,4,5,6' ? 'every day' : s === '1,2,3,4,5' ? 'every weekday' : s === '0,6' ? 'every weekend' : 'every ' + d.map(i => DAY[i]).join(', ') }
/** How the agent's schedule reads to it and to the person. */
const scheduleText = (b: { schedule_enabled: boolean; schedule_days: number[]; schedule_time: string; schedule_tz: string; deliver_pdf?: boolean }) =>
  b.schedule_enabled ? `${daysText(b.schedule_days)} at ${String(b.schedule_time).slice(0, 5)} (${b.schedule_tz})${b.deliver_pdf ? ', emailed with a PDF' : ', emailed'}` : 'off'

/** A compact snapshot of the firm's data for the tools this assistant may read (read as the person, so RLS applies). */
async function snapshot(db: SupabaseClient, firmId: string, tools: string[]) {
  const parts: string[] = []
  const add = (title: string, rows: unknown[] | null) => parts.push(`## ${title}\n${JSON.stringify(rows ?? [])}`)
  if (tools.includes('leads')) add('Leads (newest 60)', (await db.from('leads').select('id, name, stage, matter, practice, source, value, lost_reason, created_at').eq('firm_id', firmId).order('created_at', { ascending: false }).limit(60)).data)
  if (tools.includes('tasks')) add('Open tasks (next 40)', (await db.from('tasks').select('title, type, due_at, lead_id').eq('firm_id', firmId).eq('done', false).order('due_at').limit(40)).data)
  if (tools.includes('documents')) add('Document library', (await db.from('documents').select('name, category, active, description').eq('firm_id', firmId).limit(50)).data)
  if (tools.includes('campaigns')) add('Campaigns', (await db.from('campaigns').select('name, kind, channel, active, draft, sent_at, trigger, audience').eq('firm_id', firmId).limit(50)).data)
  if (tools.includes('messages')) add('Recent messages (20)', (await db.from('messages').select('channel, direction, status, subject, body, created_at, lead_id').eq('firm_id', firmId).order('created_at', { ascending: false }).limit(20)).data)
  if (tools.includes('services')) add('Services', (await db.from('services').select('id, name, practice, pricing_model, price, retainer, active').eq('firm_id', firmId).limit(80)).data)
  return parts.join('\n\n')
}

handle(async req => {
  const b = await body<{ message?: string; conversation_id?: string; bot_id?: string; firm_id?: string }>(req)
  const me = await caller(req, b.firm_id)
  const text = (b.message ?? '').trim()
  if (!text) throw new HttpError(400, 'Type a message')
  if (text.length > 8000) throw new HttpError(413, 'That message is too long')
  const db = admin()

  // Chat and agents are add-ons: when REQUIRE_ADDONS is on, the firm must have them.
  const { data: firm } = await me.db.from('firms').select('name, addons').eq('id', me.firmId).single()
  const needs = b.bot_id ? 'agents' : 'chat'
  if (Deno.env.get('REQUIRE_ADDONS') === 'true' && !(firm?.addons ?? []).includes(needs)) throw new HttpError(402, `${needs === 'chat' ? 'Chat' : 'Agents'} isn’t part of your firm’s plan yet`)

  // The conversation (new, or one of the caller's own).
  let conv: { id: string; bot_id: string | null; title: string } | null = null
  if (b.conversation_id) {
    conv = (await me.db.from('conversations').select('id, bot_id, title').eq('id', b.conversation_id).single()).data
    if (!conv) throw new HttpError(404, 'Conversation not found')
  } else {
    const { data, error } = await me.db.from('conversations').insert({ firm_id: me.firmId, user_id: me.user.id, bot_id: b.bot_id ?? null, title: text.slice(0, 60) }).select('id, bot_id, title').single()
    if (error) throw new HttpError(400, error.message)
    conv = data
  }

  const bot = conv!.bot_id ? (await me.db.from('bots').select('*').eq('id', conv!.bot_id).single()).data : null
  if (conv!.bot_id && (!bot || !bot.active)) throw new HttpError(409, 'This agent is switched off')
  const tools: string[] = bot ? bot.tools : ALL_TOOLS
  // The general Chat is read-only: only agents with actions switched on can propose changes.
  const actions: string[] = bot ? bot.actions : []
  const model = MODELS[bot?.model ?? 'balanced']

  const { data: history } = await me.db.from('chat_messages').select('role, text').eq('conversation_id', conv!.id).order('created_at', { ascending: false }).limit(20)
  // Claude needs the conversation to start with the person and alternate, so drop a leading assistant turn.
  const past = (history ?? []).reverse().map(m => ({ role: m.role as 'user' | 'assistant', content: m.text || '…' }))
  while (past.length && past[0].role !== 'user') past.shift()
  const system = [
    `You are ${bot ? bot.name + ', an agent' : 'the assistant'} inside the lead portal of ${firm?.name}, a law firm. You are talking with ${me.name}. Today is ${new Date().toISOString().slice(0, 10)}.`,
    bot?.instructions ? `Your instructions from the firm:\n${bot.instructions}` : '',
    bot && !bot.instructions?.trim() ? 'You have no instructions yet. Unless the person is already telling you your job, briefly ask what they want you to do. When they tell you, call update_instructions.' : '',
    bot ? 'If the person tells you how to work from now on, call update_instructions so you remember it.' : '',
    bot ? `You can run on your own on a schedule (now: ${scheduleText(bot)}). At that time you follow your instructions with the firm data, and your answer is emailed to the people chosen, as text and optionally as a PDF attachment. When asked to send or report something regularly, save the job with update_instructions and set the time with set_schedule. You cannot send anything else on your own.` : '',
    bot ? `You can also set up the firm's automatic flow after consultations with set_automation (admins only; ${me.role === 'admin' ? 'this person is an admin' : 'this person is NOT an admin, so tell them an admin must do it'}). The flow: a client books a consultation in Calendly → the ticket is created → when the call ends Fireflies sends the transcript → you read it with the booking, fill in the contract documents and send them for signature (or leave them for review) → once signed, the client gets a Stripe payment link → once paid, the ticket moves to Onboarding and the client gets the onboarding email with the firm's Calendly link. Ask for anything you need (which documents, review first or not, the onboarding Calendly link, currency), then save it. Afterwards say plainly what is still missing.\n${(await automationState(me.db, me.firmId)).text}` : '',
    'Answer only from the firm data below; say so when it does not contain the answer. Never give legal advice. Keep answers short.',
    actions.length ? 'To change something, call one of your tools. The change is shown to the person and only happens if they approve it, so propose at most one change per reply and say what you proposed.' : 'You can read but not change anything. If asked to change something, say that Chat is read-only and the person can do it from the page itself or ask an agent.',
    `# Firm data\n${await snapshot(me.db, me.firmId, tools)}`,
  ].filter(Boolean).join('\n\n')

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': env('ANTHROPIC_API_KEY'), 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model, max_tokens: 1024, system,
      messages: [...past, { role: 'user', content: text }],
      tools: [...actions.filter(a => ACTION_TOOLS[a]).map(a => ({ name: a, ...ACTION_TOOLS[a] })), ...(bot ? [LEARN_TOOL, SCHEDULE_TOOL, AUTOMATION_TOOL] : [])],
    }),
  })
  const out = await res.json()
  if (!res.ok) throw new HttpError(502, `Claude: ${out?.error?.message ?? res.statusText}`)

  const blocks = (out.content ?? []) as { type: string; text?: string; name?: string; input?: Record<string, unknown> }[]
  const call = blocks.find(x => x.type === 'tool_use' && x.name && actions.includes(x.name))
  let answer = blocks.filter(x => x.type === 'text').map(x => x.text).join('\n').trim()

  // The agent was told its job: save it as its instructions now (it is the person's own instruction, so no approval).
  const learn = bot ? blocks.find(x => x.type === 'tool_use' && x.name === 'update_instructions') : undefined
  const learned = !!(learn && String(learn.input?.instructions ?? '').trim())
  if (learned) {
    const first = !bot.instructions?.trim()
    await db.from('bots').update({
      instructions: String(learn!.input!.instructions).trim().slice(0, 8000),
      description: String(learn!.input!.description ?? '').trim().slice(0, 300) || bot.description,
      updated_by: me.user.id,
    }).eq('id', bot.id).eq('firm_id', me.firmId)
    if (!answer) answer = first ? 'Got it. That’s my job now, and I’ll follow it in every chat. Tell me “from now on…” any time to change it.' : 'Noted. I’ve updated my instructions.'
  }
  // The agent was asked to run regularly: set its schedule and email the person asking.
  const sched = bot ? blocks.find(x => x.type === 'tool_use' && x.name === 'set_schedule') : undefined
  let scheduled = false
  if (sched) {
    const i = sched.input ?? {}
    const on = i.enabled !== false
    const days = Array.isArray(i.days) ? [...new Set((i.days as unknown[]).map(Number).filter(d => Number.isInteger(d) && d >= 0 && d <= 6))] : bot.schedule_days
    const time = /^([01]?\d|2[0-3]):[0-5]\d$/.test(String(i.time ?? '')) ? String(i.time).padStart(5, '0') : String(bot.schedule_time).slice(0, 5)
    const patch = {
      schedule_enabled: on && days.length > 0, schedule_days: days.length ? days : bot.schedule_days, schedule_time: time,
      schedule_tz: String(i.timezone || bot.schedule_tz || 'Africa/Johannesburg'),
      deliver_pdf: typeof i.pdf === 'boolean' ? i.pdf : !!bot.deliver_pdf,
      deliver_to: on ? [...new Set([...(bot.deliver_to ?? []), me.user.id])] : bot.deliver_to,
      updated_by: me.user.id,
    }
    const { error } = await db.from('bots').update(patch).eq('id', bot.id).eq('firm_id', me.firmId)
    if (error) answer = `${answer ? answer + '\n\n' : ''}I couldn’t set that schedule: ${error.message}.`
    else {
      scheduled = true
      const note = patch.schedule_enabled ? `Scheduled: ${scheduleText(patch)} to you. It can arrive up to 15 minutes after that time.` : 'My schedule is off: I won’t run on my own.'
      answer = answer ? `${answer}\n\n${note}` : note
    }
  }

  // The agent was asked to set up the automation: save it now (admins only; it's the person's own instruction).
  const setup = bot ? blocks.find(x => x.type === 'tool_use' && x.name === 'set_automation') : undefined
  let automated = false
  if (setup) {
    if (me.role !== 'admin') {
      answer = `${answer ? answer + '\n\n' : ''}Only an admin can set up the automation. Ask an admin in your firm to tell me what they want.`
    } else {
      const i = setup.input ?? {}
      const st = await automationState(me.db, me.firmId)
      const patch: Record<string, unknown> = { firm_id: me.firmId, bot_id: bot.id, updated_by: me.user.id }
      const unknown: string[] = []
      if (typeof i.enabled === 'boolean') patch.enabled = i.enabled
      if (Array.isArray(i.documents)) {
        const ids: string[] = []
        for (const n of i.documents as string[]) {
          const d = st.docs.find(x => x.name.toLowerCase() === String(n).toLowerCase().trim()) ?? st.docs.find(x => x.name.toLowerCase().includes(String(n).toLowerCase().trim()))
          if (d) ids.push(d.id); else unknown.push(String(n))
        }
        patch.documents = [...new Set(ids)]
      }
      if (typeof i.review_first === 'boolean') patch.review_first = i.review_first
      if (Array.isArray(i.consult_events)) patch.consult_events = (i.consult_events as string[]).map(String).map(x => x.trim()).filter(Boolean)
      if (typeof i.payment === 'boolean') patch.payment_enabled = i.payment
      if (i.payment_amount === 'services' || i.payment_amount === 'retainer') patch.payment_amount = i.payment_amount
      if (typeof i.currency === 'string' && /^[a-z]{3}$/i.test(i.currency.trim())) patch.currency = i.currency.trim().toLowerCase()
      if (typeof i.onboarding === 'boolean') patch.onboarding_enabled = i.onboarding
      if (typeof i.onboarding_link === 'string') {
        const link = i.onboarding_link.trim()
        if (link && !/^https:\/\/\S+$/.test(link)) unknown.push(`the link ${link} (it must start with https://)`)
        else patch.onboarding_link = link
      }
      if (typeof i.onboarding_subject === 'string' && i.onboarding_subject.trim()) patch.onboarding_subject = i.onboarding_subject.trim().slice(0, 200)
      if (typeof i.onboarding_message === 'string' && i.onboarding_message.trim()) patch.onboarding_body = i.onboarding_message.trim().slice(0, 4000)
      const { error } = await me.db.from('firm_automations').upsert(patch, { onConflict: 'firm_id' })
      if (error) answer = `${answer ? answer + '\n\n' : ''}I couldn’t save that: ${error.message}.`
      else {
        automated = true
        const now = await automationState(me.db, me.firmId)
        const gaps = [
          ...now.missing.map(p => `connect ${p} in Integrations`),
          ...(now.auto?.documents?.length ? [] : ['choose the contract documents']),
          ...(now.auto?.onboarding_enabled !== false && !now.auto?.onboarding_link ? ['give me the onboarding Calendly link'] : []),
        ]
        const note = [
          `Saved. The automation is ${now.auto?.enabled ? 'on' : 'off'}${now.auto?.enabled ? `, and I’ll handle it${now.auto?.review_first ? ', leaving each contract for review before it goes out' : ', sending contracts straight after the call'}` : ''}.`,
          unknown.length ? `I couldn’t match: ${unknown.join(', ')}.` : '',
          gaps.length ? `Still to do: ${gaps.join('; ')}.` : 'Everything it needs is in place.',
          'You can also see and change it in Settings → Automation.',
        ].filter(Boolean).join(' ')
        answer = answer ? `${answer}\n\n${note}` : note
      }
    }
  }

  const action = call ? {
    kind: call.name, status: 'proposed',
    params: Object.fromEntries(Object.entries(call.input ?? {}).map(([k, v]) => [k, Array.isArray(v) ? v : String(v)])),
    summary: `${call.name!.replace('_', ' ')}: ${Object.values(call.input ?? {}).filter(v => typeof v === 'string').join(' · ')}`.slice(0, 200),
  } : null

  const steps = tools.map(t => TOOL_STEP[t])
  await db.from('chat_messages').insert({ firm_id: me.firmId, conversation_id: conv!.id, role: 'user', text })
  const { data: reply } = await db.from('chat_messages').insert({
    firm_id: me.firmId, conversation_id: conv!.id, role: 'assistant', text: answer || (action ? 'Here is the change I suggest.' : '…'), steps, action,
    model: out.model ?? model, input_tokens: out.usage?.input_tokens ?? null, output_tokens: out.usage?.output_tokens ?? null,
  }).select('*').single()
  await db.from('conversations').update({ updated_at: new Date().toISOString() }).eq('id', conv!.id)
  if (bot) await db.rpc('bump_bot_runs', { p_bot: bot.id })
  await audit({ firmId: me.firmId, actorType: bot ? 'agent' : 'user', actorId: me.user.id, botId: bot?.id, action: 'chat.message', table: 'chat_messages', recordId: reply?.id,
    meta: { conversation_id: conv!.id, model: out.model ?? model, input_tokens: out.usage?.input_tokens, output_tokens: out.usage?.output_tokens, proposed: action?.kind ?? null, instructions_updated: learned, schedule_updated: scheduled, automation_updated: automated } })

  return json({ conversation_id: conv!.id, message: reply, instructions_updated: learned || scheduled || automated })
})
