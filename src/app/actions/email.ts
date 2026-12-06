"use server"

import { createClient } from "@/utils/supabase/server"
import { getActiveOrgId } from "@/app/actions/org"
import { logAuditAction } from "@/app/actions/audit"
import { sendElksSms } from "@/lib/elks"
import {
    MEMBERSHIP_SWISH_NUMBER,
    effectivePaidUntil,
    familyMonthlyFee,
    formatMembershipMonth,
    formatSwishNumber,
    latestPayment,
    membershipDue,
    membershipDueThroughPreviousMonth,
    swishPaymentUrl,
} from "@/lib/payment-period"
import { logMessageSend } from "@/lib/message-log"
import {
    birthdaySmsText,
    jubileeSmsText,
} from "@/lib/member-events"
import {
    PAYMENT_SMS_SENDER,
    buildPaymentReceiptSms,
    buildPaymentReminderSms,
    isValidSmsSender,
    normalizeSwedishMobile,
} from "@/lib/sms"
import { buildReceiptHtml, buildReceiptText, cleanOrganisationNumber } from "@/lib/receipt-document"

// --------------------------------------------------------
// Get Resend config from app_settings (per organisation)
// --------------------------------------------------------
async function getOrgSettings() {
    const supabase = await createClient()
    const orgId = await getActiveOrgId()
    let query = supabase
        .from('app_settings')
        .select('resend_api_key, resend_from_email, resend_from_name, admin_title')
    query = orgId ? query.eq('organisation_id', orgId) : query.eq('id', 1)
    const { data } = await query.maybeSingle()
    return data
}

async function getResendConfig() {
    const data = await getOrgSettings()

    if (!data?.resend_api_key || !data?.resend_from_email) {
        throw new Error('Resend är inte konfigurerat. Gå till Inställningar och lägg in din Resend API-nyckel.')
    }

    return {
        apiKey: data.resend_api_key,
        fromEmail: data.resend_from_email,
        from: `${data.resend_from_name ?? 'Kyrkoregistret'} <${data.resend_from_email}>`,
        orgName: data.admin_title ?? 'Kyrkoregistret',
    }
}

function inboxHeaders() {
    return {
        Importance: 'high',
        'X-Priority': '1',
        'X-MSMail-Priority': 'High',
        Priority: 'urgent',
    }
}

function resendPayload(cfg: Awaited<ReturnType<typeof getResendConfig>>, payload: {
    to: string
    subject: string
    html: string
    text: string
}, urgent = true) {
    return {
        from: cfg.from,
        to: [payload.to],
        reply_to: cfg.fromEmail,
        subject: payload.subject,
        html: payload.html,
        text: payload.text,
        ...(urgent ? { headers: inboxHeaders() } : {}),
    }
}

async function sendResendEmail(cfg: Awaited<ReturnType<typeof getResendConfig>>, payload: {
    to: string
    subject: string
    html: string
    text: string
}, urgent = true) {
    const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${cfg.apiKey}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(resendPayload(cfg, payload, urgent)),
    })
    if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.message ?? 'Resend API error')
    }
    return res.json()
}

function escapeHtml(value: string) {
    return value
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
}

function isValidEmail(value: string) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())
}

async function assertCanSendMemberMail(orgId: string) {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) throw new Error('Ej inloggad')

    const { data: profile } = await supabase
        .from('user_profiles')
        .select('role')
        .eq('id', user.id)
        .maybeSingle()
    if (profile?.role === 'superuser') {
        throw new Error('Super användare kan inte skicka utskick.')
    }
    if (profile?.role === 'superadmin' || profile?.role === 'admin') return { user, supabase }

    const { data: membership } = await supabase
        .from('organisation_members')
        .select('role, permissions')
        .eq('user_id', user.id)
        .eq('organisation_id', orgId)
        .eq('is_active', true)
        .maybeSingle()
    if (!membership) throw new Error('Inte behörig till organisationen')
    if (membership.role === 'admin') return { user, supabase }
    throw new Error('Bara administratörer kan skicka medlemsutskick')
}

// --------------------------------------------------------
// Log audit event helper
// --------------------------------------------------------
async function logEvent(action: string, resource: string, resourceId: string, details: object = {}) {
    try {
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return
        await supabase.from('audit_logs').insert({
            user_id: user.id,
            user_email: user.email,
            action,
            resource,
            resource_id: resourceId,
            details,
        })
    } catch { /* fire and forget */ }
}

// --------------------------------------------------------
// Send payment receipt
// --------------------------------------------------------
export async function sendPaymentReceiptAction(params: {
    recipientEmail: string
    recipientName: string
    familyName: string
    makeNamn: string
    hustru_namn: string | null
    organisationNumber?: string | null
    amount: number
    paidVia: string
    validUntil: string
    reference: string | null
    betalningId: string
    familyId?: string | null
}) {
    try {
        const supabase = await createClient()
        const cfg = await getResendConfig()
        const orgName = cfg.orgName

        const date = new Date().toLocaleDateString('sv-SE')
        const subject = `Betalningskvitto — ${params.familyName} ${date}`
        const receipt = {
            orgName,
            date,
            familyName: params.familyName,
            organisationNumber: params.organisationNumber,
            makeNamn: params.makeNamn,
            hustruNamn: params.hustru_namn,
            amount: params.amount,
            paidVia: params.paidVia,
            validUntil: params.validUntil,
            reference: params.reference,
        }
        const html = buildReceiptHtml(receipt)
        const text = buildReceiptText(receipt)

        const result = await sendResendEmail(cfg, {
            to: params.recipientEmail,
            subject,
            html,
            text,
        })

        // Log to email_receipts
        await supabase.from('email_receipts').insert({
            betalning_id: params.betalningId,
            recipient_email: params.recipientEmail,
            recipient_name: params.recipientName,
            subject,
            resend_message_id: result.id,
        })

        // Audit log
        await logEvent('email_sent', 'payment', params.betalningId, {
            to: params.recipientEmail,
            type: 'receipt',
        })
        await logMessageSend({
            familyId: params.familyId ?? null,
            betalningId: params.betalningId,
            channel: 'email',
            kind: 'receipt',
            recipient: params.recipientEmail,
            subject,
            bodyPreview: text,
        })

        return { success: true }
    } catch (err: any) {
        return { success: false, error: err.message }
    }
}

// --------------------------------------------------------
// Send payment reminder
// --------------------------------------------------------
type ReminderFamily = {
    familje_namn: string | null
    make_namn: string | null
    hustru_namn: string | null
    organisationsnummer?: string | null
    mail: string | null
    mobil_nummer?: string | null
    make_manads_avgift?: number | null
    hustru_manads_avgift?: number | null
    registreringsdatum?: string | null
    manuell_obetald?: boolean | null
    manuell_betalat_till?: string | null
    barn?: Array<{ namn?: string | null; manads_avgift?: number | null }> | null
    betalningar?: Array<{
        total_manads_avgift?: number | null
        betalat_till_datum?: string | null
        created_at?: string
    }> | null
}

async function loadFamilyForReminder(
    supabase: Awaited<ReturnType<typeof createClient>>,
    orgId: string | null,
    familyId: string,
) {
    const full = `
        familje_namn, make_namn, hustru_namn, organisationsnummer, mail, mobil_nummer,
        make_manads_avgift, hustru_manads_avgift, registreringsdatum,
        manuell_obetald, manuell_betalat_till,
        barn(namn, manads_avgift),
        betalningar(total_manads_avgift, betalat_till_datum, created_at)
    `
    const fullWithoutOrg = `
        familje_namn, make_namn, hustru_namn, mail, mobil_nummer,
        make_manads_avgift, hustru_manads_avgift, registreringsdatum,
        manuell_obetald, manuell_betalat_till,
        barn(namn, manads_avgift),
        betalningar(total_manads_avgift, betalat_till_datum, created_at)
    `
    const base = `
        familje_namn, make_namn, hustru_namn, organisationsnummer, mail, mobil_nummer,
        make_manads_avgift, hustru_manads_avgift,
        barn(namn, manads_avgift),
        betalningar(total_manads_avgift, betalat_till_datum, created_at)
    `
    const baseWithoutOrg = `
        familje_namn, make_namn, hustru_namn, mail, mobil_nummer,
        make_manads_avgift, hustru_manads_avgift,
        barn(namn, manads_avgift),
        betalningar(total_manads_avgift, betalat_till_datum, created_at)
    `
    const load = async (columns: string) => {
        let query = supabase.from('familjer').select(columns).eq('id', familyId)
        if (orgId) query = query.eq('organisation_id', orgId)
        return query.maybeSingle()
    }
    let { data, error } = await load(full)
    if (error && /organisationsnummer/i.test(error.message)) {
        const retry = await load(fullWithoutOrg)
        data = retry.data as typeof data
        error = retry.error
    }
    if (error && /registreringsdatum|manuell_obetald|manuell_betalat_till|schema cache|column/i.test(error.message)) {
        const second = await load(/organisationsnummer/i.test(error.message) ? baseWithoutOrg : base)
        data = second.data as typeof data
        error = second.error
        if (error && /organisationsnummer/i.test(error.message)) {
            const third = await load(baseWithoutOrg)
            data = third.data as typeof data
            error = third.error
        }
    }
    if (error) throw error
    return data as ReminderFamily | null
}

export async function sendPaymentReminderAction(params: {
    recipientEmail: string
    familyName: string
    makeNamn: string
    familyId: string
    channel?: 'email' | 'sms' | 'both'
}) {
    const channel = params.channel ?? 'email'
    const wantEmail = channel === 'email' || channel === 'both'
    const wantSms = channel === 'sms' || channel === 'both'
    try {
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return { success: false, error: 'Ej inloggad', emailSent: false, smsSent: false }
        const orgId = await getActiveOrgId()
        const family = await loadFamilyForReminder(supabase, orgId, params.familyId)
        if (!family) throw new Error('Familjen hittades inte.')

        const familyName = family.familje_namn || params.familyName
        const greetingName = family.make_namn || family.hustru_namn || params.makeNamn || familyName
        let emailSent = false
        let smsSent = false
        const problems: string[] = []

        if (wantEmail) {
            try {
                const cfg = await getResendConfig()
                const orgName = cfg.orgName
                await sendReminderEmail({
                    cfg,
                    orgName,
                    family,
                    familyName,
                    greetingName,
                    recipientEmail: family.mail?.trim() || params.recipientEmail,
                    familyId: params.familyId,
                })
                emailSent = true
            } catch (err: any) {
                problems.push(err.message ?? 'Mejlet kunde inte skickas.')
            }
        }

        if (wantSms) {
            try {
                const mobile = normalizeSwedishMobile(family.mobil_nummer)
                if (!mobile) throw new Error('Familjen har inget giltigt mobilnummer.')
                const latest = latestPayment(family.betalningar ?? [])
                const monthlyFee = familyMonthlyFee({ ...family, barn: family.barn ?? [] }) || Number(latest?.total_manads_avgift) || 0
                const paidUntil = effectivePaidUntil({
                    latestPaidUntil: latest?.betalat_till_datum ?? null,
                    manuellObetald: family.manuell_obetald,
                    manuellBetalatTill: family.manuell_betalat_till,
                })
                const due = membershipDueThroughPreviousMonth({
                    monthlyFee,
                    paidUntil,
                    registeredOn: family.registreringsdatum,
                })
                if (due.amount <= 0 || due.months <= 0) {
                    throw new Error('Det finns inget att betala till slutet av förra månaden.')
                }
                const text = buildPaymentReminderSms({ name: greetingName, due })
                await sendElksSms({ from: PAYMENT_SMS_SENDER, to: mobile, message: text })
                smsSent = true
                await logEvent('sms_sent', 'family', params.familyId, {
                    to: mobile,
                    type: 'reminder',
                    familje_namn: familyName,
                    amount: due.amount,
                    sender: PAYMENT_SMS_SENDER,
                })
                await logMessageSend({
                    familyId: params.familyId,
                    channel: 'sms',
                    kind: 'reminder',
                    recipient: mobile,
                    subject: PAYMENT_SMS_SENDER,
                    bodyPreview: text,
                })
            } catch (err: any) {
                problems.push(err.message ?? 'SMS kunde inte skickas.')
            }
        }

        if (!emailSent && !smsSent) {
            return { success: false, error: problems[0] ?? 'Kunde inte skicka påminnelse.', emailSent, smsSent }
        }
        if (problems.length > 0) {
            const sent = [
                emailSent ? 'Mejlet skickades' : null,
                smsSent ? 'SMS skickades' : null,
            ].filter(Boolean).join('. ')
            return { success: true, error: `${sent}. ${problems.join(' ')}`, emailSent, smsSent }
        }
        return { success: true, emailSent, smsSent }
    } catch (err: any) {
        return { success: false, error: err.message, emailSent: false, smsSent: false }
    }
}

async function sendReminderEmail(input: {
    cfg: Awaited<ReturnType<typeof getResendConfig>>
    orgName: string
    family: ReminderFamily
    familyName: string
    greetingName: string
    recipientEmail: string
    familyId: string
}) {
    const { cfg, family, familyName, greetingName, recipientEmail, familyId } = input
    if (!recipientEmail) throw new Error('Familjen har ingen e-postadress.')

        const latest = latestPayment(family.betalningar ?? [])
        const monthlyFee = familyMonthlyFee({ ...family, barn: family.barn ?? [] }) || Number(latest?.total_manads_avgift) || 0
        const paidUntil = effectivePaidUntil({
            latestPaidUntil: latest?.betalat_till_datum ?? null,
            manuellObetald: family.manuell_obetald,
            manuellBetalatTill: family.manuell_betalat_till,
        })
        const due = membershipDue({
            monthlyFee,
            paidUntil,
            registeredOn: family.registreringsdatum,
        })
        const monthLabel = formatMembershipMonth(due.from)
        const amountLabel = `${due.amount.toLocaleString('sv-SE')} kr`
        const monthlyLabel = `${due.monthlyFee.toLocaleString('sv-SE')} kr`
        const monthsLabel = due.months === 1 ? '1 månad' : `${due.months} månader`
        const swishLabel = formatSwishNumber(MEMBERSHIP_SWISH_NUMBER)
        const swishUrl = swishPaymentUrl({
            amount: due.amount,
            message: "medlemsavgift",
        })
        const organisationNumber = cleanOrganisationNumber(family.organisationsnummer)
        const safe = {
            orgName: escapeHtml(cfg.orgName),
            greetingName: escapeHtml(greetingName),
            familyName: escapeHtml(familyName),
            organisationNumber: organisationNumber ? escapeHtml(organisationNumber) : "",
            monthLabel: escapeHtml(monthLabel),
            amountLabel: escapeHtml(amountLabel),
            monthlyLabel: escapeHtml(monthlyLabel),
            monthsLabel: escapeHtml(monthsLabel),
            swishLabel: escapeHtml(swishLabel),
            swishUrl: escapeHtml(swishUrl),
        }

        const subject = `Påminnelse om medlemsavgift — ${familyName} — ${amountLabel}`
        const html = `
<!DOCTYPE html>
<html lang="sv">
<head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  body { font-family: Arial, sans-serif; background: #F7F3EC; padding: 16px 12px; margin: 0; }
  .container { width: 100%; max-width: 520px; margin: 0 auto; background: #FEFCF8; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 24px rgba(0,0,0,0.08); }
  .header { background: #1A1A1A; padding: 24px 20px; }
  .header h1 { color: #C9A84C; font-size: 20px; line-height: 1.3; margin: 0; overflow-wrap: anywhere; }
  .header p { color: #A09080; font-size: 14px; margin: 4px 0 0; overflow-wrap: anywhere; }
  .body { padding: 24px 20px; }
  .alert { background: #FFF8EE; border: 1px solid #FCD34D; border-radius: 10px; padding: 16px; margin-bottom: 20px; }
  .alert p { color: #78350F; font-size: 15px; line-height: 1.45; margin: 0; overflow-wrap: anywhere; }
  .row { padding: 10px 0; border-bottom: 1px solid #EDE8DF; font-size: 15px; }
  .row .label { display: block; color: #6B6355; font-size: 13px; }
  .row .value { display: block; font-weight: 600; color: #1A1A1A; margin-top: 2px; overflow-wrap: anywhere; }
  .swish { background: #1A1A1A; border-radius: 12px; padding: 16px 18px; margin: 20px 0; }
  .swish .label { color: #FFFFFF; font-size: 13px; margin-bottom: 4px; }
  .swish .number { color: #FFFFFF; font-size: 22px; font-weight: 800; letter-spacing: 0.04em; overflow-wrap: anywhere; }
  .swish .number a { color: #FFFFFF; text-decoration: underline; }
  .note { background: #F7F3EC; border-radius: 10px; padding: 12px 14px; color: #6B6355; font-size: 14px; line-height: 1.45; margin-top: 16px; }
  .footer { background: #F7F3EC; padding: 16px 20px; text-align: center; font-size: 12px; color: #A09080; }
</style>
</head>
<body>
<div class="container">
  <div class="header">
    <h1>Påminnelse om medlemsavgift</h1>
    <p>${safe.orgName}</p>
  </div>
  <div class="body">
    <p style="color:#1A1A1A; font-size:15px; margin-bottom:20px;">
      Hej <strong>${safe.greetingName}</strong>,
    </p>
    <div class="alert">
      <p>Medlemsavgiften för familjen <strong>${safe.familyName}</strong> ska betalas. Beloppet gäller från <strong>${safe.monthLabel}</strong>.</p>
    </div>
    ${safe.organisationNumber ? `<div class="row"><span class="label">Organisationsnummer</span><span class="value">${safe.organisationNumber}</span></div>` : ""}
    <div class="row">
      <span class="label">Att betala</span>
      <span class="value">${safe.amountLabel}</span>
    </div>
    <div class="row">
      <span class="label">Månadsavgift</span>
      <span class="value">${safe.monthlyLabel}</span>
    </div>
    <div class="row">
      <span class="label">Gäller från</span>
      <span class="value">${safe.monthLabel}</span>
    </div>
    <div class="row">
      <span class="label">Antal månader</span>
      <span class="value">${safe.monthsLabel}</span>
    </div>
    <div class="swish">
      <div class="label" style="color:#FFFFFF;">Betala till Swish</div>
      <div class="number">
        <a href="${safe.swishUrl}" style="color:#FFFFFF; text-decoration:underline; font-size:22px; font-weight:800; letter-spacing:0.04em;">${safe.swishLabel}</a>
      </div>
    </div>
    <div class="note">
      Om ni nyligen har betalat kan ni bortse från detta mejl.
    </div>
    <p style="color:#6B6355; font-size:13px; margin-top:20px;">
      Kontakta oss om du har frågor angående din betalning. Svara på detta mejl så kommer det till församlingen.
    </p>
  </div>
  <div class="footer">
    <p>${safe.orgName}</p>
  </div>
</div>
</body>
</html>`
        const text = [
            `${cfg.orgName} — Påminnelse om medlemsavgift`,
            '',
            `Hej ${greetingName},`,
            '',
            `Medlemsavgiften för familjen ${familyName} ska betalas.`,
            ...(organisationNumber ? [`Organisationsnummer: ${organisationNumber}`] : []),
            `Att betala: ${amountLabel}`,
            `Månadsavgift: ${monthlyLabel}`,
            `Gäller från: ${monthLabel}`,
            `Antal månader: ${monthsLabel}`,
            `Swish: ${swishLabel}`,
            swishUrl,
            '',
            'Om ni nyligen har betalat kan ni bortse från detta mejl.',
            '',
            'Svara på detta mejl om du har frågor.',
        ].join('\n')

        await sendResendEmail(cfg, {
            to: recipientEmail,
            subject,
            html,
            text,
        })

        await logEvent('email_sent', 'family', familyId, {
            to: recipientEmail,
            type: 'reminder',
            familje_namn: familyName,
            amount: due.amount,
            from_month: monthLabel,
            swish: MEMBERSHIP_SWISH_NUMBER,
        })
        await logMessageSend({
            familyId,
            channel: 'email',
            kind: 'reminder',
            recipient: recipientEmail,
            subject,
            bodyPreview: text,
        })
}

// --------------------------------------------------------
// Log login event (called from client after successful auth)
// --------------------------------------------------------
export async function logLoginAction() {
    await logEvent('login', 'auth', '', {})
}

// --------------------------------------------------------
// Log logout event
// --------------------------------------------------------
export async function logLogoutAction() {
    await logEvent('logout', 'auth', '', {})
}

export async function sendMemberMailAction(input: {
    subject: string
    body: string
    mode: 'all' | 'selected'
    familyIds?: string[]
}) {
    try {
        const subject = input.subject.trim()
        const body = input.body.trim()
        if (!subject) return { success: false as const, error: 'Ange ett ämne.', sent: 0, failed: 0 }
        if (!body) return { success: false as const, error: 'Skriv meddelandet.', sent: 0, failed: 0 }
        if (subject.length > 200) return { success: false as const, error: 'Ämnet är för långt.', sent: 0, failed: 0 }
        if (body.length > 20000) return { success: false as const, error: 'Meddelandet är för långt.', sent: 0, failed: 0 }

        const orgId = await getActiveOrgId()
        if (!orgId) return { success: false as const, error: 'Ingen organisation vald.', sent: 0, failed: 0 }

        const { supabase } = await assertCanSendMemberMail(orgId)
        const cfg = await getResendConfig()

        let query = supabase
            .from('familjer')
            .select('id, familje_namn, make_namn, hustru_namn, mail')
            .eq('organisation_id', orgId)
        if (input.mode === 'selected') {
            const ids = (input.familyIds ?? []).filter(Boolean)
            if (ids.length === 0) {
                return { success: false as const, error: 'Välj minst en medlem.', sent: 0, failed: 0 }
            }
            query = query.in('id', ids)
        }
        const { data: families, error: fetchError } = await query
        if (fetchError) throw fetchError

        const recipients = new Map<string, { name: string; familyName: string }>()
        for (const family of families ?? []) {
            const email = String(family.mail ?? '').trim()
            if (!isValidEmail(email)) continue
            const key = email.toLowerCase()
            if (recipients.has(key)) continue
            recipients.set(key, {
                name: family.make_namn || family.hustru_namn || family.familje_namn || '',
                familyName: family.familje_namn ?? '',
            })
        }

        if (recipients.size === 0) {
            return { success: false as const, error: 'Ingen giltig e-postadress bland de valda medlemmarna.', sent: 0, failed: 0 }
        }

        const htmlBody = escapeHtml(body).replaceAll('\n', '<br>')
        const orgName = escapeHtml(cfg.orgName)
        let sent = 0
        let failed = 0
        const errors: string[] = []
        const queue = [...recipients.entries()]

        const buildMail = (email: string, person: { name: string; familyName: string }) => {
            const greeting = person.name || person.familyName || email
            const html = `
<!DOCTYPE html>
<html lang="sv">
<head><meta charset="UTF-8">
<style>
  body { font-family: Arial, sans-serif; background: #F7F3EC; padding: 40px 20px; margin: 0; }
  .container { max-width: 560px; margin: 0 auto; background: #FEFCF8; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 24px rgba(0,0,0,0.08); }
  .header { background: linear-gradient(135deg, #1A1A1A 0%, #2D2D2D 100%); padding: 28px 32px; }
  .header h1 { color: #C9A84C; font-size: 20px; margin: 0; }
  .header p { color: #A09080; font-size: 13px; margin: 4px 0 0; }
  .body { padding: 28px 32px; color: #1A1A1A; font-size: 15px; line-height: 1.6; }
  .footer { background: #F7F3EC; padding: 16px 32px; text-align: center; font-size: 11px; color: #A09080; }
</style>
</head>
<body>
<div class="container">
  <div class="header">
    <h1>${escapeHtml(subject)}</h1>
    <p>${orgName}</p>
  </div>
  <div class="body">
    <p style="margin-top:0">Hej ${escapeHtml(greeting)},</p>
    <p style="margin-bottom:0">${htmlBody}</p>
  </div>
  <div class="footer">
    <p>${orgName}</p>
  </div>
</div>
</body>
</html>`
            const text = [`${cfg.orgName}`, '', `Hej ${greeting},`, '', body].join('\n')
            return { to: email, subject, html, text }
        }

        for (let i = 0; i < queue.length; i += 5) {
            const chunk = queue.slice(i, i + 5)
            const results = await Promise.allSettled(
                chunk.map(([email, person]) => sendResendEmail(cfg, buildMail(email, person), false)),
            )
            results.forEach((result, index) => {
                const email = chunk[index][0]
                if (result.status === 'fulfilled') {
                    sent += 1
                } else {
                    failed += 1
                    errors.push(`${email}: ${result.reason?.message ?? 'kunde inte skickas'}`)
                }
            })
        }

        await logAuditAction('email_sent', 'member_mail', orgId, {
            subject,
            recipient_count: sent,
            failed,
            mode: input.mode,
        })

        if (sent === 0) {
            return { success: false as const, error: errors[0] ?? 'Inget mejl kunde skickas.', sent, failed }
        }
        return { success: true as const, sent, failed, errors: errors.slice(0, 5) }
    } catch (err: any) {
        return { success: false as const, error: err.message ?? 'Kunde inte skicka utskicket.', sent: 0, failed: 0 }
    }
}

export async function sendMemberSmsAction(input: {
    sender: string
    body: string
    mode: 'all' | 'selected'
    familyIds?: string[]
}) {
    try {
        const sender = input.sender.trim()
        const body = input.body.trim()
        if (!isValidSmsSender(sender)) {
            return { success: false as const, error: 'Avsändarnamnet måste vara 3–11 bokstäver eller siffror och börja med en bokstav.', sent: 0, failed: 0 }
        }
        if (!body) return { success: false as const, error: 'Skriv meddelandet.', sent: 0, failed: 0 }
        if (body.length > 1000) return { success: false as const, error: 'Meddelandet är för långt.', sent: 0, failed: 0 }

        const orgId = await getActiveOrgId()
        if (!orgId) return { success: false as const, error: 'Ingen organisation vald.', sent: 0, failed: 0 }

        const { supabase } = await assertCanSendMemberMail(orgId)

        let query = supabase
            .from('familjer')
            .select('id, familje_namn, mobil_nummer')
            .eq('organisation_id', orgId)
        if (input.mode === 'selected') {
            const ids = (input.familyIds ?? []).filter(Boolean)
            if (ids.length === 0) {
                return { success: false as const, error: 'Välj minst en medlem.', sent: 0, failed: 0 }
            }
            query = query.in('id', ids)
        }
        const { data: families, error: fetchError } = await query
        if (fetchError) throw fetchError

        const recipients = new Map<string, string>()
        for (const family of families ?? []) {
            const mobile = normalizeSwedishMobile(family.mobil_nummer)
            if (!mobile || recipients.has(mobile)) continue
            recipients.set(mobile, family.familje_namn ?? '')
        }
        if (recipients.size === 0) {
            return { success: false as const, error: 'Inget giltigt mobilnummer bland de valda medlemmarna.', sent: 0, failed: 0 }
        }

        let sent = 0
        let failed = 0
        const errors: string[] = []
        const queue = [...recipients.keys()]
        for (let i = 0; i < queue.length; i += 5) {
            const chunk = queue.slice(i, i + 5)
            const results = await Promise.allSettled(
                chunk.map(mobile => sendElksSms({ from: sender, to: mobile, message: body })),
            )
            results.forEach((result, index) => {
                if (result.status === 'fulfilled') {
                    sent += 1
                } else {
                    failed += 1
                    errors.push(`${chunk[index]}: ${result.reason?.message ?? 'kunde inte skickas'}`)
                }
            })
        }

        await logAuditAction('sms_sent', 'member_sms', orgId, {
            sender,
            recipient_count: sent,
            failed,
            mode: input.mode,
        })

        if (sent === 0) {
            return { success: false as const, error: errors[0] ?? 'Inget SMS kunde skickas.', sent, failed }
        }
        return { success: true as const, sent, failed, errors: errors.slice(0, 5) }
    } catch (err: any) {
        return { success: false as const, error: err.message ?? 'Kunde inte skicka SMS.', sent: 0, failed: 0 }
    }
}

export async function sendPaymentReceiptSmsAction(params: {
    mobile: string
    familyName: string
    amount: number
    validFrom?: string | null
    validUntil: string
    betalningId: string
    familyId?: string | null
}) {
    try {
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return { success: false, error: 'Ej inloggad' }

        const text = buildPaymentReceiptSms({
            familyName: params.familyName,
            amount: params.amount,
            validFrom: params.validFrom,
            validUntil: params.validUntil,
        })
        await sendElksSms({ from: PAYMENT_SMS_SENDER, to: params.mobile, message: text })
        await logEvent('sms_sent', 'payment', params.betalningId, {
            to: normalizeSwedishMobile(params.mobile),
            type: 'receipt',
            familje_namn: params.familyName,
            summan: params.amount,
            betalat_till_datum: params.validUntil,
        })
        await logMessageSend({
            familyId: params.familyId ?? null,
            betalningId: params.betalningId,
            channel: 'sms',
            kind: 'receipt',
            recipient: normalizeSwedishMobile(params.mobile),
            subject: PAYMENT_SMS_SENDER,
            bodyPreview: text,
        })
        return { success: true }
    } catch (err: any) {
        return { success: false, error: err.message }
    }
}

export async function sendCelebrationSmsAction(input: {
    familyId: string
    mobile: string
    kind: 'birthday' | 'jubilee'
    personName: string
    familyName: string
    years?: number
}) {
    try {
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return { success: false as const, error: 'Ej inloggad' }
        const mobile = normalizeSwedishMobile(input.mobile)
        if (!mobile) return { success: false as const, error: 'Ogiltigt mobilnummer' }
        const text = input.kind === 'birthday'
            ? birthdaySmsText(input.personName)
            : jubileeSmsText(input.familyName, input.years ?? 1)
        await sendElksSms({ from: PAYMENT_SMS_SENDER, to: mobile, message: text })
        await logMessageSend({
            familyId: input.familyId,
            channel: 'sms',
            kind: input.kind,
            recipient: mobile,
            subject: PAYMENT_SMS_SENDER,
            bodyPreview: text,
        })
        await logEvent('sms_sent', 'family', input.familyId, {
            to: mobile,
            type: input.kind,
            familje_namn: input.familyName,
        })
        return { success: true as const }
    } catch (err: any) {
        return { success: false as const, error: err.message ?? 'Kunde inte skicka SMS' }
    }
}
