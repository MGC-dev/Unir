import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { DEFAULT_AUTOMATION, automationApi, botsApi, documentsApi, firmApi, live, useQuery } from '../../api'
import type { Automation, Firm } from '../../api/types'
import { InfoTip } from '../../shared/InfoTip'
import { Tag } from '../../shared/ui'
import { SwitchRow } from '../bots/AgentInspector'

type Status = Awaited<ReturnType<typeof automationApi.connections>>
const same = (a: Automation, b: Automation) => JSON.stringify(a) === JSON.stringify(b)
const CURRENCIES = ['usd', 'zar', 'gbp', 'eur', 'cad', 'aud', 'ngn', 'kes']

/**
 * Settings → Automation: from consultation to onboarding by itself. A Calendly booking creates the ticket; when the
 * call ends (Fireflies), the agent fills in the contract and sends it (or leaves it for review); once signed the
 * client gets a Stripe payment link; once paid they get the onboarding email with the firm's Calendly link.
 * Agents can set the same things up from chat.
 */
export function AutomationSettings({ firm }: { firm: Firm }) {
  const saved = firm.automation ?? DEFAULT_AUTOMATION
  const [draft, setDraft] = useState<Automation>(saved)
  const [status, setStatus] = useState<Status | null>(null)
  const [error, setError] = useState('')
  // Typed as text (commas included), saved as a list.
  const [eventsText, setEventsText] = useState(saved.consultEvents.join(', '))
  const docs = useQuery(() => documentsApi.list()) ?? []
  const bots = useQuery(() => botsApi.list()) ?? []
  const navigate = useNavigate()
  const canEdit = firmApi.canEdit()
  const dirty = !same(draft, saved)
  const set = (p: Partial<Automation>) => { setDraft(d => ({ ...d, ...p })); setError('') }

  useEffect(() => { if (!dirty) { setDraft(saved); setEventsText(saved.consultEvents.join(', ')) } }, [JSON.stringify(saved)]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { automationApi.connections().then(setStatus).catch(() => setStatus(null)) }, [])

  const connected = (p: 'calendly' | 'fireflies' | 'stripe') => !!status?.[p].connected
  const missing = [
    !connected('calendly') && 'Calendly', !connected('fireflies') && 'Fireflies', draft.payment && !connected('stripe') && 'Stripe',
  ].filter(Boolean) as string[]
  const activeDocs = docs.filter(d => d.active)
  const toggleDoc = (id: string) => set({ documents: draft.documents.includes(id) ? draft.documents.filter(x => x !== id) : [...draft.documents, id] })
  const events = status?.calendly.event_types ?? []

  const save = async () => {
    if (draft.onboarding && draft.onboardingLink && !/^https:\/\/\S+$/.test(draft.onboardingLink.trim())) { setError('The onboarding link must start with https://'); return }
    if (draft.enabled && !draft.documents.length) { setError('Choose at least one contract document to send after the call.'); return }
    await automationApi.save({ ...draft, onboardingLink: draft.onboardingLink.trim() })
  }

  return (
    <section className="group automation">
      <div className="automation__head">
        <div>
          <div className="titlerow"><h2>Automation: consultation to onboarding</h2>
            <InfoTip label="About the automation" text="You can also set this up by telling one of your agents in chat, for example: “When a consultation ends, send the Engagement Letter, then the payment link, then the onboarding email with https://calendly.com/…”." /></div>
          <p className="secondary">A client books a consultation in Calendly, the call ends, and the contract goes out from what was said. Once they sign they get a payment link; once they pay, the onboarding email with your Calendly link.</p>
        </div>
        {saved.enabled ? <Tag tone="green" icon="check">On</Tag> : <Tag>Off</Tag>}
      </div>

      <ol className="automation__steps">
        <li><b>Booking</b><span>Calendly creates or finds the ticket, with the booking answers.</span>{connected('calendly') ? <Tag tone="green" icon="check">Calendly</Tag> : <Tag>Connect Calendly</Tag>}</li>
        <li><b>Call ends</b><span>The agent reads the Fireflies transcript and fills in the contract.</span>{connected('fireflies') ? <Tag tone="green" icon="check">Fireflies</Tag> : <Tag>Connect Fireflies</Tag>}</li>
        <li><b>Signed</b><span>The client is emailed a Stripe payment link; the ticket moves to Payment Pending.</span>{!draft.payment ? <Tag>Off</Tag> : connected('stripe') ? <Tag tone="green" icon="check">Stripe</Tag> : <Tag>Connect Stripe</Tag>}</li>
        <li><b>Paid</b><span>The ticket moves to Onboarding and the client gets your onboarding link.</span>{!draft.onboarding ? <Tag>Off</Tag> : draft.onboardingLink ? <Tag tone="green" icon="check">Link set</Tag> : <Tag tone="orange">Add the link</Tag>}</li>
      </ol>
      {missing.length > 0 && (
        <p className="automation__note">Still to connect: {missing.join(', ')}. <a href="/dashboard/integrations" onClick={e => { e.preventDefault(); navigate('/dashboard/integrations') }}>Open Integrations</a></p>
      )}

      <fieldset className="automation__form" disabled={!canEdit}>
        <div className="automation__rows">
          <SwitchRow label="Run it automatically" hint="Everything below happens by itself" on={draft.enabled} onChange={() => set({ enabled: !draft.enabled })} />
          <SwitchRow label="Review before sending" hint={draft.reviewFirst ? 'The contract waits on the ticket for someone to check and send' : 'The contract goes to the client as soon as the call is read'} on={draft.reviewFirst} onChange={() => set({ reviewFirst: !draft.reviewFirst })} />
          <SwitchRow label="Payment link after signing" hint="Through your firm’s own Stripe account" on={draft.payment} onChange={() => set({ payment: !draft.payment })} />
          <SwitchRow label="Onboarding email after payment" hint="With your Calendly link for the onboarding call" on={draft.onboarding} onChange={() => set({ onboarding: !draft.onboarding })} />
        </div>

        <div className="automation__field">
          <span className="automation__label">Contract documents sent after the call</span>
          {activeDocs.length ? (
            <div className="automation__chips">{activeDocs.map(d => (
              <label key={d.id} className={'automation__chip' + (draft.documents.includes(d.id) ? ' is-on' : '')}>
                <input type="checkbox" checked={draft.documents.includes(d.id)} onChange={() => toggleDoc(d.id)} />{d.name}
              </label>
            ))}</div>
          ) : <p className="footnote">No active documents yet. Upload one in Documents first.</p>}
          <small className="footnote">Inputs set to come from the ticket are filled from it; the rest are taken from the call. Anything required that wasn’t said keeps the contract for review.</small>
        </div>

        <div className="automation__grid">
          <label className="enq__field"><span>Agent that reads the calls</span>
            <select value={draft.botId ?? ''} onChange={e => set({ botId: e.target.value || null })}>
              <option value="">Standard (no agent instructions)</option>
              {bots.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select></label>
          <label className="enq__field"><span>Consultation event types</span>
            <input value={eventsText} onChange={e => { setEventsText(e.target.value); set({ consultEvents: e.target.value.split(',').map(x => x.trim()).filter(Boolean) }) }}
              placeholder={events.length ? `All bookings, or e.g. ${events[0]}` : 'All bookings'} list="automation-events" /></label>
          {draft.payment && <>
            <label className="enq__field"><span>Client pays</span>
              <select value={draft.paymentAmount} onChange={e => set({ paymentAmount: e.target.value as Automation['paymentAmount'] })}>
                <option value="services">The services’ fees</option><option value="retainer">The retainers</option>
              </select></label>
            <label className="enq__field"><span>Currency</span>
              <select value={draft.currency} onChange={e => set({ currency: e.target.value })}>
                {[...new Set([draft.currency, ...CURRENCIES])].map(c => <option key={c} value={c}>{c.toUpperCase()}</option>)}
              </select></label>
          </>}
        </div>
        <datalist id="automation-events">{events.map(e => <option key={e} value={e} />)}</datalist>

        {draft.onboarding && (
          <div className="automation__grid automation__grid--one">
            <label className="enq__field"><span>Onboarding booking link (Calendly)</span>
              <input value={draft.onboardingLink} onChange={e => set({ onboardingLink: e.target.value })} placeholder="https://calendly.com/yourfirm/onboarding" inputMode="url" /></label>
            <label className="enq__field"><span>Onboarding email subject</span>
              <input value={draft.onboardingSubject} onChange={e => set({ onboardingSubject: e.target.value })} /></label>
            <label className="enq__field"><span>Onboarding email</span>
              <textarea rows={5} value={draft.onboardingBody} onChange={e => set({ onboardingBody: e.target.value })} /></label>
            <small className="footnote">{'{first}'}, {'{matter}'} and {'{firm}'} are filled in. A “Book your onboarding call” button with your link is added below it, in your email design.</small>
          </div>
        )}
      </fieldset>

      {error && <p className="invite__error" role="alert">{error}</p>}
      {canEdit ? (
        <div className="automation__actions">
          {dirty && <button className="btn btn--sm" type="button" onClick={() => { setDraft(saved); setEventsText(saved.consultEvents.join(', ')); setError('') }}>Cancel</button>}
          <button className="btn btn--sm btn--prominent" type="button" disabled={!dirty} onClick={save}>Save automation</button>
        </div>
      ) : <p className="footnote">Only admins can change the automation.</p>}
      {!live && <p className="footnote">Sample mode: the automation runs in the live portal only.</p>}
    </section>
  )
}
