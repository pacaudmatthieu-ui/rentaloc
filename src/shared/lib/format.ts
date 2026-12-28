/** « 150 000 », « 1 200,50 € » → « 150000 », « 1200.50 » (\s couvre les espaces insécables) */
export function normalizeNumericInput(value: string): string {
  return value.replace(/[\s€]/g, '').replace(',', '.')
}

export function toNumber(value: string | undefined | null): number {
  if (!value) return 0
  const parsed = Number(normalizeNumericInput(String(value)))
  return Number.isFinite(parsed) ? parsed : 0
}

export function createCurrencyFormatter(locale: 'en' | 'fr'): Intl.NumberFormat {
  return new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-US', {
    style: 'currency',
    currency: 'EUR',
    maximumFractionDigits: 0,
  })
}

export function createPercentFormatter(locale: 'en' | 'fr'): Intl.NumberFormat {
  return new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-US', {
    style: 'percent',
    maximumFractionDigits: 1,
  })
}
