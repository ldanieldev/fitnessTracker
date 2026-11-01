// Google calls the day's only sleep "main", so a nap on a night the tracker wasn't worn needs this floor.
const FULL_NIGHT_MINUTES = 180

export function isNap(session: { mainSleep: boolean; minutesAsleep: number }): boolean {
  return !session.mainSleep || session.minutesAsleep < FULL_NIGHT_MINUTES
}

export function formatNapLength(minutes: number): string {
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (!hours) return `${rest}m`
  return rest ? `${hours}h ${rest}m` : `${hours}h`
}
