import type { CalculatedSimulation } from './detectBestScenario'
import type { ComparisonSimulation } from '../../../shared/types/comparison'
import type { SimulationFormValues } from '../../rental-investment/model/types'
import type { TaxRegime } from '../../../shared/types'
import { toNumber } from '../../../shared/lib/format'
import { computeYearlyTableData } from '../../rental-investment/lib/calculations'
import type { MarchandDeBiensValues } from '../../property-flip/model/types'
import { computeFlipResults } from '../../property-flip/lib/computeFlipResults'

export interface YearlyTaxData {
  year: number
  annualTax: number
  resaleTax?: number
  totalTax: number
  cashflowAfterTax: number
}

export interface TaxRegimeComparisonResult {
  hasDifferentRegimes: boolean
  regimes: Array<{
    simulationId: string
    simulationName: string
    taxRegime: TaxRegime
    taxRegimeLabel: string
    annualTax: number
    annualCashflowAfterTax: number
    netYield: number
    annualCashflow: number
    yearlyTaxData: YearlyTaxData[]
    totalTaxOverPeriod: number
    /** Trésorerie cumulée après impôts, revente comprise — absente en marchand de biens */
    cumulativeCash?: number
    resaleTax?: number
  }>
  bestRegime?: {
    simulationId: string
    taxRegime: TaxRegime
    taxRegimeLabel: string
    cumulativeCash: number
    /** Trésorerie cumulée en plus par rapport au régime le moins favorable */
    cashAdvantage: number
    leastFavourableLabel: string
    years: number
    /** Économie d'impôt face à ce même régime — absente si elle n'a pas de sens */
    taxSavings?: { amount: number; percent: number }
    /** SCI IS sans retrait : l'argent reste en société, avant impôt sur les dividendes */
    cashStaysInCompany: boolean
  }
  hasResaleSimulations: boolean
  hasPropertyFlippingSimulations: boolean
}

/**
 * Get tax regime label from regime code
 */
export function getTaxRegimeLabel(regime: TaxRegime, strings: Record<string, string>): string {
  const labels: Record<TaxRegime, string> = {
    none: strings.taxNone || 'No tax estimation',
    micro_foncier: strings.taxMicroFoncier || 'Micro-foncier',
    reel_foncier: strings.taxReelFoncier || 'Réel foncier',
    lmnp_micro_bic: strings.taxLmnpMicro || 'LMNP micro-BIC',
    lmnp_reel: strings.taxLmnpReel || 'LMNP réel',
    lmnp_reel_2027: strings.taxLmnpReel2027 || 'LMNP réel (règles 2027)',
    sci_ir: strings.taxSciIr || 'SCI IR',
    sci_is: strings.taxSciIs || 'SCI IS',
    bailleur_prive: strings.taxBailleurPrive || 'Bailleur Privé',
  }
  return labels[regime] || regime
}

/**
 * Impôts d'une opération marchand de biens (TVA nette + IS + flat tax sur
 * les dividendes) — via le moteur de calcul unique du panneau MDB.
 */
function calculatePropertyFlippingTaxes(
  flipData: MarchandDeBiensValues,
): { totalTax: number; vatTax: number; corporateTax: number; flatTax: number } {
  const flip = computeFlipResults(flipData)
  const vatTax = flip.tvaNette
  const corporateTax = flip.impotsSocietes
  const flatTax = flip.flatTax
  return { totalTax: vatTax + corporateTax + flatTax, vatTax, corporateTax, flatTax }
}

/** Champs qui font varier la trésorerie sans rapport avec le régime fiscal */
const SAME_PROJECT_FIELDS: (keyof SimulationFormValues)[] = [
  'purchasePrice', 'ownFunds', 'interestRate', 'loanDurationMonths', 'resalePrice', 'resaleHoldingMonths',
]

function isSameProject(a: SimulationFormValues, b: SimulationFormValues): boolean {
  return SAME_PROJECT_FIELDS.every((k) => toNumber(a[k] as string) === toNumber(b[k] as string))
}

/**
 * Meilleur régime = trésorerie cumulée après impôts la plus élevée, comme dans le
 * comparatif du panneau locatif. Rien n'est annoncé si les simulations ne sont pas
 * comparables (durées ou projets différents) ou si les premières sont à égalité.
 */
function findBestRegime(
  regimes: TaxRegimeComparisonResult['regimes'],
  dataById: Map<string, SimulationFormValues>,
): TaxRegimeComparisonResult['bestRegime'] {
  const candidates = regimes.flatMap((r) => {
    const data = dataById.get(r.simulationId)
    return data && r.taxRegime !== 'none' && r.cumulativeCash !== undefined
      ? [{ ...r, data, cumulativeCash: r.cumulativeCash }]
      : []
  })
  if (new Set(candidates.map((r) => r.taxRegime)).size < 2) return undefined

  const years = candidates[0].yearlyTaxData.length
  const comparable = candidates.every(
    (r) => r.yearlyTaxData.length === years && isSameProject(r.data, candidates[0].data),
  )
  if (!comparable) return undefined

  const ranked = [...candidates].sort((a, b) => b.cumulativeCash - a.cumulativeCash)
  const best = ranked[0]
  if (Math.round(best.cumulativeCash) === Math.round(ranked[1].cumulativeCash)) return undefined

  // Un impôt négatif (déficit imputé sur les autres revenus) fausserait le pourcentage
  const worst = ranked[ranked.length - 1]
  const taxGap = worst.totalTaxOverPeriod - best.totalTaxOverPeriod
  const taxSavings =
    best.totalTaxOverPeriod >= 0 && Math.round(taxGap) > 0
      ? { amount: taxGap, percent: (taxGap / worst.totalTaxOverPeriod) * 100 }
      : undefined

  return {
    simulationId: best.simulationId,
    taxRegime: best.taxRegime,
    taxRegimeLabel: best.taxRegimeLabel,
    cumulativeCash: best.cumulativeCash,
    cashAdvantage: best.cumulativeCash - worst.cumulativeCash,
    leastFavourableLabel: worst.taxRegimeLabel,
    years,
    taxSavings,
    cashStaysInCompany: best.taxRegime === 'sci_is' && !best.data.sciIsWithdrawFlatTax,
  }
}

/**
 * Compare tax regimes across simulations with temporal data and resale taxes
 */
export function compareTaxRegimes(
  calculatedSimulations: CalculatedSimulation[],
  originalSimulations: ComparisonSimulation[],
  strings: Record<string, string>,
): TaxRegimeComparisonResult {
  // Separate rental and property flipping simulations
  const rentalSimulations = calculatedSimulations.filter((sim) => sim.type === 'rental')
  const propertyFlippingSimulations = calculatedSimulations.filter((sim) => sim.type === 'property-flipping')
  
  const hasResaleSimulations = rentalSimulations.some((sim) => {
    const original = originalSimulations.find((s) => s.id === sim.id)
    if (!original || original.type !== 'rental') return false
    const rentalData = original.data as SimulationFormValues
    const resalePrice = toNumber(rentalData.resalePrice)
    const resaleHoldingMonths = toNumber(rentalData.resaleHoldingMonths)
    return resalePrice > 0 && resaleHoldingMonths > 0
  })

  // Extract tax regime information with yearly data
  const regimes = rentalSimulations
    .map((sim) => {
      const original = originalSimulations.find((s) => s.id === sim.id)
      if (!original || original.type !== 'rental') return null

      const rentalData = original.data as SimulationFormValues
      const calculated = sim.calculated
      
      if (!calculated || !('annualTax' in calculated)) return null

      // Calculate yearly tax data
      // Note: sciIsWithdrawFlatTax is now handled directly in computeYearlyTableData
      // based on the value stored in rentalData.sciIsWithdrawFlatTax
      const yearlyTableData = computeYearlyTableData(rentalData)
      
      const yearlyTaxData: YearlyTaxData[] = yearlyTableData.map((row) => ({
        year: row.year,
        annualTax: row.tax,
        resaleTax: row.saleTax > 0 ? row.saleTax : undefined,
        totalTax: row.tax + row.saleTax,
        cashflowAfterTax: row.cashDispo,
      }))

      const totalTaxOverPeriod = yearlyTaxData.reduce((sum, y) => sum + y.totalTax, 0)
      const resaleTax = yearlyTaxData.find((y) => y.resaleTax !== undefined)?.resaleTax

      return {
        simulationId: sim.id,
        simulationName: original.name,
        taxRegime: rentalData.taxRegime,
        taxRegimeLabel: getTaxRegimeLabel(rentalData.taxRegime, strings),
        annualTax: calculated.annualTax || 0,
        annualCashflowAfterTax: calculated.annualCashflowAfterTax || 0,
        netYield: calculated.netYield || 0,
        annualCashflow: calculated.annualCashflow || 0,
        yearlyTaxData,
        totalTaxOverPeriod,
        cumulativeCash: yearlyTaxData.reduce((sum, y) => sum + y.cashflowAfterTax, 0),
        resaleTax,
      }
    })
    .filter((r): r is NonNullable<typeof r> => r !== null)

  // Add property flipping simulations as special tax entries
  const flipRegimes = propertyFlippingSimulations
    .map((sim) => {
      const original = originalSimulations.find((s) => s.id === sim.id)
      if (!original || original.type !== 'property-flipping') return null

      const flipData = original.data as MarchandDeBiensValues
      const taxes = calculatePropertyFlippingTaxes(flipData)

      return {
        simulationId: sim.id,
        simulationName: original.name,
        taxRegime: 'none' as TaxRegime, // Property flipping doesn't use rental tax regimes
        taxRegimeLabel: strings.taxRegimeComparisonPropertyFlipping || strings.sectionMarchandDeBiens || 'Marchand de biens',
        annualTax: 0, // Not applicable for property flipping
        annualCashflowAfterTax: 0, // Not applicable
        netYield: 0,
        annualCashflow: 0,
        yearlyTaxData: [
          {
            year: 1,
            annualTax: 0,
            resaleTax: taxes.totalTax,
            totalTax: taxes.totalTax,
            cashflowAfterTax: 0,
          },
        ] as YearlyTaxData[],
        totalTaxOverPeriod: taxes.totalTax,
        resaleTax: taxes.totalTax,
      }
    })
    .filter((r): r is NonNullable<typeof r> => r !== null)

  // Combine rental and property flipping regimes
  const allRegimes = [...regimes, ...flipRegimes]

  // Check if there are different regimes (only for rental simulations)
  const uniqueRegimes = new Set(regimes.map((r) => r.taxRegime))

  const dataById = new Map(
    originalSimulations
      .filter((s) => s.type === 'rental')
      .map((s) => [s.id, s.data as SimulationFormValues]),
  )

  return {
    hasDifferentRegimes:
      allRegimes.length >= 2 && (uniqueRegimes.size > 1 || propertyFlippingSimulations.length > 0),
    regimes: allRegimes,
    bestRegime: findBestRegime(regimes, dataById),
    hasResaleSimulations,
    hasPropertyFlippingSimulations: propertyFlippingSimulations.length > 0,
  }
}
