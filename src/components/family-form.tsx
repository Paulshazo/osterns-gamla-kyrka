"use client"

import { useState, useMemo } from "react"
import { createClient } from "@/utils/supabase/client"
import { X, Plus, Trash2, Loader2 } from "lucide-react"
import { useLanguage } from "@/components/language-provider"
import { logAuditAction } from "@/app/actions/audit"
import { useActiveOrg } from "@/hooks/useActiveOrg"
import { DEFAULT_ADULT_FEE, DEFAULT_CHILD_FEE, monthlyFeeFromPersonnummer, toDateOnly, todayLocal } from "@/lib/payment-period"
import { ageFromPersonnummer, isValidPersonnummer, sanitizePersonnummerInput } from "@/lib/personnummer"

interface FamilyFormProps {
    onClose: () => void
    onSuccess: () => void
    initialData?: any
}

export function FamilyForm({ onClose, onSuccess, initialData }: FamilyFormProps) {
    const supabase = useMemo(() => {
        try { return createClient() } catch { return null }
    }, [])
    const { t, language } = useLanguage()
    const { activeOrgId, canEdit } = useActiveOrg()
    const [loading, setLoading]                 = useState(false)
    const [error, setError]                     = useState<string | null>(null)
    const [validationErrors, setValidationErrors] = useState<string[]>([])
    const [confirmMsg, setConfirmMsg]           = useState<string | null>(null)
    const [pendingSubmit, setPendingSubmit]     = useState(false)

    const [familyData, setFamilyData] = useState({
        id:                   initialData?.id || undefined,
        familje_namn:         initialData?.familje_namn         || "",
        make_namn:            initialData?.make_namn            || "",
        make_personnummer:    initialData?.make_personnummer     || "",
        make_manads_avgift:   initialData?.make_manads_avgift   ?? DEFAULT_ADULT_FEE,
        make_avgift_orsak:    initialData?.make_avgift_orsak    || "",
        hustru_namn:          initialData?.hustru_namn          || "",
        hustru_personnummer:  initialData?.hustru_personnummer  || "",
        hustru_manads_avgift: initialData?.hustru_manads_avgift ?? DEFAULT_ADULT_FEE,
        hustru_avgift_orsak:  initialData?.hustru_avgift_orsak  || "",
        mobil_nummer:         initialData?.mobil_nummer         || "",
        mail:                 initialData?.mail                 || "",
        adress:               initialData?.adress               || "",
        organisationsnummer:  initialData?.organisationsnummer || "",
        ort:                  initialData?.ort                  || "",
        post_kod:             initialData?.post_kod             || "",
        land:                 initialData?.land                 || "Sverige",
        civilstand:           initialData?.civilstand           || "",
        registreringsdatum:   initialData?.registreringsdatum
            || (initialData?.id ? "2026-01-01" : toDateOnly(todayLocal())),
        uttrad_datum:         initialData?.uttrad_datum         || "",
        uttrad_orsak:         initialData?.uttrad_orsak         || "",
    })

    const [children, setChildren] = useState<any[]>(
        (initialData?.children || []).map((c: any, i: number) => ({
            ...c,
            _key: c.id || `child-${i}`,
            avgift_befriad: Number(c.manads_avgift) === 0 && !!(c.namn || c.personnummer),
        }))
    )
    const [makeExempt, setMakeExempt] = useState(
        Number(initialData?.make_manads_avgift) === 0 && !!(initialData?.make_namn || initialData?.make_personnummer)
    )
    const [hustruExempt, setHustruExempt] = useState(
        Number(initialData?.hustru_manads_avgift) === 0 && !!(initialData?.hustru_namn || initialData?.hustru_personnummer)
    )

    const set = (k: string, v: any) => setFamilyData(prev => ({ ...prev, [k]: v }))

    const feeFromPn = (pn: string, exempt: boolean, fallback: number) => {
        if (exempt) return 0
        return monthlyFeeFromPersonnummer(pn) ?? fallback
    }

    const setAdultPersonnummer = (who: 'make' | 'hustru', raw: string) => {
        const pn = sanitizePersonnummerInput(raw)
        if (who === 'make') {
            setFamilyData(prev => ({
                ...prev,
                make_personnummer: pn,
                // Keep manual fee when a reason is set; otherwise auto 100/200 from personnummer.
                make_manads_avgift: prev.make_avgift_orsak?.trim()
                    ? prev.make_manads_avgift
                    : feeFromPn(pn, makeExempt, prev.make_manads_avgift),
            }))
            return
        }
        setFamilyData(prev => ({
            ...prev,
            hustru_personnummer: pn,
            hustru_manads_avgift: prev.hustru_avgift_orsak?.trim()
                ? prev.hustru_manads_avgift
                : feeFromPn(pn, hustruExempt, prev.hustru_manads_avgift),
        }))
    }

    const toggleAdultExempt = (who: 'make' | 'hustru', exempt: boolean) => {
        if (who === 'make') {
            setMakeExempt(exempt)
            setFamilyData(prev => ({
                ...prev,
                make_manads_avgift: feeFromPn(prev.make_personnummer, exempt, DEFAULT_ADULT_FEE),
            }))
            return
        }
        setHustruExempt(exempt)
        setFamilyData(prev => ({
            ...prev,
            hustru_manads_avgift: feeFromPn(prev.hustru_personnummer, exempt, DEFAULT_ADULT_FEE),
        }))
    }

    const addChild = () => {
        if (children.length >= 6) return
        setChildren(prev => [...prev, {
            _key: `child-${Date.now()}`,
            ordning: prev.length + 1,
            namn: "",
            personnummer: "",
            manads_avgift: DEFAULT_CHILD_FEE,
            avgift_befriad: false,
        }])
    }

    const removeChild = (key: string) => {
        setChildren(prev => prev.filter(c => c._key !== key).map((c, i) => ({ ...c, ordning: i + 1 })))
    }

    const updateChild = (key: string, field: string, value: any) => {
        setChildren(prev => prev.map(c => c._key === key ? { ...c, [field]: value } : c))
    }

    const setChildPersonnummer = (key: string, raw: string) => {
        const pn = sanitizePersonnummerInput(raw)
        setChildren(prev => prev.map(c => {
            if (c._key !== key) return c
            const age = ageFromPersonnummer(pn)
            const adult = age !== null && age >= 18
            const under18 = age !== null && age < 18
            const exempt = adult && c.avgift_befriad
            const keepManual = !!(c.avgift_orsak && String(c.avgift_orsak).trim())
            return {
                ...c,
                personnummer: pn,
                avgift_befriad: under18 ? false : c.avgift_befriad,
                manads_avgift: keepManual || age === null
                    ? (c.avgift_befriad ? 0 : c.manads_avgift)
                    : feeFromPn(pn, exempt, adult ? DEFAULT_ADULT_FEE : DEFAULT_CHILD_FEE),
            }
        }))
    }

    const toggleChildExempt = (key: string, exempt: boolean) => {
        setChildren(prev => prev.map(c => {
            if (c._key !== key) return c
            return {
                ...c,
                avgift_befriad: exempt,
                manads_avgift: feeFromPn(c.personnummer, exempt, DEFAULT_ADULT_FEE),
            }
        }))
    }

    const doSave = async () => {
        if (!supabase) return
        if (!canEdit('register')) {
            setError(language === 'sv' ? 'Du har inte behörighet att redigera registret.' : 'You are not allowed to edit the register.')
            return
        }
        setLoading(true)
        setPendingSubmit(false)
        setConfirmMsg(null)
        try {
            const childrenPayload = children.map(({ _key, avgift_befriad, ...c }) => c)
            const familyPayload = { ...familyData, organisation_id: activeOrgId }
            if (familyData.id) {
                const { error: rpcError } = await supabase.rpc('update_family_with_children', {
                    p_family_id:   familyData.id,
                    family_data:   familyPayload,
                    children_data: childrenPayload,
                })
                if (rpcError) throw rpcError
                logAuditAction('update', 'family', String(familyData.id), { familje_namn: familyData.familje_namn })
            } else {
                const { data: newId, error: rpcError } = await supabase.rpc('add_family_with_children', {
                    family_data:   familyPayload,
                    children_data: childrenPayload,
                })
                if (rpcError) throw rpcError
                logAuditAction('create', 'family', String(newId ?? ''), { familje_namn: familyData.familje_namn })
            }
            onSuccess()
        } catch (err: any) {
            setError(err.message || t('form.family.error_save'))
        } finally {
            setLoading(false)
        }
    }

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        setError(null)
        setValidationErrors([])
        setConfirmMsg(null)

        const errors: string[] = []
        if (!familyData.familje_namn?.trim()) errors.push('familje_namn')
        if (!familyData.mobil_nummer?.trim())  errors.push('mobil_nummer')
        if (!familyData.mail?.trim())           errors.push('mail')
        if (!familyData.adress?.trim())         errors.push('adress')
        if (!familyData.ort?.trim())            errors.push('ort')
        if (!familyData.post_kod?.trim())       errors.push('post_kod')

        const hasMake   = !!familyData.make_namn?.trim()
        const hasHustru = !!familyData.hustru_namn?.trim()
        const namedChildren = children.filter(c => c.namn?.trim())

        if (!hasMake && !hasHustru && namedChildren.length === 0) {
            errors.push('make_namn', 'hustru_namn', 'children')
        }
        if (hasMake && familyData.make_personnummer && !isValidPersonnummer(familyData.make_personnummer)) {
            errors.push('make_personnummer')
        }
        if (hasHustru && familyData.hustru_personnummer && !isValidPersonnummer(familyData.hustru_personnummer)) {
            errors.push('hustru_personnummer')
        }
        if (children.some(c => c.personnummer && !isValidPersonnummer(c.personnummer))) {
            errors.push('child_personnummer')
        }
        if (!familyData.registreringsdatum) {
            errors.push('registreringsdatum')
        }

        if (errors.length > 0) {
            setValidationErrors(errors)
            setError(t('form.family.error_mandatory'))
            return
        }

        if (!hasMake && !hasHustru && namedChildren.length > 0) {
            setConfirmMsg(t('form.family.confirm_siblings_only'))
            setPendingSubmit(true)
        } else if (!hasMake && hasHustru) {
            setConfirmMsg(t('form.family.confirm_no_husband'))
            setPendingSubmit(true)
        } else if (hasMake && !hasHustru) {
            setConfirmMsg(t('form.family.confirm_no_wife'))
            setPendingSubmit(true)
        } else {
            await doSave()
        }
    }

    const isErr = (field: string) => validationErrors.includes(field)
    const inputCls = (field: string) =>
        `input-premium ${isErr(field) ? 'border-red-400 focus:border-red-400' : ''}`

    return (
        <div className="modal-overlay" style={{ alignItems: 'flex-start', paddingTop: '2rem', paddingBottom: '2rem', overflowY: 'auto' }}>
            <div className="modal-content w-full max-w-4xl">
                <div className="flex items-center justify-between p-6 border-b border-border">
                    <h2 className="text-lg font-bold">{initialData ? t('form.family.edit_title') : t('form.family.add_title')}</h2>
                    <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-secondary transition-colors">
                        <X size={16} />
                    </button>
                </div>

                <form onSubmit={handleSubmit}>
                    <div className="p-6 space-y-6">
                        {error && (
                            <div className="p-3 bg-red-50 text-red-700 border border-red-200 rounded-[10px] text-sm">{error}</div>
                        )}

                        {/* Inline confirmation */}
                        {confirmMsg && (
                            <div className="p-4 bg-amber-50 border border-amber-200 rounded-[10px] text-sm">
                                <p className="font-medium text-amber-800 mb-3">{confirmMsg}</p>
                                <div className="flex gap-3">
                                    <button type="button" onClick={() => { setConfirmMsg(null); setPendingSubmit(false) }}
                                        className="px-4 py-2 rounded-[10px] text-sm font-semibold border border-border hover:bg-secondary transition-colors">
                                        {t('common.cancel')}
                                    </button>
                                    <button type="button" onClick={doSave}
                                        className="px-4 py-2 rounded-[10px] text-sm font-semibold text-primary-foreground"
                                        style={{ background: '#1A1A1A' }}>
                                        {language === 'sv' ? 'Ja, fortsätt' : 'Yes, continue'}
                                    </button>
                                </div>
                            </div>
                        )}

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                            {/* Contact info */}
                            <div className="space-y-4">
                                <h3 className="font-semibold text-sm border-b border-border pb-2 uppercase tracking-wider text-muted-foreground">
                                    {t('form.family.main_info')}
                                </h3>
                                <div className="space-y-1.5">
                                    <label className="text-sm font-semibold">{t('form.family.family_name')}</label>
                                    <input className={inputCls('familje_namn')} value={familyData.familje_namn}
                                        onChange={e => set('familje_namn', e.target.value)} required />
                                </div>
                                <div className="space-y-1.5">
                                    <label className="text-sm font-semibold" htmlFor="organisationsnummer">{t('form.family.org_number')}</label>
                                    <input
                                        id="organisationsnummer"
                                        className="input-premium"
                                        value={familyData.organisationsnummer}
                                        onChange={e => set('organisationsnummer', e.target.value)}
                                        maxLength={20}
                                        autoComplete="off"
                                        spellCheck={false}
                                        placeholder="xxxxxx-xxxx"
                                    />
                                    <p className="text-xs text-muted-foreground">{t('form.family.org_number_hint')}</p>
                                </div>
                                <div className="grid grid-cols-2 gap-3">
                                    <div className="space-y-1.5">
                                        <label className="text-sm font-semibold">{t('form.family.mobile')}</label>
                                        <input className={inputCls('mobil_nummer')} value={familyData.mobil_nummer}
                                            onChange={e => set('mobil_nummer', e.target.value)} />
                                    </div>
                                    <div className="space-y-1.5">
                                        <label className="text-sm font-semibold">{t('form.family.email')}</label>
                                        <input type="email" className={inputCls('mail')} value={familyData.mail}
                                            onChange={e => set('mail', e.target.value)} />
                                    </div>
                                </div>
                                <div className="space-y-1.5">
                                    <label className="text-sm font-semibold">{t('form.family.address')}</label>
                                    <input className={inputCls('adress')} value={familyData.adress}
                                        onChange={e => set('adress', e.target.value)} />
                                </div>
                                <div className="grid grid-cols-2 gap-3">
                                    <div className="space-y-1.5">
                                        <label className="text-sm font-semibold">{t('form.family.city')}</label>
                                        <input className={inputCls('ort')} value={familyData.ort}
                                            onChange={e => set('ort', e.target.value)} />
                                    </div>
                                    <div className="space-y-1.5">
                                        <label className="text-sm font-semibold">{t('form.family.zip')}</label>
                                        <input className={inputCls('post_kod')} value={familyData.post_kod}
                                            onChange={e => set('post_kod', e.target.value)} />
                                    </div>
                                </div>
                                <div className="space-y-1.5">
                                    <label className="text-sm font-semibold">{t('form.family.country')}</label>
                                    <select className="input-premium" value={familyData.land} onChange={e => set('land', e.target.value)}>
                                        <option value="Sverige">{t('form.family.country_sweden')}</option>
                                        <option value="Danmark">{t('form.family.country_denmark')}</option>
                                        <option value="Norge">{t('form.family.country_norway')}</option>
                                        <option value="Finland">{t('form.family.country_finland')}</option>
                                        <option value="Tyskland">{t('form.family.country_germany')}</option>
                                        <option value="USA">{t('form.family.country_usa')}</option>
                                        <option value="Storbritannien">{t('form.family.country_uk')}</option>
                                        <option value="Annat">{t('form.family.country_other')}</option>
                                    </select>
                                </div>
                                <div className="space-y-1.5">
                                    <label className="text-sm font-semibold">{t('form.family.marital_status')}</label>
                                    <select className="input-premium" value={familyData.civilstand} onChange={e => set('civilstand', e.target.value)}>
                                        <option value="">{t('form.family.marital_unset')}</option>
                                        <option value="gift">{t('form.family.marital_married')}</option>
                                        <option value="ogift">{t('form.family.marital_unmarried')}</option>
                                        <option value="anka">{t('form.family.marital_widow')}</option>
                                    </select>
                                </div>
                                <div className="space-y-1.5">
                                    <label className="text-sm font-semibold">{t('form.family.registered_at')}</label>
                                    <input
                                        type="date"
                                        className={inputCls('registreringsdatum')}
                                        value={familyData.registreringsdatum}
                                        onChange={e => set('registreringsdatum', e.target.value)}
                                        required
                                    />
                                    <p className="text-xs text-muted-foreground">{t('form.family.registered_at_hint')}</p>
                                </div>
                            </div>

                            {/* Parents */}
                            <div className="space-y-4">
                                <h3 className="font-semibold text-sm border-b border-border pb-2 uppercase tracking-wider text-muted-foreground">
                                    {t('form.family.adults')}
                                </h3>
                                <p className="text-xs text-muted-foreground -mt-2">{t('form.family.adults_optional')}</p>
                                <p className="text-xs text-muted-foreground -mt-2">{t('form.family.fee_auto_hint')}</p>
                                <p className="text-xs text-muted-foreground -mt-2">{t('form.family.ssn_hint')}</p>
                                {/* Husband */}
                                <div className="p-4 rounded-[10px] border border-border bg-secondary/30 space-y-3">
                                    <div className="space-y-1.5">
                                        <label className="text-sm font-semibold" style={{ color: '#2C7A4B' }}>{t('form.family.husband_name')}</label>
                                        <input className={inputCls('make_namn')} value={familyData.make_namn}
                                            onChange={e => set('make_namn', e.target.value)} />
                                    </div>
                                    <div className="grid grid-cols-2 gap-3">
                                        <div className="space-y-1.5">
                                            <label className="text-xs font-semibold text-muted-foreground uppercase">{t('form.family.ssn')}</label>
                                            <input className={inputCls('make_personnummer')} maxLength={12} placeholder="19800101xxxx"
                                                value={familyData.make_personnummer}
                                                onChange={e => setAdultPersonnummer('make', e.target.value)} />
                                        </div>
                                        <div className="space-y-1.5">
                                            <label className="text-xs font-semibold text-muted-foreground uppercase">{t('form.family.fee')} (kr)</label>
                                            <input
                                                type="text"
                                                inputMode="numeric"
                                                className="input-premium"
                                                disabled={makeExempt}
                                                value={makeExempt ? '0' : String(familyData.make_manads_avgift ?? '')}
                                                onChange={e => {
                                                    setMakeExempt(false)
                                                    set('make_manads_avgift', Number(e.target.value.replace(/[^\d]/g, '')) || 0)
                                                }}
                                            />
                                        </div>
                                    </div>
                                    <div className="space-y-1.5">
                                        <label className="text-xs font-semibold text-muted-foreground uppercase">
                                            {language === 'sv' ? 'Orsak till annan avgift' : 'Reason for adjusted fee'}
                                        </label>
                                        <input
                                            className="input-premium"
                                            value={familyData.make_avgift_orsak}
                                            placeholder={language === 'sv' ? 'T.ex. nedsatt avgift' : 'E.g. reduced fee'}
                                            onChange={e => set('make_avgift_orsak', e.target.value)}
                                        />
                                    </div>
                                    <label className="flex items-start gap-2 text-sm cursor-pointer">
                                        <input type="checkbox" className="mt-1 rounded"
                                            checked={makeExempt}
                                            onChange={e => toggleAdultExempt('make', e.target.checked)} />
                                        <span>
                                            <span className="font-medium">{t('form.family.fee_exempt')}</span>
                                            <span className="block text-xs text-muted-foreground">{t('form.family.fee_exempt_hint')}</span>
                                        </span>
                                    </label>
                                </div>
                                {/* Wife */}
                                <div className="p-4 rounded-[10px] border border-border bg-secondary/30 space-y-3">
                                    <div className="space-y-1.5">
                                        <label className="text-sm font-semibold" style={{ color: '#C9A84C' }}>{t('form.family.wife_name')}</label>
                                        <input className={inputCls('hustru_namn')} value={familyData.hustru_namn}
                                            onChange={e => set('hustru_namn', e.target.value)} />
                                    </div>
                                    <div className="grid grid-cols-2 gap-3">
                                        <div className="space-y-1.5">
                                            <label className="text-xs font-semibold text-muted-foreground uppercase">{t('form.family.ssn')}</label>
                                            <input className={inputCls('hustru_personnummer')} maxLength={12} placeholder="19800101xxxx"
                                                value={familyData.hustru_personnummer}
                                                onChange={e => setAdultPersonnummer('hustru', e.target.value)} />
                                        </div>
                                        <div className="space-y-1.5">
                                            <label className="text-xs font-semibold text-muted-foreground uppercase">{t('form.family.fee')} (kr)</label>
                                            <input
                                                type="text"
                                                inputMode="numeric"
                                                className="input-premium"
                                                disabled={hustruExempt}
                                                value={hustruExempt ? '0' : String(familyData.hustru_manads_avgift ?? '')}
                                                onChange={e => {
                                                    setHustruExempt(false)
                                                    set('hustru_manads_avgift', Number(e.target.value.replace(/[^\d]/g, '')) || 0)
                                                }}
                                            />
                                        </div>
                                    </div>
                                    <div className="space-y-1.5">
                                        <label className="text-xs font-semibold text-muted-foreground uppercase">
                                            {language === 'sv' ? 'Orsak till annan avgift' : 'Reason for adjusted fee'}
                                        </label>
                                        <input
                                            className="input-premium"
                                            value={familyData.hustru_avgift_orsak}
                                            placeholder={language === 'sv' ? 'T.ex. nedsatt avgift' : 'E.g. reduced fee'}
                                            onChange={e => set('hustru_avgift_orsak', e.target.value)}
                                        />
                                    </div>
                                    <label className="flex items-start gap-2 text-sm cursor-pointer">
                                        <input type="checkbox" className="mt-1 rounded"
                                            checked={hustruExempt}
                                            onChange={e => toggleAdultExempt('hustru', e.target.checked)} />
                                        <span>
                                            <span className="font-medium">{t('form.family.fee_exempt')}</span>
                                            <span className="block text-xs text-muted-foreground">{t('form.family.fee_exempt_hint')}</span>
                                        </span>
                                    </label>
                                </div>
                            </div>

                            <div className="space-y-3 p-4 rounded-[10px] border border-border" style={{ background: '#FFF8EE' }}>
                                <h3 className="font-semibold text-sm uppercase tracking-wider text-muted-foreground">
                                    {language === 'sv' ? 'Utträde' : 'Exit'}
                                </h3>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    <div className="space-y-1.5">
                                        <label className="text-xs font-semibold text-muted-foreground uppercase">
                                            {language === 'sv' ? 'Datum för utträde' : 'Exit date'}
                                        </label>
                                        <input
                                            type="date"
                                            className="input-premium"
                                            value={familyData.uttrad_datum}
                                            onChange={e => set('uttrad_datum', e.target.value)}
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <label className="text-xs font-semibold text-muted-foreground uppercase">
                                            {language === 'sv' ? 'Orsak' : 'Reason'}
                                        </label>
                                        <input
                                            className="input-premium"
                                            value={familyData.uttrad_orsak}
                                            placeholder={language === 'sv' ? 'Valfritt' : 'Optional'}
                                            onChange={e => set('uttrad_orsak', e.target.value)}
                                        />
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* Children */}
                        <div className="space-y-4">
                            <div className="flex items-center justify-between border-b border-border pb-2">
                                <h3 className="font-semibold text-sm uppercase tracking-wider text-muted-foreground">
                                    {t('form.family.children_max')}
                                </h3>
                                <button type="button" onClick={addChild} disabled={children.length >= 6}
                                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] text-xs font-semibold border border-border hover:bg-secondary transition-colors disabled:opacity-40">
                                    <Plus size={12} /> {t('form.family.add_child')}
                                </button>
                            </div>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                {children.map((child, index) => {
                                    const childAge = ageFromPersonnummer(child.personnummer)
                                    const childIsAdult = childAge !== null && childAge >= 18
                                    return (
                                    <div key={child._key} className="p-4 rounded-[10px] border border-border bg-secondary/30 relative">
                                        <button type="button" onClick={() => removeChild(child._key)}
                                            className="absolute top-3 right-3 p-1 rounded hover:bg-red-50 transition-colors"
                                            aria-label={language === 'sv' ? 'Ta bort barn' : 'Remove child'}>
                                            <Trash2 size={12} style={{ color: '#C0392B' }} />
                                        </button>
                                        <div className="space-y-2.5 pr-6">
                                            <div className="space-y-1">
                                                <label className="text-xs font-semibold text-muted-foreground uppercase">
                                                    {t('form.family.child_name')} {index + 1}
                                                </label>
                                                <input className="input-premium" placeholder={t('form.family.child_placeholder')}
                                                    value={child.namn} onChange={e => updateChild(child._key, 'namn', e.target.value)} />
                                            </div>
                                            <div className="grid grid-cols-2 gap-2">
                                                <div className="space-y-1">
                                                    <label className="text-xs font-semibold text-muted-foreground uppercase">{t('form.family.ssn')}</label>
                                                    <input className={`input-premium ${isErr('child_personnummer') && child.personnummer && !isValidPersonnummer(child.personnummer) ? 'border-red-400' : ''}`} maxLength={12} placeholder="19800101xxxx"
                                                        value={child.personnummer}
                                                        onChange={e => setChildPersonnummer(child._key, e.target.value)} />
                                                </div>
                                                <div className="space-y-1">
                                                    <label className="text-xs font-semibold text-muted-foreground uppercase">{t('form.family.fee')}</label>
                                                    <input
                                                        type="text"
                                                        inputMode="numeric"
                                                        className="input-premium"
                                                        disabled={!!child.avgift_befriad}
                                                        value={child.avgift_befriad ? '0' : String(child.manads_avgift ?? '')}
                                                        onChange={e => updateChild(child._key, 'manads_avgift', Number(e.target.value.replace(/[^\d]/g, '')) || 0)}
                                                    />
                                                </div>
                                            </div>
                                            <div className="space-y-1">
                                                <label className="text-xs font-semibold text-muted-foreground uppercase">
                                                    {language === 'sv' ? 'Orsak till annan avgift' : 'Reason for adjusted fee'}
                                                </label>
                                                <input
                                                    className="input-premium"
                                                    value={child.avgift_orsak ?? ''}
                                                    onChange={e => updateChild(child._key, 'avgift_orsak', e.target.value)}
                                                />
                                            </div>
                                            {childIsAdult && (
                                                <label className="flex items-start gap-2 text-sm cursor-pointer">
                                                    <input type="checkbox" className="mt-1 rounded"
                                                        checked={!!child.avgift_befriad}
                                                        onChange={e => toggleChildExempt(child._key, e.target.checked)} />
                                                    <span>
                                                        <span className="font-medium">{t('form.family.fee_exempt')}</span>
                                                        <span className="block text-xs text-muted-foreground">{t('form.family.fee_exempt_hint')}</span>
                                                    </span>
                                                </label>
                                            )}
                                        </div>
                                    </div>
                                    )
                                })}
                                {children.length === 0 && (
                                    <div className={`col-span-full py-8 text-center border-2 border-dashed rounded-[10px] text-muted-foreground text-sm ${isErr('children') ? 'border-red-400' : 'border-border'}`}>
                                        {t('form.family.no_children')}
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>

                    <div className="flex gap-3 p-6 border-t border-border sticky bottom-0 bg-card/90 backdrop-blur-sm">
                        <button type="button" onClick={onClose} disabled={loading}
                            className="flex-1 py-2.5 rounded-[10px] text-sm font-semibold border border-border hover:bg-secondary transition-colors">
                            {t('common.cancel')}
                        </button>
                        <button type="submit" disabled={loading || pendingSubmit}
                            className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-[10px] text-sm font-semibold text-primary-foreground disabled:opacity-60"
                            style={{ background: '#1A1A1A' }}>
                            {loading && <Loader2 size={14} className="animate-spin" />}
                            {loading ? t('form.family.saving') : (initialData ? t('form.family.btn_update') : t('form.family.btn_save'))}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    )
}
