// Endpoint layer used by the UI. Every function is async and returns plain data, like a real HTTP client would.
// Today they call the in-memory mock backend (mockServer.ts, seeded from mockData.ts). When the real backend
// is ready, replace each body with a fetch() call; the signatures and the types in ./types.ts stay the same.
import { useEffect, useState, useSyncExternalStore } from 'react'
import { config as seedConfig, enquiryPool, team as seedTeam } from './mockData'
import * as srv from './mockServer'
import { store, live } from './mockServer'
import { addDomain, botRuns, googleCalendarEvents, googleCalendarStatus, googleConnect, googleDisconnect, type GoogleCalendarEvent, type GoogleCalendarState, checkDomain, inviteMember, sendSigningLink, signedCopyUrl, isAdmin, connectStatus, connectCalendly, connectFireflies, connectStripe, disconnectProvider, requestPaymentOnline, type ConnectStatus, liveChat, reload as reloadLive, remote, runAgent, uploadLogo } from './remote'

export { live }
import { toast } from '../shared/toast' // mock-only: a real backend would not toast, the UI would
import type {
  Task, AudienceKey, Campaign, PortalConfig, Firm, FirmEvent, Integration, Lead, NewCampaignInput, NewLeadInput,
  DocFile, DocField, PortalDocument, SearchHit, Service, SendProgress, SentItem, SourceId, StageId, TeamMember, CampaignTag, CampaignChannel, CampaignFolder, MessageTemplate, TemplateChannel, SurveyMetric, Automation, Bot, BotAction, BotModel, BotTool, ChatConversation, ExternalTool, BotSchedule, BotRun, FirmBrand } from './types'
import { BOT_ACTIONS, BOT_TOOLS } from './types'

const clone = <T,>(v: T): T => structuredClone(v)
const reply = <T,>(v: T): Promise<T> => Promise.resolve(clone(v))
const done = () => { store.commit(); return Promise.resolve() }

/** Live: emails the client the signing link and says how it went. */
async function emailSigningLink(id: string) {
  try {
    const r = await sendSigningLink(id)
    if (r.status === 'sent') toast('Signing link emailed', `To ${r.to}. The ticket moves to Signed when they sign.`)
    else toast('Signing link not sent yet', r.reason ?? 'Set up your email domain in Settings, then send it again from the ticket')
  } catch (e) { toast('Couldn’t email the signing link', e instanceof Error ? e.message : undefined) }
}

export const configApi = {
  get: (): Promise<PortalConfig> => reply(seedConfig),
}

export type LeadPatch = Partial<Pick<Lead, 'name' | 'email' | 'phone' | 'matter' | 'practice' | 'source' | 'owner' | 'notes' | 'optedOut'>>

export const leadsApi = {
  list: (): Promise<Lead[]> => reply(store.get().leads),
  get: (id: string): Promise<Lead | undefined> => reply(store.get().leads.find(l => l.id === id)),
  /** Simulates an enquiry arriving by a channel, or staff logging one with Quick Intake. */
  create(channel: SourceId, data?: NewLeadInput): Promise<Lead> { const l = srv.createLead(channel, data); store.commit(); return reply(l) },
  setStage(id: string, stage: StageId) { srv.setStage(srv.findLead(id), stage); return done() },
  logCall(id: string) { srv.logCall(srv.findLead(id)); return done() },
  sendContract(id: string) { srv.sendContract(srv.findLead(id)); return done() },
  /** Sends a packet of library documents (with their inputs filled from the ticket) and moves the lead to Contract Sent. */
  async sendDocuments(id: string, items: SentItem[]) {
    const l = srv.findLead(id)
    if (live && !l.email) { toast(`${l.name} has no email address`, 'Add one to the ticket, then send the documents'); return }
    srv.sendContract(l, false, items)
    await done()
    if (live) await emailSigningLink(id)
  },
  /** The services the client is taking (from the catalog); sets the ticket's estimated fee. */
  setServices(id: string, ids: string[]) { srv.setServices(srv.findLead(id), ids); return done() },
  /** Sends the already-approved documents for signature. No modal; the stage changes when the e-signature API reports back. */
  sendForSignature(id: string) { if (live) return emailSigningLink(id); srv.requestSignature(srv.findLead(id)); return done() },
  /**
   * Live, for documents signed online: emails the client a Stripe payment link (the ticket moves to Payment Pending).
   * Returns false when it couldn't, so the caller can fall back to moving the ticket by hand.
   */
  async requestPaymentOnline(id: string): Promise<boolean> {
    try { await requestPaymentOnline(id); toast('Payment link emailed', 'The ticket moves to Onboarding when they pay'); return true }
    catch (e) { toast('Payment link not sent', e instanceof Error ? e.message : undefined); return false }
  },
  /** Live: a link to the signed PDF, valid for a few minutes. */
  signedCopyUrl: (path: string) => signedCopyUrl(path),
  sign(id: string, by: string) { srv.signContract(srv.findLead(id), by); return done() },
  markLost(id: string, reason: string) { srv.markLost(srv.findLead(id), reason); return done() },
  sendText(id: string, body: string) { srv.sendText(srv.findLead(id), body); return done() },
  /** Edits who the lead is: name, contact details, matter, practice area, owner, notes, opt-out. */
  update(id: string, patch: LeadPatch) { srv.updateLead(srv.findLead(id), patch); return done() },
  addReminder(id: string, title: string, inHours: number) { return tasksApi.create({ type: 'follow_up', title, dueAt: Date.now() + inHours * 3_600_000, assignedTo: srv.findLead(id).owner, leadId: id }) },
}

export const tasksApi = {
  list: (): Promise<Task[]> => reply([...store.get().tasks].sort((a, b) => a.dueAt - b.dueAt)),
  create(data: Pick<Task, 'type' | 'title' | 'dueAt' | 'assignedTo' | 'leadId' | 'notes'>) {
    const item: Task = { ...data, id: srv.uid('g'), done: false }
    store.get().tasks.unshift(item)
    const l = data.leadId ? store.get().leads.find(x => x.id === data.leadId) : undefined
    if (l) l.activities.push({ t: Date.now(), type: 'reminder', cls: '', title: `Scheduled: ${item.title}`, text: `Due ${new Date(item.dueAt).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}, on ${item.assignedTo}’s task list.` })
    return done()
  },
  toggle(id: string) {
    const a = store.get().tasks.find(x => x.id === id)
    if (!a) return Promise.resolve()
    a.done = !a.done
    a.completedAt = a.done ? Date.now() : undefined
    const l = a.leadId ? store.get().leads.find(x => x.id === a.leadId) : undefined
    if (a.done && l) { l.activities.push({ t: Date.now(), type: 'stage', cls: 'good', title: `Task done: ${a.title}`, text: `Ticked off by ${a.assignedTo}.` }); toast('Task done', `${a.title}, ${l.name}`) }
    return done()
  },
  /** Edits a task's details (title, type, time, who, lead, notes). */
  update(id: string, patch: Partial<Pick<Task, 'type' | 'title' | 'dueAt' | 'assignedTo' | 'leadId' | 'notes'>>) {
    const a = store.get().tasks.find(x => x.id === id)
    if (a) { Object.assign(a, patch); toast('Task saved', a.title) }
    return done()
  },
  reschedule(id: string, dueAt: number) { const a = store.get().tasks.find(x => x.id === id); if (a) a.dueAt = dueAt; return done() },
  remove(id: string) { const t = store.get(); t.tasks = t.tasks.filter(x => x.id !== id); return done() },
}

export interface DocumentInput { name: string; category: PortalDocument['category']; description: string; file: DocFile | null; fields: DocField[]; active: boolean }
export const documentsApi = {
  list: (): Promise<PortalDocument[]> => reply([...store.get().documents].sort((a, b) => b.updatedAt - a.updatedAt)),
  get: (id: string): Promise<PortalDocument | undefined> => reply(store.get().documents.find(d => d.id === id)),
  /** Creates an empty draft; it becomes available when sending once it has a file and is switched on. */
  create(): Promise<PortalDocument> {
    const now = Date.now()
    const d: PortalDocument = { id: srv.uid('d'), name: 'Untitled document', category: 'Other', description: '', file: null, fields: [], active: false, createdAt: now, updatedAt: now, updatedBy: 'Sarah Mitchell' }
    store.get().documents.unshift(d); store.commit()
    return reply(d)
  },
  update(id: string, input: DocumentInput) {
    const d = store.get().documents.find(x => x.id === id)
    if (d) { Object.assign(d, input, { updatedAt: Date.now(), updatedBy: 'Sarah Mitchell', active: input.active && !!input.file }); toast('Document saved', d.name) }
    return done()
  },
  remove(id: string) { const t = store.get(); const d = t.documents.find(x => x.id === id); t.documents = t.documents.filter(x => x.id !== id); if (d) toast('Document deleted', d.name); return done() },
}

export interface ServiceInput { name: string; practice: string; description: string; pricingModel: Service['pricingModel']; price: number; retainer: number; active: boolean }
/** The services catalog: everything the firm provides, with default pricing. */
export const servicesApi = {
  list: (): Promise<Service[]> => reply([...store.get().services].sort((a, b) => a.practice.localeCompare(b.practice) || a.name.localeCompare(b.name))),
  get: (id: string): Promise<Service | undefined> => reply(store.get().services.find(s => s.id === id)),
  /** Creates a blank service (switched off until it is set up). */
  create(): Promise<Service> {
    const now = Date.now()
    const s: Service = { id: srv.uid('sv'), name: 'New service', practice: seedConfig.practiceAreas[0], description: '', pricingModel: 'flat', price: 0, retainer: 0, active: false, createdAt: now, updatedAt: now }
    store.get().services.unshift(s); store.commit()
    return reply(s)
  },
  update(id: string, input: ServiceInput) {
    const s = store.get().services.find(x => x.id === id)
    if (s) { Object.assign(s, input, { updatedAt: Date.now() }); toast('Service saved', s.name) }
    return done()
  },
  remove(id: string) { const t = store.get(); const s = t.services.find(x => x.id === id); t.services = t.services.filter(x => x.id !== id); if (s) toast('Service deleted', s.name); return done() },
}

export const eventsApi = { list: (): Promise<FirmEvent[]> => reply(store.get().events) }

export interface CampaignInput {
  name: string; subject: string; body: string; tags?: CampaignTag[]
  channel: CampaignChannel; audience?: AudienceKey; trigger?: string; metric?: SurveyMetric
}
export const campaignsApi = {
  list: (): Promise<Campaign[]> => reply(store.get().campaigns),
  create(d: NewCampaignInput) { const c = srv.createCampaign(d); store.commit(); return reply(c) },
  toggle(id: string) {
    const c = store.get().campaigns.find(x => x.id === id)
    if (!c) return done()
    if (c.draft) { srv.launchCampaign(c); return done() }
    c.active = !c.active; toast(`${c.name} ${c.active ? 'turned on' : 'turned off'}`)
    return done()
  },
  /** Edits the name and message of a campaign. */
  update(id: string, input: CampaignInput) {
    const c = store.get().campaigns.find(x => x.id === id)
    if (c) { c.name = input.name; c.body = input.body; c.tags = input.tags?.length ? input.tags : undefined; c.channel = input.channel; if (c.kind === 'auto') c.trigger = input.trigger; else c.audience = input.audience; if (c.kind === 'survey') c.metric = input.metric; if (/Email/.test(c.channel)) c.subject = input.subject; toast('Campaign saved', c.name) }
    return done()
  },
  remove(id: string) { const t = store.get(); const c = t.campaigns.find(x => x.id === id); t.campaigns = t.campaigns.filter(x => x.id !== id); if (c) toast('Campaign deleted', c.name); return done() },
  /** How many leads a one-off send to this audience would reach (opted-out contacts are skipped). */
  audience: (key: AudienceKey): Promise<{ total: number; optedOut: number; sample?: Lead }> => {
    const people = srv.audience(key)
    return reply({ total: people.length, optedOut: people.filter(l => l.optedOut).length, sample: people.find(l => !l.optedOut) ?? store.get().leads[0] })
  },
  progress: (): Promise<SendProgress | null> => reply(store.get().sending),
  /** Files a campaign in a folder, or takes it out of its folder (null). */
  move(id: string, folderId: string | null) {
    const c = store.get().campaigns.find(x => x.id === id)
    const f = store.get().campaignFolders.find(x => x.id === folderId)
    if (c) { c.folderId = f?.id; toast(f ? `Moved to ${f.name}` : 'Removed from its folder', c.name) }
    return done()
  },
}

/** Folders for organising campaigns. Deleting a folder keeps its campaigns; they become Unfiled. */
export const campaignFoldersApi = {
  list: (): Promise<CampaignFolder[]> => reply([...store.get().campaignFolders].sort((a, b) => a.name.localeCompare(b.name))),
  create(name: string): Promise<CampaignFolder> {
    const f: CampaignFolder = { id: srv.uid('f'), name: name.trim(), createdAt: Date.now() }
    store.get().campaignFolders.push(f); toast('Folder created', f.name); store.commit()
    return reply(f)
  },
  rename(id: string, name: string) { const f = store.get().campaignFolders.find(x => x.id === id); if (f) { f.name = name.trim(); toast('Folder renamed', f.name) } return done() },
  remove(id: string) {
    const t = store.get(); const f = t.campaignFolders.find(x => x.id === id)
    t.campaignFolders = t.campaignFolders.filter(x => x.id !== id)
    t.campaigns.forEach(c => { if (c.folderId === id) c.folderId = undefined })
    if (f) toast('Folder deleted', 'Its campaigns are now Unfiled')
    return done()
  },
}

export interface TemplateInput { name: string; channel: TemplateChannel; subject: string; body: string; tags?: CampaignTag[] }
/** Message templates: saved texts and emails, used from Campaigns and when messaging a single lead. */
export const templatesApi = {
  list: (): Promise<MessageTemplate[]> => reply([...store.get().templates].sort((a, b) => b.updatedAt - a.updatedAt)),
  get: (id: string): Promise<MessageTemplate | undefined> => reply(store.get().templates.find(x => x.id === id)),
  create(input: TemplateInput): Promise<MessageTemplate> {
    const now = Date.now()
    const x: MessageTemplate = { id: srv.uid('tp'), ...clean(input), createdAt: now, updatedAt: now, updatedBy: 'Sarah Mitchell' }
    store.get().templates.unshift(x); toast('Template saved', x.name); store.commit()
    return reply(x)
  },
  update(id: string, input: TemplateInput) {
    const x = store.get().templates.find(t => t.id === id)
    if (x) { Object.assign(x, clean(input), { updatedAt: Date.now(), updatedBy: 'Sarah Mitchell' }); toast('Template saved', x.name) }
    return done()
  },
  remove(id: string) { const t = store.get(); const x = t.templates.find(y => y.id === id); t.templates = t.templates.filter(y => y.id !== id); if (x) toast('Template deleted', x.name); return done() },
}
/** Keeps only what the channel uses: a subject for email, and the inputs the message actually contains. */
const clean = (i: TemplateInput) => {
  const subject = i.channel === 'Email' ? i.subject : undefined
  const tags = (i.tags ?? []).filter(g => (i.body + (subject ?? '')).includes(`{${g.id}}`))
  return { name: i.name.trim(), channel: i.channel, subject, body: i.body, tags: tags.length ? tags : undefined }
}

/** The default automation, before a firm has saved one. */
export const DEFAULT_AUTOMATION: Automation = {
  enabled: false, botId: null, consultEvents: [], documents: [], reviewFirst: true, payment: true, paymentAmount: 'services', currency: 'usd',
  onboarding: true, onboardingLink: '', onboardingSubject: 'Welcome to {firm}: book your onboarding call',
  onboardingBody: 'Hi {first},\n\nThank you, your payment has been received and we’re ready to get started on your {matter}.\n\nThe next step is a short onboarding call with our team. Please choose a time that suits you using the link below.',
}

/** From consultation to onboarding by itself: Settings → Automation, or an agent in chat. */
export const automationApi = {
  get: (): Promise<Automation> => reply(store.get().firm.automation ?? DEFAULT_AUTOMATION),
  save(patch: Partial<Automation>) {
    const f = store.get().firm
    f.automation = { ...(f.automation ?? DEFAULT_AUTOMATION), ...patch }
    return done()
  },
  /** Live: what's connected (and Fireflies' webhook details). Demo: from the integrations switches. */
  async connections(): Promise<ConnectStatus> {
    if (live) return connectStatus()
    const on = (id: string) => !!store.get().integrations.find(i => i.id === id)?.on
    return { calendly: { connected: on('calendly'), event_types: ['30 Minute Consultation', 'Onboarding call'] }, fireflies: { connected: on('fireflies') }, stripe: { connected: on('stripe'), charges_enabled: true }, stripe_available: true }
  },
  async connectCalendly(token: string) { const r = await connectCalendly(token); toast('Calendly connected', `As ${r.email}. New bookings now create tickets.`) },
  async connectFireflies(key: string) { const r = await connectFireflies(key); toast('Fireflies connected', `As ${r.email}. Add the webhook in Fireflies to finish.`); return r },
  connectStripe: () => connectStripe(),
  async disconnect(provider: string, name: string) { await disconnectProvider(provider); toast(`${name} disconnected`) },
}

export const firmApi = {
  get: (): Promise<Firm> => reply(store.get().firm),
  verifyDomain() { if (live) return firmApi.checkDomain(); srv.verifyDomain(); return Promise.resolve() },
  /** Sets the firm's email domain (admins). Live: added to Resend, and the DNS records to add are saved on the firm. */
  async addDomain(domain: string) {
    if (!live) { const f = store.get().firm; f.domain = domain.toLowerCase().replace(/^www\./, ''); f.domainStatus = 'unverified'; toast('Domain added', 'Add the DNS records, then check them'); return done() }
    await addDomain(domain)
    const f = store.get().firm
    toast(f.domainStatus === 'verified' ? 'Domain verified' : 'Domain added', f.domainStatus === 'verified' ? `Emails send from intake@${f.domain}` : 'Add the DNS records below at your domain host')
  },
  /** Looks for the DNS records now. `quiet` skips the toast unless the domain just became verified. */
  async checkDomain(opts: { quiet?: boolean } = {}) {
    if (!live) { srv.verifyDomain(); return }
    const before = store.get().firm.domainStatus
    const status = await checkDomain()
    if (status === 'verified' && before !== 'verified') toast('Domain verified', `Emails now send from intake@${store.get().firm.domain}`)
    else if (!opts.quiet && status !== 'verified') toast('Records not found yet', 'DNS changes can take up to a few hours to show')
  },
  submitTexting() {
    if (live) { toast('Texting is set up by MGC', 'A texting provider isn’t connected yet'); return Promise.resolve() } store.get().firm.textStatus = 'review'; toast('Registration submitted', 'Carriers usually take days to weeks'); return done() },
  approveTexting() { if (live) return Promise.resolve(); srv.approveTexting(); return done() },
  /** Only admins can change firm settings (in demo mode everyone can). */
  canEdit: (): boolean => !live || isAdmin(),
  /** Invites a teammate by email. They get an email, choose a password and join the firm. */
  async invite(email: string, name: string, role: 'admin' | 'member') {
    if (!live) { toast('Invite sent', `${email} gets an email to join ${store.get().firm.name}`); return }
    const r = await inviteMember(email, name, role)
    toast(r.invited ? 'Invite sent' : 'Added to your firm', r.invited ? `${email} gets an email to join` : `${email} already had an account`)
  },
  /** Saves the firm's email design. */
  saveBrand(brand: FirmBrand) { store.get().firm.brand = { ...brand }; toast('Email design saved', 'Every email your firm sends now uses it'); return done() },
  /** Uploads a logo and returns its public link (live mode only: email programs need a real web address). */
  uploadLogo(file: File): Promise<string> {
    if (!live) { toast('Logos upload in the live portal', 'Connect Supabase to use your logo'); return Promise.reject(new Error('demo')) }
    return uploadLogo(file)
  },
  team: (): Promise<TeamMember[]> => reply(live
    ? remote.members.map(m => ({ name: m.name, role: m.title || (m.role === 'admin' ? 'Admin' : 'Team member'), permission: m.role === 'admin' ? 'Admin' as const : 'Member' as const,
        status: m.status, email: m.email, invitedAt: m.invitedAt }))
    : seedTeam),
}

export type { GoogleCalendarEvent, GoogleCalendarState } from './remote'

/** Each person's own Google Calendar, shown read-only in Calendar. Live portal only. */
export const googleCalendarApi = {
  available: () => live,
  status: (): Promise<GoogleCalendarState> => (live ? googleCalendarStatus() : Promise.resolve({ connected: false })),
  events: (from: Date, to: Date): Promise<GoogleCalendarState & { events?: GoogleCalendarEvent[] }> => (live ? googleCalendarEvents(from, to) : Promise.resolve({ connected: false, events: [] })),
  connect: () => (live ? googleConnect('calendar') : Promise.resolve(toast('Google Calendar connects in the live portal', 'Sample mode has no Google account'))),
  disconnect: () => (live ? googleDisconnect('calendar') : Promise.resolve()),
}

export const integrationsApi = {
  list: (): Promise<Integration[]> => reply(store.get().integrations),
  toggle(id: string) {
    const x = store.get().integrations.find(i => i.id === id)
    // Gmail connects for real through Google sign-in; the others are switches for now.
    if (live && x && id === 'gcal') return (x.on ? googleCalendarApi.disconnect().then(reloadLive) : googleCalendarApi.connect()).catch(e => toast(x.on ? 'Couldn’t disconnect Google Calendar' : 'Couldn’t connect Google Calendar', e instanceof Error ? e.message : undefined))
    if (live && x && id === 'gmail') return (x.on ? googleDisconnect('gmail') : googleConnect('gmail')).catch(e => toast(x.on ? 'Couldn’t disconnect Gmail' : 'Couldn’t connect Gmail', e instanceof Error ? e.message : undefined))
    if (x) { x.on = !x.on; toast(`${x.name} ${x.on ? 'connected' : 'disconnected'}`, x.on ? 'Sample mode, no account is linked' : undefined) }
    return done()
  },
}

/** Searches everything the portal holds. A real backend should do this server-side. */
export const searchApi = {
  query(q: string): Promise<SearchHit[]> {
    const term = q.trim().toLowerCase()
    if (!term) return Promise.resolve([])
    const has = (...f: (string | undefined)[]) => f.some(x => x?.toLowerCase().includes(term))
    const t = store.get()
    const hits: SearchHit[] = []
    t.leads.filter(l => has(l.name, l.email, l.phone, l.matter, l.practice, l.owner))
      .forEach(l => hits.push({ group: 'Leads', title: l.name, subtitle: `${l.matter} · ${l.practice}`, target: { type: 'lead', id: l.id } }))
    t.tasks.filter(a => has(a.title, a.notes, a.assignedTo))
      .forEach(a => hits.push({ group: 'Tasks', title: a.title, subtitle: `${new Date(a.dueAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} · ${a.assignedTo}${a.done ? ' · done' : ''}`, target: { type: 'tasks', id: a.id } }))
    t.leads.forEach(l => l.activities.filter(a => (a.type === 'text' || a.type === 'email') && has(a.title, a.quote, a.text))
      .slice(-2).forEach(a => hits.push({ group: 'Messages', title: a.title, subtitle: `${l.name}${a.quote ? ' · ' + a.quote.slice(0, 60) : ''}`, target: { type: 'lead', id: l.id } })))
    t.documents.filter(d => has(d.name, d.description, d.category, d.file?.name))
      .forEach(d => hits.push({ group: 'Documents', title: d.name, subtitle: `${d.category} · ${d.file?.name ?? 'No file yet'}`, target: { type: 'document', id: d.id } }))
    t.services.filter(s => has(s.name, s.description, s.practice))
      .forEach(s => hits.push({ group: 'Services', title: s.name, subtitle: `${s.practice} · ${s.active ? 'Active' : 'Inactive'}`, target: { type: 'service', id: s.id } }))
    t.campaigns.filter(c => has(c.name, c.body, c.subject))
      .forEach(c => hits.push({ group: 'Campaigns', title: c.name, subtitle: `${c.kind === 'auto' ? 'Automatic' : c.kind === 'survey' ? (c.metric === 'csat' ? 'CSAT survey' : 'NPS survey') : 'One-off'} · ${c.channel}`, target: { type: 'campaign', id: c.id } }))
    return reply(hits.slice(0, 40))
  },
}

export const systemApi = { reset() { if (live) return reloadLive(); store.reset(); toast('Sample data reset'); return Promise.resolve() } }

export { enquiryPool }

/** Re-runs an endpoint whenever any data changes. Keeps the previous result while reloading. */
export function useQuery<T>(fn: () => Promise<T>, deps: unknown[] = []): T | undefined {
  const version = useSyncExternalStore(store.subscribe, store.version)
  const [data, setData] = useState<T>()
  useEffect(() => {
    let live = true
    fn().then(d => { if (live) setData(d) })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, ...deps])
  return data
}

/* ---------- intelligence ---------- */
export interface BotInput { name: string; description: string; instructions: string; model: BotModel; tools: BotTool[]; actions: BotAction[]; external: ExternalTool[]; active: boolean; schedule: BotSchedule }
export const botsApi = {
  list: (): Promise<Bot[]> => reply([...store.get().bots].sort((a, b) => b.updatedAt - a.updatedAt)),
  get: (id: string): Promise<Bot | undefined> => reply(store.get().bots.find(a => a.id === id)),
  /** Creates an agent with just a name. It is on straight away, can use the whole portal, and learns its job in its chat. */
  create(name = 'New agent'): Promise<Bot> {
    const now = Date.now()
    const a: Bot = { id: srv.uid('a'), name: name.trim() || 'New agent', description: '', instructions: '', model: 'balanced', tools: Object.keys(BOT_TOOLS) as BotTool[], actions: Object.keys(BOT_ACTIONS) as BotAction[], external: [], active: true, runs: 0, createdAt: now, updatedAt: now, updatedBy: 'Sarah Mitchell' }
    store.get().bots.unshift(a); store.commit()
    return reply(a)
  },
  update(id: string, input: BotInput) {
    const a = store.get().bots.find(x => x.id === id)
    if (a) { Object.assign(a, input, { updatedAt: Date.now(), updatedBy: 'Sarah Mitchell' }); toast('Agent saved', a.name) }
    return done()
  },
  /** The agent's recent runs (live mode only: scheduled runs happen on the server). */
  runs: (id: string): Promise<BotRun[]> => (live ? botRuns(id) : Promise.resolve([])),
  /** Runs the agent once now and emails the result to its recipients. */
  runNow(id: string): Promise<void> {
    if (!live) { toast('Runs happen in the live portal', 'Connect Supabase to run agents on their own'); return Promise.resolve() }
    return runAgent(id)
  },
  remove(id: string) {
    const t = store.get(); const a = t.bots.find(x => x.id === id)
    t.bots = t.bots.filter(x => x.id !== id)
    t.conversations = t.conversations.filter(c => c.botId !== id)
    if (a) toast('Agent deleted', a.name)
    return done()
  },
}

export const chatApi = {
  list: (): Promise<ChatConversation[]> => reply([...store.get().conversations].sort((a, b) => b.updatedAt - a.updatedAt)),
  create(botId: string | null): Promise<ChatConversation> { if (live) return liveChat.create(botId); const c = srv.createConversation(botId); store.commit(); return reply(c) },
  /** Adds the message and, a moment later, the assistant's answer. */
  send(id: string, text: string) { if (live) { void liveChat.send(id, text); return Promise.resolve() } srv.sendChat(id, text); return done() },
  markRead(id: string) { if (live) { liveChat.markRead(id); return Promise.resolve() } const c = store.get().conversations.find(x => x.id === id); if (c?.unread) { c.unread = false; return done() } return Promise.resolve() },
  /** Carries out the change the assistant proposed. */
  approve(id: string, messageId: string) { if (live) return liveChat.decide(id, messageId, 'approve'); srv.approveChat(id, messageId); return done() },
  decline(id: string, messageId: string) { if (live) return liveChat.decide(id, messageId, 'decline'); srv.declineChat(id, messageId); return done() },
  setBot(id: string, botId: string | null) { if (live) return liveChat.setBot(id, botId); const c = store.get().conversations.find(x => x.id === id); if (c) c.botId = botId; return done() },
  remove(id: string) { if (live) return liveChat.remove(id); const t = store.get(); t.conversations = t.conversations.filter(c => c.id !== id); return done() },
}
