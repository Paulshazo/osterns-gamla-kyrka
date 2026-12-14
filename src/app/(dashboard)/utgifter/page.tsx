"use client"

import { useEffect, useState, useMemo } from "react"
import { createClient } from "@/utils/supabase/client"
import {
    TrendingDown, Plus, RefreshCcw, FileSpreadsheet, FileText, X, Edit2, Trash2,
    Home, Coffee, Receipt, CircleDollarSign,
} from "lucide-react"
import { getISOWeek } from "date-fns"
import { useLanguage } from "@/components/language-provider"
import { exportToExcel, exportToPDF } from "@/lib/export"
import { useActiveOrg } from "@/hooks/useActiveOrg"
import { ReadOnlyBanner } from "@/components/read-only-banner"
import { logAuditAction } from "@/app/actions/audit"
import { currentFinanceYear, financeYearOptions, yearDateBounds, type YearFilter } from "@/lib/finance-year"

const months = ["Januari","Februari","Mars","April","Maj","Juni","Juli","Augusti","September","Oktober","November","December"]
const yearOptions = financeYearOptions()

function amountOrEmpty(n: number | null | undefined) {
    return n ? String(n) : ""
}

function toAmount(value: string) {
    const n = Number(value)
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0
}

function expenseCategories(item: any, t: (key: string) => string) {
    const parts: { label: string; amount: number }[] = []
    const add = (key: string, value: unknown) => {
        const amount = Number(value) || 0
        if (amount > 0) parts.push({ label: t(key), amount })
    }
    add('page.expenses.rent', item.hyra)
    add('page.expenses.breakfast', item.frukost)
    add('page.expenses.bills', item.rakning)
    add('page.expenses.other', item.annat)
    return parts
}

export default function UtgifterPage() {
    const supabase = useMemo(() => {
        try { return createClient() } catch { return null }
    }, [])
    const { t, language } = useLanguage()
    const { activeOrgId, canEdit, canExport } = useActiveOrg()
    const canEditExpenses = canEdit('expenses')
    const [items, setItems] = useState<any[]>([])
    const [loading, setLoading] = useState(true)
    const [selectedYear, setSelectedYear] = useState<YearFilter>(currentFinanceYear())
    const [selectedMonth, setSelectedMonth] = useState("Alla")
    const [categoryFilter, setCategoryFilter] = useState<"all" | "hyra" | "frukost" | "rakning" | "annat">("all")
    const [showForm, setShowForm] = useState(false)
    const [editing, setEditing] = useState<any | null>(null)
    const [deleting, setDeleting] = useState<any | null>(null)
    const [deleteLoading, setDeleteLoading] = useState(false)
    const [exporting, setExporting] = useState(false)

    const fetchItems = async () => {
        if (!supabase || !activeOrgId) return
        setLoading(true)
        let query = supabase.from('utgifter').select('*').eq('organisation_id', activeOrgId).order('datum', { ascending: false })
        if (selectedYear !== "all") {
            const { from, to } = yearDateBounds(selectedYear)
            query = query.gte('datum', from).lte('datum', to)
        }
        if (selectedMonth !== "Alla") query = query.eq('manad', selectedMonth)
        const { data } = await query
        setItems(data ?? [])
        setLoading(false)
    }

    useEffect(() => { fetchItems() }, [selectedYear, selectedMonth, supabase, activeOrgId])

    const monthlySummary = items.reduce((acc: any, item: any) => {
        const m = item.manad
        if (!acc[m]) acc[m] = { hyra: 0, frukost: 0, rakning: 0, annat: 0, total: 0 }
        acc[m].hyra    += item.hyra    ?? 0
        acc[m].frukost += item.frukost ?? 0
        acc[m].rakning += item.rakning ?? 0
        acc[m].annat   += item.annat   ?? 0
        acc[m].total   += item.total   ?? 0
        return acc
    }, {})

    const categoryTotals = useMemo(() => {
        return items.reduce(
            (acc, item) => ({
                hyra: acc.hyra + (Number(item.hyra) || 0),
                frukost: acc.frukost + (Number(item.frukost) || 0),
                rakning: acc.rakning + (Number(item.rakning) || 0),
                annat: acc.annat + (Number(item.annat) || 0),
                total: acc.total + (Number(item.total) || 0),
            }),
            { hyra: 0, frukost: 0, rakning: 0, annat: 0, total: 0 },
        )
    }, [items])

    const filteredItems = items.filter(item => {
        if (categoryFilter === 'all') return true
        return Number(item[categoryFilter]) > 0
    })

    const grandTotal = filteredItems.reduce((s, i) => {
        if (categoryFilter === 'all') return s + (i.total ?? 0)
        return s + (Number(i[categoryFilter]) || 0)
    }, 0)

    const handleExcelExport = async () => {
        if (!canExport) return
        setExporting(true)
        try {
            const headers = [
                language === 'sv' ? 'Datum' : 'Date',
                language === 'sv' ? 'Månad' : 'Month',
                'Vecka',
                language === 'sv' ? 'Vad som betalats' : 'Paid for',
                language === 'sv' ? 'Hyra' : 'Rent',
                language === 'sv' ? 'Frukost' : 'Breakfast',
                language === 'sv' ? 'Räkningar' : 'Bills',
                language === 'sv' ? 'Annat' : 'Other',
                'Total kr',
            ]
            const rows = filteredItems.map(i => [
                i.datum,
                i.manad,
                i.vecka,
                expenseCategories(i, t).map(p => `${p.label} ${p.amount} kr`).join(', ') || '—',
                i.hyra ?? 0,
                i.frukost ?? 0,
                i.rakning ?? 0,
                i.annat ?? 0,
                i.total ?? 0,
            ])
            await exportToExcel('Utgifter', language === 'sv' ? 'Utgifter' : 'Expenses', headers, rows)
        } finally { setExporting(false) }
    }

    const handlePDFExport = async () => {
        if (!canExport) return
        setExporting(true)
        try {
            const headers = [
                language === 'sv' ? 'Datum' : 'Date',
                language === 'sv' ? 'Månad' : 'Month',
                'Vecka',
                language === 'sv' ? 'Vad som betalats' : 'Paid for',
                'Total kr',
            ]
            const rows = filteredItems.map(i => [
                i.datum,
                i.manad,
                `V.${i.vecka}`,
                expenseCategories(i, t).map(p => `${p.label} ${p.amount} kr`).join(', ') || '—',
                `${i.total ?? 0} kr`,
            ])
            await exportToPDF('Utgifter', language === 'sv' ? 'Utgifter' : 'Expenses', headers, rows)
        } finally { setExporting(false) }
    }

    const confirmDelete = async () => {
        if (!supabase || !deleting?.id) return
        setDeleteLoading(true)
        const { error } = await supabase.from('utgifter').delete().eq('id', deleting.id)
        setDeleteLoading(false)
        if (error) {
            alert(error.message)
            return
        }
        logAuditAction('delete', 'expense', String(deleting.id), {
            total: deleting.total,
            manad: deleting.manad,
            hyra: deleting.hyra,
            frukost: deleting.frukost,
            rakning: deleting.rakning,
            annat: deleting.annat,
            kommentar: deleting.kommentar,
        })
        setDeleting(null)
        fetchItems()
    }

    const closeForm = () => {
        setShowForm(false)
        setEditing(null)
    }

    return (
        <div>
            <div className="page-header flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                <div>
                    <h1 className="text-2xl font-bold tracking-tight">{t('page.expenses.title')}</h1>
                    <p className="text-muted-foreground text-sm mt-1">{t('page.expenses.desc')}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                    {canExport && (
                        <>
                            <button onClick={handleExcelExport} disabled={exporting || loading} className="flex items-center gap-2 px-3 py-2 rounded-[10px] text-sm font-semibold border border-border hover:bg-secondary transition-colors disabled:opacity-50">
                                <FileSpreadsheet size={15} style={{ color: '#2C7A4B' }} /> Excel
                            </button>
                            <button onClick={handlePDFExport} disabled={exporting || loading} className="flex items-center gap-2 px-3 py-2 rounded-[10px] text-sm font-semibold border border-border hover:bg-secondary transition-colors disabled:opacity-50">
                                <FileText size={15} style={{ color: '#C0392B' }} /> PDF
                            </button>
                        </>
                    )}
                    <button onClick={fetchItems} disabled={loading} className="flex items-center gap-2 px-3 py-2 rounded-[10px] text-sm font-semibold border border-border hover:bg-secondary transition-colors">
                        <RefreshCcw size={14} className={loading ? 'animate-spin' : ''} />
                    </button>
                    {canEditExpenses && (
                        <button onClick={() => { setEditing(null); setShowForm(true) }} className="flex items-center gap-2 px-4 py-2 rounded-[10px] text-sm font-semibold text-primary-foreground" style={{ background: '#1A1A1A' }}>
                            <Plus size={15} /> {t('page.expenses.new')}
                        </button>
                    )}
                </div>
            </div>

            {!canEditExpenses && <ReadOnlyBanner />}

            <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground mb-3">
                {t('page.expenses.dashboard')}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4 mb-8">
                {[
                    {
                        label: t('page.expenses.total'),
                        value: categoryTotals.total,
                        icon: TrendingDown,
                        color: '#C0392B',
                        bg: '#F8D7DA',
                    },
                    {
                        label: t('page.expenses.rent'),
                        value: categoryTotals.hyra,
                        icon: Home,
                        color: '#B45309',
                        bg: '#FEF3C7',
                    },
                    {
                        label: t('page.expenses.breakfast'),
                        value: categoryTotals.frukost,
                        icon: Coffee,
                        color: '#2980B9',
                        bg: '#DBEAFE',
                    },
                    {
                        label: t('page.expenses.bills'),
                        value: categoryTotals.rakning,
                        icon: Receipt,
                        color: '#6D28D9',
                        bg: '#EDE9FE',
                    },
                    {
                        label: t('page.expenses.other'),
                        value: categoryTotals.annat,
                        icon: CircleDollarSign,
                        color: '#1A1A1A',
                        bg: '#EDE8DF',
                    },
                ].map(card => {
                    const Icon = card.icon
                    return (
                        <div key={card.label} className="stat-card card-lift">
                            <div className="flex items-start justify-between">
                                <div className="stat-label">{card.label}</div>
                                <div className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: card.bg }}>
                                    <Icon size={18} style={{ color: card.color }} />
                                </div>
                            </div>
                            <div className="stat-value" style={{ color: card.color }}>
                                {loading ? <div className="h-8 w-28 bg-secondary rounded animate-pulse mt-2" /> : `${card.value.toLocaleString('sv-SE')} kr`}
                            </div>
                        </div>
                    )
                })}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2">
                    <div className="bg-card border border-border rounded-[14px] overflow-hidden shadow-sm">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4 border-b border-border">
                            <div className="flex items-center gap-2 font-semibold text-sm">
                                <TrendingDown size={16} style={{ color: '#C0392B' }} />
                                {t('page.expenses.summary')}
                            </div>
                            <div className="flex flex-wrap gap-2">
                                <select className="input-premium w-auto text-sm py-1.5" value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value as typeof categoryFilter)}>
                                    <option value="all">{language === 'sv' ? 'Alla kategorier' : 'All categories'}</option>
                                    <option value="hyra">{t('page.expenses.rent')}</option>
                                    <option value="frukost">{t('page.expenses.breakfast')}</option>
                                    <option value="rakning">{t('page.expenses.bills')}</option>
                                    <option value="annat">{t('page.expenses.other')}</option>
                                </select>
                                <select
                                    className="input-premium w-auto text-sm py-1.5"
                                    value={selectedYear === "all" ? "all" : String(selectedYear)}
                                    onChange={(e) => setSelectedYear(e.target.value === "all" ? "all" : Number(e.target.value))}
                                >
                                    <option value="all">{language === 'sv' ? 'Alla år' : 'All years'}</option>
                                    {yearOptions.map(y => <option key={y} value={y}>{y}</option>)}
                                </select>
                                <select className="input-premium w-auto text-sm py-1.5" value={selectedMonth} onChange={(e) => setSelectedMonth(e.target.value)}>
                                    <option value="Alla">{t('page.expenses.all_months')}</option>
                                    {months.map(m => <option key={m} value={m}>{m}</option>)}
                                </select>
                            </div>
                        </div>
                        <div className="overflow-x-auto table-scroll-wrapper">
                            <table className="premium-table">
                                <thead>
                                    <tr>
                                        <th>{t('page.expenses.date_month')}</th>
                                        <th>V.</th>
                                        <th>{t('table.total')}</th>
                                        <th>{t('page.expenses.paid_for')}</th>
                                        {canEditExpenses && <th className="text-right">{language === 'sv' ? 'Åtgärder' : 'Actions'}</th>}
                                    </tr>
                                </thead>
                                <tbody>
                                    {loading ? (
                                        Array.from({ length: 3 }).map((_, i) => (
                                            <tr key={i}><td colSpan={canEditExpenses ? 5 : 4}><div className="h-4 bg-secondary rounded animate-pulse" /></td></tr>
                                        ))
                                    ) : filteredItems.length > 0 ? (
                                        filteredItems.map(item => {
                                            const parts = expenseCategories(item, t)
                                            return (
                                            <tr key={item.id}>
                                                <td>
                                                    <span className="font-medium">{item.datum}</span>
                                                    <span className="text-xs text-muted-foreground ml-2">{item.manad}</span>
                                                </td>
                                                <td className="text-muted-foreground">V.{item.vecka}</td>
                                                <td><span className="font-bold" style={{ color: '#C0392B' }}>-{(categoryFilter === 'all' ? (item.total ?? 0) : (Number(item[categoryFilter]) || 0)).toLocaleString('sv-SE')} kr</span></td>
                                                <td>
                                                    {parts.length === 0 ? (
                                                        <span className="text-xs text-muted-foreground">—</span>
                                                    ) : (
                                                        <div className="flex flex-col gap-0.5">
                                                            {parts.map(part => (
                                                                <div key={part.label} className="text-sm">
                                                                    <span className="font-medium">{part.label}</span>
                                                                    <span className="text-muted-foreground">
                                                                        {' '}{part.amount.toLocaleString('sv-SE')} kr
                                                                    </span>
                                                                </div>
                                                            ))}
                                                            {item.kommentar && (
                                                                <div className="text-xs text-muted-foreground">{item.kommentar}</div>
                                                            )}
                                                        </div>
                                                    )}
                                                </td>
                                                {canEditExpenses && (
                                                    <td>
                                                        <div className="flex justify-end gap-1">
                                                            <button
                                                                onClick={() => { setEditing(item); setShowForm(true) }}
                                                                className="p-1.5 rounded-lg hover:bg-secondary transition-colors"
                                                                aria-label={t('common.edit')}
                                                            >
                                                                <Edit2 size={14} style={{ color: '#C9A84C' }} />
                                                            </button>
                                                            <button
                                                                onClick={() => setDeleting(item)}
                                                                className="p-1.5 rounded-lg hover:bg-secondary transition-colors"
                                                                aria-label={t('common.delete')}
                                                            >
                                                                <Trash2 size={14} style={{ color: '#C0392B' }} />
                                                            </button>
                                                        </div>
                                                    </td>
                                                )}
                                            </tr>
                                            )
                                        })
                                    ) : (
                                        <tr><td colSpan={canEditExpenses ? 5 : 4} className="text-center py-12 text-muted-foreground">{t('page.expenses.empty')}</td></tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                        {filteredItems.length > 0 && (
                            <div className="px-5 py-3 border-t border-border bg-secondary/30 flex justify-between items-center">
                                <span className="text-xs text-muted-foreground">{filteredItems.length} {language === 'sv' ? 'poster' : 'entries'}</span>
                                <span className="text-sm font-bold" style={{ color: '#C0392B' }}>
                                    {language === 'sv' ? 'Totalt:' : 'Total:'} {grandTotal.toLocaleString('sv-SE')} kr
                                </span>
                            </div>
                        )}
                    </div>
                </div>

                <div>
                    <div className="bg-card border border-border rounded-[14px] overflow-hidden shadow-sm">
                        <div className="px-5 py-4 border-b border-border font-semibold text-sm flex items-center gap-2">
                            <TrendingDown size={15} style={{ color: '#C0392B' }} />
                            {t('page.expenses.summary')}
                        </div>
                        <div className="divide-y divide-border">
                            {Object.entries(monthlySummary).length > 0 ? (
                                Object.entries(monthlySummary).map(([month, data]: [string, any]) => (
                                    <div key={month} className="p-4 space-y-2">
                                        <div className="font-bold text-sm text-foreground">{month}</div>
                                        {[
                                            [t('page.expenses.rent'), data.hyra],
                                            [t('page.expenses.breakfast'), data.frukost],
                                            [t('page.expenses.bills'), data.rakning],
                                            [t('page.expenses.other'), data.annat],
                                        ].map(([label, val]) => (
                                            <div key={label as string} className="flex justify-between text-sm">
                                                <span className="text-muted-foreground">{label}</span>
                                                <span className="font-medium">{(val as number).toLocaleString('sv-SE')} kr</span>
                                            </div>
                                        ))}
                                        <div className="flex justify-between text-sm font-bold pt-2 border-t border-border" style={{ color: '#C0392B' }}>
                                            <span>{t('table.total')}</span>
                                            <span>{data.total.toLocaleString('sv-SE')} kr</span>
                                        </div>
                                    </div>
                                ))
                            ) : (
                                <div className="p-6 text-center text-muted-foreground text-sm">{t('page.expenses.select_month')}</div>
                            )}
                        </div>
                    </div>
                </div>
            </div>

            {showForm && (
                <ExpenseForm
                    supabase={supabase}
                    t={t}
                    activeOrgId={activeOrgId}
                    initialData={editing}
                    onClose={closeForm}
                    onSuccess={() => { closeForm(); fetchItems() }}
                />
            )}

            {deleting && (
                <div className="modal-overlay">
                    <div className="modal-content max-w-md p-8">
                        <div className="w-12 h-12 rounded-full bg-destructive/10 flex items-center justify-center mx-auto mb-4">
                            <Trash2 size={22} style={{ color: '#C0392B' }} />
                        </div>
                        <h2 className="text-lg font-bold text-center mb-2">
                            {language === 'sv' ? 'Bekräfta radering' : 'Confirm deletion'}
                        </h2>
                        <p className="text-sm text-muted-foreground text-center mb-6">
                            {t('page.expenses.confirm_delete')}
                            {deleting.total != null && (
                                <>
                                    {' '}
                                    <strong>{Number(deleting.total).toLocaleString('sv-SE')} kr</strong>
                                </>
                            )}
                        </p>
                        <div className="flex gap-3">
                            <button type="button" onClick={() => setDeleting(null)} disabled={deleteLoading}
                                className="flex-1 py-2.5 rounded-[10px] text-sm font-semibold border border-border hover:bg-secondary transition-colors">
                                {t('common.cancel')}
                            </button>
                            <button type="button" onClick={confirmDelete} disabled={deleteLoading}
                                className="flex-1 py-2.5 rounded-[10px] text-sm font-semibold text-white disabled:opacity-60"
                                style={{ background: '#C0392B' }}>
                                {deleteLoading ? t('common.loading') : t('common.delete')}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    )
}

function ExpenseForm({ supabase, t, activeOrgId, initialData, onClose, onSuccess }: any) {
    const isEdit = Boolean(initialData?.id)
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [data, setData] = useState({
        manad: initialData?.manad ?? months[new Date().getMonth()],
        vecka: initialData?.vecka ?? getISOWeek(new Date()),
        hyra: amountOrEmpty(initialData?.hyra),
        frukost: amountOrEmpty(initialData?.frukost),
        rakning: amountOrEmpty(initialData?.rakning),
        annat: amountOrEmpty(initialData?.annat),
        kommentar: initialData?.kommentar ?? "",
        rapporterat_av: initialData?.rapporterat_av ?? "",
        datum: initialData?.datum ?? new Date().toISOString().split('T')[0],
    })
    const set = (k: string, v: any) => setData(d => ({ ...d, [k]: v }))

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!supabase) return
        if (!activeOrgId) return
        setError(null)
        const hyra = toAmount(data.hyra)
        const frukost = toAmount(data.frukost)
        const rakning = toAmount(data.rakning)
        const annat = toAmount(data.annat)
        const total = hyra + frukost + rakning + annat
        if (total <= 0) {
            setError(t('page.expenses.error_amount'))
            return
        }
        setLoading(true)
        const payload = {
            manad: data.manad,
            vecka: Number(data.vecka) || 1,
            hyra,
            frukost,
            rakning,
            annat,
            kommentar: data.kommentar.trim() || null,
            total,
            rapporterat_av: data.rapporterat_av,
            datum: data.datum,
            organisation_id: activeOrgId,
        }
        let { error: saveError } = isEdit
            ? await supabase.from('utgifter').update(payload).eq('id', initialData.id)
            : await supabase.from('utgifter').insert([payload])
        if (saveError && /kommentar|schema cache|column/i.test(saveError.message)) {
            const { kommentar: _comment, ...withoutComment } = payload
            const retry = isEdit
                ? await supabase.from('utgifter').update(withoutComment).eq('id', initialData.id)
                : await supabase.from('utgifter').insert([withoutComment])
            saveError = retry.error
        }
        setLoading(false)
        if (saveError) {
            setError(saveError.message)
            return
        }
        logAuditAction(isEdit ? 'update' : 'create', 'expense', String(initialData?.id ?? ''), {
            total,
            manad: data.manad,
            hyra,
            frukost,
            rakning,
            annat,
            kommentar: data.kommentar.trim() || null,
        })
        onSuccess()
    }

    return (
        <div className="modal-overlay">
            <div className="modal-content max-w-lg">
                <div className="flex items-center justify-between p-6 border-b border-border">
                    <h2 className="text-lg font-bold">{isEdit ? t('page.expenses.edit_title') : t('page.expenses.new_title')}</h2>
                    <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-secondary transition-colors"><X size={16} /></button>
                </div>
                <form onSubmit={handleSubmit}>
                    <div className="p-6 grid grid-cols-2 gap-4">
                        {error && (
                            <div className="col-span-2 p-3 bg-red-50 text-red-700 border border-red-200 rounded-[10px] text-sm">{error}</div>
                        )}
                        <div className="space-y-1.5">
                            <label className="text-sm font-semibold">{t('page.expenses.month')}</label>
                            <select className="input-premium" value={data.manad} onChange={(e) => set('manad', e.target.value)}>
                                {months.map(m => <option key={m} value={m}>{m}</option>)}
                            </select>
                        </div>
                        <div className="space-y-1.5">
                            <label className="text-sm font-semibold">{t('page.expenses.week')}</label>
                            <input type="number" min={1} max={53} className="input-premium" value={data.vecka} onChange={(e) => set('vecka', Number(e.target.value) || '')} />
                        </div>
                        {[
                            [t('page.expenses.rent'), 'hyra'],
                            [t('page.expenses.breakfast'), 'frukost'],
                            [t('page.expenses.bills'), 'rakning'],
                            [t('page.expenses.other'), 'annat'],
                        ].map(([label, key]) => (
                            <div key={key} className="space-y-1.5">
                                <label className="text-sm font-semibold">{label} (kr)</label>
                                <input
                                    type="number"
                                    min={0}
                                    className="input-premium"
                                    value={(data as any)[key]}
                                    placeholder=""
                                    onChange={(e) => set(key, e.target.value)}
                                />
                            </div>
                        ))}
                        <div className="space-y-1.5 col-span-2">
                            <label className="text-sm font-semibold">{t('page.expenses.comment')}</label>
                            <input
                                className="input-premium"
                                value={data.kommentar}
                                onChange={(e) => set('kommentar', e.target.value)}
                                placeholder={t('page.expenses.comment_placeholder')}
                            />
                        </div>
                        <div className="space-y-1.5 col-span-2">
                            <label className="text-sm font-semibold">{t('page.expenses.reported_by')}</label>
                            <input className="input-premium" value={data.rapporterat_av} onChange={(e) => set('rapporterat_av', e.target.value)} />
                        </div>
                        <div className="space-y-1.5 col-span-2">
                            <label className="text-sm font-semibold">{t('page.expenses.date')}</label>
                            <input type="date" className="input-premium" value={data.datum} onChange={(e) => set('datum', e.target.value)} />
                        </div>
                    </div>
                    <div className="flex gap-3 p-6 pt-0">
                        <button type="button" onClick={onClose} className="flex-1 py-2.5 rounded-[10px] text-sm font-semibold border border-border hover:bg-secondary transition-colors">{t('common.cancel')}</button>
                        <button type="submit" disabled={loading} className="flex-1 py-2.5 rounded-[10px] text-sm font-semibold text-primary-foreground disabled:opacity-60" style={{ background: '#1A1A1A' }}>
                            {loading ? t('common.loading') : t('common.save')}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    )
}
