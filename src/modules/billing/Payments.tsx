import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { IconPlus } from '@tabler/icons-react';
import { HeaderActions } from '../../shared/HeaderActions';
import { Tag, Sheet, SheetFoot, Field } from '../../shared/ui';
import { billingService } from './billingService';
import type { Invoice, Payment, PaymentStatus } from './types';
import './billing.css';
import { IconDownload, IconMail, IconEye } from '@tabler/icons-react';
import { supabase } from '../../lib/supabase';


const fmt = (n: number, c: string) =>
  new Intl.NumberFormat(undefined, { style: 'currency', currency: c }).format(n);

const dt = (n: number) =>
  new Date(n).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

const tone: Record<PaymentStatus, 'green' | 'orange' | 'red' | 'tint'> = {
  completed: 'green',
  pending: 'orange',
  failed: 'red',
  refunded: 'tint',
};

export default function Payments() {
  const [params] = useSearchParams();
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [open, setOpen] = useState(false);
  const [invId, setInvId] = useState(params.get('invoice') ?? '');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [method, setMethod] = useState<'Card' | 'Bank transfer' | 'Check' | 'Cash' | 'Other'>('Card');
  const [amount, setAmount] = useState('');
  const [transaction, setTransaction] = useState('');
  const [note, setNote] = useState('');
  const [selected, setSelected] = useState('all');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [detailPayment, setDetailPayment] = useState<Payment | null>(null);
  const [receiptLoading, setReceiptLoading] = useState('');
  const [receiptMessage, setReceiptMessage] = useState('');
  const [receiptMessageType, setReceiptMessageType] = useState<'success' | 'error' | ''>('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [invoiceRows, paymentRows] = await Promise.all([
        billingService.listInvoices(),
        billingService.listPayments(),
      ]);
      setInvoices(invoiceRows);
      setPayments(paymentRows);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load billing data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const invoice = invoices.find((item) => item.id === invId);
  const rows = useMemo(
    () => payments.filter((payment) => selected === 'all' || payment.status === selected),
    [payments, selected],
  );

  const resetForm = () => {
    setAmount('');
    setTransaction('');
    setNote('');
    setDate(new Date().toISOString().slice(0, 10));
  };

  const save = async () => {
    const paymentAmount = Number(amount);
    if (!invoice || !Number.isFinite(paymentAmount) || paymentAmount <= 0) return;
    if (paymentAmount > invoice.balanceDue) {
      setError('Payment cannot exceed the current outstanding balance.');
      return;
    }
    if (!date) {
      setError('Please select the payment date.');
      return;
    }

    setSaving(true);
    setError('');
    try {
      const createdPayment = await billingService.createPayment({
      invoiceId: invId,
      date,
      amount: paymentAmount,
      method,
      transactionId: transaction.trim() || undefined,
      note: note.trim() || undefined,
    });

    await loadData();
    setOpen(false);
    resetForm();

    // Email the receipt after the payment has been successfully saved.
    // Email failure must not undo the payment.
    await handleReceipt(createdPayment, 'email');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to record this payment.');
    } finally {
      setSaving(false);
    }
  };

  
const handleReceipt = async (
  payment: Payment,
  action: 'download' | 'email',
) => {
  if (!supabase) {
    setReceiptMessageType('error');
    setReceiptMessage('Supabase is not configured.');
    return;
  }

  const loadingKey = `${payment.id}-${action}`;
  setReceiptLoading(loadingKey);
  setReceiptMessage('');
  setReceiptMessageType('');

  try {
    const {
      data: { session },
      error: sessionError,
    } = await supabase.auth.getSession();

    if (sessionError) throw sessionError;

    if (!session?.access_token) {
      throw new Error('Please log in again.');
    }

    const response = await fetch('/api/billing/payments/receipt', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({
        paymentId: payment.id,
        action,
      }),
    });

    if (action === 'download') {
      if (!response.ok) {
        const raw = await response.text();
        let message = raw || `Server error (${response.status})`;

        try {
          const parsed = JSON.parse(raw);
          message = parsed.error || parsed.details || message;
        } catch {
          // Keep the readable server response.
        }

        throw new Error(message);
      }

      const contentType = response.headers.get('content-type') || '';

      if (!contentType.includes('application/pdf')) {
        throw new Error('The server did not return a PDF receipt.');
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');

      link.href = url;
      link.download = `Receipt-${payment.reference}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();

      // Allow the browser to begin the download before releasing the URL.
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);

      setReceiptMessage(`Receipt downloaded for ${payment.reference}.`);
    } else {
      const raw = await response.text();
      let result: {
        success?: boolean;
        message?: string;
        error?: string;
        details?: string;
      } = {};

      try {
        result = raw ? JSON.parse(raw) : {};
      } catch {
        throw new Error(raw || 'The server returned an invalid email response.');
      }

      if (!response.ok || !result.success) {
        throw new Error(
          result.error || result.details || `Email failed (${response.status}).`,
        );
      }

      setReceiptMessage(
        result.message || `Receipt emailed for ${payment.reference}.`,
      );
    }

    setReceiptMessageType('success');
  } catch (err) {
    setReceiptMessage(
      err instanceof Error ? err.message : 'Receipt operation failed.',
    );
    setReceiptMessageType('error');
  } finally {
    setReceiptLoading('');
  }
};


  return (
    <div className="billing-page">
      <HeaderActions>
        <button
          className="btn btn--prominent"
          onClick={() => {
            setError('');
            setOpen(true);
          }}
        >
          <IconPlus size={16} />Record payment
        </button>
      </HeaderActions>

      {/* Alert Message */}
        {receiptMessage && (
          <div
            className={`billing-email-feedback billing-email-feedback--${receiptMessageType}`}
            role="status"
            aria-live="polite"
          >
            <p>{receiptMessage}</p>
            <button
              type="button"
              className="billing-email-feedback__close"
              onClick={() => {
                setReceiptMessage('');
                setReceiptMessageType('');
              }}
              aria-label="Dismiss message"
            >
              ×
            </button>
          </div>
        )}


      <div className="billing-detail-kpis">
        <div>
          <span>Total received</span>
          <b>{fmt(payments.filter((x) => x.status === 'completed').reduce((sum, x) => sum + x.amount, 0), 'USD')}</b>
        </div>
        <div>
          <span>Completed</span>
          <b>{payments.filter((x) => x.status === 'completed').length}</b>
        </div>
        <div>
          <span>Pending</span>
          <b>{payments.filter((x) => x.status === 'pending').length}</b>
        </div>
        <div>
          <span>Failed / refunded</span>
          <b>{payments.filter((x) => x.status === 'failed' || x.status === 'refunded').length}</b>
        </div>
      </div>

      <div className="billing-panel">
        <div className="billing-panel__head">
          <div>
            <h3>Payment transactions</h3>
            <p className="footnote">Manual entries and gateway transactions</p>
          </div>
          <select className="billing-inline-select" value={selected} onChange={(e) => setSelected(e.target.value)}>
            <option value="all">All statuses</option>
            <option value="completed">Completed</option>
            <option value="pending">Pending</option>
            <option value="failed">Failed</option>
            <option value="refunded">Refunded</option>
          </select>
        </div>

        {error && !open && <p className="billing-error">{error}</p>}
        {loading ? (
          <p className="billing-empty">Loading payment records...</p>
        ) : (
          <>
            <div className="billing-table-wrap">
              <table className="billing-table">
                <thead>
                  <tr>
                    <th>Payment ref.</th>
                    <th>Invoice</th>
                    <th>Customer</th>
                    <th>Date</th>
                    <th>Method</th>
                    <th>Transaction ID</th>
                    <th>Amount</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((payment) => (
                    <tr key={payment.id}>
                      <td><b>{payment.reference}</b></td>
                      <td>{payment.invoiceNumber || '—'}</td>
                      <td>{payment.customerName || '—'}</td>
                      <td>{dt(payment.date)}</td>
                      <td>{payment.method}</td>
                      <td>{payment.transactionId || '—'}</td>
                      <td><b>{fmt(payment.amount, payment.currency)}</b></td>
                      <td><Tag tone={tone[payment.status]}>{payment.status}</Tag></td>
                      <td>
                        <div className="billing-row-actions">
                          <button
                            className="btn"
                            type="button"
                            onClick={() => {
                              setDetailPayment(payment);
                              setReceiptMessage('');
                            }}
                            title="View payment details"
                          >
                            <IconEye size={15} />
                          </button>

                          
                          <button
                            className="btn"
                            type="button"
                            disabled={receiptLoading !== '' && !receiptLoading.startsWith(`${payment.id}-`)}
                            onClick={() => void handleReceipt(payment, 'download')}
                            title="Download payment receipt"
                          >
                            {receiptLoading === `${payment.id}-download` ? (
                              <span className="billing-email-spinner" />
                            ) : (
                              <IconDownload size={15} />
                            )}
                          </button>


                          
                          <button
                            className="btn"
                            type="button"
                            disabled={receiptLoading !== '' && !receiptLoading.startsWith(`${payment.id}-`)}
                            onClick={() => void handleReceipt(payment, 'email')}
                            title="Email payment receipt"
                          >
                            {receiptLoading === `${payment.id}-email` ? (
                              <span className="billing-email-spinner" />
                            ) : (
                              <IconMail size={15} />
                            )}
                          </button>

                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!rows.length && <p className="billing-empty">No payment records found.</p>}
          </>
        )}
      </div>

      
        {detailPayment && (
          <div className="billing-panel billing-payment-detail">
            <div className="billing-panel__head">
              <div>
                <h3>Payment details</h3>
                <p className="footnote">
                  Payment reference: {detailPayment.reference}
                </p>
              </div>

              <div className="billing-row-actions">
                <Tag tone={tone[detailPayment.status]}>
                  {detailPayment.status}
                </Tag>
                <button
                  className="btn"
                  type="button"
                  onClick={() => setDetailPayment(null)}
                >
                  Close
                </button>
              </div>
            </div>

            <div className="billing-payment-detail__body">
              <div className="billing-detail-kpis">
                <div>
                  <span>Payment amount</span>
                  <b>{fmt(detailPayment.amount, detailPayment.currency)}</b>
                </div>
                <div>
                  <span>Customer</span>
                  <b>{detailPayment.customerName || '—'}</b>
                </div>
                <div>
                  <span>Invoice</span>
                  <b>{detailPayment.invoiceNumber || '—'}</b>
                </div>
                <div>
                  <span>Payment method</span>
                  <b>{detailPayment.method || '—'}</b>
                </div>
              </div>

              <div className="billing-payment-detail__grid">
                <section>
                  <h4>Transaction information</h4>
                  <dl>
                    <div>
                      <dt>Payment reference</dt>
                      <dd>{detailPayment.reference}</dd>
                    </div>
                    <div>
                      <dt>Payment date</dt>
                      <dd>{dt(detailPayment.date)}</dd>
                    </div>
                    <div>
                      <dt>Transaction ID</dt>
                      <dd>{detailPayment.transactionId || '—'}</dd>
                    </div>
                    <div>
                      <dt>Payment method</dt>
                      <dd>{detailPayment.method || '—'}</dd>
                    </div>
                  </dl>
                </section>

                <section>
                  <h4>Client and invoice</h4>
                  <dl>
                    <div>
                      <dt>Client</dt>
                      <dd>{detailPayment.customerName || '—'}</dd>
                    </div>
                    <div>
                      <dt>Invoice number</dt>
                      <dd>{detailPayment.invoiceNumber || '—'}</dd>
                    </div>
                    <div>
                      <dt>Amount received</dt>
                      <dd>{fmt(detailPayment.amount, detailPayment.currency)}</dd>
                    </div>
                    <div>
                      <dt>Internal note</dt>
                      <dd>{detailPayment.note || '—'}</dd>
                    </div>
                  </dl>
                </section>
              </div>

              <div className="billing-row-actions billing-payment-detail__actions">
                <button
                  className="btn"
                  type="button"
                  disabled={receiptLoading !== ''}
                  onClick={() => void handleReceipt(detailPayment, 'download')}
                >
                  {receiptLoading === `${detailPayment.id}-download` ? (
                    <span className="billing-email-spinner" />
                  ) : (
                    <IconDownload size={15} />
                  )}
                  Download receipt
                </button>

                <button
                  className="btn btn--prominent"
                  type="button"
                  disabled={receiptLoading !== ''}
                  onClick={() => void handleReceipt(detailPayment, 'email')}
                >
                  {receiptLoading === `${detailPayment.id}-email` ? (
                    <span className="billing-email-spinner" />
                  ) : (
                    <IconMail size={15} />
                  )}
                  Email receipt
                </button>
              </div>
            </div>
          </div>
        )}


      {open && (
        <Sheet
          title="Record a payment"
          sub="Add a payment received from a client. This does not initiate a charge."
          onClose={() => {
            if (!saving) setOpen(false);
          }}
          foot={
            <SheetFoot
              onCancel={() => setOpen(false)}
              primary={saving ? 'Saving...' : 'Save payment'}
              disabled={saving || !invoice || !(Number(amount) > 0) || Number(amount) > (invoice?.balanceDue ?? 0) || !date}
            />
          }
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="billing-form">
            {error && <p className="billing-error">{error}</p>}
            <Field label="Invoice *" id="payment-invoice">
              <select
                id="payment-invoice"
                value={invId}
                onChange={(e) => {
                  setInvId(e.target.value);
                  setAmount('');
                  setError('');
                }}
              >
                <option value="">Select invoice</option>
                {invoices.filter((item) => item.balanceDue > 0).map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.number} · {item.customerName} · Due {fmt(item.balanceDue, item.currency)}
                  </option>
                ))}
              </select>
            </Field>
            {invoice && (
              <div className="billing-payment-context">
                <span>Outstanding balance</span>
                <b>{fmt(invoice.balanceDue, invoice.currency)}</b>
              </div>
            )}
            <div className="billing-form__two">
              <Field label="Payment date *" id="payment-date">
                <input id="payment-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </Field>
              <Field label="Amount received *" id="payment-amount">
                <input
                  id="payment-amount"
                  type="number"
                  min="0.01"
                  max={invoice?.balanceDue}
                  step="0.01"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0.00"
                />
              </Field>
            </div>
            <div className="billing-form__two">
              <Field label="Payment method" id="payment-method">
                <select id="payment-method" value={method} onChange={(e) => setMethod(e.target.value as typeof method)}>
                  {['Card', 'Bank transfer', 'Check', 'Cash', 'Other'].map((item) => (
                    <option key={item}>{item}</option>
                  ))}
                </select>
              </Field>
              <Field label="Transaction / reference ID" id="payment-ref">
                <input
                  id="payment-ref"
                  value={transaction}
                  onChange={(e) => setTransaction(e.target.value)}
                  placeholder="Optional reference"
                />
              </Field>
            </div>
            <Field label="Internal note" id="payment-note">
              <textarea
                id="payment-note"
                rows={2}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Optional note"
              />
            </Field>
            {invoice && Number(amount) > invoice.balanceDue && (
              <p className="billing-error">Payment cannot exceed the current outstanding balance.</p>
            )}
          </div>
        </Sheet>
      )}
    </div>
  );
}
