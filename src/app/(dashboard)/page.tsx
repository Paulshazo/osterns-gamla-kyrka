"use client"

import { useEffect, useState, useMemo } from "react"
import { createClient } from "@/utils/supabase/client"
import {
    TrendingUp, TrendingDown, Wallet, Users, Users2,
    UserRound, Baby, GraduationCap, CheckCircle2, Clock, AlertCircle, MapPin,
    Cake, Award, MessageSquare, RefreshCcw,
} from "lucide-react"
import { addDays, isBefore, parseISO } from "date-fns"
import { useLanguage } from "@/components/language-provider"
import { useActiveOrg } from "@/hooks/useActiveOrg"
import { ageFromPersonnummer, ageGroupFromAge, sexFromPersonnummer } from "@/lib/personnummer"
import { effectivePaidUntil, latestPayment } from "@/lib/payment-period"
import { upcomingBirthdays, upcomingJubilees, type UpcomingPersonEvent } from "@/lib/member-events"
import { sendCelebrationSmsAction } from "@/app/actions/email"
import { normalizeSwedishMobile } from "@/lib/sms"

type PlaceCount = { name: string; count: number }

/** Group places case-insensitively so "Göteborg" and "göteborg" count as one. */
function placeKey(raw: string) {
    return raw.trim().replace(/\s+/g, " ").toLocaleLowerCase("sv-SE")
}

function placeLabel(raw: string) {
    return raw.trim().replace(/\s+/g, " ")
}

type DashboardStats = {
    totalIncome: number
    totalExpenses: number
    familyCount: number
    memberCount: number
    adultCount: number
    youthCount: number
    childCount: number
    menCount: number
    womenCount: number
    paidCount: number
    soonCount: number
    overdueCount: number
    places: PlaceCount[]
    incomeByCategory: { medlems_avgift: number; gavor: number; ungdomar: number; annat: number }
    expenseByCategory: { hyra: number; frukost: number; rakning: number; annat: number }
    birthdays: UpcomingPersonEvent[]
    jubilees: UpcomingPersonEvent[]
}

const emptyStats: DashboardStats = {
    totalIncome: 0,
    totalExpenses: 0,
    familyCount: 0,
    memberCount: 0,
    adultCount: 0,
    youthCount: 0,
    childCount: 0,
    menCount: 0,
    womenCount: 0,
    paidCount: 0,
    soonCount: 0,
    overdueCount: 0,
    places: [],
    incomeByCategory: { medlems_avgift: 0, gavor: 0, ungdomar: 0, annat: 0 },
    expenseByCategory: { hyra: 0, frukost: 0, rakning: 0, annat: 0 },
    birthdays: [],
    jubilees: [],
}

function paymentBucket(paidUntil: string | null): 'paid' | 'soon' | 'overdue' {
    if (!paidUntil) return 'overdue'
    const today = new Date()
    const until = parseISO(paidUntil)
    if (isBefore(until, today)) return 'overdue'
    if (isBefore(until, addDays(today, 30))) return 'soon'
    return 'paid'
}

export default function Dashboard() {
    const supabase = useMemo(() => {
        try { return createClient() } catch { return null }
    }, [])
    const { t, language } = useLanguage()
    const { activeOrgId, canEdit } = useActiveOrg()
    const [stats, setStats] = useState<DashboardStats>(emptyStats)
    const [loading, setLoading] = useState(true)
    const [financeFilter, setFinanceFilter] = useState<'all' | 'income' | 'expenses'>('all')
    const [sendingEvent, setSendingEvent] = useState<string | null>(null)
    const [eventFeedback, setEventFeedback] = useState<string | null>(null)

    useEffect(() => {
        if (!supabase || !activeOrgId) return
        const fetchStats = async () => {
            setLoading(true)
            const [
                { data: income },
                { data: expenses },
                familiesRes,
            ] = await Promise.all([
                supabase.from('intakter').select('total, medlems_avgift, gavor, ungdomar, annat').eq('organisation_id', activeOrgId),
                supabase.from('utgifter').select('total, hyra, frukost, rakning, annat').eq('organisation_id', activeOrgId),
                supabase
                    .from('familjer')
                    .select('id, familje_namn, make_namn, hustru_namn, make_personnummer, hustru_personnummer, mobil_nummer, adress, ort, post_kod, registreringsdatum, uttrad_datum, manuell_obetald, manuell_betalat_till, barn(namn, personnummer), betalningar(betalat_till_datum, created_at)')
                    .eq('organisation_id', activeOrgId),
            ])
            let families = familiesRes.data
            if (familiesRes.error && /manuell_obetald|manuell_betalat_till|uttrad_datum|registreringsdatum|schema cache|column/i.test(familiesRes.error.message)) {
                const retry = await supabase
                    .from('familjer')
                    .select('id, familje_namn, make_namn, hustru_namn, make_personnummer, hustru_personnummer, mobil_nummer, adress, ort, post_kod, barn(namn, personnummer), betalningar(betalat_till_datum, created_at)')
                    .eq('organisation_id', activeOrgId)
                families = retry.data as typeof families
            }

            const totalInc = income?.reduce((s, i) => s + (i.total ?? 0), 0) ?? 0
            const totalExp = expenses?.reduce((s, e) => s + (e.total ?? 0), 0) ?? 0
            const incomeByCategory = {
                medlems_avgift: income?.reduce((s, i) => s + (i.medlems_avgift ?? 0), 0) ?? 0,
                gavor: income?.reduce((s, i) => s + (i.gavor ?? 0), 0) ?? 0,
                ungdomar: income?.reduce((s, i) => s + (i.ungdomar ?? 0), 0) ?? 0,
                annat: income?.reduce((s, i) => s + (i.annat ?? 0), 0) ?? 0,
            }
            const expenseByCategory = {
                hyra: expenses?.reduce((s, e) => s + (e.hyra ?? 0), 0) ?? 0,
                frukost: expenses?.reduce((s, e) => s + (e.frukost ?? 0), 0) ?? 0,
                rakning: expenses?.reduce((s, e) => s + (e.rakning ?? 0), 0) ?? 0,
                annat: expenses?.reduce((s, e) => s + (e.annat ?? 0), 0) ?? 0,
            }

            let adultCount = 0
            let youthCount = 0
            let childCount = 0
            let menCount = 0
            let womenCount = 0
            let paidCount = 0
            let soonCount = 0
            let overdueCount = 0
            const placeMap = new Map<string, { name: string; count: number }>()

            const bumpGroup = (group: 'adult' | 'youth' | 'child') => {
                if (group === 'adult') adultCount += 1
                else if (group === 'youth') youthCount += 1
                else childCount += 1
            }

            const activeFamilies = (families ?? []).filter((f: any) => !f.uttrad_datum)

            for (const family of activeFamilies) {
                // Prefer ort; if empty, try last comma-separated part of adress (sometimes city is stored there).
                const ortField = placeLabel(family.ort ?? '')
                const addressCity = !ortField && family.adress
                    ? placeLabel(String(family.adress).split(',').pop() ?? '')
                    : ''
                const placeName = ortField || addressCity
                if (placeName && placeName.length >= 2 && !/^\d/.test(placeName)) {
                    const key = placeKey(placeName)
                    const existing = placeMap.get(key)
                    if (existing) existing.count += 1
                    else placeMap.set(key, { name: placeName, count: 1 })
                }

                if (family.make_namn) {
                    bumpGroup(ageGroupFromAge(ageFromPersonnummer(family.make_personnummer), true))
                    const sex = sexFromPersonnummer(family.make_personnummer) ?? 'm'
                    if (sex === 'm') menCount += 1
                    else womenCount += 1
                }
                if (family.hustru_namn) {
                    bumpGroup(ageGroupFromAge(ageFromPersonnummer(family.hustru_personnummer), true))
                    const sex = sexFromPersonnummer(family.hustru_personnummer) ?? 'f'
                    if (sex === 'f') womenCount += 1
                    else menCount += 1
                }

                for (const child of family.barn ?? []) {
                    const age = ageFromPersonnummer(child.personnummer)
                    bumpGroup(ageGroupFromAge(age, false))
                    const sex = sexFromPersonnummer(child.personnummer)
                    if (sex === 'm') menCount += 1
                    else if (sex === 'f') womenCount += 1
                }

                const latest = latestPayment(family.betalningar ?? [])
                const paidUntil = effectivePaidUntil({
                    latestPaidUntil: latest?.betalat_till_datum ?? null,
                    manuellObetald: (family as { manuell_obetald?: boolean }).manuell_obetald,
                    manuellBetalatTill: (family as { manuell_betalat_till?: string | null }).manuell_betalat_till,
                })
                const bucket = paymentBucket(paidUntil)
                if (bucket === 'paid') paidCount += 1
                else if (bucket === 'soon') soonCount += 1
                else overdueCount += 1
            }

            const places = [...placeMap.values()]
                .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'sv'))

            setStats({
                totalIncome: totalInc,
                totalExpenses: totalExp,
                familyCount: activeFamilies.length,
                memberCount: adultCount + youthCount + childCount,
                adultCount,
                youthCount,
                childCount,
                menCount,
                womenCount,
                paidCount,
                soonCount,
                overdueCount,
                places,
                incomeByCategory,
                expenseByCategory,
                birthdays: upcomingBirthdays((families ?? []) as any),
                jubilees: upcomingJubilees((families ?? []) as any),
            })
            setLoading(false)
        }
        fetchStats()
    }, [supabase, activeOrgId])

    const sendCelebration = async (event: UpcomingPersonEvent) => {
        const mobile = normalizeSwedishMobile(event.mobile)
        if (!mobile) {
            setEventFeedback(language === 'sv' ? 'Saknar mobilnummer.' : 'Missing mobile number.')
            return
        }
        const key = `${event.kind}-${event.familyId}-${event.personName}`
        setSendingEvent(key)
        const result = await sendCelebrationSmsAction({
            familyId: event.familyId,
            mobile,
            kind: event.kind,
            personName: event.personName,
            familyName: event.familyName,
            years: event.years,
        })
        setSendingEvent(null)
        setEventFeedback(result.success
            ? (language === 'sv' ? 'SMS skickat!' : 'SMS sent!')
            : (result.error ?? (language === 'sv' ? 'Kunde inte skicka.' : 'Could not send.')))
        setTimeout(() => setEventFeedback(null), 4000)
    }

    const remaining = stats.totalIncome - stats.totalExpenses

    const moneyCards = [
        {
            label: t('page.dashboard.total_income'),
            value: `${stats.totalIncome.toLocaleString('sv-SE')} kr`,
            sub: t('page.dashboard.from_all_sources'),
            icon: TrendingUp,
            color: '#2C7A4B',
            bg: '#D4EDDA',
        },
        {
            label: t('page.dashboard.total_expenses'),
            value: `${stats.totalExpenses.toLocaleString('sv-SE')} kr`,
            sub: t('page.dashboard.rent_bills'),
            icon: TrendingDown,
            color: '#C0392B',
            bg: '#F8D7DA',
        },
        {
            label: t('page.dashboard.net_balance'),
            value: `${remaining.toLocaleString('sv-SE')} kr`,
            sub: t('page.dashboard.cash_balance'),
            icon: Wallet,
            color: remaining >= 0 ? '#C9A84C' : '#C0392B',
            bg: remaining >= 0 ? '#FEF3C7' : '#F8D7DA',
        },
    ]

    const memberCards = [
        {
            label: t('page.dashboard.registered_families'),
            value: stats.familyCount,
            sub: t('page.dashboard.families_sub'),
            icon: Users,
            color: '#1A1A1A',
            bg: '#EDE8DF',
        },
        {
            label: t('page.dashboard.registered_members'),
            value: stats.memberCount,
            sub: t('page.dashboard.members_sub'),
            icon: Users2,
            color: '#1A1A1A',
            bg: '#EDE8DF',
        },
        {
            label: t('page.dashboard.adults'),
            value: stats.adultCount,
            sub: t('page.dashboard.adults_sub'),
            icon: UserRound,
            color: '#1A1A1A',
            bg: '#EDE8DF',
        },
        {
            label: t('page.dashboard.youth'),
            value: stats.youthCount,
            sub: t('page.dashboard.youth_sub'),
            icon: GraduationCap,
            color: '#6D28D9',
            bg: '#EDE9FE',
        },
        {
            label: t('page.dashboard.children'),
            value: stats.childCount,
            sub: t('page.dashboard.children_sub'),
            icon: Baby,
            color: '#2980B9',
            bg: '#DBEAFE',
        },
    ]

    const feeCards = [
        {
            label: t('page.dashboard.paid'),
            value: stats.paidCount,
            icon: CheckCircle2,
            color: '#2C7A4B',
            bg: '#D4EDDA',
        },
        {
            label: t('page.dashboard.soon'),
            value: stats.soonCount,
            icon: Clock,
            color: '#B45309',
            bg: '#FEF3C7',
        },
        {
            label: t('page.dashboard.overdue'),
            value: stats.overdueCount,
            icon: AlertCircle,
            color: '#C0392B',
            bg: '#F8D7DA',
        },
    ]

    return (
        <div>
            <div className="page-header">
                <h1 className="text-2xl font-bold tracking-tight">{t('page.dashboard.title')}</h1>
                <p className="text-muted-foreground text-sm mt-1">{t('page.dashboard.desc')}</p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-5 mb-8">
                {moneyCards.map(card => {
                    const Icon = card.icon
                    return (
                        <div key={card.label} className="stat-card card-lift">
                            <div className="flex items-start justify-between">
                                <div className="stat-label">{card.label}</div>
                                <div className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0"
                                    style={{ background: card.bg }}>
                                    <Icon size={18} style={{ color: card.color }} />
                                </div>
                            </div>
                            <div className="stat-value" style={{ color: card.color }}>
                                {loading ? <div className="h-8 w-32 bg-secondary rounded animate-pulse mt-2" /> : card.value}
                            </div>
                            <div className="stat-sub">{card.sub}</div>
                        </div>
                    )
                })}
            </div>

            <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground mb-3">
                {t('page.dashboard.section_members')}
            </h2>
            <div className="grid grid-cols-2 lg:grid-cols-3 gap-4 mb-4">
                {memberCards.map(card => {
                    const Icon = card.icon
                    return (
                        <div key={card.label} className="stat-card card-lift">
                            <div className="flex items-start justify-between">
                                <div className="stat-label">{card.label}</div>
                                <div className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0"
                                    style={{ background: card.bg }}>
                                    <Icon size={18} style={{ color: card.color }} />
                                </div>
                            </div>
                            <div className="stat-value" style={{ color: card.color }}>
                                {loading ? <div className="h-8 w-16 bg-secondary rounded animate-pulse mt-2" /> : card.value}
                            </div>
                            <div className="stat-sub">{card.sub}</div>
                        </div>
                    )
                })}
            </div>

            <div className="stat-card card-lift mb-8">
                <div className="stat-label mb-4">{t('page.dashboard.men')} / {t('page.dashboard.women')}</div>
                <div className="grid grid-cols-2 gap-6">
                    <div>
                        <div className="stat-value">{loading ? '—' : stats.menCount}</div>
                        <div className="stat-sub">{t('page.dashboard.men')}</div>
                    </div>
                    <div>
                        <div className="stat-value">{loading ? '—' : stats.womenCount}</div>
                        <div className="stat-sub">{t('page.dashboard.women')}</div>
                    </div>
                </div>
                <div className="stat-sub mt-3">{t('page.dashboard.gender_sub')}</div>
            </div>

            <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground mb-3">
                {t('page.dashboard.section_fees')}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-8">
                {feeCards.map(card => {
                    const Icon = card.icon
                    return (
                        <div key={card.label} className="stat-card card-lift">
                            <div className="flex items-start justify-between">
                                <div className="stat-label">{card.label}</div>
                                <div className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0"
                                    style={{ background: card.bg }}>
                                    <Icon size={18} style={{ color: card.color }} />
                                </div>
                            </div>
                            <div className="stat-value" style={{ color: card.color }}>
                                {loading ? <div className="h-8 w-16 bg-secondary rounded animate-pulse mt-2" /> : card.value}
                            </div>
                            <div className="stat-sub">
                                {stats.familyCount} {t('page.dashboard.registered_families').toLowerCase()}
                            </div>
                        </div>
                    )
                })}
            </div>

            {stats.places.length > 0 && (
                <>
                    <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground mb-3 flex items-center justify-between gap-3">
                        <span>{t('page.dashboard.section_places')}</span>
                        <span className="normal-case tracking-normal font-medium text-xs">
                            {stats.places.length} {language === 'sv' ? 'orter' : 'places'}
                        </span>
                    </h2>
                    <div className="stat-card mb-8">
                        <div className="space-y-3 max-h-[28rem] overflow-y-auto pr-1">
                            {stats.places.map(place => {
                                const max = stats.places[0]?.count || 1
                                return (
                                    <div key={place.name}>
                                        <div className="flex items-center justify-between text-sm mb-1">
                                            <span className="font-medium flex items-center gap-2 min-w-0">
                                                <MapPin size={14} className="text-muted-foreground flex-shrink-0" />
                                                <span className="truncate">{place.name}</span>
                                            </span>
                                            <span className="text-muted-foreground flex-shrink-0 ml-3">
                                                {place.count} {place.count === 1 ? t('page.dashboard.family_one') : t('page.dashboard.family_many')}
                                            </span>
                                        </div>
                                        <div className="h-1.5 rounded-full overflow-hidden" style={{ background: '#EDE8DF' }}>
                                            <div
                                                className="h-full rounded-full"
                                                style={{
                                                    width: `${Math.round((place.count / max) * 100)}%`,
                                                    background: 'linear-gradient(90deg, #C9A84C, #8B6914)',
                                                }}
                                            />
                                        </div>
                                    </div>
                                )
                            })}
                        </div>
                    </div>
                </>
            )}

            {!loading && stats.totalIncome > 0 && (
                <div className="stat-card mb-8">
                    <div className="flex items-center justify-between mb-3">
                        <div className="stat-label">
                            {remaining >= 0 ? '✓ Positiv kassabalans' : '⚠ Negativ kassabalans'}
                        </div>
                        <span className="text-sm font-bold" style={{ color: remaining >= 0 ? '#2C7A4B' : '#C0392B' }}>
                            {Math.round((1 - stats.totalExpenses / stats.totalIncome) * 100)}%
                        </span>
                    </div>
                    <div className="h-2 rounded-full overflow-hidden" style={{ background: '#EDE8DF' }}>
                        <div
                            className="h-full rounded-full transition-all"
                            style={{
                                width: `${Math.min(100, Math.max(0, (stats.totalExpenses / stats.totalIncome) * 100))}%`,
                                background: remaining >= 0
                                    ? 'linear-gradient(90deg, #2C7A4B, #48BB78)'
                                    : 'linear-gradient(90deg, #C0392B, #E57373)',
                            }}
                        />
                    </div>
                    <div className="flex justify-between mt-2 text-xs text-muted-foreground">
                        <span>{t('page.dashboard.total_expenses')}: {stats.totalExpenses.toLocaleString('sv-SE')} kr</span>
                        <span>{t('page.dashboard.total_income')}: {stats.totalIncome.toLocaleString('sv-SE')} kr</span>
                    </div>
                </div>
            )}

            <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground mb-3">
                {language === 'sv' ? 'Intäkter och utgifter per kategori' : 'Income and expenses by category'}
            </h2>
            <div className="flex gap-2 mb-4">
                {([
                    ['all', language === 'sv' ? 'Alla' : 'All'],
                    ['income', language === 'sv' ? 'Intäkter' : 'Income'],
                    ['expenses', language === 'sv' ? 'Utgifter' : 'Expenses'],
                ] as const).map(([value, label]) => (
                    <button
                        key={value}
                        type="button"
                        onClick={() => setFinanceFilter(value)}
                        className="px-3 py-1.5 rounded-[10px] text-xs font-semibold border transition-colors"
                        style={financeFilter === value
                            ? { background: '#1A1A1A', color: 'white', borderColor: 'transparent' }
                            : { background: 'white', color: '#6B6355', borderColor: '#E5E0D8' }}
                    >
                        {label}
                    </button>
                ))}
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-8">
                {(financeFilter === 'all' || financeFilter === 'income') && (
                    <div className="stat-card">
                        <div className="stat-label mb-3" style={{ color: '#2C7A4B' }}>
                            {language === 'sv' ? 'Intäkter' : 'Income'}
                        </div>
                        <div className="space-y-2">
                            {[
                                [language === 'sv' ? 'Medlemsavgift' : 'Membership', stats.incomeByCategory.medlems_avgift],
                                [language === 'sv' ? 'Gåvor' : 'Gifts', stats.incomeByCategory.gavor],
                                [language === 'sv' ? 'Ungdom' : 'Youth', stats.incomeByCategory.ungdomar],
                                [language === 'sv' ? 'Annat' : 'Other', stats.incomeByCategory.annat],
                            ].map(([label, amount]) => (
                                <div key={String(label)} className="flex justify-between text-sm">
                                    <span className="text-muted-foreground">{label}</span>
                                    <span className="font-semibold">{Number(amount).toLocaleString('sv-SE')} kr</span>
                                </div>
                            ))}
                        </div>
                    </div>
                )}
                {(financeFilter === 'all' || financeFilter === 'expenses') && (
                    <div className="stat-card">
                        <div className="stat-label mb-3" style={{ color: '#C0392B' }}>
                            {language === 'sv' ? 'Utgifter' : 'Expenses'}
                        </div>
                        <div className="space-y-2">
                            {[
                                [language === 'sv' ? 'Hyra' : 'Rent', stats.expenseByCategory.hyra],
                                [language === 'sv' ? 'Frukost' : 'Breakfast', stats.expenseByCategory.frukost],
                                [language === 'sv' ? 'Räkningar' : 'Bills', stats.expenseByCategory.rakning],
                                [language === 'sv' ? 'Annat' : 'Other', stats.expenseByCategory.annat],
                            ].map(([label, amount]) => (
                                <div key={String(label)} className="flex justify-between text-sm">
                                    <span className="text-muted-foreground">{label}</span>
                                    <span className="font-semibold">{Number(amount).toLocaleString('sv-SE')} kr</span>
                                </div>
                            ))}
                        </div>
                    </div>
                )}
            </div>

            <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground mb-3">
                {language === 'sv' ? 'Kommande födelsedagar' : 'Upcoming birthdays'}
            </h2>
            <div className="stat-card mb-8">
                {eventFeedback && (
                    <div className="mb-3 text-sm font-medium" style={{ color: '#2C7A4B' }}>{eventFeedback}</div>
                )}
                {loading ? (
                    <div className="h-16 bg-secondary rounded animate-pulse" />
                ) : stats.birthdays.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                        {language === 'sv' ? 'Inga födelsedagar de närmaste 30 dagarna.' : 'No birthdays in the next 30 days.'}
                    </p>
                ) : (
                    <div className="space-y-3">
                        {stats.birthdays.map(event => {
                            const key = `${event.kind}-${event.familyId}-${event.personName}`
                            return (
                                <div key={key} className="flex items-center justify-between gap-3">
                                    <div className="flex items-center gap-3 min-w-0">
                                        <div className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: '#FEF3C7' }}>
                                            <Cake size={16} style={{ color: '#B45309' }} />
                                        </div>
                                        <div className="min-w-0">
                                            <div className="font-semibold text-sm truncate">{event.personName}</div>
                                            <div className="text-xs text-muted-foreground truncate">
                                                {event.label} · {event.years} {language === 'sv' ? 'år' : 'years'} · {event.familyName}
                                            </div>
                                        </div>
                                    </div>
                                    {canEdit('payments') && (
                                        <button
                                            type="button"
                                            disabled={sendingEvent === key || !normalizeSwedishMobile(event.mobile)}
                                            onClick={() => sendCelebration(event)}
                                            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-border hover:bg-secondary disabled:opacity-50"
                                        >
                                            {sendingEvent === key ? <RefreshCcw size={12} className="animate-spin" /> : <MessageSquare size={12} />}
                                            SMS
                                        </button>
                                    )}
                                </div>
                            )
                        })}
                    </div>
                )}
            </div>

            <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground mb-3">
                {language === 'sv' ? 'Kommande jubileum' : 'Upcoming jubilees'}
            </h2>
            <div className="stat-card mb-8">
                {loading ? (
                    <div className="h-16 bg-secondary rounded animate-pulse" />
                ) : stats.jubilees.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                        {language === 'sv' ? 'Inga jubileum de närmaste 30 dagarna.' : 'No jubilees in the next 30 days.'}
                    </p>
                ) : (
                    <div className="space-y-3">
                        {stats.jubilees.map(event => {
                            const key = `${event.kind}-${event.familyId}-${event.years}`
                            return (
                                <div key={key} className="flex items-center justify-between gap-3">
                                    <div className="flex items-center gap-3 min-w-0">
                                        <div className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: '#EDE9FE' }}>
                                            <Award size={16} style={{ color: '#6D28D9' }} />
                                        </div>
                                        <div className="min-w-0">
                                            <div className="font-semibold text-sm truncate">{event.familyName}</div>
                                            <div className="text-xs text-muted-foreground truncate">
                                                {event.label} · {event.years} {language === 'sv' ? 'år som medlem' : 'years as member'}
                                            </div>
                                        </div>
                                    </div>
                                    {canEdit('payments') && (
                                        <button
                                            type="button"
                                            disabled={sendingEvent === key || !normalizeSwedishMobile(event.mobile)}
                                            onClick={() => sendCelebration(event)}
                                            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-border hover:bg-secondary disabled:opacity-50"
                                        >
                                            {sendingEvent === key ? <RefreshCcw size={12} className="animate-spin" /> : <MessageSquare size={12} />}
                                            SMS
                                        </button>
                                    )}
                                </div>
                            )
                        })}
                    </div>
                )}
            </div>
        </div>
    )
}
