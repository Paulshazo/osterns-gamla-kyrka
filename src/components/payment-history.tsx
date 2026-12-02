"use client"

import { useEffect, useMemo, useState } from "react"
import { createClient } from "@/utils/supabase/client"
import { format, parseISO } from "date-fns"
import { sv, enUS } from "date-fns/locale"
import { X, History, Mail, MessageSquare } from "lucide-react"
import { useLanguage } from "@/components/language-provider"

type PaymentRow = {
    id: string
    summan: number | null
    betalat_via: string | null
    betalat_till_datum: string | null
    betalat_fran_datum?: string | null
    betalnings_referens: string | null
    created_at: string | null
}

type MessageRow = {
    id: string
    channel: string
    kind: string
    recipient: string | null
    sent_at: string
    subject: string | null
}

export function PaymentHistory({
    familyId,
    familyName,
    onClose,
}: {
    familyId: string
    familyName: string
    onClose: () => void
}) {
    const supabase = useMemo(() => {
        try { return createClient() } catch { return null }
    }, [])
    const { language } = useLanguage()
    const locale = language === "sv" ? sv : enUS
    const [payments, setPayments] = useState<PaymentRow[]>([])
    const [messages, setMessages] = useState<MessageRow[]>([])
    const [loading, setLoading] = useState(true)

    useEffect(() => {
        if (!supabase || !familyId) return
        const load = async () => {
            setLoading(true)
            const { data: pay } = await supabase
                .from("betalningar")
                .select("id, summan, betalat_via, betalat_till_datum, betalat_fran_datum, betalnings_referens, created_at")
                .eq("familj_id", familyId)
                .order("created_at", { ascending: false })
            const paymentRows = (pay as PaymentRow[]) ?? []
            setPayments(paymentRows)

            const paymentIds = paymentRows.map(p => p.id)
            let query = supabase
                .from("message_sends")
                .select("id, channel, kind, recipient, sent_at, subject")
                .order("sent_at", { ascending: false })
                .limit(50)
            query = paymentIds.length
                ? query.or(`family_id.eq.${familyId},betalning_id.in.(${paymentIds.join(",")})`)
                : query.eq("family_id", familyId)
            const { data: msgs, error: msgErr } = await query
            if (!msgErr) setMessages((msgs as MessageRow[]) ?? [])
            else setMessages([])
            setLoading(false)
        }
        load()
    }, [supabase, familyId])

    const kindLabel = (kind: string, channel: string) => {
        if (kind === "receipt") return language === "sv" ? `Kvitto (${channel === "sms" ? "SMS" : "mejl"})` : `Receipt (${channel})`
        if (kind === "reminder") return language === "sv" ? `Påminnelse (${channel === "sms" ? "SMS" : "mejl"})` : `Reminder (${channel})`
        if (kind === "birthday") return language === "sv" ? "Födelsedags-SMS" : "Birthday SMS"
        if (kind === "jubilee") return language === "sv" ? "Jubileums-SMS" : "Jubilee SMS"
        return kind
    }

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content max-w-lg" onClick={e => e.stopPropagation()}>
                <div className="flex items-center justify-between p-6 border-b border-border">
                    <div>
                        <h2 className="text-lg font-bold flex items-center gap-2">
                            <History size={18} style={{ color: "#C9A84C" }} />
                            {language === "sv" ? "Betalningshistorik" : "Payment history"}
                        </h2>
                        <p className="text-sm text-muted-foreground mt-1">{familyName}</p>
                    </div>
                    <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-secondary">
                        <X size={16} />
                    </button>
                </div>

                <div className="p-6 space-y-6">
                    <section>
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">
                            {language === "sv" ? "Betalningar" : "Payments"}
                        </h3>
                        {loading ? (
                            <div className="text-sm text-muted-foreground">{language === "sv" ? "Laddar…" : "Loading…"}</div>
                        ) : payments.length === 0 ? (
                            <div className="text-sm text-muted-foreground">{language === "sv" ? "Inga betalningar registrerade." : "No payments yet."}</div>
                        ) : (
                            <div className="space-y-2">
                                {payments.map(p => (
                                    <div key={p.id} className="rounded-[10px] border border-border p-3 text-sm" style={{ background: "#F7F3EC" }}>
                                        <div className="flex justify-between gap-3">
                                            <span className="font-semibold">{(p.summan ?? 0).toLocaleString("sv-SE")} kr</span>
                                            <span className="text-muted-foreground">
                                                {p.created_at
                                                    ? format(parseISO(p.created_at), "d MMM yyyy", { locale })
                                                    : "—"}
                                            </span>
                                        </div>
                                        <div className="text-xs text-muted-foreground mt-1">
                                            {p.betalat_via ?? "—"}
                                            {p.betalat_fran_datum || p.betalat_till_datum
                                                ? ` · ${p.betalat_fran_datum ?? "?"} → ${p.betalat_till_datum ?? "?"}`
                                                : ""}
                                            {p.betalnings_referens ? ` · ${p.betalnings_referens}` : ""}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </section>

                    <section>
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">
                            {language === "sv" ? "Kvitto och påminnelser" : "Receipts and reminders"}
                        </h3>
                        {loading ? null : messages.length === 0 ? (
                            <div className="text-sm text-muted-foreground">
                                {language === "sv"
                                    ? "Inga skickade kvitton eller påminnelser sparade ännu. Kör SQL-filen 19_history_uttrade_fees_messages.sql i Supabase."
                                    : "No sent receipts or reminders stored yet."}
                            </div>
                        ) : (
                            <div className="space-y-2">
                                {messages.map(m => (
                                    <div key={m.id} className="rounded-[10px] border border-border p-3 text-sm flex items-start gap-2">
                                        {m.channel === "sms"
                                            ? <MessageSquare size={14} className="mt-0.5 text-muted-foreground" />
                                            : <Mail size={14} className="mt-0.5 text-muted-foreground" />}
                                        <div className="min-w-0 flex-1">
                                            <div className="font-medium">{kindLabel(m.kind, m.channel)}</div>
                                            <div className="text-xs text-muted-foreground truncate">
                                                {format(parseISO(m.sent_at), "d MMM yyyy HH:mm", { locale })}
                                                {m.recipient ? ` · ${m.recipient}` : ""}
                                            </div>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </section>
                </div>
            </div>
        </div>
    )
}
