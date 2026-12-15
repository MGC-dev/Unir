// The page behind the "Review and sign" link a firm's client gets by email. Public: the link's token is the only key.
// It shows the firm's branding, the documents (as a PDF) and the details filled in, then signs with a typed name.
// Everything goes through the `sign` function, which checks the token on every call.
import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { supabase } from '../../lib/supabase'

interface Packet {
  firm: { name: string; logo: string | null; color: string | null; footer: string | null }
  client: { name: string }
  documents: { name: string; details: { label: string; value: string }[] }[]
  status: 'waiting' | 'signed'
  signed: { by: string; at: string } | null
  payment: { status: 'requested' | 'paid'; amount: number; currency: string; label: string; paid_at: string | null } | null
}
type State = { kind: 'loading' } | { kind: 'ready'; p: Packet } | { kind: 'error'; text: string }

async function call<T>(body: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Signing isn’t available on this demo.')
  const { data, error } = await supabase.functions.invoke('sign', { body })
  if (error) {
    let msg = 'Something went wrong. Try again in a minute.'
    try { const j = await (error as { context?: Response }).context?.json(); if (j?.error) msg = j.error } catch { /* keep the generic message */ }
    throw new Error(msg)
  }
  return data as T
}

const first = (name: string) => name.trim().split(/\s+/)[0] || name
const dateTime = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' })

export default function SignDocuments() {
  const { token = '' } = useParams()
  const [state, setState] = useState<State>({ kind: 'loading' })
  const [pdf, setPdf] = useState<string | null>(null)
  const [pdfError, setPdfError] = useState('')
  const [name, setName] = useState('')
  const [agree, setAgree] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [open, setOpen] = useState<number | null>(0)
  const [paying, setPaying] = useState(false)
  const [payError, setPayError] = useState('')
  const query = new URLSearchParams(window.location.search)
  const backFromStripe = query.has('paid')

  /** Off to Stripe's secure page, made fresh for this click. */
  const pay = async () => {
    setPaying(true); setPayError('')
    try { const { url } = await call<{ url: string }>({ action: 'pay', token }); window.location.href = url }
    catch (e) { setPayError(e instanceof Error ? e.message : 'Payment isn’t available right now.'); setPaying(false) }
  }

  const loadPdf = () => {
    setPdfError('')
    call<Blob>({ action: 'pdf', token })
      .then(b => setPdf(old => { if (old) URL.revokeObjectURL(old); return URL.createObjectURL(b instanceof Blob ? b : new Blob([b as BlobPart], { type: 'application/pdf' })) }))
      .catch(e => setPdfError(e.message))
  }

  useEffect(() => {
    document.title = 'Review and sign'
    call<Packet>({ action: 'view', token })
      .then(p => {
        setState({ kind: 'ready', p }); setName(p.client.name); document.title = `${p.payment?.status === 'requested' ? 'Payment' : p.status === 'signed' ? 'Signed' : 'Review and sign'} · ${p.firm.name}`; loadPdf()
        // The "Pay" button in the email: go straight to Stripe.
        if (query.get('pay') === '1' && p.payment?.status === 'requested') void pay()
      })
      .catch(e => setState({ kind: 'error', text: e.message }))
  }, [token]) // eslint-disable-line react-hooks/exhaustive-deps

  const sign = async (e: React.FormEvent) => {
    e.preventDefault()
    if (state.kind !== 'ready') return
    if (name.trim().length < 2) return setError('Type your full name to sign.')
    if (!agree) return setError('Tick the box to agree to sign electronically.')
    setBusy(true); setError('')
    try {
      const r = await call<{ signed: { by: string; at: string } }>({ action: 'sign', token, name: name.trim(), agree: true })
      setState({ kind: 'ready', p: { ...state.p, status: 'signed', signed: r.signed } })
      loadPdf() // now the signed copy
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch (err) { setError(err instanceof Error ? err.message : 'That didn’t go through. Try again.') }
    finally { setBusy(false) }
  }

  if (state.kind !== 'ready') {
    return (
      <main className="signp">
        <div className="signp__card">
          {state.kind === 'loading'
            ? <p className="signp__muted" role="status">Opening your documents…</p>
            : <><h1 className="signp__title">This link can’t be opened</h1><p className="signp__muted">{state.text}</p></>}
        </div>
      </main>
    )
  }

  const { p } = state
  const color = p.firm.color && /^#[0-9a-f]{6}$/i.test(p.firm.color) ? p.firm.color : '#0f2347'
  const signed = p.status === 'signed'
  const names = p.documents.map(d => d.name)

  return (
    <main className="signp" style={{ ['--brand' as string]: color }}>
      <div className="signp__card">
        <header className="signp__head">
          {p.firm.logo && /^https:\/\//.test(p.firm.logo)
            ? <img className="signp__logo" src={p.firm.logo} alt={p.firm.name} />
            : <span className="signp__firm">{p.firm.name}</span>}
        </header>

        {p.payment && (p.payment.status === 'paid' || backFromStripe) ? (
          <section className="signp__done" aria-live="polite">
            <span className="signp__tick" aria-hidden="true">✓</span>
            <h1 className="signp__title">{p.payment.status === 'paid' ? `Paid. Thank you, ${first(p.client.name)}.` : 'Thank you. We’re confirming your payment.'}</h1>
            <p className="signp__muted">
              {p.payment.status === 'paid'
                ? `${p.payment.label} received${p.payment.paid_at ? ` on ${dateTime(p.payment.paid_at)}` : ''}. Stripe has emailed your receipt, and ${p.firm.name} will be in touch about onboarding.`
                : `Stripe will email your receipt. ${p.firm.name} will be in touch about onboarding.`}
            </p>
            {pdf && <a className="signp__btn signp__btn--quiet" href={pdf} download="Signed documents.pdf">Download signed copy</a>}
          </section>
        ) : p.payment?.status === 'requested' ? (
          <section className="signp__done" aria-live="polite">
            <h1 className="signp__title">Payment: {p.payment.label}</h1>
            <p className="signp__muted">Thank you for signing, {first(p.client.name)}. The next step is your payment to {p.firm.name}. You’ll pay on Stripe’s secure page, by card.</p>
            {payError && <p className="signp__error" role="alert">{payError}</p>}
            <button className="signp__btn" type="button" onClick={pay} disabled={paying}>{paying ? 'Opening secure payment…' : `Pay ${p.payment.label}`}</button>
          </section>
        ) : signed ? (
          <section className="signp__done" aria-live="polite">
            <span className="signp__tick" aria-hidden="true">✓</span>
            <h1 className="signp__title">Signed. Thank you, {first(p.client.name)}.</h1>
            <p className="signp__muted">
              Signed by {p.signed?.by}{p.signed?.at ? ` on ${dateTime(p.signed.at)}` : ''}. A copy has been emailed to you, and {p.firm.name} has been told.
            </p>
            {pdf && <a className="signp__btn" href={pdf} download="Signed documents.pdf">Download signed copy</a>}
          </section>
        ) : (
          <section>
            <h1 className="signp__title">Hi {first(p.client.name)}, please review and sign</h1>
            <p className="signp__muted">
              {p.firm.name} has sent you {names.length > 1 ? `${names.length} documents` : 'a document'}: {names.join(', ')}. Read {names.length > 1 ? 'them' : 'it'} below, check your details, then sign at the bottom.
            </p>
          </section>
        )}

        <section className="signp__section" aria-label="The documents">
          <div className="signp__row">
            <h2 className="signp__h2">{signed ? 'Your signed copy' : 'The documents'}</h2>
            {pdf && <a className="signp__link" href={pdf} target="_blank" rel="noopener">Open in a new tab</a>}
          </div>
          {pdf
            ? <iframe className="signp__pdf" src={pdf} title={signed ? 'Signed documents' : 'Documents to sign'} />
            : pdfError
              ? <p className="signp__error">{pdfError} <button type="button" className="signp__linkbtn" onClick={loadPdf}>Try again</button></p>
              : <p className="signp__muted" role="status">Preparing the documents…</p>}
        </section>

        {!signed && (
          <>
            <section className="signp__section" aria-label="Your details">
              <h2 className="signp__h2">Your details</h2>
              <p className="signp__muted signp__small">If anything is wrong, don’t sign yet: reply to the email and {p.firm.name} will correct it.</p>
              {p.documents.map((d, i) => (
                <div key={i} className="signp__doc">
                  <button type="button" className="signp__docname" aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)}>
                    <span>{d.name}</span><span aria-hidden="true">{open === i ? '−' : '+'}</span>
                  </button>
                  {open === i && (d.details.length
                    ? <dl className="signp__details">{d.details.map((f, j) => <div key={j}><dt>{f.label}</dt><dd>{f.value || '—'}</dd></div>)}</dl>
                    : <p className="signp__muted signp__small">Nothing to fill in for this document.</p>)}
                </div>
              ))}
            </section>

            <form className="signp__section signp__form" onSubmit={sign}>
              <h2 className="signp__h2">Sign</h2>
              <label className="signp__label" htmlFor="signp-name">Type your full name</label>
              <input id="signp-name" className="signp__input" value={name} onChange={e => setName(e.target.value)} autoComplete="name" maxLength={120} required />
              {name.trim() && <p className="signp__preview" aria-hidden="true">{name.trim()}</p>}
              <label className="signp__check">
                <input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} />
                <span>I have read {names.length > 1 ? 'these documents' : 'this document'} and agree to sign electronically. My typed name is my signature.</span>
              </label>
              {error && <p className="signp__error" role="alert">{error}</p>}
              <button className="signp__btn" type="submit" disabled={busy}>{busy ? 'Signing…' : 'Sign'}</button>
              <p className="signp__muted signp__small">We record the time, your IP address and device with your signature, and email you a signed copy.</p>
            </form>
          </>
        )}

        <footer className="signp__foot">{p.firm.footer?.trim() || p.firm.name}</footer>
      </div>
    </main>
  )
}
