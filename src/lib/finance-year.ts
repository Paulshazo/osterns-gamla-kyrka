/** Helpers for year filtering on intäkter / utgifter (via `datum`). */

export type YearFilter = number | "all"

export function currentFinanceYear(now = new Date()): number {
    return now.getFullYear()
}

/** Years newest-first: next year through ten years back. */
export function financeYearOptions(now = new Date()): number[] {
    const current = currentFinanceYear(now)
    const years: number[] = []
    for (let y = current + 1; y >= current - 10; y -= 1) years.push(y)
    return years
}

export function yearDateBounds(year: number): { from: string; to: string } {
    return {
        from: `${year}-01-01`,
        to: `${year}-12-31`,
    }
}
