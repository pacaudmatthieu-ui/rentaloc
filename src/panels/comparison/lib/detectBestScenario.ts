export type ComparisonCriteria =
  | 'netYield'
  | 'grossYield'
  | 'annualCashflow'
  | 'margin'
  | 'totalProfit'
  | 'totalCost'
  | 'annualTax'
  | 'annualCashflowAfterTax'
  | 'monthlyPayment'
  | 'loanAmount'

export interface CalculatedSimulation {
  id: string
  name: string
  type: 'rental' | 'property-flipping'
  calculated: {
    grossYield?: number
    netYield?: number
    annualCashflow?: number
    margin?: number
    /** Marchand de biens : marge nette avant IS */
    totalProfit?: number
    /** Marchand de biens : bénéfice net après IS */
    netProfit?: number
    totalCost?: number
    annualTax?: number
    annualCashflowAfterTax?: number
    monthlyPayment?: number
    loanAmount?: number
    financialCost?: number
    totalResale?: number
    monthlyCashflow?: number
    annualizedReturn?: number
  } | null
}

export interface BestScenarioResult {
  /** Vide quand aucun gagnant ne peut être annoncé (voir noWinner) */
  bestSimulationIds: string[]
  metric: ComparisonCriteria
  /** null quand le critère n'existe pas pour toutes les simulations */
  value: number | null
  /** 'tie' : égalité ; 'not_comparable' : critère absent d'au moins une simulation */
  noWinner?: 'tie' | 'not_comparable'
  /** Même la meilleure simulation est négative sur ce critère : « la moins négative » */
  allNegative: boolean
}

const LOWER_IS_BETTER: ComparisonCriteria[] = ['totalCost', 'annualTax', 'monthlyPayment', 'loanAmount']

/** Valeur telle qu'affichée (0,1 % ou 1 €) : deux chiffres identiques à l'écran sont à égalité */
function toDisplayedValue(criteria: ComparisonCriteria, value: number): number {
  if (criteria === 'netYield' || criteria === 'grossYield') return Math.round(value * 1000)
  if (criteria === 'margin') return Math.round(value * 10)
  return Math.round(value)
}

/**
 * Detect the best scenario based on comparison criteria
 */
export function detectBestScenario(
  simulations: CalculatedSimulation[],
  criteria: ComparisonCriteria,
): BestScenarioResult | null {
  const metricValues = simulations.map((sim) => ({ id: sim.id, value: getMetricValue(sim, criteria) }))
  const validValues = metricValues.filter(
    (v): v is { id: string; value: number } => v.value !== null && Number.isFinite(v.value),
  )
  if (validValues.length === 0) return null

  // Un critère propre à un type de projet ne départage pas les deux types
  if (validValues.length < metricValues.length) {
    return { bestSimulationIds: [], metric: criteria, value: null, noWinner: 'not_comparable', allNegative: false }
  }

  const lowerIsBetter = LOWER_IS_BETTER.includes(criteria)
  const values = validValues.map((v) => v.value)
  const bestValue = lowerIsBetter ? Math.min(...values) : Math.max(...values)
  const best = validValues.filter(
    (v) => toDisplayedValue(criteria, v.value) === toDisplayedValue(criteria, bestValue),
  )
  const isTie = best.length > 1

  return {
    bestSimulationIds: isTie ? [] : best.map((v) => v.id),
    metric: criteria,
    value: bestValue,
    noWinner: isTie ? 'tie' : undefined,
    allNegative: !lowerIsBetter && toDisplayedValue(criteria, bestValue) < 0,
  }
}

/**
 * Get metric value from calculated simulation
 */
function getMetricValue(
  sim: CalculatedSimulation,
  criteria: ComparisonCriteria,
): number | null {
  if (!sim.calculated) return null

  switch (criteria) {
    case 'netYield':
      return sim.calculated.netYield ?? null
    case 'grossYield':
      return sim.calculated.grossYield ?? null
    case 'annualCashflow':
      return sim.calculated.annualCashflow ?? null
    case 'margin':
      return sim.calculated.margin ?? null
    case 'totalProfit':
      return sim.calculated.totalProfit ?? null
    case 'totalCost':
      return sim.calculated.totalCost ?? null
    case 'annualTax':
      return sim.calculated.annualTax ?? null
    case 'annualCashflowAfterTax':
      return sim.calculated.annualCashflowAfterTax ?? null
    case 'monthlyPayment':
      return sim.calculated.monthlyPayment ?? null
    case 'loanAmount':
      return sim.calculated.loanAmount ?? null
    default:
      return null
  }
}

/**
 * Get default criteria based on simulation type
 */
export function getDefaultCriteria(
  simulations: CalculatedSimulation[],
): ComparisonCriteria {
  // If all simulations are rental, use netYield
  const allRental = simulations.every((sim) => sim.type === 'rental')
  if (allRental) return 'netYield'

  // If all simulations are property flipping, use margin
  const allFlip = simulations.every((sim) => sim.type === 'property-flipping')
  if (allFlip) return 'margin'

  // Types mélangés : aucun critère de rentabilité commun, la section « stratégies » compare
  return 'annualCashflow'
}
