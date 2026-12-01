export type MailingMode = "all" | "selected"

export function hasValidEmail(value: string | null | undefined) {
    return Boolean(value && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()))
}

/** Everyone the channel can reach, checked. Used when the user starts picking recipients. */
export function selectionForReachable<T extends { id: string }>(
    contacts: T[],
    canReach: (contact: T) => boolean,
) {
    const next: Record<string, boolean> = {}
    for (const contact of contacts) {
        if (canReach(contact)) next[contact.id] = true
    }
    return next
}

/** Everyone with a valid address, checked. Used when the user starts picking recipients. */
export function selectionForAllWithEmail(contacts: { id: string; mail: string | null }[]) {
    return selectionForReachable(contacts, contact => hasValidEmail(contact.mail))
}

/**
 * "Alla med e-post" shows every valid address as checked, but that choice is not
 * stored until the user switches to picking individuals. Carry those checks over
 * so the list is not empty when they arrive.
 */
export function selectionAfterModeChange<T extends { id: string }>(
    mode: MailingMode,
    nextMode: MailingMode,
    contacts: T[],
    selected: Record<string, boolean>,
    canReach: (contact: T) => boolean,
) {
    if (nextMode === "selected" && mode === "all") {
        return selectionForReachable(contacts, canReach)
    }
    return selected
}

/** Unchecking one person in the all-selected list keeps everyone else selected. */
export function selectionAfterToggle<T extends { id: string }>(
    mode: MailingMode,
    contacts: T[],
    selected: Record<string, boolean>,
    id: string,
    canReach: (contact: T) => boolean,
) {
    const base = mode === "all" ? selectionForReachable(contacts, canReach) : selected
    return { ...base, [id]: !base[id] }
}
