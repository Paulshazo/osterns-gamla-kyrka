import {
    formatReceiptAmount,
    receiptCustomerRows,
    receiptPaymentRows,
    type ReceiptDetails,
} from "@/lib/receipt-document"

/** Portrait A4 receipt. Text wraps, so the page fits a phone-width PDF viewer. */
export async function downloadReceiptPdf(details: ReceiptDetails) {
    const { jsPDF } = await import("jspdf")
    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" })
    const pageWidth = doc.internal.pageSize.getWidth()
    const margin = 16
    const contentWidth = pageWidth - margin * 2
    let y = 0

    const ensureSpace = (needed: number) => {
        if (y + needed <= 280) return
        doc.addPage()
        y = 18
    }

    doc.setFillColor(26, 26, 26)
    doc.rect(0, 0, pageWidth, 34, "F")
    doc.setFillColor(201, 168, 76)
    doc.rect(0, 34, pageWidth, 1.6, "F")

    doc.setFont("helvetica", "bold")
    doc.setFontSize(16)
    doc.setTextColor(201, 168, 76)
    const orgLines = doc.splitTextToSize(details.orgName?.trim() || "Kyrkoregistret", contentWidth)
    doc.text(orgLines, margin, 16)
    doc.setFont("helvetica", "normal")
    doc.setFontSize(11)
    doc.setTextColor(160, 144, 128)
    doc.text(`Betalningskvitto — ${details.date}`, margin, 16 + orgLines.length * 7)

    y = 46

    const writeRows = (title: string, rows: { label: string; value: string }[]) => {
        ensureSpace(12)
        doc.setFont("helvetica", "bold")
        doc.setFontSize(9)
        doc.setTextColor(160, 144, 128)
        doc.text(title.toUpperCase(), margin, y)
        y += 7
        for (const row of rows) {
            ensureSpace(16)
            doc.setFont("helvetica", "normal")
            doc.setFontSize(10)
            doc.setTextColor(107, 99, 85)
            doc.text(row.label, margin, y)
            y += 5
            doc.setFont("helvetica", "bold")
            doc.setFontSize(12)
            doc.setTextColor(26, 26, 26)
            const lines = doc.splitTextToSize(row.value || "—", contentWidth)
            doc.text(lines, margin, y)
            y += lines.length * 5.4 + 4
        }
    }

    writeRows("Familj", receiptCustomerRows(details))

    ensureSpace(28)
    y += 2
    doc.setFillColor(26, 26, 26)
    doc.rect(margin, y, contentWidth, 22, "F")
    doc.setFont("helvetica", "normal")
    doc.setFontSize(10)
    doc.setTextColor(160, 144, 128)
    doc.text("Betalt belopp", margin + 4, y + 8)
    doc.setFont("helvetica", "bold")
    doc.setFontSize(16)
    doc.setTextColor(201, 168, 76)
    doc.text(formatReceiptAmount(details.amount), margin + 4, y + 16)
    y += 30

    writeRows("Betalningsinfo", receiptPaymentRows(details))

    ensureSpace(20)
    y += 2
    doc.setFont("helvetica", "bold")
    doc.setFontSize(11)
    doc.setTextColor(30, 107, 58)
    doc.text("Betalning bekräftad", margin, y)
    y += 8
    doc.setFont("helvetica", "normal")
    doc.setFontSize(9)
    doc.setTextColor(160, 144, 128)
    const footer = doc.splitTextToSize(
        `${details.orgName?.trim() || "Kyrkoregistret"} · Tack för din betalning! Detta är ett automatiskt genererat kvitto.`,
        contentWidth,
    )
    doc.text(footer, margin, y)

    const safeName = (details.familyName || "kvitto")
        .replace(/[^\p{L}\p{N}]+/gu, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 40) || "kvitto"
    doc.save(`kvitto-${safeName}.pdf`)
}
