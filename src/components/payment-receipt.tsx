"use client"

import { useLanguage } from "@/components/language-provider"
import { downloadReceiptPdf } from "@/lib/receipt-pdf"
import {
    formatReceiptAmount,
    receiptCustomerRows,
    receiptPaymentRows,
    type ReceiptDetails,
} from "@/lib/receipt-document"

export function PaymentReceipt({
    details,
    onClose,
}: {
    details: ReceiptDetails
    onClose: () => void
}) {
    const { t } = useLanguage()
    const orgName = details.orgName?.trim() || "Kyrkoregistret"

    return (
        <div className="receipt-screen" role="dialog" aria-modal="true" aria-label="Betalningskvitto">
            <div className="receipt-frame">
                <div className="receipt-actions no-print">
                    <button type="button" onClick={() => window.print()}>
                        {t("receipt.print")}
                    </button>
                    <button type="button" onClick={() => { void downloadReceiptPdf(details) }}>
                        {t("receipt.pdf")}
                    </button>
                    <button type="button" className="receipt-action-secondary" onClick={onClose}>
                        {t("receipt.close")}
                    </button>
                </div>

                <article className="receipt-sheet">
                    <header className="receipt-header">
                        <h1>{orgName}</h1>
                        <p>Betalningskvitto — {details.date}</p>
                    </header>
                    <div className="receipt-gold" />
                    <div className="receipt-body">
                        <h2>Familj</h2>
                        <dl>
                            {receiptCustomerRows(details).map(row => (
                                <div className="receipt-row" key={row.label}>
                                    <dt>{row.label}</dt>
                                    <dd>{row.value}</dd>
                                </div>
                            ))}
                        </dl>

                        <div className="receipt-amount">
                            <div className="receipt-amount-label">Betalt belopp</div>
                            <div className="receipt-amount-value">{formatReceiptAmount(details.amount)}</div>
                        </div>

                        <h2>Betalningsinfo</h2>
                        <dl>
                            {receiptPaymentRows(details).map(row => (
                                <div className="receipt-row" key={row.label}>
                                    <dt>{row.label}</dt>
                                    <dd>{row.value}</dd>
                                </div>
                            ))}
                        </dl>

                        <div className="receipt-badge-wrap">
                            <span className="receipt-badge">Betalning bekräftad</span>
                        </div>
                    </div>
                    <footer className="receipt-footer">
                        <p>{orgName} · Tack för din betalning!</p>
                        <p>Detta är ett automatiskt genererat kvitto.</p>
                    </footer>
                </article>
            </div>
        </div>
    )
}
