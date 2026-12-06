export type ReceiptDetails = {
    orgName: string
    date: string
    familyName: string
    organisationNumber?: string | null
    makeNamn?: string | null
    hustruNamn?: string | null
    amount: number
    paidVia: string
    validUntil: string
    reference?: string | null
}

export type ReceiptRow = {
    label: string
    value: string
}

/** Stored value, trimmed. Empty means the customer has no organisation number. */
export function cleanOrganisationNumber(value: string | null | undefined): string | null {
    const trimmed = value?.trim() ?? ""
    return trimmed.length > 0 ? trimmed : null
}

export function formatReceiptAmount(amount: number): string {
    const value = Number.isFinite(amount) ? amount : 0
    return `${value.toLocaleString("sv-SE")} kr`
}

export function receiptCustomerRows(details: ReceiptDetails): ReceiptRow[] {
    const rows: ReceiptRow[] = [
        { label: "Familjenamn", value: details.familyName?.trim() || "—" },
    ]
    const orgNo = cleanOrganisationNumber(details.organisationNumber)
    if (orgNo) rows.push({ label: "Organisationsnummer", value: orgNo })
    rows.push({ label: "Make", value: details.makeNamn?.trim() || "—" })
    const wife = details.hustruNamn?.trim()
    if (wife) rows.push({ label: "Hustru", value: wife })
    return rows
}

export function receiptPaymentRows(details: ReceiptDetails): ReceiptRow[] {
    const rows: ReceiptRow[] = [
        { label: "Betalt via", value: details.paidVia?.trim() || "—" },
        { label: "Giltig till", value: details.validUntil?.trim() || "—" },
    ]
    const reference = details.reference?.trim()
    if (reference) rows.push({ label: "Referens", value: reference })
    return rows
}

function escapeHtml(value: string) {
    return value
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
}

function emailRows(rows: ReceiptRow[]): string {
    return rows.map(row => `
    <tr>
      <td class="label">${escapeHtml(row.label)}</td>
      <td class="value">${escapeHtml(row.value)}</td>
    </tr>`).join("")
}

/** Email HTML for the payment receipt. Fluid layout, readable on a narrow phone. */
export function buildReceiptHtml(details: ReceiptDetails): string {
    const orgName = escapeHtml(details.orgName?.trim() || "Kyrkoregistret")
    const date = escapeHtml(details.date)
    const amount = escapeHtml(formatReceiptAmount(details.amount))
    return `<!DOCTYPE html>
<html lang="sv">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  body { font-family: 'Helvetica Neue', Arial, sans-serif; background: #F7F3EC; margin: 0; padding: 16px 12px; }
  .container { width: 100%; max-width: 560px; margin: 0 auto; background: #FEFCF8; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 24px rgba(0,0,0,0.08); }
  .header { background: #1A1A1A; padding: 24px 20px; }
  .header h1 { color: #C9A84C; font-size: 22px; line-height: 1.3; margin: 0 0 4px; letter-spacing: -0.5px; overflow-wrap: anywhere; }
  .header p { color: #A09080; font-size: 14px; margin: 0; overflow-wrap: anywhere; }
  .gold-bar { height: 4px; background: #C9A84C; }
  .body { padding: 24px 20px; }
  .section-title { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: #A09080; margin: 0 0 8px; }
  table.rows { width: 100%; border-collapse: collapse; }
  td.label { color: #6B6355; font-size: 14px; padding: 10px 12px 10px 0; vertical-align: top; width: 46%; }
  td.value { color: #1A1A1A; font-size: 15px; font-weight: 600; text-align: right; padding: 10px 0; vertical-align: top; overflow-wrap: anywhere; word-break: break-word; }
  tr { border-bottom: 1px solid #EDE8DF; }
  .amount-box { background: #1A1A1A; border-radius: 12px; padding: 16px 18px; margin: 20px 0; }
  .amount-box .amount-label { color: #A09080; font-size: 13px; margin-bottom: 4px; }
  .amount-box .amount { color: #C9A84C; font-size: 28px; font-weight: 800; letter-spacing: -0.5px; line-height: 1.2; overflow-wrap: anywhere; }
  .footer { background: #F7F3EC; padding: 16px 20px; text-align: center; }
  .footer p { color: #A09080; font-size: 12px; margin: 0; overflow-wrap: anywhere; }
  .badge { display: inline-block; background: #D4EDDA; color: #1E6B3A; padding: 6px 12px; border-radius: 99px; font-size: 13px; font-weight: 700; margin-top: 8px; }
  @media only screen and (max-width: 480px) {
    td.label, td.value { display: block; width: 100% !important; text-align: left !important; padding: 0; }
    td.label { padding-top: 10px; }
    td.value { padding-bottom: 10px; font-size: 16px; }
  }
</style>
</head>
<body>
<div class="container">
  <div class="header">
    <h1>${orgName}</h1>
    <p>Betalningskvitto — ${date}</p>
  </div>
  <div class="gold-bar"></div>
  <div class="body">
    <div class="section-title">Familj</div>
    <table class="rows" role="presentation">${emailRows(receiptCustomerRows(details))}</table>
    <div class="amount-box">
      <div class="amount-label">Betalt belopp</div>
      <div class="amount">${amount}</div>
    </div>
    <div class="section-title">Betalningsinfo</div>
    <table class="rows" role="presentation">${emailRows(receiptPaymentRows(details))}</table>
    <div style="text-align:center; margin-top: 24px;">
      <span class="badge">Betalning bekräftad</span>
    </div>
  </div>
  <div class="footer">
    <p>${orgName} &bull; Tack för din betalning!</p>
    <p style="margin-top:4px;">Detta är ett automatiskt genererat kvitto.</p>
  </div>
</div>
</body>
</html>`
}

export function buildReceiptText(details: ReceiptDetails): string {
    const orgName = details.orgName?.trim() || "Kyrkoregistret"
    const lines = [
        `${orgName} — Betalningskvitto ${details.date}`,
        "",
        ...receiptCustomerRows(details).map(row => `${row.label}: ${row.value}`),
        `Betalt belopp: ${formatReceiptAmount(details.amount)}`,
        ...receiptPaymentRows(details).map(row => `${row.label}: ${row.value}`),
        "",
        "Tack för din betalning.",
        "Detta är ett automatiskt genererat kvitto.",
    ]
    return lines.join("\n")
}
