import { addDays, addMonths, differenceInCalendarMonths, endOfMonth, format, isAfter, parseISO, startOfDay, startOfMonth } from "date-fns"
import { enUS, sv } from "date-fns/locale"
import { ageFromPersonnummer } from "@/lib/personnummer"

export const DEFAULT_ADULT_FEE = 200
export const DEFAULT_CHILD_FEE = 100

/** Swish number printed on payment reminders. */
export const MEMBERSHIP_SWISH_NUMBER = "1235611819"

export function formatSwishNumber(raw: string): string {
    const digits = raw.replace(/\D/g, "")
    if (digits.length !== 10) return digits || raw
    return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6, 8)} ${digits.slice(8)}`
}

/** Opens the Swish app with the payee number and amount already filled in. */
export function swishPaymentUrl(input: { amount: number; message?: string }): string {
    const amount = Math.round(Math.max(0, Number(input.amount) || 0) * 100) / 100
    const message = (input.message ?? "medlemsavgift")
        .replace(/[^0-9A-Za-zÅÄÖåäö .,:-]/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 50)
    const parts = [`sw=${MEMBERSHIP_SWISH_NUMBER}`]
    if (amount > 0) {
        parts.push(`amt=${Number.isInteger(amount) ? String(amount) : amount.toFixed(2)}`)
    }
    parts.push("cur=SEK")
    if (message) parts.push(`msg=${encodeURIComponent(message)}`)
    parts.push("src=email")
    return `https://app.swish.nu/1/p/sw/?${parts.join("&")}`
}

/** 100 kr under 18, 200 kr from 18. Returns null until the personal number can be parsed. */
export function monthlyFeeFromPersonnummer(pn: string | null | undefined): number | null {
    const age = ageFromPersonnummer(pn)
    if (age === null) return null
    return age < 18 ? DEFAULT_CHILD_FEE : DEFAULT_ADULT_FEE
}

export type FamilyFeeInput = {
    make_namn?: string | null
    hustru_namn?: string | null
    make_manads_avgift?: number | null
    hustru_manads_avgift?: number | null
    barn?: Array<{ namn?: string | null; manads_avgift?: number | null }>
}

export function familyMemberCounts(family: FamilyFeeInput) {
    const adults = (family.make_namn?.trim() ? 1 : 0) + (family.hustru_namn?.trim() ? 1 : 0)
    const children = (family.barn ?? []).filter(b => b.namn?.trim() || b.manads_avgift != null).length
    return { adults, children, total: adults + children }
}

export function familyMonthlyFee(family: FamilyFeeInput): number {
    const husband = family.make_namn?.trim()
        ? Number(family.make_manads_avgift ?? DEFAULT_ADULT_FEE)
        : 0
    const wife = family.hustru_namn?.trim()
        ? Number(family.hustru_manads_avgift ?? DEFAULT_ADULT_FEE)
        : 0
    const children = (family.barn ?? []).reduce(
        (sum, child) => sum + Number(child.manads_avgift ?? DEFAULT_CHILD_FEE),
        0,
    )
    return husband + wife + children
}

export function todayLocal(): Date {
    const now = new Date()
    return new Date(now.getFullYear(), now.getMonth(), now.getDate())
}

/** Calendar day in Sweden, so a reminder sent just after midnight uses the church's date. */
export function stockholmToday(now = new Date()): Date {
    const formatted = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Europe/Stockholm",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    }).format(now)
    const [year, month, day] = formatted.split("-").map(Number)
    return new Date(year, month - 1, day)
}

export function toDateOnly(date: Date): string {
    const y = date.getFullYear()
    const m = String(date.getMonth() + 1).padStart(2, "0")
    const d = String(date.getDate()).padStart(2, "0")
    return `${y}-${m}-${d}`
}

export function parseDateOnly(value: string | null | undefined): Date | null {
    if (!value) return null
    const parsed = parseISO(value)
    if (Number.isNaN(parsed.getTime())) return null
    return startOfDay(parsed)
}

export function coverageStartDate(previousUntil: Date | null, today = todayLocal()): Date {
    if (previousUntil && !isAfter(today, previousUntil)) return previousUntil
    return today
}

export type PaymentStartMode = 'today' | 'previous' | 'custom'

export function resolvePaymentStartDate(input: {
    mode: PaymentStartMode
    previousUntil: string | null
    customDate: string
    today?: Date
}): Date {
    const today = startOfDay(input.today ?? todayLocal())
    if (input.mode === 'previous') {
        return parseDateOnly(input.previousUntil) ?? today
    }
    if (input.mode === 'custom') {
        return parseDateOnly(input.customDate) ?? today
    }
    return today
}

export function effectivePaidUntil(input: {
    latestPaidUntil?: string | null
    manuellObetald?: boolean | null
    manuellBetalatTill?: string | null
}): string | null {
    if (input.manuellObetald) return null
    if (input.manuellBetalatTill) return input.manuellBetalatTill
    return input.latestPaidUntil ?? null
}

export function latestPayment<T extends { betalat_till_datum?: string | null; created_at?: string }>(
    payments: T[] | null | undefined,
): T | undefined {
    if (!payments?.length) return undefined
    return [...payments].sort((a, b) => {
        const untilDiff = String(b.betalat_till_datum ?? '').localeCompare(String(a.betalat_till_datum ?? ''))
        if (untilDiff !== 0) return untilDiff
        return new Date(b.created_at ?? 0).getTime() - new Date(a.created_at ?? 0).getTime()
    })[0]
}

export function addAmountCoverage(start: Date, amount: number, monthlyFee: number): Date {
    if (monthlyFee <= 0 || amount <= 0) return start
    const monthsExact = amount / monthlyFee
    const wholeMonths = Math.floor(monthsExact + 1e-9)
    const fraction = monthsExact - wholeMonths
    const afterMonths = addMonths(start, wholeMonths)
    const daysInMonth = new Date(afterMonths.getFullYear(), afterMonths.getMonth() + 1, 0).getDate()
    return startOfDay(addDays(afterMonths, Math.round(fraction * daysInMonth)))
}

export type PaymentPeriod = {
    monthlyFee: number
    annualFee: number
    previousUntil: Date | null
    previousExpired: boolean
    start: Date
    validUntil: Date
    validUntilIso: string
    wholeMonths: number
    extraDays: number
    adults: number
    children: number
}

export function calculatePaymentPeriod(input: {
    amount: number
    monthlyFee: number
    previousUntil: string | null
    startDate?: string | null
    adults?: number
    children?: number
    today?: Date
}): PaymentPeriod {
    const monthlyFee = Math.max(0, Number(input.monthlyFee) || 0)
    const amount = Math.max(0, Number(input.amount) || 0)
    const today = startOfDay(input.today ?? todayLocal())
    const previousUntil = parseDateOnly(input.previousUntil)
    const previousExpired = Boolean(previousUntil && isAfter(today, previousUntil))
    const start = parseDateOnly(input.startDate) ?? coverageStartDate(previousUntil, today)
    const monthsExact = monthlyFee > 0 ? amount / monthlyFee : 0
    const wholeMonths = Math.floor(monthsExact + 1e-9)
    const fraction = monthsExact - wholeMonths
    const afterMonths = addMonths(start, wholeMonths)
    const daysInMonth = new Date(afterMonths.getFullYear(), afterMonths.getMonth() + 1, 0).getDate()
    const extraDays = monthlyFee > 0 ? Math.round(fraction * daysInMonth) : 0
    const validUntil = startOfDay(addDays(afterMonths, extraDays))

    return {
        monthlyFee,
        annualFee: monthlyFee * 12,
        previousUntil,
        previousExpired,
        start,
        validUntil,
        validUntilIso: toDateOnly(validUntil),
        wholeMonths,
        extraDays,
        adults: input.adults ?? 0,
        children: input.children ?? 0,
    }
}

function formatCoverage(months: number, days: number, language: "sv" | "en"): string {
    const parts: string[] = []
    if (months > 0) {
        parts.push(language === "sv"
            ? `${months} mån`
            : `${months} mo`)
    }
    if (days > 0) {
        parts.push(language === "sv"
            ? `${days} ${days === 1 ? "dag" : "dagar"}`
            : `${days} ${days === 1 ? "day" : "days"}`)
    }
    if (parts.length === 0) {
        return language === "sv" ? "0 dagar" : "0 days"
    }
    return language === "sv" ? parts.join(" och ") : parts.join(" and ")
}

export type MembershipDue = {
    amount: number
    monthlyFee: number
    months: number
    /** First day of the month the unpaid period starts. */
    from: Date
}

/**
 * Amount still to pay, and the month it applies from.
 * The month is the calendar month of the first unpaid day (the day after paid-until).
 * Each month in that span, including the current month, is charged at the full monthly fee.
 * With no payment on file, the span starts at the registration month, or this month if that date is missing.
 */
export function membershipDue(input: {
    monthlyFee: number
    paidUntil?: string | null
    registeredOn?: string | null
    today?: Date
}): MembershipDue {
    const today = startOfDay(input.today ?? todayLocal())
    const monthlyFee = Math.max(0, Math.round(Number(input.monthlyFee) || 0))
    const paidUntil = parseDateOnly(input.paidUntil)
    const registered = parseDateOnly(input.registeredOn)
    const todayMonth = startOfMonth(today)
    let from = startOfMonth(
        paidUntil
            ? addDays(paidUntil, 1)
            : (registered ?? today),
    )
    if (isAfter(from, todayMonth)) from = todayMonth
    const months = Math.max(1, differenceInCalendarMonths(todayMonth, from) + 1)
    return {
        amount: monthlyFee * months,
        monthlyFee,
        months,
        from,
    }
}

export function formatMembershipMonth(date: Date): string {
    return format(date, "MMMM yyyy", { locale: sv })
}

export type MembershipSmsDue = {
    amount: number
    monthlyFee: number
    months: number
    /** First day of the missed period. */
    from: Date
    /** Last day of the previous calendar month. */
    through: Date
}

/**
 * Amount owed through the end of the previous month.
 * The current month is left out: on 1 December the period ends 30 November.
 * Each started calendar month in that span is charged at the full monthly fee.
 */
export function membershipDueThroughPreviousMonth(input: {
    monthlyFee: number
    paidUntil?: string | null
    registeredOn?: string | null
    today?: Date
}): MembershipSmsDue {
    const today = startOfDay(input.today ?? stockholmToday())
    const monthlyFee = Math.max(0, Math.round(Number(input.monthlyFee) || 0))
    const paidUntil = parseDateOnly(input.paidUntil)
    const registered = parseDateOnly(input.registeredOn)
    const through = startOfDay(endOfMonth(addMonths(startOfMonth(today), -1)))
    const throughMonth = startOfMonth(through)
    const firstUnpaid = paidUntil ? addDays(paidUntil, 1) : (registered ?? through)
    const fromMonth = startOfMonth(firstUnpaid)
    if (isAfter(fromMonth, throughMonth)) {
        return { amount: 0, monthlyFee, months: 0, from: firstUnpaid, through }
    }
    const months = differenceInCalendarMonths(throughMonth, fromMonth) + 1
    return {
        amount: monthlyFee * months,
        monthlyFee,
        months,
        from: paidUntil ? firstUnpaid : fromMonth,
        through,
    }
}

export function describePaymentPeriod(period: PaymentPeriod, language: "sv" | "en"): string {
    const loc = language === "sv" ? sv : enUS
    const fmt = (d: Date) => format(d, "d MMM yyyy", { locale: loc })
    const coverage = formatCoverage(period.wholeMonths, period.extraDays, language)
    const people = language === "sv"
        ? `${period.adults} vuxna + ${period.children} barn`
        : `${period.adults} adults + ${period.children} children`
    const fees = language === "sv"
        ? `Årsavgift ${period.annualFee.toLocaleString("sv-SE")} kr (${period.monthlyFee.toLocaleString("sv-SE")} kr/mån, ${people}).`
        : `Annual fee ${period.annualFee.toLocaleString("en-SE")} SEK (${period.monthlyFee.toLocaleString("en-SE")} SEK/month, ${people}).`

    let previous: string
    if (!period.previousUntil) {
        previous = language === "sv"
            ? "Ingen tidigare betalning."
            : "No previous payment."
    } else if (period.previousExpired) {
        previous = language === "sv"
            ? `Tidigare giltig till ${fmt(period.previousUntil)} (förfallen).`
            : `Previously valid until ${fmt(period.previousUntil)} (expired).`
    } else {
        previous = language === "sv"
            ? `Tidigare giltig till ${fmt(period.previousUntil)}.`
            : `Previously valid until ${fmt(period.previousUntil)}.`
    }

    const from = language === "sv"
        ? `Perioden räknas från ${fmt(period.start)}.`
        : `Period starts ${fmt(period.start)}.`

    const result = language === "sv"
        ? `Beloppet räcker i ${coverage} → ny giltighet ${fmt(period.validUntil)}.`
        : `This amount covers ${coverage} → new validity ${fmt(period.validUntil)}.`

    return `${fees} ${previous} ${from} ${result}`
}
