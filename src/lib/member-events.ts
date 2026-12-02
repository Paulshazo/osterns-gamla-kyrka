import { addDays, differenceInCalendarYears, format, startOfDay } from "date-fns"
import { sv } from "date-fns/locale"
import { birthDateFromPersonnummer } from "@/lib/personnummer"
import { stockholmToday } from "@/lib/payment-period"

export type UpcomingPersonEvent = {
    familyId: string
    familyName: string
    personName: string
    mobile: string | null
    eventDate: Date
    label: string
    years?: number
    kind: "birthday" | "jubilee"
}

function nextOccurrence(month: number, day: number, from: Date): Date {
    const year = from.getFullYear()
    let next = new Date(year, month - 1, day)
    if (next < startOfDay(from)) next = new Date(year + 1, month - 1, day)
    return startOfDay(next)
}

export function upcomingBirthdays(
    families: Array<{
        id: string
        familje_namn: string
        make_namn?: string | null
        make_personnummer?: string | null
        hustru_namn?: string | null
        hustru_personnummer?: string | null
        mobil_nummer?: string | null
        uttrad_datum?: string | null
        barn?: Array<{ namn?: string | null; personnummer?: string | null }> | null
    }>,
    withinDays = 30,
    today = stockholmToday(),
): UpcomingPersonEvent[] {
    const end = addDays(startOfDay(today), withinDays)
    const events: UpcomingPersonEvent[] = []

    const push = (family: (typeof families)[number], name: string | null | undefined, pn: string | null | undefined) => {
        if (!name?.trim()) return
        const birth = birthDateFromPersonnummer(pn)
        if (!birth) return
        const next = nextOccurrence(birth.getMonth() + 1, birth.getDate(), today)
        if (next > end) return
        const turning = differenceInCalendarYears(next, birth)
        events.push({
            familyId: family.id,
            familyName: family.familje_namn,
            personName: name.trim(),
            mobile: family.mobil_nummer ?? null,
            eventDate: next,
            years: turning,
            label: format(next, "d MMM", { locale: sv }),
            kind: "birthday",
        })
    }

    for (const family of families) {
        if (family.uttrad_datum) continue
        push(family, family.make_namn, family.make_personnummer)
        push(family, family.hustru_namn, family.hustru_personnummer)
        for (const child of family.barn ?? []) {
            push(family, child.namn, child.personnummer)
        }
    }

    return events.sort((a, b) => a.eventDate.getTime() - b.eventDate.getTime() || a.personName.localeCompare(b.personName, "sv"))
}

export function upcomingJubilees(
    families: Array<{
        id: string
        familje_namn: string
        make_namn?: string | null
        hustru_namn?: string | null
        mobil_nummer?: string | null
        registreringsdatum?: string | null
        uttrad_datum?: string | null
    }>,
    withinDays = 30,
    today = stockholmToday(),
): UpcomingPersonEvent[] {
    const end = addDays(startOfDay(today), withinDays)
    const events: UpcomingPersonEvent[] = []

    for (const family of families) {
        if (family.uttrad_datum || !family.registreringsdatum) continue
        const registered = startOfDay(new Date(family.registreringsdatum))
        if (Number.isNaN(registered.getTime())) continue
        const next = nextOccurrence(registered.getMonth() + 1, registered.getDate(), today)
        if (next > end) continue
        const years = differenceInCalendarYears(next, registered)
        if (years < 1) continue
        const personName = family.make_namn || family.hustru_namn || family.familje_namn
        events.push({
            familyId: family.id,
            familyName: family.familje_namn,
            personName,
            mobile: family.mobil_nummer ?? null,
            eventDate: next,
            years,
            label: format(next, "d MMM", { locale: sv }),
            kind: "jubilee",
        })
    }

    return events.sort((a, b) => a.eventDate.getTime() - b.eventDate.getTime() || a.familyName.localeCompare(b.familyName, "sv"))
}

export function birthdaySmsText(name: string) {
    return `Grattis på födelsedagen ${name.trim()}! Önskar Österns Gamla Kyrka.`
}

export function jubileeSmsText(familyName: string, years: number) {
    return `Grattis till ${years} år som medlem, familjen ${familyName.trim()}! Önskar Österns Gamla Kyrka.`
}
