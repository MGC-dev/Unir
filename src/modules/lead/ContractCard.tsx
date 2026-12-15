import { useState } from 'react'
import { leadsApi, live } from '../../api'
import type { Lead } from '../../api/types'
import { Icon } from '../../shared/Icon'
import { Tag } from '../../shared/ui'
import { when } from '../../shared/format'
import { useUi } from '../../app/UiContext'

const fmt = (n: number, c: string) => { try { return new Intl.NumberFormat('en-US', { style: 'currency', currency: c.toUpperCase() }).format(n) } catch { return `${n} ${c.toUpperCase()}` } }
import { toast } from '../../shared/toast'

/**
 * The documents sent to a lead: when they were sent, opened and signed. Live, it also opens the signed copy, or emails
 * the signing link again while the client hasn't signed.
 */
export function ContractCard({ lead: l, title }: { lead: Lead; title: string }) {
  const [busy, setBusy] = useState(false)
  const { openModal } = useUi()
  const d = l.doc
  if (!d) return null
  const signed = d.status === 'signed'
  const draft = d.status === 'draft'
  const opened = !signed && d.viewed
  const pay = d.payment
  const line = draft
    ? `Prepared ${when(d.sent)} from the consultation call. Not sent yet.`
    : [`Sent ${when(d.sent)}`, opened ? `opened ${when(d.viewed!)}` : '', d.signed ? `signed ${when(d.signed)}` : '',
      pay ? (pay.status === 'paid' ? `paid ${fmt(pay.amount, pay.currency)}${pay.paid ? ' ' + when(pay.paid) : ''}` : `payment of ${fmt(pay.amount, pay.currency)} requested${pay.requested ? ' ' + when(pay.requested) : ''}`) : '',
    ].filter(Boolean).join(', ')

  const openCopy = async () => {
    // Open the tab now, so the browser doesn't block it as a pop-up, then point it at the file.
    const tab = window.open('', '_blank')
    try { const url = await leadsApi.signedCopyUrl(d.signedFile!); if (tab) tab.location.href = url; else window.location.href = url }
    catch (e) { tab?.close(); toast('Couldn’t open the signed copy', e instanceof Error ? e.message : undefined) }
  }
  const sendDraft = async () => {
    if (!confirm(`Email ${l.name} the contract to sign${l.email ? ` at ${l.email}` : ''}?`)) return
    setBusy(true)
    try { await leadsApi.sendForSignature(l.id) } finally { setBusy(false) }
  }
  const resend = async () => {
    if (!confirm(`Email ${l.name} a new signing link${d.sentTo ? ` at ${d.sentTo}` : ''}? Earlier links will stop working.`)) return
    setBusy(true)
    try { await leadsApi.sendForSignature(l.id) } finally { setBusy(false) }
  }

  return (
    <div className="lead__doc lead__doc--contract">
      <span className="lead__next-icon"><Icon name="doc" /></span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <b>{title}</b>
        <p>{line}</p>
        {draft && <p>Check what was filled in from the call (Edit and send), or send it as it is.</p>}
        {live && (signed ? d.signedFile : true) && (
          <p className="lead__doc-actions">
            {draft ? <>
              <button type="button" className="btn btn--sm btn--prominent" onClick={sendDraft} disabled={busy}>{busy ? 'Sending…' : 'Send to client'}</button>
              <button type="button" className="btn btn--sm" onClick={() => openModal({ type: 'send-docs', id: l.id })}>Edit and send</button>
            </> : signed
              ? <button type="button" className="btn btn--sm" onClick={openCopy}>Open signed copy</button>
              : <button type="button" className="btn btn--sm" onClick={resend} disabled={busy}>{busy ? 'Sending…' : 'Send link again'}</button>}
          </p>
        )}
      </div>
      {draft ? <Tag tone="orange" icon="pencil">Ready for review</Tag>
        : pay?.status === 'paid' ? <Tag tone="green" icon="check">Paid</Tag>
        : pay ? <Tag tone="orange">Payment pending</Tag>
        : signed ? <Tag tone="green" icon="check">Signed</Tag> : opened ? <Tag tone="tint">Opened</Tag> : <Tag tone="orange">Awaiting signature</Tag>}
    </div>
  )
}
