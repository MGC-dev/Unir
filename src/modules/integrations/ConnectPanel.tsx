import { useEffect, useState } from 'react'
import { automationApi, live } from '../../api'
import type { Integration } from '../../api/types'
import { toast } from '../../shared/toast'

/** Integrations connected with a key or Stripe's own page (live), rather than a plain switch. */
export const SETUP = ['calendly', 'fireflies', 'stripe']

type Status = Awaited<ReturnType<typeof automationApi.connections>>

const STEPS: Record<string, { label: string; placeholder: string; help: React.ReactNode }> = {
  calendly: {
    label: 'Calendly personal access token', placeholder: 'eyJraWQiOi…',
    help: <>In Calendly, open <b>Integrations → API and webhooks</b>, create a <b>personal access token</b> and paste it here. New bookings then create tickets, with the client’s answers. Calendly needs a paid plan (Standard or higher) to notify the portal.</>,
  },
  fireflies: {
    label: 'Fireflies API key', placeholder: 'Your Fireflies API key',
    help: <>In Fireflies, open <b>Integrations → Fireflies API</b> and copy your API key. After you connect, you’ll add a webhook in Fireflies so the portal hears when a call is transcribed.</>,
  },
}

function Copy({ label, value }: { label: string; value: string }) {
  return (
    <label className="enq__field connect__copy"><span>{label}</span>
      <span className="connect__copyrow">
        <input value={value} readOnly onFocus={e => e.currentTarget.select()} />
        <button className="btn btn--sm" type="button" onClick={() => navigator.clipboard?.writeText(value).then(() => toast('Copied'))}>Copy</button>
      </span>
    </label>
  )
}

/** The connect form (or the connected state) for Calendly, Fireflies or Stripe, shown in the integration's sheet. */
export function ConnectPanel({ x, canEdit }: { x: Integration; canEdit: boolean }) {
  const [status, setStatus] = useState<Status | null>(null)
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { if (live) automationApi.connections().then(setStatus).catch(() => setStatus(null)) }, [x.on])

  if (!live) return <p className="secondary" style={{ margin: 0 }}>Sample mode: use Connect below to switch it on. On the live portal you connect your own {x.name} account here.</p>
  if (!canEdit) return <p className="secondary" style={{ margin: 0 }}>{x.on ? 'Connected.' : 'Not connected.'} Only admins can change this.</p>

  const connect = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setBusy(true); setError('')
    try {
      if (x.id === 'calendly') await automationApi.connectCalendly(value.trim())
      else if (x.id === 'fireflies') await automationApi.connectFireflies(value.trim())
      setValue('')
      setStatus(await automationApi.connections())
    } catch (err) { setError(err instanceof Error ? err.message : 'That didn’t work') } finally { setBusy(false) }
  }

  if (x.id === 'stripe') {
    if (x.on) return <p className="secondary" style={{ margin: 0 }}>Clients pay into this Stripe account after they sign.{status?.stripe.charges_enabled === false ? ' Stripe hasn’t enabled payments on it yet: finish the account setup in Stripe.' : ''}</p>
    return (
      <>
        <p className="secondary" style={{ margin: 0 }}>Sign in to Stripe (or create an account) and approve the connection. Payments go straight to your firm’s own Stripe account; the portal never holds the money.</p>
        {status && !status.stripe_available && <p className="invite__error" role="alert">Stripe payments aren’t switched on for the portal yet. MGC needs to add its Stripe platform keys.</p>}
        {error && <p className="invite__error" role="alert">{error}</p>}
        <button className="btn btn--prominent" type="button" disabled={busy || (status ? !status.stripe_available : false)}
          onClick={() => { setBusy(true); automationApi.connectStripe().catch(e => { setError(e instanceof Error ? e.message : 'Couldn’t open Stripe'); setBusy(false) }) }}>
          {busy ? 'Opening Stripe…' : 'Connect with Stripe'}
        </button>
      </>
    )
  }

  const ff = status?.fireflies
  return (
    <>
      {!x.on || x.id === 'fireflies' ? <p className="secondary" style={{ margin: 0 }}>{STEPS[x.id].help}</p> : null}
      {x.on && x.id === 'calendly' && (
        <p className="secondary" style={{ margin: 0 }}>New Calendly bookings create tickets.{status?.calendly.event_types?.length ? ` Event types: ${status.calendly.event_types.join(', ')}.` : ''} Choose which count as consultations in Settings → Automation.</p>
      )}
      {x.on && x.id === 'fireflies' && ff?.webhook_url && (
        <div className="connect__webhook">
          <p style={{ margin: 0 }}><b>Last step:</b> in Fireflies, open <a href="https://app.fireflies.ai/integrations/api/webhook" target="_blank" rel="noopener">Webhooks</a>, paste these two, tick <b>Transcription completed</b> (meeting.transcribed) and save.</p>
          <Copy label="Webhook URL" value={ff.webhook_url} />
          {ff.secret && <Copy label="Signing secret" value={ff.secret} />}
        </div>
      )}
      {!x.on && (
        <form className="connect__form" onSubmit={connect}>
          <label className="enq__field"><span>{STEPS[x.id].label}</span>
            <input value={value} onChange={e => { setValue(e.target.value); setError('') }} placeholder={STEPS[x.id].placeholder} autoComplete="off" spellCheck={false} type="password" /></label>
          {error && <p className="invite__error" role="alert">{error}</p>}
          <button className="btn btn--prominent" type="submit" disabled={busy || value.trim().length < 20}>{busy ? 'Checking…' : `Connect ${x.name}`}</button>
        </form>
      )}
    </>
  )
}
