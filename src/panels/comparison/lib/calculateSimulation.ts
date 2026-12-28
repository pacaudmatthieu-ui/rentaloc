import type { ComparisonSimulation } from '../../../shared/types/comparison'
import { toNumber } from '../../../shared/lib/format'
import { calculateResults } from '../../rental-investment/lib/calculations'
import type { SimulationFormValues } from '../../rental-investment/model/types'
import { computeFlipResults } from '../../property-flip/lib/computeFlipResults'
import type { MarchandDeBiensValues } from '../../property-flip/model/types'
import type { CalculatedSimulation } from './detectBestScenario'

function calculateRental(values: SimulationFormValues): CalculatedSimulation['calculated'] {
  const results = calculateResults(values)
  // Mensualité assurance comprise : le moteur donne le crédit payé sur l'année
  // de référence, qui peut compter moins de 12 échéances en fin de prêt
  const loanMonths = Math.max(toNumber(values.loanDurationMonths), 1)
  const monthsPaid = Math.min(12, loanMonths - (results.referenceYear - 1) * 12)
  // Sans estimation fiscale, l'impôt est inconnu, pas nul
  const hasTax = values.taxRegime !== 'none'
  return {
    ...results,
    annualTax: hasTax ? results.annualTax : undefined,
    annualCashflowAfterTax: hasTax ? results.annualCashflowAfterTax : undefined,
    monthlyPayment: monthsPaid > 0 ? results.annualLoanAndInsurance / monthsPaid : 0,
  }
}

function calculateFlip(values: MarchandDeBiensValues): CalculatedSimulation['calculated'] {
  const flip = computeFlipResults(values)
  const marginRatio =
    flip.totalCostForMarge > 0 ? flip.margeNetteAvantIS / flip.totalCostForMarge : 0
  return {
    margin: flip.margePercent ?? 0,
    totalProfit: flip.margeNetteAvantIS,
    netProfit: flip.beneficesNets,
    totalCost: flip.totalCostForMarge,
    totalResale: flip.totalRevente,
    financialCost: flip.financialCost,
    loanAmount: flip.financementAmount,
    monthlyPayment: flip.monthlyPayment,
    annualizedReturn: (Math.pow(1 + marginRatio, 12 / flip.durationMonths) - 1) * 100,
  }
}

/** Indicateurs d'une simulation comparée, via les moteurs de calcul des deux panneaux */
export function calculateSimulation(sim: ComparisonSimulation): CalculatedSimulation {
  try {
    return {
      ...sim,
      calculated:
        sim.type === 'rental'
          ? calculateRental(sim.data as SimulationFormValues)
          : calculateFlip(sim.data as MarchandDeBiensValues),
    }
  } catch {
    return { ...sim, calculated: null }
  }
}
