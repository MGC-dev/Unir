
import { supabase } from '../../lib/supabase'
import type {
  Invoice,
  InvoiceInput,
  InvoiceStatus,
  BillingCurrency,
  Payment,
  PaymentStatus,
} from './types'

type Membership = {
  firm_id: string
  full_name: string
}

type InvoiceItemRow = {
  id: string
  description: string
  quantity: number | string
  unit_price: number | string
  tax_rate: number | string
  line_subtotal: number | string | null
  line_tax: number | string | null
  line_total: number | string | null
}

type InvoiceRow = {
  id: string
  firm_id: string
  lead_id: string | null
  invoice_number: string
  customer_name: string | null
  customer_email: string | null
  issue_date: string
  due_date: string | null
  status: string
  currency_code: string
  subtotal: number | string
  tax_amount: number | string
  discount_amount: number | string
  total_amount: number | string
  amount_paid: number | string
  balance_due: number | string | null
  notes: string | null
  created_by: string | null
  created_at: string
  updated_at: string
  invoice_items?: InvoiceItemRow[]
}

const number = (value: number | string | null | undefined) =>
  Number(value ?? 0)

const toDate = (value: number) =>
  new Date(value).toISOString().slice(0, 10)

const fromDate = (value: string | null) =>
  value ? new Date(`${value}T00:00:00`).getTime() : 0

const statusFromDb = (status: string): InvoiceStatus => {
  const statuses: Record<string, InvoiceStatus> = {
    Draft: 'draft',
    Sent: 'sent',
    Paid: 'paid',
    'Partially Paid': 'partially_paid',
    Overdue: 'overdue',
    Cancelled: 'void',
  }
  return statuses[status] ?? 'draft'
}

const statusToDb = (status: InvoiceStatus) => {
  const statuses: Record<InvoiceStatus, string> = {
    draft: 'Draft',
    sent: 'Sent',
    paid: 'Paid',
    partially_paid: 'Partially Paid',
    overdue: 'Overdue',
    void: 'Cancelled',
  }
  return statuses[status]
}

async function getBillingContext() {
  if (!supabase) {
    throw new Error(
      'Supabase is not configured. Check the project root .env.local file and restart the dev server.',
    )
  }

  const { data: userData, error: userError } =
    await supabase.auth.getUser()

  if (userError) throw userError
  if (!userData.user) {
    throw new Error(
      'No authenticated Supabase session. Please sign in before using Billing.',
    )
  }

  const { data: membership, error: membershipError } = await supabase
    .from('firm_members')
    .select('firm_id, full_name')
    .eq('user_id', userData.user.id)
    .limit(1)
    .maybeSingle()

  if (membershipError) throw membershipError
  if (!membership) {
    throw new Error(
      'Your signed-in account is not linked to a firm. Ask your administrator to add your firm membership.',
    )
  }

  return {
    user: userData.user,
    membership: membership as Membership,
  }
}

function mapInvoice(row: InvoiceRow, createdByName = 'Current user'): Invoice {
  const items = row.invoice_items ?? []

  return {
    id: row.id,
    number: row.invoice_number,
    customerName: row.customer_name ?? '',
    customerEmail: row.customer_email ?? '',
    relatedLeadId: row.lead_id ?? undefined,
    invoiceDate: fromDate(row.issue_date),
    dueDate: fromDate(row.due_date),
    currency: row.currency_code as BillingCurrency,
    items: items.map((item) => ({
      id: item.id,
      description: item.description,
      quantity: number(item.quantity),
      unitPrice: number(item.unit_price),
    })),
    subtotal: number(row.subtotal),
    discount: number(row.discount_amount),
    taxRate: items.length ? number(items[0].tax_rate) : 0,
    taxAmount: number(row.tax_amount),
    total: number(row.total_amount),
    amountPaid: number(row.amount_paid),
    balanceDue: number(row.balance_due),
    status: statusFromDb(row.status),
    notes: row.notes ?? '',
    lateFeeAmount: 0,
    lateFeeRule: '',
    createdBy: createdByName,
    updatedBy: createdByName,
    createdAt: new Date(row.created_at).getTime(),
    updatedAt: new Date(row.updated_at).getTime(),
    activity: [],
  }
}

//Payment

type PaymentRow = {
  id: string
  firm_id: string
  payment_number: string
  client_lead_id: string
  payment_date: string
  amount: number | string
  currency_code: string
  payment_method: string
  payment_status: string
  transaction_id: string | null
  transaction_reference: string | null
  notes: string | null
  created_at: string
}

type PaymentAllocationRow = {
  payment_id: string
  invoice_id: string
  allocated_amount: number | string
}

type PaymentInput = {
  invoiceId: string
  date: string
  amount: number
  method: 'Card' | 'Bank transfer' | 'Check' | 'Cash' | 'Other'
  transactionId?: string
  note?: string
}

const paymentStatusFromDb = (status: string): PaymentStatus => {
  const value = status.toLowerCase()
  if (value === 'completed') return 'completed'
  if (value === 'pending') return 'pending'
  if (value === 'failed') return 'failed'
  if (value === 'refunded') return 'refunded'
  return 'pending'
}

export const billingService = {
  async listInvoices(): Promise<Invoice[]> {
    const { membership } = await getBillingContext()

    const { data, error } = await supabase!
      .from('invoices')
      .select('*, invoice_items(*)')
      .eq('firm_id', membership.firm_id)
      .order('created_at', { ascending: false })

    if (error) throw error

    return ((data ?? []) as unknown as InvoiceRow[]).map((row) =>
      mapInvoice(row, membership.full_name || 'Current user'),
    )
  },

  async createInvoice(input: InvoiceInput): Promise<Invoice> {
    const { user, membership } = await getBillingContext()

    const subtotal = input.items.reduce(
      (sum, item) => sum + item.quantity * item.unitPrice,
      0,
    )
    const taxAmount = subtotal * (input.taxRate / 100)
    const discount = Math.max(0, input.discount)
    const total = Math.max(0, subtotal + taxAmount - discount)

    // Link only to a real Lead belonging to this firm.
    let leadId: string | null = null

    if (input.relatedLeadId && supabase) {
      const { data: lead, error: leadError } = await supabase
        .from('leads')
        .select('id')
        .eq('id', input.relatedLeadId)
        .eq('firm_id', membership.firm_id)
        .maybeSingle()

      if (leadError) throw leadError
      if (lead) leadId = lead.id
    }

    // Timestamp-based number avoids collisions between simultaneous browser users.
    const invoiceNumber = `INV-${Date.now()}`

    const { data: invoice, error: invoiceError } = await supabase!
      .from('invoices')
      .insert({
        firm_id: membership.firm_id,
        lead_id: leadId,
        invoice_number: invoiceNumber,
        customer_name: input.customerName,
        customer_email: input.customerEmail,
        issue_date: toDate(input.invoiceDate),
        due_date: input.dueDate ? toDate(input.dueDate) : null,
        status: statusToDb('draft'),
        currency_code: input.currency,
        subtotal,
        tax_amount: taxAmount,
        discount_amount: discount,
        total_amount: total,
        amount_paid: 0,
        notes: input.notes ?? null,
        created_by: user.id,
      })
      .select('*')
      .single()

    if (invoiceError) throw invoiceError

    const itemRows = input.items.map((item) => ({
      firm_id: membership.firm_id,
      invoice_id: invoice.id,
      description: item.description,
      quantity: item.quantity,
      unit_price: item.unitPrice,
      tax_rate: input.taxRate,
    }))

    const { error: itemsError } = await supabase!
      .from('invoice_items')
      .insert(itemRows)

    if (itemsError) {
      // Best-effort cleanup so an item failure does not leave an empty invoice.
      await supabase!
        .from('invoices')
        .delete()
        .eq('id', invoice.id)
        .eq('firm_id', membership.firm_id)

      throw itemsError
    }

    return this.getInvoice(invoice.id)
  },

    async updateInvoice(id: string, input: InvoiceInput): Promise<Invoice> {
    const { membership } = await getBillingContext()

    // Confirm that this invoice belongs to the current firm.
    const { data: existingInvoice, error: existingError } = await supabase!
      .from('invoices')
      .select('id, amount_paid')
      .eq('id', id)
      .eq('firm_id', membership.firm_id)
      .single()

    if (existingError) throw existingError

    const { data: existingItems, error: existingItemsError } = await supabase!
      .from('invoice_items')
      .select('id')
      .eq('invoice_id', id)
      .eq('firm_id', membership.firm_id)

    if (existingItemsError) throw existingItemsError

    const subtotal = input.items.reduce(
      (sum, item) => sum + item.quantity * item.unitPrice,
      0,
    )

    const discount = Math.max(0, input.discount)
    const taxableAmount = Math.max(0, subtotal - discount)
    const taxAmount = taxableAmount * (input.taxRate / 100)
    const total = taxableAmount + taxAmount
    const amountPaid = number(existingInvoice.amount_paid)

    if (total < amountPaid) {
      throw new Error(
        'The invoice total cannot be less than the amount already paid.',
      )
    }

    // Link only to a real Lead belonging to this firm.
    let leadId: string | null = null

    if (input.relatedLeadId) {
      const { data: lead, error: leadError } = await supabase!
        .from('leads')
        .select('id')
        .eq('id', input.relatedLeadId)
        .eq('firm_id', membership.firm_id)
        .maybeSingle()

      if (leadError) throw leadError
      if (lead) leadId = lead.id
    }

    // Insert replacement service items first.
    const itemRows = input.items.map((item) => ({
      firm_id: membership.firm_id,
      invoice_id: id,
      description: item.description,
      quantity: item.quantity,
      unit_price: item.unitPrice,
      tax_rate: input.taxRate,
    }))

    const { data: insertedItems, error: insertItemsError } = await supabase!
      .from('invoice_items')
      .insert(itemRows)
      .select('id')

    if (insertItemsError) throw insertItemsError

    // Update the existing invoice, preserving its number and payment status.
    const { error: updateError } = await supabase!
      .from('invoices')
      .update({
        lead_id: leadId,
        customer_name: input.customerName,
        customer_email: input.customerEmail,
        issue_date: toDate(input.invoiceDate),
        due_date: input.dueDate ? toDate(input.dueDate) : null,
        currency_code: input.currency,
        subtotal,
        tax_amount: taxAmount,
        discount_amount: discount,
        total_amount: total,
        // balance_due: Math.max(0, total - amountPaid),
        notes: input.notes ?? null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .eq('firm_id', membership.firm_id)

    if (updateError) {
      // Remove replacement items if the invoice update failed.
      const newIds = (insertedItems ?? []).map((item) => item.id)

      if (newIds.length) {
        await supabase!
          .from('invoice_items')
          .delete()
          .in('id', newIds)
          .eq('firm_id', membership.firm_id)
      }

      throw updateError
    }

    // Remove the previous service items after the invoice update succeeds.
    const oldIds = (existingItems ?? []).map((item) => item.id)

    if (oldIds.length) {
      const { error: deleteError } = await supabase!
        .from('invoice_items')
        .delete()
        .in('id', oldIds)
        .eq('firm_id', membership.firm_id)

      if (deleteError) {
        throw new Error(
          'Invoice updated, but the previous line items could not be removed. Please contact your administrator before editing it again.',
        )
      }
    }

    return this.getInvoice(id)
  },

  //Payment
    async listPayments(): Promise<Payment[]> {
    const { membership } = await getBillingContext()

    const { data: paymentData, error: paymentError } = await supabase!
      .from('payments')
      .select('*')
      .eq('firm_id', membership.firm_id)
      .order('created_at', { ascending: false })

    if (paymentError) throw paymentError

    const paymentRows = (paymentData ?? []) as PaymentRow[]
    if (!paymentRows.length) return []

    const paymentIds = paymentRows.map((p) => p.id)

    const { data: allocationData, error: allocationError } = await supabase!
      .from('payment_allocations')
      .select('payment_id, invoice_id, allocated_amount')
      .eq('firm_id', membership.firm_id)
      .in('payment_id', paymentIds)

    if (allocationError) throw allocationError

    const allocations = (allocationData ?? []) as PaymentAllocationRow[]
    const invoiceIds = [...new Set(allocations.map((a) => a.invoice_id))]

    const { data: invoiceData, error: invoiceError } = await supabase!
      .from('invoices')
      .select('id, invoice_number, customer_name, currency_code')
      .eq('firm_id', membership.firm_id)
      .in('id', invoiceIds)

    if (invoiceError) throw invoiceError

    const invoiceMap = new Map(
      (invoiceData ?? []).map((invoice) => [invoice.id, invoice]),
    )

    return paymentRows.map((row) => {
      const allocation = allocations.find((a) => a.payment_id === row.id)
      const invoice = allocation
        ? invoiceMap.get(allocation.invoice_id)
        : undefined

      return {
        id: row.id,
        reference: row.payment_number,
        invoiceId: allocation?.invoice_id ?? '',
        invoiceNumber: invoice?.invoice_number ?? '',
        customerName: invoice?.customer_name ?? '',
        date: new Date(`${row.payment_date}T12:00:00`).getTime(),
        method: row.payment_method as Payment['method'],
        amount: number(row.amount),
        currency: (invoice?.currency_code ?? row.currency_code) as BillingCurrency,
        status: paymentStatusFromDb(row.payment_status),
        transactionId: row.transaction_reference ?? row.transaction_id ?? undefined,
        note: row.notes ?? undefined,
        createdBy: membership.full_name || 'Current user',
      }
    })
  },

  async createPayment(input: PaymentInput): Promise<Payment> {
    const { user, membership } = await getBillingContext()

    if (!Number.isFinite(input.amount) || input.amount <= 0) {
      throw new Error('Enter a valid payment amount.')
    }

    const { data: invoice, error: invoiceError } = await supabase!
      .from('invoices')
      .select('id, lead_id, invoice_number, customer_name, currency_code, total_amount, amount_paid, balance_due')
      .eq('id', input.invoiceId)
      .eq('firm_id', membership.firm_id)
      .single()

    if (invoiceError) throw invoiceError

    if (!invoice.lead_id) {
      throw new Error(
        'This invoice is not linked to a CRM lead. Link it to a lead before recording a payment.',
      )
    }

    const balanceDue = number(invoice.balance_due)
    const amountPaid = number(invoice.amount_paid)

    if (input.amount > balanceDue) {
      throw new Error('Payment cannot exceed the outstanding invoice balance.')
    }

    const paymentNumber = `PAY-${Date.now()}`
    let paymentId: string | undefined

    const { data: payment, error: insertPaymentError } = await supabase!
      .from('payments')
      .insert({
        firm_id: membership.firm_id,
        payment_number: paymentNumber,
        client_lead_id: invoice.lead_id,
        payment_date: input.date,
        amount: input.amount,
        currency_code: invoice.currency_code,
        payment_method: input.method,
        payment_status: 'Completed',
        transaction_reference: input.transactionId || null,
        notes: input.note || null,
        processed_by: user.id,
      })
      .select('*')
      .single()

    if (insertPaymentError) throw insertPaymentError
    paymentId = payment.id

    const { error: allocationError } = await supabase!
      .from('payment_allocations')
      .insert({
        firm_id: membership.firm_id,
        payment_id: paymentId,
        invoice_id: invoice.id,
        allocated_amount: input.amount,
      })

    if (allocationError) {
      await supabase!
        .from('payments')
        .delete()
        .eq('id', paymentId)
        .eq('firm_id', membership.firm_id)

      throw allocationError
    }

    const newAmountPaid = amountPaid + input.amount
    const newBalanceDue = Math.max(
      0,
      number(invoice.total_amount) - newAmountPaid,
    )
    const newStatus = newBalanceDue === 0 ? 'Paid' : 'Partially Paid'

    const { error: updateInvoiceError } = await supabase!
      .from('invoices')
      .update({
        amount_paid: newAmountPaid,
        status: newStatus,
        updated_at: new Date().toISOString(),
      })
      .eq('id', invoice.id)
      .eq('firm_id', membership.firm_id)

    if (updateInvoiceError) {
      await supabase!
        .from('payment_allocations')
        .delete()
        .eq('payment_id', paymentId)
        .eq('firm_id', membership.firm_id)

      await supabase!
        .from('payments')
        .delete()
        .eq('id', paymentId)
        .eq('firm_id', membership.firm_id)

      throw updateInvoiceError
    }

    return {
      id: payment.id,
      reference: payment.payment_number,
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoice_number,
      customerName: invoice.customer_name ?? '',
      date: new Date(`${input.date}T12:00:00`).getTime(),
      method: input.method,
      amount: input.amount,
      currency: invoice.currency_code as BillingCurrency,
      status: 'completed',
      transactionId: input.transactionId || undefined,
      note: input.note || undefined,
      createdBy: membership.full_name || 'Current user',
    }
  },

  //Invoice

  async getInvoice(id: string): Promise<Invoice> {
    const { membership } = await getBillingContext()

    const { data, error } = await supabase!
      .from('invoices')
      .select('*, invoice_items(*)')
      .eq('id', id)
      .eq('firm_id', membership.firm_id)
      .single()

    if (error) throw error

    return mapInvoice(
      data as unknown as InvoiceRow,
      membership.full_name || 'Current user',
    )
  },
}
