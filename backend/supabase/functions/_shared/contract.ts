// Builds the PDF a client signs: each of the firm's documents with its inputs filled in, then a "Details" page listing
// those inputs. Signing adds a "Signature and record" page and a line on every page saying who signed and when.
//
// Documents are the firm's own files from the document library (private "documents" bucket):
//   - PDFs with form fields: a field whose name matches an input's label (or id) is filled in, then the form is flattened.
//   - Other PDFs: included as they are; the inputs appear on the Details page.
//   - Word and other files can't be shown in a PDF: only their inputs appear on the Details page.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { PDFDocument, PDFTextField, PDFCheckBox, StandardFonts, rgb, type PDFFont, type PDFPage } from 'npm:pdf-lib@1.17.1'
import { safe, wrap } from './pdf.ts'

export interface PacketItem { templateId: string; name: string; values: Record<string, string> }
interface DocRow { id: string; name: string; file_path: string | null; file_type: string | null; file_name: string | null; fields: { id: string; label: string }[] }
export interface Signature { name: string; email: string; at: Date; ip: string; device: string; packetId: string; hash: string }

const A4 = [595.28, 841.89] as const
const MARGIN = 56
const INK = rgb(0.1, 0.12, 0.16), MUTED = rgb(0.42, 0.45, 0.5), RULE = rgb(0.86, 0.87, 0.9)
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

/** The library documents behind a packet, keyed by id. */
export async function loadDocs(db: SupabaseClient, firmId: string, items: PacketItem[]): Promise<Map<string, DocRow>> {
  const ids = [...new Set(items.map(i => i.templateId))]
  const { data } = await db.from('documents').select('id, name, file_path, file_type, file_name, fields').eq('firm_id', firmId).in('id', ids)
  return new Map((data ?? []).map(d => [d.id, d as DocRow]))
}

const isPdf = (d?: DocRow) => !!d?.file_path && ((d.file_type ?? '').includes('pdf') || /\.pdf$/i.test(d.file_name ?? ''))

/** Fills the PDF's form fields whose names match the document's inputs. Returns how many were filled. */
function fillForm(pdf: PDFDocument, doc: DocRow, values: Record<string, string>): number {
  let form
  try { form = pdf.getForm() } catch { return 0 }
  const byName = new Map(form.getFields().map(f => [norm(f.getName()), f]))
  let filled = 0
  for (const input of doc.fields ?? []) {
    const v = values[input.id] ?? ''
    const field = byName.get(norm(input.label)) ?? byName.get(norm(input.id))
    if (!field || !v) continue
    try {
      if (field instanceof PDFTextField) { field.setText(v); filled++ }
      else if (field instanceof PDFCheckBox && /^(yes|true|x|1)$/i.test(v)) { field.check(); filled++ }
    } catch { /* a field that can't take this value is left as it is */ }
  }
  try { form.flatten() } catch { /* some forms can't be flattened; they stay fillable */ }
  return filled
}

/** Writes lines down the page, starting new pages as needed. */
class Writer {
  page!: PDFPage
  y = 0
  constructor(private doc: PDFDocument, private regular: PDFFont, private bold: PDFFont) { this.newPage() }
  newPage() { this.page = this.doc.addPage([...A4]); this.y = A4[1] - MARGIN }
  space(h: number) { this.y -= h }
  text(s: string, opts: { font?: PDFFont; size?: number; color?: ReturnType<typeof rgb>; x?: number; width?: number } = {}) {
    const font = opts.font ?? this.regular, size = opts.size ?? 11, x = opts.x ?? MARGIN, width = opts.width ?? A4[0] - MARGIN - x
    for (const piece of wrap(safe(s, font), font, size, width)) {
      if (this.y < MARGIN + size + 24) this.newPage()
      this.page.drawText(piece, { x, y: this.y - size, size, font, color: opts.color ?? INK })
      this.y -= size + 5
    }
  }
  rule() { this.space(6); this.page.drawLine({ start: { x: MARGIN, y: this.y }, end: { x: A4[0] - MARGIN, y: this.y }, thickness: 0.7, color: RULE }); this.space(12) }
  /** A label and its value side by side. */
  pair(label: string, value: string) {
    const top = this.y
    this.text(label, { size: 10, color: MUTED, width: 150 })
    const after = this.y
    this.y = top
    this.text(value || '-', { x: MARGIN + 160, size: 11 })
    this.y = Math.min(this.y, after) - 3
  }
  get bolder() { return this.bold }
}

/**
 * The packet as one PDF. With `signature`, the signed copy: a record page at the end and a stamp on every page.
 * Returns the bytes and which documents could only be listed (not shown), for the signing page to explain.
 */
export async function buildPacket(db: SupabaseClient, opts: {
  firmId: string; firmName: string; clientName: string; items: PacketItem[]; sentAt: Date; signature?: Signature
}): Promise<{ bytes: Uint8Array; listedOnly: string[] }> {
  const out = await PDFDocument.create()
  out.setTitle(opts.items.map(i => i.name).join(', ') || 'Documents')
  out.setAuthor(opts.firmName)
  out.setCreationDate(opts.sentAt); out.setModificationDate(opts.signature?.at ?? opts.sentAt)
  const regular = await out.embedFont(StandardFonts.Helvetica), bold = await out.embedFont(StandardFonts.HelveticaBold)
  const docs = await loadDocs(db, opts.firmId, opts.items)
  const listedOnly: string[] = []

  for (const item of opts.items) {
    const d = docs.get(item.templateId)
    if (!isPdf(d)) { listedOnly.push(item.name); continue }
    const { data: blob, error } = await db.storage.from('documents').download(d!.file_path!)
    if (error || !blob) { listedOnly.push(item.name); continue }
    try {
      const src = await PDFDocument.load(new Uint8Array(await blob.arrayBuffer()), { ignoreEncryption: true })
      fillForm(src, d!, item.values ?? {})
      const pages = await out.copyPages(src, src.getPageIndices())
      pages.forEach(p => out.addPage(p))
    } catch (e) { console.error('could not read', item.name, e); listedOnly.push(item.name) }
  }

  // Details: every input, so nothing depends on the template having matching form fields.
  const w = new Writer(out, regular, bold)
  w.text(opts.firmName, { size: 10, color: MUTED })
  w.text('Details', { font: bold, size: 18 })
  w.text(`Prepared for ${opts.clientName}`, { size: 10, color: MUTED })
  w.space(8)
  for (const item of opts.items) {
    w.rule()
    w.text(item.name, { font: bold, size: 13 })
    if (listedOnly.includes(item.name)) w.text('The full document is provided separately. Its details are below.', { size: 9, color: MUTED })
    w.space(4)
    const fields = docs.get(item.templateId)?.fields ?? []
    const shown = fields.length ? fields.map(f => [f.label, item.values?.[f.id] ?? ''] as const) : Object.entries(item.values ?? {})
    if (!shown.length) w.text('No details to fill in.', { size: 10, color: MUTED })
    for (const [label, value] of shown) w.pair(label, value)
  }

  const sig = opts.signature
  if (sig) {
    w.newPage()
    w.text(opts.firmName, { size: 10, color: MUTED })
    w.text('Signature and record', { font: bold, size: 18 })
    w.space(14)
    w.text(sig.name, { font: await out.embedFont(StandardFonts.HelveticaOblique), size: 26 })
    w.page.drawLine({ start: { x: MARGIN, y: w.y }, end: { x: MARGIN + 260, y: w.y }, thickness: 0.8, color: INK })
    w.space(8)
    w.text(`Signed electronically by ${sig.name}`, { size: 10, color: MUTED })
    w.space(10); w.rule()
    w.pair('Signed by', sig.name)
    w.pair('Email', sig.email)
    w.pair('Date and time', `${sig.at.toUTCString()} (UTC)`)
    w.pair('IP address', sig.ip || 'Not available')
    w.pair('Device', sig.device.slice(0, 160) || 'Not available')
    w.pair('Documents', opts.items.map(i => i.name).join(', '))
    w.pair('Sent by', opts.firmName)
    w.pair('Reference', sig.packetId)
    w.pair('Document fingerprint (SHA-256)', sig.hash)
    w.space(10)
    w.text(`${sig.name} agreed to sign these documents electronically and that their typed name is their signature. The fingerprint identifies the documents exactly as they were shown before signing.`, { size: 9, color: MUTED })

    const stamp = safe(`Signed electronically by ${sig.name} on ${sig.at.toISOString().slice(0, 10)} · Ref ${sig.packetId.slice(0, 8)}`, regular)
    for (const p of out.getPages()) {
      const { width } = p.getSize()
      p.drawText(stamp, { x: Math.max(12, (width - regular.widthOfTextAtSize(stamp, 7)) / 2), y: 14, size: 7, font: regular, color: MUTED })
    }
  }
  return { bytes: await out.save(), listedOnly }
}

export async function sha256(bytes: Uint8Array): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return [...h].map(b => b.toString(16).padStart(2, '0')).join('')
}
