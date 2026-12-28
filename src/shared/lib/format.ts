/** « 150 000 », « 1 200,50 € » → « 150000 », « 1200.50 » (\s couvre les espaces insécables) */
export function normalizeNumericInput(value: string): string {
  const v = value.replace(/[\s€]/g, '')
  // « 1.200,50 » ou « 1,200.50 » : le dernier séparateur est la virgule décimale
  if (v.includes('.') && v.includes(',')) {
    const decimal = Math.max(v.lastIndexOf('.'), v.lastIndexOf(','))
    return `${v.slice(0, decimal).replace(/[.,]/g, '')}.${v.slice(decimal + 1)}`
  }
  return v.replace(',', '.')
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
