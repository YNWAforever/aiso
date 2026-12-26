import type { Workload } from './types'

/** A move only improves the open-item gap when it starts at two or more.
 * A missing owner always needs replacement. Never suggest adding to overdue work. */
export function suggestOwner(members: Workload[], ownerId: string) {
  const owner = members.find(person => person.id === ownerId)
  return members.filter(person => person.id !== ownerId && !person.overdue && !person.escalations &&
    (person.limit === null || person.open < person.limit) &&
    (!owner || person.open + 2 <= owner.open))
    .sort((a, b) => a.open - b.open || a.dueSoon - b.dueSoon || a.id.localeCompare(b.id))[0] ?? null
}
