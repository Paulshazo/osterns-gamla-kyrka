import { format, parseISO } from "date-fns"
import {
    MEMBERSHIP_SWISH_NUMBER,
    formatSwishNumber,
    type MembershipSmsDue,
} from "@/lib/payment-period"

/** Shown as the sender on payment reminders and receipts. 11 characters. */
export const PAYMENT_SMS_SENDER = "KyrkaAvgift"

export const SMS_CONTACT_PHONE = "076-084 09 06"

/** 3–11 letters or digits, must start with a letter. Recipients cannot reply. */
export function isValidSmsSender(value: string): boolean {
    return /^[A-Za-z][A-Za-z0-9]{2,10}$/.test(value.trim())
}

/** Swedish mobile numbers become +467… Other numbers are rejected. */
export function normalizeSwedishMobile(value: string | null | undefined): string | null {
    if (!value) return null
    let digits = value.trim().replace(/[^\d+]/g, "")
    if (digits.startsWith("00")) digits = `+${digits.slice(2)}`
    if (digits.startsWith("+")) {
        digits = digits.slice(1)
    } else if (digits.startsWith("0")) {
        digits = `46${digits.slice(1)}`
    } else if (/^7\d{8}$/.test(digits)) {
        digits = `46${digits}`
    }
    if (!/^467\d{8}$/.test(digits)) return null
    return `+${digits}`
}

function swedishDate(value: Date | string): string {
    const date = value instanceof Date ? value : parseISO(value)
    if (Number.isNaN(date.getTime())) return String(value)
    return format(date, "d/M/yyyy")
}

export function buildPaymentReminderSms(input: {
    name: string
    due: Pick<MembershipSmsDue, "amount" | "from" | "through">
}): string {
    const name = input.name.trim() || "medlem"
    const amount = input.due.amount.toLocaleString("sv-SE")
    const from = swedishDate(input.due.from)
    const through = swedishDate(input.due.through)
    const swish = formatSwishNumber(MEMBERSHIP_SWISH_NUMBER)
    return `Hej ${name}. Ni har missat betalning för perioden ${from}–${through}. Att betala: ${amount} kr. Swish: ${swish}. Vid frågor, kontakta oss på ${SMS_CONTACT_PHONE}.`
}

export function buildPaymentReceiptSms(input: {
    familyName: string
    amount: number
    validFrom?: string | null
    validUntil: string
}): string {
    const family = input.familyName.trim() || "Familjen"
    const amount = input.amount.toLocaleString("sv-SE")
    const until = swedishDate(input.validUntil)
    const from = input.validFrom ? swedishDate(input.validFrom) : null
    if (from) {
        return `Kvitto: ${family} har betalat ${amount} kr för perioden ${from}–${until}.`
    }
    return `Kvitto: ${family} har betalat ${amount} kr. Gäller till ${until}.`
}
