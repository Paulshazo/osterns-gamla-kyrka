"use client"

import { useState, useEffect, useMemo } from "react"
import { createClient } from "@/utils/supabase/client"
import { X, Mail, CheckCircle2, MessageSquare, FileText } from "lucide-react"
import { useLanguage } from "@/components/language-provider"
import { sendPaymentReceiptAction, sendPaymentReceiptSmsAction } from "@/app/actions/email"
import { logAuditAction } from "@/app/actions/audit"
import { useActiveOrg } from "@/hooks/useActiveOrg"
import {
    calculatePaymentPeriod,
    describePaymentPeriod,
    familyMemberCounts,
    familyMonthlyFee,
    resolvePaymentStartDate,
    toDateOnly,
    todayLocal,
    type PaymentStartMode,
} from "@/lib/payment-period"
import { syncPaymentToIncome } from "@/lib/membership-income"
import { normalizeSwedishMobile } from "@/lib/sms"
import { PaymentReceipt } from "@/components/payment-receipt"
import type { ReceiptDetails } from "@/lib/receipt-document"

interface PaymentFormProps {
    onClose: () => void
    onSuccess: () => void
    initialData?: any
    selectedFamilyId?: string | null
}

export function PaymentForm({ onClose, onSuccess, initialData, selectedFamilyId }: PaymentFormProps) {
    const supabase = useMemo(() => {
        try { return createClient() } catch { return null }
    }, [])
    const { t, language } = useLanguage()
    const { activeOrgId, activeOrgName, canEdit } = useActiveOrg()
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [families, setFamilies] = useState<any[]>([])
    const [selectedFamilyData, setSelectedFamilyData] = useState<any>(null)

    // Receipt email feature
    const [sendReceipt, setSendReceipt] = useState(false)
    const [receiptEmail, setReceiptEmail] = useState("")
    const [receiptStatus, setReceiptStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle')
    const [sendReceiptSms, setSendReceiptSms] = useState(false)
    const [receiptMobile, setReceiptMobile] = useState("")
    const [smsStatus, setSmsStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle')
    const [smsError, setSmsError] = useState<string | null>(null)
    const [showReceipt, setShowReceipt] = useState(false)

    const [formData, setFormData] = useState({
        id:                   initialData?.id ?? undefined,
        familj_id:            initialData?.familj_id ?? selectedFamilyId ?? "",
        total_manads_avgift:  initialData?.total_manads_avgift ?? 0,
        total_ars_avgift:     initialData?.total_ars_avgift ?? 0,
        summan:               '' as string,
        betalat_till_datum:   '',
        betalat_via:          initialData?.betalat_via ?? "Swish",
        betalnings_referens:  initialData?.betalnings_referens ?? "",
    })
    const [previousPaidUntil, setPreviousPaidUntil] = useState<string | null>(null)
    const [memberCounts, setMemberCounts] = useState({ adults: 0, children: 0, total: 0 })
    const [startMode, setStartMode] = useState<PaymentStartMode>('today')
    const [customStart, setCustomStart] = useState(toDateOnly(todayLocal()))
    const [manualUntil, setManualUntil] = useState(false)

    useEffect(() => {
        if (!supabase || !activeOrgId) return
        const fetchFamilies = async () => {
            const columns = 'id, familje_namn, make_namn, hustru_namn, mail, mobil_nummer, organisationsnummer'
            const fallback = 'id, familje_namn, make_namn, hustru_namn, mail, mobil_nummer'
            const first = await supabase
                .from('familjer')
                .select(columns)
                .eq('organisation_id', activeOrgId)
                .order('familje_namn')
            let data = first.data
            if (first.error && /organisationsnummer|schema cache|column/i.test(first.error.message)) {
                const retry = await supabase
                    .from('familjer')
                    .select(fallback)
                    .eq('organisation_id', activeOrgId)
                    .order('familje_namn')
                data = retry.data as typeof data
            }
            if (data) setFamilies(data)
        }
        fetchFamilies()
    }, [supabase, activeOrgId])

    // When family changes, auto-fill email if available
    useEffect(() => {
        if (formData.familj_id) {
            const fam = families.find(f => f.id === formData.familj_id)
            if (fam) {
                setSelectedFamilyData(fam)
                if (fam.mail && !receiptEmail) setReceiptEmail(fam.mail)
                if (fam.mobil_nummer && !receiptMobile) setReceiptMobile(fam.mobil_nummer)
            }
        }
    }, [formData.familj_id, families])

    const loadFamilyPeriod = async (familjId: string) => {
        if (!supabase || !familjId) return
        try {
            const [{ data: family }, { data: children }, { data: latestPayments }] = await Promise.all([
                supabase.from('familjer').select('*').eq('id', familjId).single(),
                supabase.from('barn').select('*').eq('familj_id', familjId),
                supabase
                    .from('betalningar')
                    .select('id, betalat_till_datum')
                    .eq('familj_id', familjId)
                    .not('betalat_till_datum', 'is', null)
                    .order('betalat_till_datum', { ascending: false })
                    .limit(5),
            ])
            if (!family) return

            const monthly = familyMonthlyFee({ ...family, barn: children ?? [] })
            const counts = familyMemberCounts({ ...family, barn: children ?? [] })
            const previous = (latestPayments ?? []).find(p => p.id !== formData.id)?.betalat_till_datum ?? null
            setMemberCounts(counts)
            setPreviousPaidUntil(previous)
            setStartMode(previous ? 'previous' : 'today')
            setCustomStart(previous ?? toDateOnly(todayLocal()))
            setSelectedFamilyData(family)
            if (family.mail && !receiptEmail) setReceiptEmail(family.mail)
            if (family.mobil_nummer && !receiptMobile) setReceiptMobile(family.mobil_nummer)

            setFormData(prev => ({
                ...prev,
                familj_id: familjId,
                total_manads_avgift: monthly,
                total_ars_avgift: monthly * 12,
                summan: '',
                betalat_till_datum: '',
            }))
        } catch { /* ignore */ }
    }

    useEffect(() => {
        const familyId = formData.familj_id
        if (!familyId || !supabase) return
        loadFamilyPeriod(familyId)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [supabase, formData.familj_id])

    const handleFamilyChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
        const id = e.target.value
        setFormData(prev => ({ ...prev, familj_id: id }))
    }

    const paidAmount = Number(formData.summan)
    const hasPaidAmount = formData.summan.trim() !== '' && paidAmount > 0
    const startDateIso = toDateOnly(resolvePaymentStartDate({
        mode: startMode,
        previousUntil: previousPaidUntil,
        customDate: customStart,
    }))

    const applyPeriod = (amountText: string, monthlyFee: number) => {
        const amount = Number(amountText)
        if (!amountText.trim() || !(amount > 0) || monthlyFee <= 0) {
            return {
                total_manads_avgift: monthlyFee,
                total_ars_avgift: monthlyFee * 12,
                summan: amountText,
                betalat_till_datum: '',
            }
        }
        const period = calculatePaymentPeriod({
            amount,
            monthlyFee,
            previousUntil: previousPaidUntil,
            startDate: startDateIso,
            adults: memberCounts.adults,
            children: memberCounts.children,
        })
        return {
            total_manads_avgift: monthlyFee,
            total_ars_avgift: period.annualFee,
            summan: amountText,
            betalat_till_datum: manualUntil ? formData.betalat_till_datum : period.validUntilIso,
        }
    }

    const periodPreview = calculatePaymentPeriod({
        amount: hasPaidAmount ? paidAmount : 0,
        monthlyFee: formData.total_manads_avgift,
        previousUntil: previousPaidUntil,
        startDate: startDateIso,
        adults: memberCounts.adults,
        children: memberCounts.children,
    })

    useEffect(() => {
        if (manualUntil) return
        setFormData(prev => {
            const next = applyPeriod(prev.summan, prev.total_manads_avgift)
            if (next.betalat_till_datum === prev.betalat_till_datum && next.summan === prev.summan) {
                return prev
            }
            return { ...prev, ...next }
        })
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [startMode, customStart, previousPaidUntil, memberCounts.adults, memberCounts.children, manualUntil])

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!canEdit('payments')) {
            setError(language === 'sv' ? 'Du har inte behörighet att redigera betalningar.' : 'You are not allowed to edit payments.')
            return
        }
        if (!supabase || !formData.familj_id) {
            setError(t('form.payment.error_select_family'))
            return
        }
        if (sendReceiptSms && !normalizeSwedishMobile(receiptMobile)) {
            setError(language === 'sv'
                ? 'Ange ett giltigt svenskt mobilnummer för SMS-kvittot.'
                : 'Enter a valid Swedish mobile number for the SMS receipt.')
            return
        }
        if (!hasPaidAmount) {
            setError(t('form.payment.error_amount'))
            return
        }
        if (startMode === 'custom' && !customStart) {
            setError(t('form.payment.error_start_date'))
            return
        }
        const period = calculatePaymentPeriod({
            amount: paidAmount,
            monthlyFee: formData.total_manads_avgift,
            previousUntil: previousPaidUntil,
            startDate: startDateIso,
            adults: memberCounts.adults,
            children: memberCounts.children,
        })
        const validUntil = manualUntil && formData.betalat_till_datum
            ? formData.betalat_till_datum
            : period.validUntilIso
        const validFrom = toDateOnly(period.start)
        setLoading(true)
        setError(null)
        try {
            let newPaymentId: string | null = null
            const missingFromCol = (message?: string) => /betalat_fran_datum|schema cache|column/i.test(message ?? '')
            const baseRow = {
                familj_id: formData.familj_id,
                total_manads_avgift: formData.total_manads_avgift,
                total_ars_avgift: formData.total_ars_avgift,
                summan: paidAmount,
                betalat_till_datum: validUntil,
                betalat_via: formData.betalat_via,
                betalnings_referens: formData.betalnings_referens,
            }

            if (formData.id) {
                let { error: err } = await supabase
                    .from('betalningar')
                    .update({ ...baseRow, betalat_fran_datum: validFrom, updated_at: new Date().toISOString() })
                    .eq('id', formData.id)
                if (err && missingFromCol(err.message)) {
                    const retry = await supabase
                        .from('betalningar')
                        .update({ ...baseRow, updated_at: new Date().toISOString() })
                        .eq('id', formData.id)
                    err = retry.error
                }
                if (err) throw err
                newPaymentId = formData.id
                logAuditAction('update', 'payment', String(formData.id), {
                    familje_namn: selectedFamilyData?.familje_namn ?? '',
                    summan: paidAmount,
                    betalat_via: formData.betalat_via,
                    betalat_till_datum: validUntil,
                })
            } else {
                let { data, error: err } = await supabase
                    .from('betalningar')
                    .insert([{ ...baseRow, betalat_fran_datum: validFrom, organisation_id: activeOrgId }])
                    .select()
                if (err && missingFromCol(err.message)) {
                    const retry = await supabase
                        .from('betalningar')
                        .insert([{ ...baseRow, organisation_id: activeOrgId }])
                        .select()
                    data = retry.data
                    err = retry.error
                }
                if (err) throw err
                newPaymentId = data?.[0]?.id ?? null
                logAuditAction('create', 'payment', String(newPaymentId ?? ''), {
                    familje_namn: selectedFamilyData?.familje_namn ?? '',
                    summan: paidAmount,
                    betalat_via: formData.betalat_via,
                    betalat_till_datum: validUntil,
                })
            }

            const { error: clearOverrideErr } = await supabase.rpc('set_family_payment_status', {
                p_family_id: formData.familj_id,
                p_manuell_obetald: false,
                p_manuell_betalat_till: null,
            })
            if (clearOverrideErr) {
                await supabase
                    .from('familjer')
                    .update({ manuell_obetald: false, manuell_betalat_till: null })
                    .eq('id', formData.familj_id)
            }

            await syncPaymentToIncome(supabase, {
                organisationId: activeOrgId,
                paymentId: newPaymentId,
                amount: paidAmount,
                familyName: selectedFamilyData?.familje_namn ?? '',
                isNew: !formData.id,
            })

            let waitForReceipt = false
            if (sendReceipt && receiptEmail && newPaymentId && selectedFamilyData) {
                waitForReceipt = true
                setReceiptStatus('sending')
                const result = await sendPaymentReceiptAction({
                    recipientEmail: receiptEmail,
                    recipientName: selectedFamilyData.make_namn ?? selectedFamilyData.familje_namn,
                    familyName: selectedFamilyData.familje_namn,
                    makeNamn: selectedFamilyData.make_namn ?? '',
                    hustru_namn: selectedFamilyData.hustru_namn ?? null,
                    organisationNumber: selectedFamilyData.organisationsnummer ?? null,
                    amount: paidAmount,
                    paidVia: formData.betalat_via,
                    validUntil,
                    reference: formData.betalnings_referens || null,
                    betalningId: newPaymentId,
                    familyId: selectedFamilyData.id,
                })
                setReceiptStatus(result.success ? 'sent' : 'error')
            }

            if (sendReceiptSms && receiptMobile && newPaymentId && selectedFamilyData) {
                waitForReceipt = true
                setSmsStatus('sending')
                setSmsError(null)
                const smsResult = await sendPaymentReceiptSmsAction({
                    mobile: receiptMobile,
                    familyName: selectedFamilyData.familje_namn,
                    amount: paidAmount,
                    validFrom,
                    validUntil,
                    betalningId: newPaymentId,
                    familyId: selectedFamilyData.id,
                })
                setSmsStatus(smsResult.success ? 'sent' : 'error')
                if (!smsResult.success) setSmsError(smsResult.error ?? null)
            }

            setTimeout(() => onSuccess(), waitForReceipt ? 1800 : 300)
        } catch (err: any) {
            setError(err.message ?? t('form.payment.error_save'))
        } finally {
            setLoading(false)
        }
    }

    const receiptDetails: ReceiptDetails | null = selectedFamilyData ? {
        orgName: activeOrgName || "Kyrkoregistret",
        date: new Date().toLocaleDateString("sv-SE"),
        familyName: selectedFamilyData.familje_namn ?? "",
        organisationNumber: selectedFamilyData.organisationsnummer ?? null,
        makeNamn: selectedFamilyData.make_namn ?? "",
        hustruNamn: selectedFamilyData.hustru_namn ?? null,
        amount: Number(formData.summan) || 0,
        paidVia: formData.betalat_via,
        validUntil: formData.betalat_till_datum,
        reference: formData.betalnings_referens || null,
    } : null

    return (
        <div className="modal-overlay">
            <div className="modal-content max-w-lg">
                {/* Header */}
                <div className="flex items-center justify-between p-6 border-b border-border">
                    <h2 className="text-lg font-bold">
                        {initialData ? t('form.payment.edit_title') : t('form.payment.add_title')}
                    </h2>
                    <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-secondary transition-colors">
                        <X size={16} />
                    </button>
                </div>

                <form onSubmit={handleSubmit}>
                    <div className="p-6 space-y-4">
                        {error && (
                            <div className="bg-destructive/10 text-destructive text-sm p-3 rounded-[10px] border border-destructive/20">
                                {error}
                            </div>
                        )}

                        {/* Family selector */}
                        <div className="space-y-1.5">
                            <label className="text-sm font-semibold">{t('form.payment.family_label')}</label>
                            <select
                                className="input-premium"
                                value={formData.familj_id}
                                onChange={handleFamilyChange}
                                disabled={!!initialData || !!selectedFamilyId}
                                required
                            >
                                <option value="">{t('form.payment.family_placeholder')}</option>
                                {families.map(f => (
                                    <option key={f.id} value={f.id}>
                                        {f.make_namn || f.hustru_namn
                                            ? `${f.familje_namn} (${f.make_namn || f.hustru_namn})`
                                            : f.familje_namn}
                                    </option>
                                ))}
                            </select>
                        </div>

                        {/* Fees */}
                        <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-1.5">
                                <label className="text-sm font-semibold text-muted-foreground">{t('form.payment.est_monthly')}</label>
                                <input
                                    type="text"
                                    readOnly
                                    tabIndex={-1}
                                    className="input-premium"
                                    style={{ background: '#F7F3EC', color: '#6B6355' }}
                                    value={formData.total_manads_avgift ? `${formData.total_manads_avgift} kr` : ''}
                                />
                            </div>
                            <div className="space-y-1.5">
                                <label className="text-sm font-semibold text-muted-foreground">{t('form.payment.est_yearly')}</label>
                                <input
                                    type="text"
                                    readOnly
                                    tabIndex={-1}
                                    className="input-premium"
                                    style={{ background: '#F7F3EC', color: '#6B6355' }}
                                    value={formData.total_ars_avgift ? `${formData.total_ars_avgift} kr` : ''}
                                />
                            </div>
                        </div>

                        {/* Paid amount + method */}
                        <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-1.5">
                                <label className="text-sm font-semibold">{t('form.payment.paid_amount')}</label>
                                <input
                                    type="text"
                                    inputMode="numeric"
                                    pattern="[0-9]*"
                                    className="input-premium"
                                    required
                                    value={formData.summan}
                                    placeholder=""
                                    onWheel={e => (e.currentTarget as HTMLInputElement).blur()}
                                    onChange={(e) => {
                                        const amountText = e.target.value.replace(/[^\d]/g, "")
                                        setFormData(prev => ({ ...prev, ...applyPeriod(amountText, prev.total_manads_avgift) }))
                                    }}
                                />
                            </div>
                            <div className="space-y-1.5">
                                <label className="text-sm font-semibold">{t('form.payment.paid_via')}</label>
                                <select
                                    className="input-premium"
                                    value={formData.betalat_via}
                                    onChange={(e) => setFormData(prev => ({ ...prev, betalat_via: e.target.value }))}
                                    required
                                >
                                    <option value="Swish">{t('form.payment.swish')}</option>
                                    <option value="Bank Överföring">{t('form.payment.bank_transfer')}</option>
                                    <option value="Kontant">{t('form.payment.cash')}</option>
                                    <option value="Annat">{t('form.payment.other')}</option>
                                </select>
                            </div>
                        </div>

                        {/* Coverage start date */}
                        <div className="space-y-2">
                            <label className="text-sm font-semibold">{t('form.payment.start_from')}</label>
                            <div className="space-y-2">
                                {([
                                    ['today', t('form.payment.start_today')],
                                    ['previous', t('form.payment.start_previous')],
                                    ['custom', t('form.payment.start_custom')],
                                ] as const).map(([mode, label]) => {
                                    const disabled = mode === 'previous' && !previousPaidUntil
                                    return (
                                        <label
                                            key={mode}
                                            className={`flex items-start gap-2.5 text-sm ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
                                        >
                                            <input
                                                type="radio"
                                                name="payment-start-mode"
                                                className="mt-1"
                                                style={{ accentColor: '#C9A84C' }}
                                                checked={startMode === mode}
                                                disabled={disabled}
                                                onChange={() => setStartMode(mode)}
                                            />
                                            <span>
                                                <span className="font-medium">{label}</span>
                                                {mode === 'previous' && previousPaidUntil && (
                                                    <span className="block text-xs text-muted-foreground">
                                                        {t('form.payment.start_previous_value').replace('{date}', previousPaidUntil)}
                                                    </span>
                                                )}
                                                {mode === 'previous' && !previousPaidUntil && (
                                                    <span className="block text-xs text-muted-foreground">
                                                        {t('form.payment.start_previous_none')}
                                                    </span>
                                                )}
                                            </span>
                                        </label>
                                    )
                                })}
                            </div>
                            {startMode === 'custom' && (
                                <input
                                    type="date"
                                    className="input-premium"
                                    required
                                    value={customStart}
                                    onChange={(e) => setCustomStart(e.target.value)}
                                />
                            )}
                        </div>

                        {/* Valid until */}
                        <div className="space-y-1.5">
                            <label className="text-sm font-semibold">{t('form.payment.valid_until')}</label>
                            <input
                                type="date"
                                className="input-premium"
                                required={hasPaidAmount}
                                value={formData.betalat_till_datum}
                                onChange={(e) => {
                                    setManualUntil(true)
                                    setFormData(prev => ({ ...prev, betalat_till_datum: e.target.value }))
                                }}
                            />
                            {formData.familj_id && formData.total_manads_avgift > 0 && hasPaidAmount && !manualUntil && (
                                <div className="rounded-[10px] border p-3 text-xs leading-relaxed" style={{ background: '#FFF8EE', borderColor: '#FCD34D', color: '#78350F' }}>
                                    <p className="font-semibold mb-1">{t('form.payment.period_title')}</p>
                                    <p>{describePaymentPeriod(periodPreview, language === 'sv' ? 'sv' : 'en')}</p>
                                </div>
                            )}
                            <p className="text-xs text-muted-foreground">
                                {manualUntil ? t('form.payment.valid_manual') : t('form.payment.valid_auto')}
                            </p>
                        </div>

                        {/* Reference */}
                        <div className="space-y-1.5">
                            <label className="text-sm font-semibold">{t('form.payment.ref')}</label>
                            <input
                                className="input-premium"
                                value={formData.betalnings_referens}
                                onChange={(e) => setFormData(prev => ({ ...prev, betalnings_referens: e.target.value }))}
                                placeholder={t('form.payment.ref_placeholder')}
                            />
                        </div>

                        {/* Email receipt section */}
                        <div className="rounded-[10px] border border-border p-4 space-y-3" style={{ background: '#F7F3EC' }}>
                            <button
                                type="button"
                                disabled={!receiptDetails}
                                onClick={() => setShowReceipt(true)}
                                className="w-full rounded-[10px] text-sm font-semibold border border-border bg-white flex items-center justify-center gap-2 disabled:opacity-50"
                                style={{ minHeight: 44 }}
                            >
                                <FileText size={15} style={{ color: '#C9A84C' }} />
                                {t('form.payment.view_receipt')}
                            </button>
                            <label className="flex items-center gap-2.5 cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={sendReceipt}
                                    onChange={(e) => setSendReceipt(e.target.checked)}
                                    className="w-4 h-4 rounded accent-current"
                                    style={{ accentColor: '#C9A84C' }}
                                />
                                <span className="text-sm font-semibold flex items-center gap-1.5">
                                    <Mail size={14} style={{ color: '#C9A84C' }} />
                                    {t('form.payment.send_receipt')}
                                </span>
                            </label>
                            {sendReceipt && (
                                <div className="space-y-1.5">
                                    <label className="text-xs font-semibold text-muted-foreground">
                                        {t('form.payment.receipt_email')}
                                    </label>
                                    <input
                                        type="email"
                                        className="input-premium text-sm"
                                        value={receiptEmail}
                                        onChange={(e) => setReceiptEmail(e.target.value)}
                                        placeholder="mottagare@exempel.se"
                                    />
                                </div>
                            )}
                            {receiptStatus === 'sent' && (
                                <div className="flex items-center gap-2 text-sm font-medium" style={{ color: '#2C7A4B' }}>
                                    <CheckCircle2 size={14} />
                                    {t('form.payment.receipt_sent')}
                                </div>
                            )}
                            {receiptStatus === 'error' && (
                                <div className="text-sm text-destructive">{t('form.payment.receipt_error')}</div>
                            )}

                            <label className="flex items-center gap-2.5 cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={sendReceiptSms}
                                    onChange={(e) => setSendReceiptSms(e.target.checked)}
                                    className="w-4 h-4 rounded accent-current"
                                    style={{ accentColor: '#C9A84C' }}
                                />
                                <span className="text-sm font-semibold flex items-center gap-1.5">
                                    <MessageSquare size={14} style={{ color: '#C9A84C' }} />
                                    {t('form.payment.send_receipt_sms')}
                                </span>
                            </label>
                            {sendReceiptSms && (
                                <div className="space-y-1.5">
                                    <label className="text-xs font-semibold text-muted-foreground">
                                        {t('form.payment.receipt_mobile')}
                                    </label>
                                    <input
                                        className="input-premium text-sm"
                                        value={receiptMobile}
                                        onChange={(e) => setReceiptMobile(e.target.value)}
                                        placeholder="07X XXX XX XX"
                                    />
                                    <p className="text-xs text-muted-foreground">{t('form.payment.receipt_sms_hint')}</p>
                                </div>
                            )}
                            {smsStatus === 'sent' && (
                                <div className="flex items-center gap-2 text-sm font-medium" style={{ color: '#2C7A4B' }}>
                                    <CheckCircle2 size={14} />
                                    {t('form.payment.receipt_sms_sent')}
                                </div>
                            )}
                            {smsStatus === 'error' && (
                                <div className="text-sm text-destructive">{smsError || t('form.payment.receipt_error')}</div>
                            )}
                        </div>
                    </div>

                    {/* Footer */}
                    <div className="flex gap-3 p-6 pt-0">
                        <button
                            type="button"
                            onClick={onClose}
                            disabled={loading}
                            className="flex-1 py-2.5 rounded-[10px] text-sm font-semibold border border-border hover:bg-secondary transition-colors"
                        >
                            {t('common.cancel')}
                        </button>
                        <button
                            type="submit"
                            disabled={loading}
                            className="flex-1 py-2.5 rounded-[10px] text-sm font-semibold text-primary-foreground disabled:opacity-60 flex items-center justify-center gap-2"
                            style={{ background: '#1A1A1A' }}
                        >
                            {loading ? (
                                <>
                                    <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24" fill="none">
                                        <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" strokeDasharray="32" strokeLinecap="round" />
                                    </svg>
                                    {t('form.payment.saving')}
                                </>
                            ) : t('form.payment.btn_save')}
                        </button>
                    </div>
                </form>
            </div>
            {showReceipt && receiptDetails && (
                <PaymentReceipt details={receiptDetails} onClose={() => setShowReceipt(false)} />
            )}
        </div>
    )
}
