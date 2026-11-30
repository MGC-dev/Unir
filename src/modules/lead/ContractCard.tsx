import { useState } from 'react'
import { leadsApi, live } from '../../api'
import type { Lead } from '../../api/types'
import { Icon } from '../../shared/Icon'
import { Tag } from '../../shared/ui'
import { when } from '../../shared/format'
import { toast } from '../../shared/toast'

/**
 * The documents sent to a lead: when they were sent, opened and signed. Live, it also opens the signed copy, or emails
 * the signing link again while the client hasn't signed.
 */
export function ContractCard({ lead: l, title }: { lead: Lead; title: string }) {
  const [busy, setBusy] = useState(false)
  const d = l.doc
  if (!d) return null
  const signed = d.status === 'signed'
  const opened = !signed && d.viewed
  const line = [`Sent ${when(d.sent)}`, opened ? `opened ${when(d.viewed!)}` : '', d.signed ? `signed ${when(d.signed)}` : ''].filter(Boolean).join(', ')

  const openCopy = async () => {
    // Open the tab now, so the browser doesn't block it as a pop-up, then point it at the file.
    const tab = window.open('', '_blank')
    try { const url = await leadsApi.signedCopyUrl(d.signedFile!); if (tab) tab.location.href = url; else window.location.href = url }
    catch (e) { tab?.close(); toast('Couldn’t open the signed copy', e instanceof Error ? e.message : undefined) }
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
        {live && (signed ? d.signedFile : true) && (
          <p className="lead__doc-actions">
            {signed
              ? <button type="button" className="btn btn--sm" onClick={openCopy}>Open signed copy</button>
              : <button type="button" className="btn btn--sm" onClick={resend} disabled={busy}>{busy ? 'Sending…' : 'Send link again'}</button>}
          </p>
        )}
      </div>
      {signed ? <Tag tone="green" icon="check">Signed</Tag> : opened ? <Tag tone="tint">Opened</Tag> : <Tag tone="orange">Awaiting signature</Tag>}
    </div>
  )
}
