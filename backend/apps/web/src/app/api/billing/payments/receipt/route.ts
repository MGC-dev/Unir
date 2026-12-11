
import { NextRequest, NextResponse } from 'next/server'
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import { serviceClient } from '@mgc/db'
import { sendEmail } from '../../../../../server/email/emailService'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

export const runtime = 'nodejs'

const money = (value: number, currency: string) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
  }).format(Number.isFinite(value) ? value : 0)

const safeText = (value: unknown, fallback = '—') =>
  String(value ?? '').trim() || fallback

async function loadLogo(pdf: PDFDocument) {
  // The app's public logo is backend/apps/web/public/brand/mgc-logo.png.
  const candidates = [
    path.join(process.cwd(), 'public', 'brand', 'mgc-logo.png'),
    path.join(process.cwd(), 'apps', 'web', 'public', 'brand', 'mgc-logo.png'),
  ]

  for (const candidate of candidates) {
    try {
      const bytes = await readFile(candidate)
      return await pdf.embedPng(bytes)
    } catch {
      // Keep the receipt usable if the logo is unavailable at runtime.
    }
  }

  return null
}

async function createReceiptPdf(
  payment: any,
  invoice: any,
  firm: any,
  allocations: any[],
  allocationInvoices: any[],
  invoiceHistory: any[],
) {
  const pdf = await PDFDocument.create()
  const page = pdf.addPage([595, 842])
  const regular = await pdf.embedFont(StandardFonts.Helvetica)
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  const logo = await loadLogo(pdf)

  const currency = payment.currency_code || invoice.currency_code || 'USD'
  const left = 48
  const right = 547
  const ink = rgb(0.12, 0.16, 0.22)
  const muted = rgb(0.38, 0.43, 0.51)
  const line = rgb(0.87, 0.90, 0.94)
  const blue = rgb(0.13, 0.28, 0.68)

  let y = 790

  const draw = (
    value: string,
    x: number,
    positionY: number,
    font = regular,
    size = 10,
    color = ink,
  ) => {
    page.drawText(value, {
      x,
      y: positionY,
      size,
      font,
      color,
      maxWidth: right - x,
    })
  }

  const rule = (positionY: number) => {
    page.drawLine({
      start: { x: left, y: positionY },
      end: { x: right, y: positionY },
      thickness: 1,
      color: line,
    })
  }

  if (logo) {
    const scale = Math.min(125 / logo.width, 48 / logo.height, 1)
    page.drawImage(logo, {
      x: left,
      y: y - logo.height * scale + 8,
      width: logo.width * scale,
      height: logo.height * scale,
    })
  }

  draw(safeText(firm.name, 'Your Firm'), logo ? 190 : left, y, bold, 17)
  draw('PAYMENT RECEIPT', left, 718, bold, 19, blue)
  draw(`Receipt number: ${safeText(payment.payment_number)}`, left, 690, bold)
  draw(`Payment date: ${safeText(payment.payment_date)}`, 330, 690)
  rule(674)

  draw('CLIENT & INVOICE', left, 652, bold, 10, muted)
  draw(`Client: ${safeText(invoice.customer_name, 'Client')}`, left, 630)
  draw(`Invoice: ${safeText(invoice.invoice_number)}`, left, 610)
  draw(`Payment method: ${safeText(payment.payment_method)}`, left, 590)
  draw(`Transaction reference: ${safeText(payment.transaction_reference)}`, left, 570)
  rule(550)

  draw('PAYMENT SUMMARY', left, 526, bold, 10, muted)
  draw('Total payment received', left, 498, regular, 11)
  draw(money(Number(payment.amount), currency), 390, 498, bold, 14, blue)

  const selectedAllocation = allocations
    .filter((item) => item.invoice_id === invoice.id)
    .reduce((sum, item) => sum + Number(item.allocated_amount || 0), 0)

  draw(`Allocated to invoice ${safeText(invoice.invoice_number)}`, left, 472)
  draw(money(selectedAllocation, currency), 390, 472, bold, 11)

  const otherAllocations = allocations.filter(
    (item) => item.invoice_id !== invoice.id,
  )

  if (otherAllocations.length) {
    draw('Other invoice allocations:', left, 448, bold, 9, muted)
    let allocationY = 430

    for (const allocation of otherAllocations) {
      const relatedInvoice = allocationInvoices.find(
        (item) => item.id === allocation.invoice_id,
      )
      draw(
        `${safeText(relatedInvoice?.invoice_number, 'Invoice')}: ${money(Number(allocation.allocated_amount || 0), currency)}`,
        left + 8,
        allocationY,
        regular,
        9,
      )
      allocationY -= 16
    }
  }

  const summaryY = otherAllocations.length ? 390 - otherAllocations.length * 16 : 440
  draw('INVOICE BALANCE', left, summaryY, bold, 10, muted)
  draw(`Invoice total: ${money(Number(invoice.total_amount), currency)}`, left, summaryY - 23)
  draw(`Total paid: ${money(Number(invoice.amount_paid), currency)}`, left, summaryY - 43)
  draw(
    `Remaining balance: ${money(Number(invoice.balance_due), currency)}`,
    left,
    summaryY - 63,
    bold,
  )

  let historyY = summaryY - 100
  rule(historyY + 18)
  draw('PAYMENT HISTORY FOR THIS INVOICE', left, historyY, bold, 10, muted)
  historyY -= 22

  if (!invoiceHistory.length) {
    draw('No previous payment history is available.', left, historyY, regular, 9, muted)
  } else {
    draw('Date', left, historyY, bold, 8, muted)
    draw('Reference', 155, historyY, bold, 8, muted)
    draw('Method', 315, historyY, bold, 8, muted)
    draw('Allocated', 445, historyY, bold, 8, muted)
    historyY -= 16

    for (const item of invoiceHistory.slice(0, 8)) {
      draw(safeText(item.payment_date), left, historyY, regular, 8)
      draw(safeText(item.payment_number), 155, historyY, regular, 8)
      draw(safeText(item.payment_method), 315, historyY, regular, 8)
      draw(money(Number(item.allocated_amount || 0), currency), 445, historyY, regular, 8)
      historyY -= 15
    }
  }

  rule(75)
  draw('Thank you for your payment.', left, 55, bold, 11, blue)
  draw('Please retain this receipt for your records.', left, 38, regular, 9, muted)

  return Buffer.from(await pdf.save())
}

export async function POST(request: NextRequest) {
  const token = request.headers
    .get('authorization')
    ?.replace(/^Bearer\s+/i, '')

  if (!token) {
    return NextResponse.json(
      { error: 'Authentication required.' },
      { status: 401 },
    )
  }

  try {
    const body = await request.json()
    const paymentId = String(body.paymentId || '')
    const action = String(body.action || 'download')

    if (!paymentId || !['download', 'email'].includes(action)) {
      return NextResponse.json(
        { error: 'A valid payment ID and action are required.' },
        { status: 400 },
      )
    }

    const db: any = serviceClient({
      SUPABASE_URL: process.env.SUPABASE_URL!,
      SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY!,
    })

    const { data: authData, error: authError } =
      await db.auth.getUser(token)

    if (authError || !authData.user) {
      return NextResponse.json(
        { error: 'Invalid or expired session.' },
        { status: 401 },
      )
    }

    const { data: payment, error: paymentError } = await db
      .from('payments')
      .select('*')
      .eq('id', paymentId)
      .single()

    if (paymentError || !payment) {
      return NextResponse.json(
        { error: 'Payment not found.' },
        { status: 404 },
      )
    }

    const { data: membership, error: membershipError } = await db
      .from('firm_members')
      .select('firm_id')
      .eq('firm_id', payment.firm_id)
      .eq('user_id', authData.user.id)
      .maybeSingle()

    if (membershipError || !membership) {
      return NextResponse.json(
        { error: 'You do not have access to this payment.' },
        { status: 403 },
      )
    }

    // Retrieve every allocation for this payment, not just the first one.
    const { data: allocations, error: allocationError } = await db
      .from('payment_allocations')
      .select('invoice_id, allocated_amount')
      .eq('payment_id', paymentId)
      .eq('firm_id', payment.firm_id)

    if (allocationError) throw allocationError

    if (!allocations?.length) {
      return NextResponse.json(
        { error: 'No invoice is linked to this payment.' },
        { status: 404 },
      )
    }

    const invoiceIds = [
      ...new Set(allocations.map((item: any) => item.invoice_id)),
    ]

    const [
      { data: linkedInvoices, error: invoicesError },
      { data: firm, error: firmError },
    ] = await Promise.all([
      db.from('invoices')
        .select('*')
        .eq('firm_id', payment.firm_id)
        .in('id', invoiceIds),
      db.from('firms')
        .select('name')
        .eq('id', payment.firm_id)
        .single(),
    ])

    if (invoicesError) throw invoicesError
    if (firmError || !firm) {
      throw firmError || new Error('Firm not found.')
    }

    const invoice = linkedInvoices?.find(
      (item: any) => allocations.some(
        (allocation: any) => allocation.invoice_id === item.id,
      ),
    )

    if (!invoice) {
      return NextResponse.json(
        { error: 'The linked invoice could not be found.' },
        { status: 404 },
      )
    }

    if (action === 'email' && !invoice.customer_email) {
      return NextResponse.json(
        { error: 'The client does not have an email address on this invoice.' },
        { status: 400 },
      )
    }

    // Payment history is specific to the invoice shown on this receipt.
    const { data: historyAllocations, error: historyAllocationError } =
      await db.from('payment_allocations')
        .select('payment_id, allocated_amount')
        .eq('invoice_id', invoice.id)
        .eq('firm_id', payment.firm_id)

    if (historyAllocationError) throw historyAllocationError

    const historyPaymentIds = [
      ...new Set((historyAllocations || []).map((item: any) => item.payment_id)),
    ]

    let historyPayments: any[] = []

    if (historyPaymentIds.length) {
      const { data, error } = await db.from('payments')
        .select('id, payment_number, payment_date, payment_method, payment_status')
        .eq('firm_id', payment.firm_id)
        .in('id', historyPaymentIds)
        .order('payment_date', { ascending: true })

      if (error) throw error
      historyPayments = data || []
    }

    const invoiceHistory = historyPayments
    .filter(
      (item) =>
        String(item.payment_status ?? '').trim().toLowerCase() === 'completed',
    )
    .map((historyPayment) => ({
        ...historyPayment,
        allocated_amount: (historyAllocations || [])
          .filter((item: any) => item.payment_id === historyPayment.id)
          .reduce(
            (sum: number, item: any) =>
              sum + Number(item.allocated_amount || 0),
            0,
          ),
      }))

    const pdf = await createReceiptPdf(
      payment,
      invoice,
      firm,
      allocations,
      linkedInvoices || [],
      invoiceHistory,
    )

    const filename = `Payment-Receipt-${payment.payment_number}.pdf`

    if (action === 'download') {
      return new NextResponse(new Uint8Array(pdf), {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="${filename}"`,
        },
      })
    }

    const provider = process.env.EMAIL_PROVIDER || 'resend'
    const from = provider === 'gmail_smtp'
      ? process.env.EMAIL_SMTP_USER
      : process.env.EMAIL_FROM_ADDRESS

    if (!from) {
      throw new Error('Email sender address is not configured.')
    }

    const result = await sendEmail({
      from,
      to: invoice.customer_email,
      subject: `Payment received – Receipt ${payment.payment_number}`,
      text: `Dear ${invoice.customer_name || 'Client'},

We have successfully received your payment of ${money(Number(payment.amount), payment.currency_code || invoice.currency_code || 'USD')}.

Invoice: ${invoice.invoice_number}
Payment reference: ${payment.payment_number}

Please find your payment receipt attached.

Thank you,
${firm.name}`,
      html: `<p>Dear ${invoice.customer_name || 'Client'},</p>
        <p>We have successfully received your payment of
        <strong>${money(Number(payment.amount), payment.currency_code || invoice.currency_code || 'USD')}</strong>.</p>
        <p><strong>Invoice:</strong> ${invoice.invoice_number}<br/>
        <strong>Payment reference:</strong> ${payment.payment_number}</p>
        <p>Please find your payment receipt attached.</p>
        <p>Thank you,<br/>${firm.name}</p>`,
      attachments: [{
        filename,
        content: pdf,
        contentType: 'application/pdf',
      }],
    })

    if (!result.success) {
      return NextResponse.json(
        {
          error: 'Payment was recorded, but receipt email delivery failed.',
          details: result.error,
        },
        { status: 502 },
      )
    }

    return NextResponse.json({
      success: true,
      message: 'Payment receipt emailed successfully.',
      recipient: invoice.customer_email,
    })
  } catch (error) {
    console.error('Payment receipt error:', error)

    return NextResponse.json(
      {
        error: error instanceof Error
          ? error.message
          : 'Unable to process payment receipt.',
      },
      { status: 500 },
    )
  }
}
