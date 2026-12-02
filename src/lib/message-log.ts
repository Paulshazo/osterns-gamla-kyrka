import { createClient } from "@/utils/supabase/server"
import { getActiveOrgId } from "@/app/actions/org"

export type MessageKind = "receipt" | "reminder" | "birthday" | "jubilee" | "mailing"
export type MessageChannel = "email" | "sms"

export async function logMessageSend(input: {
    familyId?: string | null
    betalningId?: string | null
    channel: MessageChannel
    kind: MessageKind
    recipient?: string | null
    subject?: string | null
    bodyPreview?: string | null
}) {
    try {
        const supabase = await createClient()
        const { data: { user } } = await supabase.auth.getUser()
        const orgId = await getActiveOrgId()
        await supabase.from("message_sends").insert({
            organisation_id: orgId,
            family_id: input.familyId ?? null,
            betalning_id: input.betalningId ?? null,
            channel: input.channel,
            kind: input.kind,
            recipient: input.recipient ?? null,
            subject: input.subject ?? null,
            body_preview: input.bodyPreview?.slice(0, 280) ?? null,
            created_by: user?.id ?? null,
        })
    } catch {
        /* optional table / fire-and-forget */
    }
}
