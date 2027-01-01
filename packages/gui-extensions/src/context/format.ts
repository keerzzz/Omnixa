export function createSessionContextFormatter(locale: string) {
  // The fields luxon's DATETIME_MED preset passed to Intl; output is identical.
  const dateTime = new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
  })

  const compact = new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 })

  const percent = (value: number | null | undefined) => (value == null ? "—" : value.toLocaleString(locale) + "%")

  return {
    percent,
    share(value: number | undefined, total: number | undefined) {
      if (value === undefined || !total) return undefined

      return percent(Math.round((value / total) * 1000) / 10)
    },
    compact(value: number | null | undefined) {
      return value == null ? "—" : compact.format(value)
    },
    number(value: number | null | undefined) {
      if (value === undefined) return "—"

      if (value === null) return "—"

      return value.toLocaleString(locale)
    },
    time(value: number | undefined) {
      if (!value) return "—"

      return dateTime.format(value)
    },
  }
}
