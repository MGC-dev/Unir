import { NextRequest, NextResponse } from 'next/server'
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { serviceClient } from '@mgc/db'
import { sendEmail } from '../../../../../server/email/emailService'

export const runtime = 'nodejs'

const BRAND = {
  name: process.env.EMAIL_BRAND_NAME || 'MG Consulting Firm',
  address: process.env.EMAIL_BRAND_ADDRESS || 'Los Angeles, California',
  email: process.env.EMAIL_BRAND_EMAIL || 'mgcentral@mgconsultingfirm.com',
  website: process.env.EMAIL_BRAND_WEBSITE || 'https://mgconsultingfirm.com/',
  navy: rgb(47 / 255, 69 / 255, 83 / 255),
  text: rgb(38 / 255, 51 / 255, 61 / 255),
  muted: rgb(104 / 255, 119 / 255, 129 / 255),
  light: rgb(241 / 255, 245 / 255, 247 / 255),
  rule: rgb(222 / 255, 229 / 255, 233 / 255),
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  if (error && typeof error === 'object') {
    const value = error as Record<string, unknown>
    const parts = [value.message, value.details, value.hint, value.code]
      .filter((part): part is string => typeof part === 'string' && part.length > 0)
    if (parts.length) return parts.join(' | ')
    return JSON.stringify(error)
  }
  return String(error)
}

function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]!)
}

function money(value: number, currency: string): string {
  const code = /^[A-Z]{3}$/.test(currency) ? currency : 'USD'
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: code })
    .format(Number.isFinite(value) ? value : 0)
}

function pdfText(value: unknown): string {
  return String(value ?? '').replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ')
}

function wrap(value: unknown, font: PDFFont, size: number, width: number): string[] {
  const words = pdfText(value).split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let current = ''
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word
    if (font.widthOfTextAtSize(candidate, size) <= width) current = candidate
    else {
      if (current) lines.push(current)
      current = word
    }
  }
  if (current) lines.push(current)
  return lines.length ? lines : ['']
}

function rule(page: PDFPage, y: number, x1 = 48, x2 = 547) {
  page.drawLine({
    start: { x: x1, y }, end: { x: x2, y },
    thickness: 0.8, color: BRAND.rule,
  })
}

async function getLogo(): Promise<Buffer | null> {
  try {
    return await readFile(path.join(process.cwd(), 'public', 'brand', 'mgc-logo.png'))
  } catch {
    console.warn('MGC logo missing: public/brand/mgc-logo.png')
    return null
  }
}

async function createInvoicePdf(invoice: any, items: any[], logoBytes: Buffer | null) {
  const pdf = await PDFDocument.create()
  const regular = await pdf.embedFont(StandardFonts.Helvetica)
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  const logo = logoBytes ? await pdf.embedPng(logoBytes).catch(() => null) : null
  const currency = invoice.currency_code || 'USD'
  const invoiceNumber = invoice.invoice_number || invoice.id
  const total = Number(invoice.total_amount || 0)
  const paid = Number(invoice.amount_paid || 0)
  const balance = Number(invoice.balance_due ?? total - paid)
  let page: PDFPage = pdf.addPage([595.28, 841.89])
  const pages: PDFPage[] = [page]
  let y = 790

  const newPage = (continuation = false) => {
    page = pdf.addPage([595.28, 841.89])
    pages.push(page)
    y = 790
    if (continuation) {
      page.drawText(BRAND.name, { x: 48, y, size: 11, font: bold, color: BRAND.navy })
      page.drawText('INVOICE DETAILS (CONTINUED)', {
        x: 345, y, size: 9, font: bold, color: BRAND.muted,
      })
      y -= 28
      rule(page, y)
      y -= 24
    }
  }

  const draw = (value: unknown, x: number, atY: number, size = 11, font = regular, color = BRAND.text) => {
    page.drawText(pdfText(value), { x, y: atY, size, font, color })
  }

  const ensure = (height: number) => {
    if (y - height < 82) newPage(true)
  }

  if (logo) {
    const scale = Math.min(118 / logo.width, 92 / logo.height)
    page.drawImage(logo, {
      x: 48, y: 735, width: logo.width * scale, height: logo.height * scale,
    })
  } else {
    draw(BRAND.name, 48, 770, 20, bold, BRAND.navy)
  }

  draw(BRAND.address, 355, 785, 9, regular, BRAND.muted)
  draw(BRAND.email, 355, 769, 9, regular, BRAND.muted)
  draw(BRAND.website.replace(/^https?:\/\//, '').replace(/\/$/, ''), 355, 753, 9, regular, BRAND.muted)

  y = 700
  draw('INVOICE', 48, y, 26, bold, BRAND.navy)
  draw(`INVOICE NO. ${invoiceNumber}`, 355, y + 4, 9, bold, BRAND.text)
  y -= 42

  draw('BILL TO', 48, y, 8, bold, BRAND.muted)
  draw('INVOICE INFORMATION', 355, y, 8, bold, BRAND.muted)
  y -= 22
  draw(invoice.customer_name || 'Client', 48, y, 13, bold)
  draw(`Invoice date: ${invoice.issue_date || 'Not specified'}`, 355, y, 10)
  y -= 18
  if (invoice.customer_email) draw(invoice.customer_email, 48, y, 10, regular, BRAND.muted)
  draw(`Due date: ${invoice.due_date || 'Not specified'}`, 355, y, 10)
  y -= 34

  rule(page, y)
  y -= 26
  draw('SERVICE / DESCRIPTION', 48, y, 9, bold, BRAND.muted)
  draw('AMOUNT', 455, y, 9, bold, BRAND.muted)
  y -= 24

  const invoiceItems = items.length ? items : [{
    description: 'Professional services',
    quantity: 1,
    unit_price: total,
  }]

  for (const item of invoiceItems) {
    const descriptionLines = wrap(item.description || 'Professional services', regular, 11, 350)
    const amount = Number(item.quantity || 1) * Number(item.unit_price || 0)
    ensure(descriptionLines.length * 17 + 28)
    descriptionLines.forEach((line, index) => {
      draw(line, 48, y, 11)
      if (index === 0) draw(money(amount, currency), 455, y, 11)
      y -= 17
    })
    y -= 8
    rule(page, y)
    y -= 24
  }

  const summary = [
    ['Subtotal', money(Number(invoice.subtotal || 0), currency), false],
    ['Tax', money(Number(invoice.tax_amount || 0), currency), false],
    ['Discount', money(Number(invoice.discount_amount || 0), currency), false],
    ['Invoice total', money(total, currency), true],
    ['Amount paid', money(paid, currency), false],
  ] as Array<[string, string, boolean]>

  ensure(190)
  for (const [label, value, strong] of summary) {
    draw(label, 350, y, strong ? 11 : 10, strong ? bold : regular, strong ? BRAND.navy : BRAND.muted)
    draw(value, 455, y, strong ? 11 : 10, strong ? bold : regular, BRAND.text)
    y -= strong ? 24 : 21
  }

  // Prominent balance area without an enclosing page frame.
  ensure(82)
  y -= 4
  page.drawRectangle({ x: 338, y: y - 16, width: 209, height: 58, color: BRAND.light })
  draw('BALANCE DUE', 350, y + 19, 8, bold, BRAND.muted)
  draw(money(balance, currency), 350, y - 2, 19, bold, BRAND.navy)
  y -= 58

  if (invoice.notes) {
    ensure(50)
    y -= 16
    draw('ADDITIONAL NOTES', 48, y, 8, bold, BRAND.muted)
    y -= 20
    for (const line of wrap(invoice.notes, regular, 10, 495)) {
      ensure(16)
      draw(line, 48, y, 10, regular, BRAND.text)
      y -= 16
    }
  }

  ensure(40)
  y -= 18
  draw('Thank you for your business.', 48, y, 11, bold, BRAND.navy)
  y -= 16
  draw('Please contact our office if you have any questions about this invoice.', 48, y, 9, regular, BRAND.muted)

  pages.forEach((pdfPage, index) => {
    rule(pdfPage, 55)
    pdfPage.drawText(`${BRAND.name}  |  ${BRAND.email}  |  ${BRAND.website.replace(/^https?:\/\//, '').replace(/\/$/, '')}`, {
      x: 48, y: 37, size: 8, font: regular, color: BRAND.muted,
    })
    pdfPage.drawText(`Page ${index + 1} of ${pages.length}`, {
      x: 490, y: 37, size: 8, font: regular, color: BRAND.muted,
    })
  })

  return Buffer.from(await pdf.save())
}

function invoiceEmailHtml(invoice: any, invoiceNumber: string, balanceDue: string) {
  const client = escapeHtml(invoice.customer_name || 'Client')
  const logo = `<img src="cid:mgc-logo" width="104" alt="${escapeHtml(BRAND.name)}" style="display:block;width:104px;height:auto;border:0;">`
  const issueDate = escapeHtml(invoice.issue_date || 'Not specified')
  const dueDate = escapeHtml(invoice.due_date || 'Not specified')
  const website = escapeHtml(BRAND.website)
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head>
<body style="margin:0;padding:0;background:#f2f5f7;font-family:Arial,Helvetica,sans-serif;color:#26333d;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f2f5f7;">
    <tr><td align="center" style="padding:34px 14px;">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:640px;background:#ffffff;">
        <tr><td style="padding:26px 34px 22px;border-bottom:4px solid #2f4553;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr>
            <td align="left" valign="middle">${logo}</td>
            <td align="right" valign="middle" style="font-size:11px;line-height:1.6;letter-spacing:1.2px;color:#71808a;font-weight:bold;">CLIENT BILLING<br><span style="font-weight:normal;letter-spacing:0;">${escapeHtml(BRAND.address)}</span></td>
          </tr></table>
        </td></tr>
        <tr><td style="padding:34px 34px 12px;">
          <div style="font-size:11px;line-height:1.4;letter-spacing:1.6px;font-weight:bold;color:#71808a;">INVOICE NOTIFICATION</div>
          <h1 style="margin:10px 0 0;font-size:27px;line-height:1.25;font-weight:700;color:#2f4553;">Your invoice is ready</h1>
          <p style="margin:22px 0 10px;font-size:15px;line-height:1.7;">Hello ${client},</p>
          <p style="margin:0;font-size:14px;line-height:1.8;color:#53616b;">Your invoice has been successfully registered with MG Consulting Firm. A PDF copy is attached for your records.</p>
        </td></tr>
        <tr><td style="padding:22px 34px 8px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
            <tr><td style="padding:0 0 12px;font-size:11px;letter-spacing:1.3px;font-weight:bold;color:#71808a;">INVOICE OVERVIEW</td></tr>
            <tr><td style="padding:14px 0;border-top:1px solid #e1e7eb;border-bottom:1px solid #e1e7eb;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr><td style="font-size:12px;color:#71808a;padding:5px 0;">Invoice number</td><td align="right" style="font-size:13px;font-weight:bold;color:#26333d;padding:5px 0;">${escapeHtml(invoiceNumber)}</td></tr>
                <tr><td style="font-size:12px;color:#71808a;padding:5px 0;">Invoice date</td><td align="right" style="font-size:13px;color:#26333d;padding:5px 0;">${issueDate}</td></tr>
                <tr><td style="font-size:12px;color:#71808a;padding:5px 0;">Payment due</td><td align="right" style="font-size:13px;color:#26333d;padding:5px 0;">${dueDate}</td></tr>
              </table>
            </td></tr>
            <tr><td style="padding:19px 20px;background:#f1f5f7;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr>
                <td valign="middle"><div style="font-size:11px;letter-spacing:1px;font-weight:bold;color:#71808a;">BALANCE DUE</div><div style="margin-top:6px;font-size:27px;line-height:1.2;font-weight:bold;color:#2f4553;">${escapeHtml(balanceDue)}</div></td>
                <td align="right" valign="middle" style="font-size:12px;color:#53616b;">Please refer to<br>the attached invoice</td>
              </tr></table>
            </td></tr>
          </table>
        </td></tr>
        <tr><td style="padding:24px 34px 32px;">
          <p style="margin:0;font-size:14px;line-height:1.8;color:#53616b;">If you have questions or need assistance, please contact our office. We appreciate the opportunity to work with you.</p>
          <p style="margin:22px 0 0;font-size:14px;line-height:1.7;color:#26333d;">Kind regards,<br><strong style="color:#2f4553;">MG Consulting Firm</strong></p>
        </td></tr>
        <tr><td style="padding:20px 34px;background:#2f4553;color:#ffffff;">
          <div style="font-size:13px;font-weight:bold;letter-spacing:.3px;">MG Consulting Firm</div>
          <div style="padding-top:7px;font-size:11px;line-height:1.8;color:#e2e9ed;">${escapeHtml(BRAND.address)}<br><a href="mailto:${escapeHtml(BRAND.email)}" style="color:#ffffff;text-decoration:none;">${escapeHtml(BRAND.email)}</a> &nbsp;|&nbsp; <a href="${website}" style="color:#ffffff;text-decoration:none;">mgconsultingfirm.com</a></div>
          <div style="padding-top:12px;font-size:10px;line-height:1.6;color:#c7d2d9;">This email and its attachment are intended for the addressed recipient. Please keep this invoice for your records.</div>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`
}

export async function POST(request: NextRequest) {
  const authorization = request.headers.get('authorization')
  const token = authorization?.replace(/^Bearer\s+/i, '')
  if (!token) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 })

  try {
    const body = await request.json()
    const invoiceId = String(body.invoiceId || '')
    if (!invoiceId) return NextResponse.json({ error: 'Invoice ID is required.' }, { status: 400 })

    const db: any = serviceClient({
      SUPABASE_URL: process.env.SUPABASE_URL!,
      SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY!,
    })

    const { data: authData, error: authError } = await db.auth.getUser(token)
    if (authError || !authData.user) {
      return NextResponse.json({ error: 'Invalid or expired session.' }, { status: 401 })
    }

    const { data: invoice, error: invoiceError } = await db
      .from('invoices').select('*').eq('id', invoiceId).single()
    if (invoiceError || !invoice) return NextResponse.json({ error: 'Invoice not found.' }, { status: 404 })

    const { data: membership, error: membershipError } = await db
      .from('firm_members').select('firm_id')
      .eq('firm_id', invoice.firm_id).eq('user_id', authData.user.id).maybeSingle()
    if (membershipError || !membership) {
      return NextResponse.json({ error: 'You do not have access to this invoice.' }, { status: 403 })
    }
    if (!invoice.customer_email) {
      return NextResponse.json({ error: 'The invoice has no customer email address.' }, { status: 400 })
    }

    const [{ data: items, error: itemsError }, { data: firm, error: firmError }] = await Promise.all([
      db.from('invoice_items').select('*').eq('invoice_id', invoiceId).eq('firm_id', invoice.firm_id),
      db.from('firms').select('name').eq('id', invoice.firm_id).single(),
    ])
    if (itemsError) throw itemsError
    if (firmError || !firm) throw firmError || new Error('Firm not found.')

    const logoBytes = await getLogo()
    const pdf = await createInvoicePdf(invoice, items || [], logoBytes)
    const provider = process.env.EMAIL_PROVIDER || 'resend'
    const from = provider === 'gmail_smtp' ? process.env.EMAIL_SMTP_USER : process.env.EMAIL_FROM_ADDRESS
    if (!from) throw new Error('Email sender address is not configured.')

    const invoiceNumber = invoice.invoice_number || invoice.id
    const currency = invoice.currency_code || 'USD'
    const due = money(Number(invoice.balance_due ?? Number(invoice.total_amount || 0) - Number(invoice.amount_paid || 0)), currency)
    const subject = `Invoice ${invoiceNumber} | ${BRAND.name}`

    const attachments: any[] = [{
      filename: `Invoice-${invoiceNumber}.pdf`,
      content: pdf,
      contentType: 'application/pdf',
    }]
    if (logoBytes) {
      attachments.push({
        filename: 'mgc-logo.png',
        content: logoBytes,
        contentType: 'image/png',
        cid: 'mgc-logo',
        contentDisposition: 'inline',
      })
    }

    const emailResult = await sendEmail({
      from,
      to: invoice.customer_email,
      subject,
      text: `Hello ${invoice.customer_name || 'Client'},\n\nYour invoice has been registered with MG Consulting Firm. Please find the PDF attached.\n\nInvoice: ${invoiceNumber}\nInvoice date: ${invoice.issue_date || 'Not specified'}\nDue date: ${invoice.due_date || 'Not specified'}\nBalance due: ${due}\n\nKind regards,\n${BRAND.name}\n${BRAND.address}\n${BRAND.email}\n${BRAND.website}`,
      html: invoiceEmailHtml(invoice, invoiceNumber, due),
      attachments,
    })

    if (!emailResult.success) {
      await db.from('invoice_email_logs').insert({
        firm_id: invoice.firm_id, invoice_id: invoiceId,
        recipient_email: invoice.customer_email, subject, provider,
        status: 'failed', error_message: emailResult.error || 'Email delivery failed.',
        created_by: authData.user.id,
      })
      return NextResponse.json({
        error: 'Invoice email could not be submitted.',
        details: emailResult.error,
      }, { status: 502 })
    }

    const { error: logError } = await db.from('invoice_email_logs').insert({
      firm_id: invoice.firm_id, invoice_id: invoiceId,
      recipient_email: invoice.customer_email, subject, provider,
      status: 'sent', sent_at: new Date().toISOString(),
      created_by: authData.user.id,
    })
    if (logError) console.error('Invoice email log insert failed:', logError)

    if (invoice.status === 'draft' || invoice.status === 'Draft') {
      const sentStatus = invoice.status === 'Draft' ? 'Sent' : 'sent'
      const { error: statusError } = await db.from('invoices')
        .update({ status: sentStatus }).eq('id', invoiceId).eq('firm_id', invoice.firm_id)
      if (statusError) console.error('Invoice status update failed:', statusError)
    }

    return NextResponse.json({
      success: true,
      message: 'Invoice email sent successfully.',
      recipient: invoice.customer_email,
    })
  } catch (error) {
    console.error('Invoice email failed:', error)
    return NextResponse.json({ error: errorMessage(error) }, { status: 500 })
  }
}
