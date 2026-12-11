import { supabase } from '../../lib/supabase'
import { useEffect, useRef, useState } from 'react'
import { useNavigate,useParams } from 'react-router-dom'
import { IconArrowLeft,IconPrinter,IconPencil,IconCreditCard,IconCopy,IconClock,IconUser,IconActivity,IconFileText } from '@tabler/icons-react'
import { Tag } from '../../shared/ui'
import { leadsApi,useQuery } from '../../api'
import type { Payment } from './types'
import { billingService } from './billingService'
import { InvoiceForm } from './InvoiceForm'
import type { Invoice, InvoiceInput, InvoiceStatus } from './types'
import './billing.css'
const labels:Record<InvoiceStatus,string>={draft:'Draft',sent:'Sent',partially_paid:'Partially paid',paid:'Paid',overdue:'Overdue',void:'Void'};const tones:Record<InvoiceStatus,'tint'|'green'|'orange'|'red'>={draft:'tint',sent:'tint',partially_paid:'orange',paid:'green',overdue:'red',void:'tint'}
const amount=(n:number,c:string)=>new Intl.NumberFormat(undefined,{style:'currency',currency:c,maximumFractionDigits:2}).format(n);const date=(n:number)=>new Date(n).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'});const stamp=(n:number)=>new Date(n).toLocaleString('en-US',{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'})
export default function InvoiceDetail() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const leads = useQuery(() => leadsApi.list()) ?? []
  const [payments, setPayments] = useState<Payment[]>([])
  const [paymentsLoading, setPaymentsLoading] = useState(true)
  const [paymentsError, setPaymentsError] = useState('')

  const [invoice, setInvoice] = useState<Invoice | null>(null)
  const [editing, setEditing] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [sendingEmail, setSendingEmail] = useState(false)
  const [emailFeedback, setEmailFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null)
  const sendingEmailRef = useRef(false)

  useEffect(() => {
    let active = true

    const loadInvoice = async () => {
      try {
        setLoading(true)
        setLoadError('')
        setInvoice(null)

        const record = await billingService.getInvoice(id)

        if (active) setInvoice(record)
      } catch (error) {
      console.error('Invoice update failed:', error)
      window.alert(
        error instanceof Error ? error.message : JSON.stringify(error),
      )
    } finally {
        if (active) setLoading(false)
      }
    }

    void loadInvoice()

    return () => {
      active = false
    }
  }, [id])

  useEffect(() => {
  let active = true

  const loadPayments = async () => {
    try {
      setPaymentsLoading(true)
      setPaymentsError('')

      // Fetch real payment records and their invoice allocations from Supabase.
      const records = await billingService.listPayments()

      if (active) {
        setPayments(
          records.filter((payment) => payment.invoiceId === id)
        )
      }
    } catch (error) {
      console.error('Invoice payment history failed to load:', error)

      if (active) {
        setPaymentsError(
          error instanceof Error
            ? error.message
            : 'Unable to load payment history.'
        )
      }
    } finally {
      if (active) {
        setPaymentsLoading(false)
      }
    }
  }

  void loadPayments()

  return () => {
    active = false
  }
}, [id])

  const save = async (input: InvoiceInput) => {
    try {
      const updated = await billingService.updateInvoice(id, input)
      setInvoice(updated)
      setEditing(false)
    } catch (error) {
      console.error('Invoice update failed:', error)
      window.alert(
        error instanceof Error ? error.message : JSON.stringify(error),
      )
    }
  }

  if (loading) {
    return <div className="billing-page"><p className="billing-empty">Loading invoice...</p></div>
  }

  if (loadError) {
    return (
      <div className="billing-page">
        <button className="btn" onClick={() => navigate('/dashboard/billing/invoices')}>
          <IconArrowLeft size={16} /> Back to invoices
        </button>
        <p className="billing-error">{loadError}</p>
      </div>
    )
  }
  const sendInvoiceEmail = async () => {
    // Ref guard blocks rapid repeat clicks before React has re-rendered.
    if (sendingEmailRef.current) return

    if (!supabase) {
      setEmailFeedback({ type: 'error', message: 'Supabase is not configured.' })
      return
    }

    sendingEmailRef.current = true
    setSendingEmail(true)
    setEmailFeedback(null)

    try {
      const {
        data: { session },
        error: sessionError,
      } = await supabase.auth.getSession()

      if (sessionError) throw sessionError
      if (!session?.access_token) throw new Error('Please log in again.')

      const response = await fetch('/api/billing/invoices/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ invoiceId: id }),
      })

      const responseText = await response.text()
      let result: any = {}
      try {
        result = responseText ? JSON.parse(responseText) : {}
      } catch {
        console.error('Non-JSON API response:', responseText)
        throw new Error(`Email API returned an invalid response (HTTP ${response.status}). Check the backend terminal.`)
      }

      if (!response.ok || result.success === false) {
        console.error('Invoice email API error:', result)
        const message =
          typeof result.error === 'string' ? result.error :
          typeof result.error?.message === 'string' ? result.error.message :
          typeof result.details === 'string' ? result.details :
          `Invoice email request failed (${response.status}).`
        throw new Error(message)
      }

      setEmailFeedback({
        type: 'success',
        message: `Invoice email sent successfully${result.recipient ? ` to ${result.recipient}` : ''}.`,
      })
      setInvoice((current) => current && current.status === 'draft' ? { ...current, status: 'sent' } : current)
    } catch (error) {
      console.error('Invoice email failed:', error)
      setEmailFeedback({
        type: 'error',
        message: error instanceof Error ? error.message : 'Invoice email failed. Please try again.',
      })
    } finally {
      sendingEmailRef.current = false
      setSendingEmail(false)
    }
  }

   if(!invoice)return <div className="billing-page"><button className="btn" onClick={()=>navigate('/dashboard/billing/invoices')}><IconArrowLeft size={16}/> Back to invoices</button><p className="billing-empty">Invoice not found.</p></div>
 return <div className="billing-page">
  <div className="billing-detail-actions"><button className="btn btn--plain" onClick={()=>navigate('/dashboard/billing/invoices')}><IconArrowLeft size={16}/>All invoices</button>
  <div className="billing-action-group">
  <button className="btn" onClick={()=>setEditing(true)}><IconPencil size={15}/>Edit invoice</button>
  <button
  className="btn"
  onClick={sendInvoiceEmail}
  disabled={!invoice.customerEmail || sendingEmail}
  aria-busy={sendingEmail}
  title={!invoice.customerEmail ? 'Customer email is missing' : sendingEmail ? 'Sending invoice email' : 'Send invoice PDF by email'}
>
  {sendingEmail ? <span className="billing-email-spinner" aria-hidden="true" /> : <IconFileText size={15} />}
  {sendingEmail
  ? 'Sending…'
  : invoice.status === 'draft'
    ? 'Send Invoice'
    : 'Send Update / Resend'}
</button>
  <button className="btn" onClick={()=>navigate(`/dashboard/billing/payments?invoice=${invoice.id}`)}><IconCreditCard size={15}/>Record payment</button><button className="btn btn--prominent" onClick={()=>window.print()}><IconPrinter size={15}/>Print / Save PDF</button></div></div>
  {emailFeedback && (
    <div
      className={`billing-email-feedback billing-email-feedback--${emailFeedback.type}`}
      role={emailFeedback.type === 'error' ? 'alert' : 'status'}
      aria-live="polite"
    >
      <span aria-hidden="true">{emailFeedback.type === 'success' ? '✓' : '!'}</span>
      <p>{emailFeedback.message}</p>
      <button type="button" className="billing-email-feedback__close" onClick={() => setEmailFeedback(null)} aria-label="Dismiss message">×</button>
    </div>
  )}
  <div className="billing-detail-title"><div><p className="footnote">Invoice record</p><h2>{invoice.number}</h2><p>{invoice.customerName} · Created {date(invoice.createdAt)}</p></div><Tag tone={tones[invoice.status]}>{labels[invoice.status]}</Tag></div>
  <div className="billing-detail-kpis"><div><span>Invoice total</span><b>{amount(invoice.total,invoice.currency)}</b></div><div><span>Amount paid</span><b className="positive">{amount(invoice.amountPaid,invoice.currency)}</b></div><div><span>Balance due</span><b>{amount(invoice.balanceDue,invoice.currency)}</b></div><div><span>Late fees</span><b>{amount(invoice.lateFeeAmount,invoice.currency)}</b></div></div>
  <div className="billing-detail-grid"><div className="billing-detail-main">
   <section className="billing-panel">
    <div className="billing-panel__head">
      <div>
        <h3>Payment history</h3>
        <p className="footnote">
          Payments linked to this invoice
        </p>
      </div>

      <div className="billing-row-actions">
        <Tag tone="tint">
          {payments.length} {payments.length === 1 ? 'Payment' : 'Payments'}
        </Tag>

        <button
          className="btn btn--plain btn--sm"
          onClick={() =>
            navigate(`/dashboard/billing/payments?invoice=${invoice.id}`)
          }
        >
          View payments
        </button>
      </div>
    </div>

    {paymentsLoading ? (
      <p className="billing-empty">
        Loading payment history...
      </p>
    ) : paymentsError ? (
      <p className="billing-error" role="alert">
        {paymentsError}
      </p>
    ) : payments.length > 0 ? (
      <>
        <div className="billing-table-wrap">
          <table className="billing-table">
            <thead>
              <tr>
                <th>Payment reference</th>
                <th>Payment date</th>
                <th>Method</th>
                <th>Transaction ID</th>
                <th>Amount</th>
                <th>Status</th>
              </tr>
            </thead>

            <tbody>
              {payments.map((payment) => (
                <tr key={payment.id}>
                  <td>
                    <b>{payment.reference}</b>
                  </td>

                  <td>{date(payment.date)}</td>

                  <td>{payment.method}</td>

                  <td>
                    {payment.transactionId || '—'}
                  </td>

                  <td>
                    <b>
                      {amount(payment.amount, payment.currency)}
                    </b>
                  </td>

                  <td>
                    <Tag
                      tone={
                        payment.status === 'completed'
                          ? 'green'
                          : payment.status === 'pending'
                            ? 'orange'
                            : payment.status === 'failed'
                              ? 'red'
                              : 'tint'
                      }
                    >
                      {payment.status}
                    </Tag>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="billing-detail-bottom">
          <div className="billing-notes">
            <h4>Payment summary</h4>
            <p>
              {payments.length} payment record(s) linked to this invoice.
            </p>
          </div>

          <div className="billing-invoice-totals">
            <div>
              <span>Total recorded payments</span>
              <b>
                {amount(
                  payments.reduce(
                    (total, payment) =>
                      total + (
                        payment.status === 'completed'
                          ? payment.amount
                          : 0
                      ),
                    0
                  ),
                  invoice.currency
                )}
              </b>
            </div>

            <div>
              <span>Invoice amount paid</span>
              <b>
                {amount(invoice.amountPaid, invoice.currency)}
              </b>
            </div>

            <div className="is-balance">
              <span>Remaining balance</span>
              <b>
                {amount(invoice.balanceDue, invoice.currency)}
              </b>
            </div>
          </div>
        </div>
      </>
    ) : (
      <p className="billing-empty">
        No payment records are linked to this invoice yet.
      </p>
    )}
  </section>
   <section className="billing-panel"><div className="billing-panel__head"><div><h3>Late fee details</h3><p className="footnote">Late fee assessment for this invoice</p></div><Tag tone={invoice.lateFeeAmount>0?'orange':'tint'}>{invoice.lateFeeAmount>0?'Applied':'Not applied'}</Tag></div><div className="billing-latefee"><div><small>Late fee amount</small><b>{amount(invoice.lateFeeAmount,invoice.currency)}</b></div><div><small>Applied policy</small><b>{invoice.lateFeeRule}</b></div>
   {/* <p>Late-fee calculation is displayed for transparency. Automatic assessment and firm-specific rules will be configured in Billing Settings during the backend phase.</p> */}
   </div></section>
   {/* <section className="billing-panel"><div className="billing-panel__head"><div><h3>Payment history</h3><p className="footnote">Payments linked to this invoice</p></div><button className="btn btn--plain btn--sm" onClick={()=>navigate(`/dashboard/billing/payments?invoice=${invoice.id}`)}>View payments</button></div>{payments.length?<div className="billing-table-wrap"><table className="billing-table"><thead><tr><th>Reference</th><th>Date</th><th>Method</th><th>Amount</th><th>Status</th></tr></thead><tbody>{payments.map(p=><tr key={p.id}><td><b>{p.reference}</b></td><td>{date(p.date)}</td><td>{p.method}</td><td><b>{amount(p.amount,p.currency)}</b></td><td>{p.status}</td></tr>)}</tbody></table></div>:<p className="billing-empty">No payments have been recorded against this invoice yet.</p>}</section> */}
  </div><aside className="billing-detail-side">
   <section className="billing-panel"><div className="billing-panel__head"><div><h3>Record ownership</h3><p className="footnote">Audit information</p></div><IconUser size={17}/></div><div className="billing-owner"><div className="billing-avatar">{invoice.createdBy.split(' ').map(x=>x[0]).join('').slice(0,2).toUpperCase()}</div><div><small>Created by</small><b>{invoice.createdBy}</b><span>{stamp(invoice.createdAt)}</span></div></div><div className="billing-owner"><div className="billing-avatar muted">{invoice.updatedBy.split(' ').map(x=>x[0]).join('').slice(0,2).toUpperCase()}</div><div><small>Last updated by</small><b>{invoice.updatedBy}</b><span>{stamp(invoice.updatedAt)}</span></div></div></section>
   {/* <section className="billing-panel"><div className="billing-panel__head"><div><h3>Activity timeline</h3><p className="footnote">Changes and events</p></div><IconActivity size={17}/></div><div className="billing-timeline">{invoice.activity.map(a=><div className="billing-timeline-item" key={a.id}><i/><div><b>{a.action}</b><span>{a.by} · {stamp(a.at)}</span>{a.detail&&<small>{a.detail}</small>}</div></div>)}</div></section> */}
   <section className="billing-panel billing-quick-links"><div className="billing-panel__head"><h3>Related records</h3></div><button onClick={()=>navigate(`/dashboard/billing/payments?invoice=${invoice.id}`)}><IconCreditCard size={16}/>Payments <span>→</span></button><button onClick={()=>navigate('/dashboard/billing/payment-plans')}><IconClock size={16}/>Payment plans <span>→</span></button><button onClick={()=>navigate('/dashboard/billing/installments')}><IconFileText size={16}/>Installments <span>→</span></button></section>
  </aside></div>
  {/* <p className="billing-footnote">Demo data only. Audit identity, payment gateway status, invoice delivery and late-fee calculations will be supplied by the authenticated backend.</p> */}
  {editing&&<InvoiceForm leads={leads} initial={invoice} onClose={()=>setEditing(false)} onSave={save}/>}
 </div>
}
