import { isValidSmsSender, normalizeSwedishMobile } from "@/lib/sms"

const MISSING_KEY =
    "SMS är inte konfigurerat. Lägg ELKS_API_USERNAME och ELKS_API_PASSWORD i Vercel under Environment Variables och gör en ny deploy."

export async function sendElksSms(input: { from: string; to: string; message: string }) {
    const username = process.env.ELKS_API_USERNAME?.trim()
    const password = process.env.ELKS_API_PASSWORD?.trim()
    if (!username || !password) throw new Error(MISSING_KEY)

    const from = input.from.trim()
    if (!isValidSmsSender(from)) {
        throw new Error("Avsändarnamnet måste vara 3–11 bokstäver eller siffror och börja med en bokstav.")
    }
    const to = normalizeSwedishMobile(input.to)
    if (!to) throw new Error("Mobilnumret är inte ett giltigt svenskt mobilnummer.")
    const message = input.message.trim()
    if (!message) throw new Error("Skriv meddelandet.")
    if (message.length > 1000) throw new Error("Meddelandet är för långt.")

    const res = await fetch("https://api.46elks.com/a1/sms", {
        method: "POST",
        headers: {
            Authorization: `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`,
            "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ from, to, message }),
    })
    if (!res.ok) {
        throw new Error("SMS kunde inte skickas. Kontrollera 46elks-kontot och mobilnumret.")
    }
    return res.json() as Promise<{ id?: string }>
}
