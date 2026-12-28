import { describe, expect, it } from 'vitest'
import { STRINGS } from '../../../shared/i18n/strings'
import type { ComparisonSimulation } from '../../../shared/types/comparison'
import { computeYearlyTableData } from '../../rental-investment/lib/calculations'
import { RENTAL_PRESETS } from '../../rental-investment/model/presets'
import type { SimulationFormValues } from '../../rental-investment/model/types'
import { computeFlipResults } from '../../property-flip/lib/computeFlipResults'
import { MB_INITIAL } from '../../property-flip/model/types'
import { calculateSimulation } from './calculateSimulation'
import { compareStrategies, getStrategyExplanation } from './compareStrategies'
import { compareTaxRegimes } from './compareTaxRegimes'
import { detectBestScenario } from './detectBestScenario'

const preset = RENTAL_PRESETS[0].values

function rental(id: string, overrides: Partial<SimulationFormValues> = {}): ComparisonSimulation {
  return { id, name: id, type: 'rental', createdAt: 0, data: { ...preset, ...overrides } }
}

function flip(id: string, resalePrice: string): ComparisonSimulation {
  return {
    id,
    name: id,
    type: 'property-flipping',
    createdAt: 0,
    data: { ...MB_INITIAL, apartments: [{ ...MB_INITIAL.apartments[0], resalePrice }] },
  }
}

const best = (sims: ComparisonSimulation[], criteria: Parameters<typeof detectBestScenario>[1]) =>
  detectBestScenario(sims.map(calculateSimulation), criteria)

const strategies = (sims: ComparisonSimulation[]) =>
  compareStrategies(sims.map(calculateSimulation), sims).profitabilityComparison!

const regimes = (sims: ComparisonSimulation[]) =>
  compareTaxRegimes(sims.map(calculateSimulation), sims, STRINGS.fr)

const cumulativeCash = (sim: ComparisonSimulation) =>
  computeYearlyTableData(sim.data as SimulationFormValues).reduce((s, r) => s + r.cashDispo, 0)

describe('indicateurs par simulation', () => {
  it('marchand de biens : le bénéfice net est bien après IS', () => {
    const sim = flip('f', '300000')
    const r = computeFlipResults(sim.data as typeof MB_INITIAL)
    const c = calculateSimulation(sim).calculated!
    expect(c.totalProfit).toBe(r.margeNetteAvantIS)
    expect(c.netProfit).toBe(r.beneficesNets)
    expect(c.netProfit!).toBeLessThan(c.totalProfit!)
  })

  it('locatif : mensualité calculée, assurance comprise', () => {
    const sim = rental('r', {
      purchasePrice: '100000', notaryFeesOverride: '0', agencyFees: '', renovationBudget: '', furnitureBudget: '',
      loanFees: '', guaranteeFees: '', ownFunds: '0', interestRate: '3', insuranceRate: '0.36',
      loanDurationMonths: '240', deferralMonths: '0', deferralType: 'none',
    })
    const c = calculateSimulation(sim).calculated!
    // 100 000 € à 3 % sur 20 ans = 554,60 € + 30 € d'assurance
    expect(c.monthlyPayment).toBeCloseTo(584.6, 1)
  })

  it('sans estimation fiscale, l’impôt est inconnu et non nul', () => {
    const c = calculateSimulation(rental('r', { taxRegime: 'none' })).calculated!
    expect(c.annualTax).toBeUndefined()
    expect(c.annualCashflowAfterTax).toBeUndefined()
  })
})

describe('detectBestScenario', () => {
  it('égalité sur la rentabilité nette entre régimes : pas de gagnant', () => {
    const r = best([rental('a', { taxRegime: 'lmnp_reel' }), rental('b', { taxRegime: 'sci_is' })], 'netYield')!
    expect(r.bestSimulationIds).toEqual([])
    expect(r.noWinner).toBe('tie')
  })

  it('un critère absent d’un type ne désigne pas l’autre type gagnant', () => {
    for (const criteria of ['annualCashflow', 'margin', 'annualTax'] as const) {
      const r = best([rental('r'), flip('f', '300000')], criteria)!
      expect(r.bestSimulationIds).toEqual([])
      expect(r.noWinner).toBe('not_comparable')
    }
  })

  it('classe les mensualités, la plus basse gagne', () => {
    const r = best([rental('court', { loanDurationMonths: '180' }), rental('long', { loanDurationMonths: '300' })], 'monthlyPayment')!
    expect(r.bestSimulationIds).toEqual(['long'])
  })

  it('signale quand même la meilleure simulation est négative', () => {
    const r = best([rental('a', { monthlyRent: '100' }), rental('b', { monthlyRent: '150' })], 'annualCashflow')!
    expect(r.bestSimulationIds).toEqual(['b'])
    expect(r.allNegative).toBe(true)
  })
})

describe('compareStrategies', () => {
  const percent = new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: 1 })

  it('deux projets perdants : aucun n’est « le plus rentable »', () => {
    const c = strategies([rental('r', { monthlyRent: '0' }), flip('f', '100000')])
    expect(c.moreProfitable).toBe('none')
    expect(getStrategyExplanation(c, STRINGS.fr, percent)).toContain('Aucun des deux projets')
  })

  it('un seul projet rentable l’emporte, avec une explication dans chaque langue', () => {
    const c = strategies([rental('r', { monthlyRent: '0' }), flip('f', '300000')])
    expect(c.moreProfitable).toBe('flip')
    expect(getStrategyExplanation(c, STRINGS.fr, percent)).toContain('achat-revente')
    expect(getStrategyExplanation(c, STRINGS.en, percent)).toContain('annualized return of the flip')
    expect(strategies([rental('r'), flip('f', '100000')]).moreProfitable).toBe('rental')
  })
})

describe('compareTaxRegimes', () => {
  const ALL = ['reel_foncier', 'lmnp_micro_bic', 'lmnp_reel', 'sci_is'] as const

  it('retient la trésorerie cumulée après impôts la plus élevée', () => {
    const sims = ALL.map((taxRegime) => rental(taxRegime, { ...RENTAL_PRESETS[2].values, taxRegime }))
    const { bestRegime } = regimes(sims)
    expect(bestRegime!.taxRegime).toBe('sci_is')
    const cash = sims.map(cumulativeCash)
    expect(bestRegime!.cumulativeCash).toBeCloseTo(Math.max(...cash), 6)
    expect(bestRegime!.cashAdvantage).toBeCloseTo(Math.max(...cash) - Math.min(...cash), 6)
  })

  it('ne retient pas le régime le moins imposé s’il laisse moins de trésorerie', () => {
    // LMNP réel : impôt plus bas, mais 3 000 €/an de comptabilité que le micro-BIC ne paie pas
    const micro = rental('micro', { taxRegime: 'lmnp_micro_bic', annualAccountingFees: '3000' })
    const reel = rental('reel', { taxRegime: 'lmnp_reel', annualAccountingFees: '3000' })
    const r = regimes([micro, reel])
    const tax = (id: string) => r.regimes.find((x) => x.simulationId === id)!.totalTaxOverPeriod
    expect(tax('reel')).toBeLessThan(tax('micro'))
    expect(r.bestRegime!.simulationId).toBe('micro')
    expect(r.bestRegime!.taxSavings).toBeUndefined()
  })

  it('exclut « sans estimation » et le marchand de biens', () => {
    expect(regimes([rental('a', { taxRegime: 'none' }), rental('b', { taxRegime: 'lmnp_reel' })]).bestRegime).toBeUndefined()
    expect(regimes([rental('a', { taxRegime: 'lmnp_reel' }), flip('f', '300000')]).bestRegime).toBeUndefined()
    const mixed = regimes([
      rental('none', { taxRegime: 'none' }),
      rental('micro', { taxRegime: 'lmnp_micro_bic' }),
      rental('reel', { taxRegime: 'lmnp_reel' }),
      flip('f', '100000'),
    ])
    expect(['micro', 'reel']).toContain(mixed.bestRegime!.simulationId)
  })

  it('n’annonce rien si les durées ou les projets diffèrent, ou en cas de même régime', () => {
    const micro = rental('a', { taxRegime: 'lmnp_micro_bic' })
    expect(regimes([micro, rental('b', { taxRegime: 'lmnp_reel', loanDurationMonths: '120' })]).bestRegime).toBeUndefined()
    expect(regimes([micro, rental('b', { taxRegime: 'lmnp_reel', purchasePrice: '999000' })]).bestRegime).toBeUndefined()
    expect(regimes([micro, rental('b', { taxRegime: 'lmnp_micro_bic' })]).bestRegime).toBeUndefined()
  })

  it('égalité entre les deux premiers : pas de meilleur régime', () => {
    // Studio : LMNP réel et SCI IS à 0 € d'impôt, même trésorerie
    const r = regimes([rental('a', { taxRegime: 'lmnp_reel' }), rental('b', { taxRegime: 'sci_is' })])
    expect(r.bestRegime).toBeUndefined()
  })

  it('un impôt négatif n’est pas présenté comme une économie de plus de 100 %', () => {
    // T2 en bailleur privé : déficit imputé sur les autres revenus, total −2 239 €
    const t2 = RENTAL_PRESETS[1].values
    const r = regimes([
      rental('prive', { ...t2, taxRegime: 'bailleur_prive' }),
      rental('micro', { ...t2, taxRegime: 'lmnp_micro_bic' }),
    ])
    expect(r.regimes[0].totalTaxOverPeriod).toBeLessThan(0)
    expect(r.bestRegime!.simulationId).toBe('prive')
    expect(r.bestRegime!.taxSavings).toBeUndefined()
  })

  it('économie d’impôt affichée quand elle a un sens', () => {
    const r = regimes([rental('a', { taxRegime: 'lmnp_reel_2027' }), rental('b', { taxRegime: 'lmnp_micro_bic' })])
    expect(r.bestRegime!.taxSavings!.percent).toBeGreaterThan(0)
    expect(r.bestRegime!.taxSavings!.percent).toBeLessThanOrEqual(100)
  })
})
