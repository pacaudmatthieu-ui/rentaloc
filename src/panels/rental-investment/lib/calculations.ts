import type { TaxRegime } from '../../../shared/types'
import { toNumber } from '../../../shared/lib/format'
import {
  LAND_PERCENT,
  FURNITURE_DEPRECIATION_RATE,
  BAILLEUR_PRIVE_BUILDING_RATE,
  BAILLEUR_PRIVE_DEDUCTION_CAP_EUR,
  DEFAULT_BUILDING_RATE_PERCENT,
  LMNP_2027_BUILDING_RATE_CAP,
  LMNP_2027_BUILDING_CAP_EUR,
  DEFAULT_LOAN_MONTHS,
  MAX_DURATION_MONTHS,
} from './constants'

/** LMNP au réel, règles actuelles ou règles 2027 (mêmes charges : CFE, comptable, frais année 1) */
function isLmnpReel(regime: TaxRegime): boolean {
  return regime === 'lmnp_reel' || regime === 'lmnp_reel_2027'
}
import {
  FLAT_TAX_RATE,
  MICRO_FONCIER_ABATTEMENT,
  MICRO_FONCIER_CAP,
  MICRO_BIC_ABATTEMENT,
  MICRO_BIC_CAP,
  DEFICIT_FONCIER_GLOBAL_CAP,
  DEFICIT_CARRYFORWARD_YEARS,
  IS_DEFICIT_FREE_CAP,
  PV_ACQUISITION_FEES_FLAT_RATE,
  PV_WORKS_FLAT_RATE,
  SOCIAL_CHARGES_IMMO_RATE,
  SOCIAL_CHARGES_LMNP_RATE,
  computeIS,
  computePVParticuliers,
} from '../../../entities/finance/fiscal'
import type { ChargesBreakdown, YearlyChartPoint } from '../../../shared/types/chart'
import type { SimulationFormValues, SimulationResults } from '../model/types'

function getNotaryFees(purchasePrice: number, reducedNotaryFees?: boolean, notaryFeesOverride?: string): number {
  if (notaryFeesOverride && notaryFeesOverride.trim() !== '') {
    return toNumber(notaryFeesOverride)
  }
  return purchasePrice * (reducedNotaryFees ? 0.03 : 0.08)
}

/**
 * Prélèvements sociaux selon le régime : 18,6 % en meublé, 17,2 % en location nue.
 * Une saisie vide ou égale à l'un des deux taux légaux suit le régime (les
 * simulations enregistrées contiennent 17,2 % quel que soit le régime).
 */
export function resolveSocialChargesRate(value: string | undefined, regime: TaxRegime): number {
  const legal =
    isLmnpReel(regime) || regime === 'lmnp_micro_bic'
      ? SOCIAL_CHARGES_LMNP_RATE
      : SOCIAL_CHARGES_IMMO_RATE
  const typed = (value ?? '').trim()
  if (typed === '') return legal
  const rate = toNumber(typed) / 100
  const isLegalRate = [SOCIAL_CHARGES_LMNP_RATE, SOCIAL_CHARGES_IMMO_RATE].some(
    (r) => Math.abs(r - rate) < 1e-6,
  )
  return isLegalRate ? legal : rate
}

/** Location nue au réel : seuls régimes où les travaux se déduisent des loyers */
function isFoncierReel(regime: TaxRegime): boolean {
  return regime === 'reel_foncier' || regime === 'sci_ir'
}

/** Projet de revente renseigné : il faut une durée ET un prix */
export function hasResaleProject(values: SimulationFormValues): boolean {
  return toNumber(values.resalePrice) > 0 && toNumber(values.resaleHoldingMonths) > 0
}

/** Part amortie l'année donnée, en linéaire : s'arrête une fois 100 % de la valeur amortie */
function linearShare(rate: number, yearIndex: number): number {
  return Math.max(0, Math.min(rate, 1 - rate * yearIndex))
}

export type YearDepreciation = {
  /** Frais d'acquisition passés en charges l'année 1 (option LMNP réel / SCI IS) */
  acquisitionFees: number
  /** Amortissement calculé (bâti, travaux, mobilier), avant toute limite */
  total: number
  /** Parts déductibles suivies à part : elles sont traitées différemment à la revente */
  deductibleAcquisition: number
  deductibleWorks: number
  /** Amortissement que la loi permet de déduire (bâti, travaux, mobilier) */
  deductible: number
}

/**
 * Amortissements comptables de l'année (bâti + mobilier).
 * `total` est l'amortissement calculé ; `deductible` est ce que la loi permet de
 * déduire (inférieur au calculé seulement en LMNP réel règles 2027).
 * NB : les frais d'acquisition passés en charges l'année 1 (option LMNP réel / SCI IS)
 * ne sont PAS des amortissements — ils sont retournés à part (`acquisitionFees`)
 * et traités comme des charges déductibles par le moteur fiscal.
 */
export function computeDepreciationForYear(
  purchasePrice: number,
  notaryFees: number,
  agencyFees: number,
  renovationBudget: number,
  furnitureBudget: number,
  taxRegime: TaxRegime,
  yearIndex: number,
  feesAmortizeYear1: boolean,
  buildingRate: number = DEFAULT_BUILDING_RATE_PERCENT / 100,
): YearDepreciation {
  const useFeesYear1 =
    feesAmortizeYear1 && (isLmnpReel(taxRegime) || taxRegime === 'sci_is')

  let acquisition = 0
  let works = 0
  let furniture = 0
  // Part du bâti que la loi permet de déduire
  let deductibleShare = 1

  switch (taxRegime) {
    case 'lmnp_reel':
    case 'lmnp_reel_2027':
    case 'sci_is': {
      // Le terrain n'est pas amortissable ; il ne concerne que le prix d'achat, pas les travaux
      const acquisitionBase =
        (purchasePrice + (useFeesYear1 ? 0 : notaryFees + agencyFees)) * (1 - LAND_PERCENT)
      const share = linearShare(buildingRate, yearIndex)
      acquisition = acquisitionBase * share
      works = renovationBudget * share
      furniture = furnitureBudget * linearShare(FURNITURE_DEPRECIATION_RATE, yearIndex)
      if (taxRegime === 'lmnp_reel_2027' && share > 0) {
        // LF 2027 : bâti déductible dans la limite de 2,5 %/an de la base hors
        // terrain ET de 10 000 €/an par foyer. Le mobilier n'est pas visé par le
        // texte (« l'amortissement de ces locaux ») : il reste amorti normalement.
        const building = acquisition + works
        const cap = Math.min(
          (acquisitionBase + renovationBudget) * LMNP_2027_BUILDING_RATE_CAP,
          LMNP_2027_BUILDING_CAP_EUR,
        )
        if (building > cap) deductibleShare = cap / building
      }
      break
    }
    case 'bailleur_prive': {
      const share = linearShare(BAILLEUR_PRIVE_BUILDING_RATE, yearIndex)
      acquisition = purchasePrice * (1 - LAND_PERCENT) * share
      works = renovationBudget * share
      const building = acquisition + works
      if (building > BAILLEUR_PRIVE_DEDUCTION_CAP_EUR) {
        deductibleShare = BAILLEUR_PRIVE_DEDUCTION_CAP_EUR / building
      }
      break
    }
    default:
      // Pas d'amortissement en location nue (réel foncier, SCI IR) ni en micro
      break
  }

  const deductibleAcquisition = acquisition * deductibleShare
  const deductibleWorks = works * deductibleShare
  return {
    acquisitionFees: useFeesYear1 && yearIndex === 0 ? notaryFees + agencyFees : 0,
    total: acquisition + works + furniture,
    deductibleAcquisition,
    deductibleWorks,
    deductible: deductibleAcquisition + deductibleWorks + furniture,
  }
}

export type AmortizationSchedule = {
  /** Intérêts courus (y compris capitalisés pendant un différé total) — base fiscale IS */
  interestPerYear: number[]
  /** Intérêts effectivement décaissés — base fiscale des régimes IR (comptabilité de caisse) */
  interestPaidPerYear: number[]
  principalPerYear: number[]
  paymentPerYear: number[]
  balanceEndOfYear: number[]
  loanDurationYears: number
}

/**
 * Calcule le tableau d'amortissement avec support du différé bancaire.
 * - Différé total : pas de paiement pendant le différé, intérêts capitalisés.
 * - Différé partiel : paiement des intérêts uniquement pendant le différé.
 */
export function computeAmortizationSchedule(
  loanAmount: number,
  months: number,
  monthlyRate: number,
  deferralMonths: number,
  deferralType: 'none' | 'partial' | 'total',
): AmortizationSchedule {
  const effectiveDeferral = Math.min(deferralMonths, Math.max(0, months - 1))
  const amortizationMonths = months - effectiveDeferral

  const numYears = Math.max(1, Math.ceil(months / 12))
  const interestPerYear: number[] = new Array(numYears).fill(0)
  const interestPaidPerYear: number[] = new Array(numYears).fill(0)
  const principalPerYear: number[] = new Array(numYears).fill(0)
  const paymentPerYear: number[] = new Array(numYears).fill(0)
  const balanceEndOfYear: number[] = new Array(numYears).fill(0)

  if (loanAmount <= 0) {
    return {
      interestPerYear,
      interestPaidPerYear,
      principalPerYear,
      paymentPerYear,
      balanceEndOfYear,
      loanDurationYears: numYears,
    }
  }

  let balance = loanAmount

  if (deferralType === 'total' && effectiveDeferral > 0) {
    for (let m = 0; m < effectiveDeferral; m++) {
      balance += balance * monthlyRate
    }
  }

  let monthlyPayment = 0
  if (monthlyRate > 0 && amortizationMonths > 0) {
    const factor = Math.pow(1 + monthlyRate, amortizationMonths)
    monthlyPayment = (balance * monthlyRate * factor) / (factor - 1)
  } else if (amortizationMonths > 0) {
    monthlyPayment = balance / amortizationMonths
  }

  balance = loanAmount

  for (let m = 0; m < months; m++) {
    const interest = balance * monthlyRate
    let principal = 0
    let payment = 0
    let interestPaid = interest

    if (m < effectiveDeferral) {
      if (deferralType === 'total') {
        // Intérêts capitalisés : courus mais non décaissés
        principal = 0
        payment = 0
        interestPaid = 0
        balance += interest
      } else {
        principal = 0
        payment = interest
      }
    } else {
      if (monthlyRate === 0) {
        const remainingMonths = months - m
        principal = balance / Math.max(remainingMonths, 1)
      } else {
        principal = monthlyPayment - interest
      }
      payment = principal + interest
      balance -= principal
    }

    const yearIndex = Math.floor(m / 12)
    interestPerYear[yearIndex] += interest
    interestPaidPerYear[yearIndex] += interestPaid
    principalPerYear[yearIndex] += principal
    paymentPerYear[yearIndex] += payment
    if (m % 12 === 11 || m === months - 1) {
      balanceEndOfYear[yearIndex] = Math.abs(balance) < 0.005 ? 0 : balance
    }
  }

  return {
    interestPerYear,
    interestPaidPerYear,
    principalPerYear,
    paymentPerYear,
    balanceEndOfYear,
    loanDurationYears: numYears,
  }
}

// ---------------------------------------------------------------------------
// Entrées normalisées — parsing unique partagé par tous les calculs
// ---------------------------------------------------------------------------

type EngineInputs = {
  purchasePrice: number
  notaryFees: number
  agencyFees: number
  renovationBudget: number
  furnitureBudget: number
  ownFunds: number
  loanFees: number
  guaranteeFees: number
  totalCost: number
  loanAmount: number
  loanDurationMonths: number
  /** Mois de différé réellement appliqués (0 sans prêt ou sans différé) */
  deferralMonths: number
  /** Échéance mensuelle hors assurance pendant le différé */
  deferralMonthlyPayment: number
  schedule: AmortizationSchedule
  monthlyInsurance: number
  monthlyRent: number
  monthlyRecoverableCharges: number
  vacancyRate: number
  rentRevaluationRate: number
  annualPropertyTax: number
  annualNonRecoverableCharges: number
  annualManagementPercent: number
  annualMaintenance: number
  annualInsurancePNO: number
  otherAnnualExpenses: number
  marginalTaxRate: number
  socialChargesRate: number
  tmiPlusSocial: number
  taxRegime: TaxRegime
  feesAmortizeYear1: boolean
  /** SCI IS : appliquer la flat tax sur le boni retiré à la revente */
  withdrawFlatTax: boolean
  interestRate: number
  /** Revalorisation annuelle des charges (taxe foncière, copro, entretien…) */
  chargesRevaluationRate: number
  /** Frais de revente (agence, diagnostics) en fraction du prix de vente */
  resaleFeesRate: number
  /** CFE annuelle (meublé / SCI IS), exonérée l'année d'acquisition */
  annualCFE: number
  /** Frais de comptabilité annuels (LMNP réel, SCI IS) */
  annualAccountingFees: number
  /** Taux d'amortissement du bâti en LMNP réel et SCI IS (fraction) */
  buildingRate: number
}

function parseInputs(values: SimulationFormValues): EngineInputs {
  const purchasePrice = toNumber(values.purchasePrice)
  const notaryFees = getNotaryFees(purchasePrice, values.reducedNotaryFees, values.notaryFeesOverride)
  const agencyFees = toNumber(values.agencyFees)
  const renovationBudget = toNumber(values.renovationBudget)
  const furnitureBudget = toNumber(values.furnitureBudget)
  const interestRate = toNumber(values.interestRate) / 100
  const insuranceRate = toNumber(values.insuranceRate) / 100
  const loanDurationMonths = Math.max(
    Math.min(Math.round(toNumber(values.loanDurationMonths)) || DEFAULT_LOAN_MONTHS, MAX_DURATION_MONTHS),
    1,
  )
  const deferralType = (values.deferralType || 'none') as 'none' | 'partial' | 'total'
  const loanFees = toNumber(values.loanFees)
  const guaranteeFees = toNumber(values.guaranteeFees)

  const totalCost =
    purchasePrice +
    notaryFees +
    agencyFees +
    renovationBudget +
    furnitureBudget +
    loanFees +
    guaranteeFees
  // Au-delà du coût du projet, l'apport n'est pas investi
  const ownFunds = Math.max(0, Math.min(toNumber(values.ownFunds), totalCost))
  const loanAmount = Math.max(totalCost - ownFunds, 0)
  const deferralMonths =
    loanAmount > 0 && deferralType !== 'none'
      ? Math.max(0, Math.min(Math.round(toNumber(values.deferralMonths)), loanDurationMonths - 1))
      : 0

  const schedule = computeAmortizationSchedule(
    loanAmount,
    loanDurationMonths,
    interestRate / 12,
    deferralMonths,
    deferralType,
  )

  const marginalTaxRate = toNumber(values.marginalTaxRate) / 100
  const socialChargesRate = resolveSocialChargesRate(values.socialChargesRate, values.taxRegime)

  return {
    purchasePrice,
    notaryFees,
    agencyFees,
    renovationBudget,
    furnitureBudget,
    ownFunds,
    loanFees,
    guaranteeFees,
    totalCost,
    loanAmount,
    loanDurationMonths,
    deferralMonths,
    deferralMonthlyPayment: deferralType === 'partial' ? (loanAmount * interestRate) / 12 : 0,
    schedule,
    monthlyInsurance: loanAmount * (insuranceRate / 12),
    monthlyRent: toNumber(values.monthlyRent),
    monthlyRecoverableCharges: toNumber(values.monthlyRecoverableCharges),
    vacancyRate: toNumber(values.vacancyRate) / 100,
    rentRevaluationRate: toNumber(values.rentRevaluationPercent) / 100,
    annualPropertyTax: toNumber(values.annualPropertyTax),
    annualNonRecoverableCharges: toNumber(values.annualNonRecoverableCharges),
    annualManagementPercent: toNumber(values.annualManagementPercent) / 100,
    annualMaintenance: toNumber(values.annualMaintenance),
    annualInsurancePNO: toNumber(values.annualInsurancePNO),
    otherAnnualExpenses: toNumber(values.otherAnnualExpenses),
    marginalTaxRate,
    socialChargesRate,
    tmiPlusSocial: marginalTaxRate + socialChargesRate,
    taxRegime: values.taxRegime,
    feesAmortizeYear1: values.feesAmortizeYear1,
    withdrawFlatTax: values.taxRegime === 'sci_is' && !!values.sciIsWithdrawFlatTax,
    interestRate,
    chargesRevaluationRate: toNumber(values.chargesRevaluationPercent ?? '') / 100,
    resaleFeesRate: toNumber(values.resaleFeesPercent ?? '') / 100,
    annualCFE: toNumber(values.annualCFE ?? ''),
    annualAccountingFees: toNumber(values.annualAccountingFees ?? ''),
    buildingRate:
      Math.max(
        0,
        (values.buildingDepreciationPercent ?? '').trim() === ''
          ? DEFAULT_BUILDING_RATE_PERCENT
          : toNumber(values.buildingDepreciationPercent ?? ''),
      ) / 100,
  }
}

// ---------------------------------------------------------------------------
// Moteur fiscal annuel unique — utilisé par TOUS les calculs (résultats,
// tableau annuel, graphiques, TRI) pour garantir des chiffres identiques partout.
// ---------------------------------------------------------------------------

type DeficitEntry = { amount: number; expiresAfterYear: number }

type FiscalState = {
  deficits: DeficitEntry[]
  depreciationReserve: number
  /** Cumul des amortissements réellement admis en déduction (réintégration PV — LF 2025) */
  amortizationDeducted: number
  /** Suivi séparé du prix d'achat et des travaux : traités différemment à la revente */
  acquisition: ComponentState
  works: ComponentState
}

type ComponentState = { deducted: number; reserve: number }

/**
 * Affecte à un composant sa part de l'amortissement déduit cette année, au prorata
 * de ce qui était disponible CETTE année (réserve comprise) : le mobilier, amorti
 * en 10 ans, ne doit rien absorber ensuite.
 */
function trackComponent(
  component: ComponentState,
  yearAmount: number,
  usedShare: number,
  keepsReserve: boolean,
) {
  const available = yearAmount + component.reserve
  component.deducted += available * usedShare
  component.reserve = keepsReserve ? available * (1 - usedShare) : 0
}

function createFiscalState(): FiscalState {
  return {
    deficits: [],
    depreciationReserve: 0,
    amortizationDeducted: 0,
    acquisition: { deducted: 0, reserve: 0 },
    works: { deducted: 0, reserve: 0 },
  }
}

function addDeficit(state: FiscalState, year: number, amount: number, unlimited = false) {
  if (amount <= 0) return
  state.deficits.push({
    amount,
    expiresAfterYear: unlimited ? Number.POSITIVE_INFINITY : year + DEFICIT_CARRYFORWARD_YEARS,
  })
}

/** Consomme les reports de déficit (FIFO, avec péremption à 10 ans) sur une base positive. */
function consumeDeficits(state: FiscalState, year: number, positiveBase: number): { taxable: number; used: number } {
  state.deficits = state.deficits.filter((d) => d.expiresAfterYear >= year && d.amount > 0)
  let remaining = positiveBase
  let used = 0
  for (const entry of state.deficits) {
    if (remaining <= 0) break
    const take = Math.min(entry.amount, remaining)
    entry.amount -= take
    remaining -= take
    used += take
  }
  state.deficits = state.deficits.filter((d) => d.amount > 0)
  return { taxable: remaining, used }
}

function deficitRemaining(state: FiscalState): number {
  return state.deficits.reduce((s, d) => s + d.amount, 0)
}

type FiscalYearInput = {
  y: number
  /** Encaissements locatifs (loyers + charges récupérables refacturées, après vacance) */
  cashIncome: number
  /** Loyers hors charges encaissés (après vacance) — base du micro-foncier */
  rentHCEffective: number
  /** Charges d'exploitation décaissées (incl. charges de copro récupérables payées) */
  operatingCharges: number
  interestAccrued: number
  interestPaid: number
  /** Frais de dossier + garantie bancaire, déductibles l'année 1 (frais d'emprunt) */
  loanCostsYear1: number
  /** Frais de notaire + agence passés en charges l'année 1 (option LMNP réel / SCI IS) */
  acquisitionFeesExpensed: number
  insuranceCost: number
  depreciation: YearDepreciation
  /** Travaux d'entretien et d'amélioration déduits l'année 1 en location nue au réel */
  deductibleWorks: number
}

type FiscalYearResult = {
  /** Résultat comptable de l'année (peut être négatif) */
  base: number
  /** Base réellement imposée après reports */
  taxable: number
  /** Impôt de l'année (négatif = économie d'impôt via déficit foncier imputé au global) */
  tax: number
  carryforwardUsed: number
  /** Déficit foncier imputé sur le revenu global (max 10 700 €/an) */
  globalDeficitUsed: number
  depreciationUsed: number
}

function applyFiscalYear(
  inputs: EngineInputs,
  input: FiscalYearInput,
  state: FiscalState,
): FiscalYearResult {
  const { taxRegime, tmiPlusSocial, marginalTaxRate } = inputs
  const result: FiscalYearResult = {
    base: 0,
    taxable: 0,
    tax: 0,
    carryforwardUsed: 0,
    globalDeficitUsed: 0,
    depreciationUsed: 0,
  }

  switch (taxRegime) {
    case 'micro_foncier': {
      // Abattement 30 % sur les loyers hors charges encaissés
      result.base = input.rentHCEffective * (1 - MICRO_FONCIER_ABATTEMENT)
      result.taxable = Math.max(0, result.base)
      result.tax = result.taxable * tmiPlusSocial
      break
    }
    case 'lmnp_micro_bic': {
      // Abattement 50 % sur les recettes brutes (loyers charges comprises)
      result.base = input.cashIncome * (1 - MICRO_BIC_ABATTEMENT)
      result.taxable = Math.max(0, result.base)
      result.tax = result.taxable * tmiPlusSocial
      break
    }
    case 'lmnp_reel': {
      // BIC réel non professionnel : charges déduites quand elles sont engagées,
      // donc intérêts courus, y compris ceux d'un différé total.
      // Art. 39 C : l'amortissement ne peut pas créer de déficit ; l'excédent part
      // en réserve, reportable sans limite de durée.
      // Le déficit issu des charges (hors amortissement) est reportable 10 ans
      // sur les bénéfices de même nature.
      const charges =
        input.operatingCharges +
        input.insuranceCost +
        input.loanCostsYear1 +
        input.acquisitionFeesExpensed
      const resultBeforeDepreciation = input.cashIncome - input.interestAccrued - charges
      if (resultBeforeDepreciation < 0) {
        addDeficit(state, input.y, -resultBeforeDepreciation)
        state.depreciationReserve += input.depreciation.total
        result.base = resultBeforeDepreciation
        result.taxable = 0
        result.tax = 0
      } else {
        const available = input.depreciation.total + state.depreciationReserve
        const depreciationUsed = Math.min(available, resultBeforeDepreciation)
        state.depreciationReserve = available - depreciationUsed
        state.amortizationDeducted += depreciationUsed
        result.depreciationUsed = depreciationUsed
        result.base = resultBeforeDepreciation - depreciationUsed
        const { taxable, used } = consumeDeficits(state, input.y, result.base)
        result.carryforwardUsed = used
        result.taxable = taxable
        result.tax = taxable * tmiPlusSocial
      }
      break
    }
    case 'lmnp_reel_2027': {
      // BIC réel non professionnel — règles LF 2027 : l'amortissement (déjà
      // plafonné en amont) ne peut toujours pas créer de déficit, mais la part
      // non déduite est PERDUE : plus de réserve reportable (fin de l'art. 39 C
      // pour les exercices clos à compter du 01/01/2027). Le déficit issu des
      // charges reste reportable 10 ans sur les bénéfices de même nature.
      const charges =
        input.operatingCharges +
        input.insuranceCost +
        input.loanCostsYear1 +
        input.acquisitionFeesExpensed
      const resultBeforeDepreciation = input.cashIncome - input.interestAccrued - charges
      if (resultBeforeDepreciation < 0) {
        addDeficit(state, input.y, -resultBeforeDepreciation)
        result.base = resultBeforeDepreciation
        result.taxable = 0
        result.tax = 0
      } else {
        const depreciationUsed = Math.min(input.depreciation.deductible, resultBeforeDepreciation)
        state.amortizationDeducted += depreciationUsed
        result.depreciationUsed = depreciationUsed
        result.base = resultBeforeDepreciation - depreciationUsed
        const { taxable, used } = consumeDeficits(state, input.y, result.base)
        result.carryforwardUsed = used
        result.taxable = taxable
        result.tax = taxable * tmiPlusSocial
      }
      break
    }
    case 'reel_foncier':
    case 'sci_ir': {
      // Régime réel foncier (art. 156 CGI) :
      // - Les intérêts et frais d'emprunt (assurance, dossier, garantie) s'imputent
      //   en priorité ; le déficit qu'ils génèrent n'est reportable QUE sur les
      //   revenus fonciers des 10 années suivantes.
      // - Le déficit issu des autres charges s'impute sur le revenu global
      //   jusqu'à 10 700 €/an (économie au TMI, sans PS) ; le surplus est
      //   reportable 10 ans sur les revenus fonciers.
      const interestBucket = input.interestPaid + input.insuranceCost + input.loanCostsYear1
      const afterInterest = input.cashIncome - interestBucket
      const interestDeficit = Math.max(0, -afterInterest)
      const deductibleCharges = input.operatingCharges + input.deductibleWorks
      const afterCharges = Math.max(afterInterest, 0) - deductibleCharges
      result.base = input.cashIncome - interestBucket - deductibleCharges
      if (afterCharges >= 0 && interestDeficit === 0) {
        const { taxable, used } = consumeDeficits(state, input.y, afterCharges)
        result.carryforwardUsed = used
        result.taxable = taxable
        result.tax = taxable * tmiPlusSocial
      } else {
        const chargesDeficit = Math.max(0, -afterCharges)
        const globalDeficitUsed = Math.min(DEFICIT_FONCIER_GLOBAL_CAP, chargesDeficit)
        addDeficit(state, input.y, chargesDeficit - globalDeficitUsed + interestDeficit)
        result.globalDeficitUsed = globalDeficitUsed
        result.taxable = 0
        // Économie d'impôt sur le revenu global : au TMI seul (pas de PS)
        result.tax = globalDeficitUsed > 0 ? -globalDeficitUsed * marginalTaxRate : 0
      }
      break
    }
    case 'sci_is': {
      // IS : comptabilité d'engagement — intérêts courus déductibles (y compris
      // capitalisés en différé total), amortissements toujours comptabilisés,
      // déficits reportables sans limite de durée.
      const charges =
        input.operatingCharges +
        input.insuranceCost +
        input.loanCostsYear1 +
        input.acquisitionFeesExpensed
      result.base =
        input.cashIncome -
        input.interestAccrued -
        charges -
        input.depreciation.total
      state.amortizationDeducted += input.depreciation.total
      result.depreciationUsed = input.depreciation.total
      if (result.base < 0) {
        addDeficit(state, input.y, -result.base, true)
        result.taxable = 0
        result.tax = 0
      } else {
        const { taxable, used } = consumeDeficits(state, input.y, result.base)
        result.carryforwardUsed = used
        result.taxable = taxable
        result.tax = computeIS(taxable)
      }
      break
    }
    case 'bailleur_prive': {
      // Bailleur privé (LF 2026) : réel foncier + amortissement du logement, qui
      // ne peut pas créer de déficit et dont la déduction est plafonnée à 8 000 €/an.
      const interestBucket = input.interestPaid + input.insuranceCost + input.loanCostsYear1
      const afterInterest = input.cashIncome - interestBucket
      const interestDeficit = Math.max(0, -afterInterest)
      const afterCharges = Math.max(afterInterest, 0) - input.operatingCharges
      result.base = input.cashIncome - interestBucket - input.operatingCharges
      if (afterCharges >= 0 && interestDeficit === 0) {
        // L'amortissement sert à calculer le revenu net ; les anciens déficits s'imputent ensuite
        const depreciationUsed = Math.min(input.depreciation.deductible, afterCharges)
        state.amortizationDeducted += depreciationUsed
        result.depreciationUsed = depreciationUsed
        result.base -= depreciationUsed
        const { taxable, used } = consumeDeficits(state, input.y, afterCharges - depreciationUsed)
        result.carryforwardUsed = used
        result.taxable = taxable
        result.tax = taxable * tmiPlusSocial
      } else {
        const chargesDeficit = Math.max(0, -afterCharges)
        const globalDeficitUsed = Math.min(DEFICIT_FONCIER_GLOBAL_CAP, chargesDeficit)
        addDeficit(state, input.y, chargesDeficit - globalDeficitUsed + interestDeficit)
        result.globalDeficitUsed = globalDeficitUsed
        result.taxable = 0
        result.tax = globalDeficitUsed > 0 ? -globalDeficitUsed * marginalTaxRate : 0
      }
      break
    }
    case 'none':
    default:
      break
  }

  return result
}

// ---------------------------------------------------------------------------
// Simulation année par année (partagée par tableau, graphiques et TRI)
// ---------------------------------------------------------------------------

type EngineYearRow = {
  year: number
  revenue: number
  rentHCEffective: number
  charges: number
  managementCost: number
  recoverablePaid: number
  /** Coefficient de revalorisation des charges, CFE et comptabilité : détail du graphique */
  chargesFactor: number
  cfeCost: number
  accountingCost: number
  credit: number
  interest: number
  principal: number
  crd: number
  insuranceCost: number
  depreciation: number
  depreciationUsed: number
  depreciationLost: number
  cfBeforeTax: number
  base: number
  taxable: number
  tax: number
  carryforwardUsed: number
  globalDeficitUsed: number
  deficitRemaining: number
  depreciationReserve: number
  /** Cumul des amortissements admis en déduction à fin d'année (réintégration PV) */
  amortizationDeductedCum: number
  /** … dont part portant sur le prix d'acquisition, et part portant sur les travaux */
  amortizationAcquisitionCum: number
  amortizationWorksCum: number
}

function simulateYears(inputs: EngineInputs, numYears: number): EngineYearRow[] {
  const state = createFiscalState()
  const rows: EngineYearRow[] = []

  for (let y = 0; y < numYears; y++) {
    // L'assurance emprunteur n'est due que pendant la durée du prêt
    // (convention : calculée sur le capital initial — assurance groupe)
    const monthsWithLoan = Math.max(0, Math.min(12, inputs.loanDurationMonths - y * 12))
    const insuranceCost = inputs.monthlyInsurance * monthsWithLoan
    const credit = (inputs.schedule.paymentPerYear[y] ?? 0) + insuranceCost

    const revalFactor = Math.pow(1 + inputs.rentRevaluationRate, y)
    // Les charges suivent leur propre inflation (taxe foncière, copro, entretien…),
    // distincte de la revalorisation des loyers — les figer sur 20 ans rendait
    // les projections trop optimistes
    const chargesFactor = Math.pow(1 + inputs.chargesRevaluationRate, y)
    const rentHCEffective = inputs.monthlyRent * 12 * (1 - inputs.vacancyRate) * revalFactor
    // Charges récupérables : refacturées au locataire quand le bien est occupé…
    const recoverableReceived =
      inputs.monthlyRecoverableCharges * 12 * (1 - inputs.vacancyRate) * chargesFactor
    // …mais payées à la copropriété toute l'année (la vacance reste à la charge du bailleur)
    const recoverablePaid = inputs.monthlyRecoverableCharges * 12 * chargesFactor
    const cashIncome = rentHCEffective + recoverableReceived
    const managementCost = cashIncome * inputs.annualManagementPercent
    // CFE : due par les loueurs en meublé et les sociétés à l'IS, exonérée
    // l'année d'acquisition (année de création d'activité)
    const isMeubleOuIS =
      inputs.taxRegime === 'lmnp_micro_bic' ||
      isLmnpReel(inputs.taxRegime) ||
      inputs.taxRegime === 'sci_is'
    const cfeCost = isMeubleOuIS && y >= 1 ? inputs.annualCFE * chargesFactor : 0
    // Frais de comptabilité : régimes réels avec liasse (LMNP réel, SCI IS)
    const accountingCost =
      isLmnpReel(inputs.taxRegime) || inputs.taxRegime === 'sci_is'
        ? inputs.annualAccountingFees * chargesFactor
        : 0
    const operatingCharges =
      (inputs.annualPropertyTax +
        inputs.annualNonRecoverableCharges +
        inputs.annualMaintenance +
        inputs.annualInsurancePNO +
        inputs.otherAnnualExpenses) *
        chargesFactor +
      managementCost +
      recoverablePaid +
      cfeCost +
      accountingCost

    const depreciation = computeDepreciationForYear(
      inputs.purchasePrice,
      inputs.notaryFees,
      inputs.agencyFees,
      inputs.renovationBudget,
      inputs.furnitureBudget,
      inputs.taxRegime,
      y,
      inputs.feesAmortizeYear1,
      inputs.buildingRate,
    )

    // Un déficit périmé (10 ans) ne doit plus apparaître comme restant
    state.deficits = state.deficits.filter((d) => d.expiresAfterYear >= y)
    const availableDepreciation = depreciation.deductible + state.depreciationReserve

    const fiscal = applyFiscalYear(
      inputs,
      {
        y,
        cashIncome,
        rentHCEffective,
        operatingCharges,
        interestAccrued: inputs.schedule.interestPerYear[y] ?? 0,
        interestPaid: inputs.schedule.interestPaidPerYear[y] ?? 0,
        loanCostsYear1: y === 0 ? inputs.loanFees + inputs.guaranteeFees : 0,
        acquisitionFeesExpensed: depreciation.acquisitionFees,
        insuranceCost,
        depreciation,
        deductibleWorks: y === 0 && isFoncierReel(inputs.taxRegime) ? inputs.renovationBudget : 0,
      },
      state,
    )

    const usedShare =
      availableDepreciation > 0 ? fiscal.depreciationUsed / availableDepreciation : 0
    const keepsReserve = inputs.taxRegime === 'lmnp_reel'
    trackComponent(state.acquisition, depreciation.deductibleAcquisition, usedShare, keepsReserve)
    trackComponent(state.works, depreciation.deductibleWorks, usedShare, keepsReserve)

    const cfBeforeTax = cashIncome - operatingCharges - credit

    rows.push({
      year: y + 1,
      revenue: cashIncome,
      rentHCEffective,
      charges: operatingCharges,
      managementCost,
      recoverablePaid,
      chargesFactor,
      cfeCost,
      accountingCost,
      credit,
      interest: inputs.schedule.interestPerYear[y] ?? 0,
      principal: inputs.schedule.principalPerYear[y] ?? 0,
      crd: inputs.schedule.balanceEndOfYear[y] ?? 0,
      insuranceCost,
      depreciation: depreciation.total,
      depreciationUsed: fiscal.depreciationUsed,
      depreciationLost:
        inputs.taxRegime === 'lmnp_reel_2027'
          ? Math.max(0, depreciation.total - fiscal.depreciationUsed)
          : 0,
      cfBeforeTax,
      base: fiscal.base,
      taxable: fiscal.taxable,
      tax: fiscal.tax,
      carryforwardUsed: fiscal.carryforwardUsed,
      globalDeficitUsed: fiscal.globalDeficitUsed,
      deficitRemaining: deficitRemaining(state),
      depreciationReserve: state.depreciationReserve,
      amortizationDeductedCum: state.amortizationDeducted,
      amortizationAcquisitionCum: state.acquisition.deducted,
      amortizationWorksCum: state.works.deducted,
    })
  }

  return rows
}

/**
 * Impôt dû sur la cession en fin d'année `saleYearIndex` (0-based).
 * - SCI IS : PV professionnelle = prix − VNC, ajoutée au résultat de
 *   l'exercice (la tranche à 15 % n'est consommée qu'une fois par an).
 * - Autres régimes : PV des particuliers, avec réintégration des amortissements
 *   admis en déduction pour le LMNP réel (LF 2025).
 */
function computeSaleTaxForYear(
  inputs: EngineInputs,
  rows: EngineYearRow[],
  saleYearIndex: number,
  netSalePrice: number,
  ira: number,
): number {
  if (netSalePrice <= 0 || inputs.taxRegime === 'none') return 0
  const row = rows[saleYearIndex]
  const holdingYears = saleYearIndex + 1

  if (inputs.taxRegime === 'sci_is') {
    // Valeur nette comptable : les frais déjà passés en charges n'y figurent plus
    const capitalizedFees = inputs.feesAmortizeYear1 ? 0 : inputs.notaryFees + inputs.agencyFees
    const vnc =
      inputs.purchasePrice +
      capitalizedFees +
      inputs.renovationBudget +
      inputs.furnitureBudget -
      (row?.amortizationDeductedCum ?? 0)
    // Résultat de l'exercice de vente, cession comprise : l'indemnité de
    // remboursement anticipé est une charge, une moins-value réduit le bénéfice
    const yearBase = row?.base ?? 0
    const result = yearBase + netSalePrice - ira - vnc
    const priorDeficits =
      (row?.deficitRemaining ?? 0) + (row?.carryforwardUsed ?? 0) - Math.max(0, -yearBase)
    const deficitUsed = Math.min(
      priorDeficits,
      Math.min(Math.max(0, result), IS_DEFICIT_FREE_CAP) +
        Math.max(0, result - IS_DEFICIT_FREE_CAP) * 0.5,
    )
    return computeIS(Math.max(0, result - deficitUsed)) - (row?.tax ?? 0)
  }

  // Prix d'acquisition corrigé (formulaire 2048-IMM, lignes 20 à 26) : frais et
  // travaux au choix pour leur montant réel ou au forfait. Le mobilier et son
  // amortissement n'y entrent pas.
  const fees = Math.max(
    inputs.notaryFees + inputs.agencyFees,
    inputs.purchasePrice * PV_ACQUISITION_FEES_FLAT_RATE,
  )
  const worksAlreadyDeducted =
    isFoncierReel(inputs.taxRegime) || inputs.taxRegime === 'micro_foncier'
  const actualWorks = worksAlreadyDeducted
    ? 0
    : inputs.renovationBudget - (row?.amortizationWorksCum ?? 0)
  const works =
    holdingYears > 5
      ? Math.max(actualWorks, inputs.purchasePrice * PV_WORKS_FLAT_RATE)
      : actualWorks
  return computePVParticuliers(
    netSalePrice,
    inputs.purchasePrice + fees + works,
    holdingYears,
    row?.amortizationAcquisitionCum ?? 0,
  )
}

export type SaleEvent = {
  /** Impôt sur la plus-value (IS pour la SCI IS), hors flat tax */
  saleTax: number
  /** Flat tax sur le boni retiré de la SCI IS (option), sinon 0 */
  flatTax: number
  crd: number
  /** Frais de revente : agence, diagnostics… (% du prix de vente) */
  saleFees: number
  /** Indemnité de remboursement anticipé : min(6 mois d'intérêts, 3 % du CRD) */
  ira: number
  /** Ce que la vente rapporte réellement : prix − frais − IRA − impôts − CRD */
  netCashDelta: number
}

/**
 * Événement de revente complet, partagé par le tableau, les graphiques et le
 * TRI. La revente n'est plus encaissée brute : frais de revente déduits du
 * prix (cash ET assiette de plus-value, art. 150 VA du CGI) et IRA légale
 * (art. L313-47 du Code de la consommation) si le prêt court encore.
 */
function computeSaleEvent(
  inputs: EngineInputs,
  rows: EngineYearRow[],
  saleYearIndex: number,
  resalePrice: number,
): SaleEvent {
  const crd = rows[saleYearIndex]?.crd ?? 0
  const saleFees = resalePrice * inputs.resaleFeesRate
  const ira = crd > 0 ? Math.min(crd * inputs.interestRate * 0.5, crd * 0.03) : 0
  const netSalePrice = Math.max(0, resalePrice - saleFees)
  const saleTax = computeSaleTaxForYear(inputs, rows, saleYearIndex, netSalePrice, ira)
  const netBeforeFlatTax = resalePrice - saleFees - ira - saleTax - crd

  // SCI IS + option retrait : le PFU ne frappe que le boni, l'apport est
  // remboursé en franchise d'impôt
  let flatTax = 0
  if (inputs.withdrawFlatTax) {
    const accumulated = rows
      .slice(0, saleYearIndex + 1)
      .reduce((s, r) => s + r.cfBeforeTax - r.tax, netBeforeFlatTax)
    flatTax = Math.max(0, accumulated - inputs.ownFunds) * FLAT_TAX_RATE
  }
  return {
    saleTax,
    flatTax,
    crd,
    saleFees,
    ira,
    netCashDelta: netBeforeFlatTax - flatTax,
  }
}

// ---------------------------------------------------------------------------
// API publique
// ---------------------------------------------------------------------------

export function calculateResults(values: SimulationFormValues): SimulationResults {
  const inputs = parseInputs(values)

  // Avec un différé (partiel ou total), l'année 1 n'est pas représentative :
  // le crédit ne se rembourse pas (ou pas entièrement) et le cashflow paraît
  // mirifique. Les indicateurs de synthèse se calculent donc sur la première
  // année COMPLÈTE après la fin du différé (régime de croisière).
  // Même principe en location nue au réel quand les travaux sont déduits l'année 1.
  const hasWorksYear1 = isFoncierReel(inputs.taxRegime) && inputs.renovationBudget > 0
  const referenceYearIndex = Math.max(
    Math.min(Math.ceil(inputs.deferralMonths / 12), inputs.schedule.loanDurationYears - 1),
    hasWorksYear1 ? 1 : 0,
  )
  const rows = simulateYears(inputs, referenceYearIndex + 1)
  const yearRef = rows[referenceYearIndex]
  // Cashflow d'un mois de différé, l'année 1 pouvant mélanger différé et mensualités pleines
  // (l'économie d'impôt des travaux, versée une seule fois, n'est pas un revenu mensuel)
  const deferralTax = hasWorksYear1 ? Math.max(0, rows[0].tax) : rows[0].tax
  const deferralCashflow =
    inputs.deferralMonths > 0
      ? (rows[0].revenue - rows[0].charges - deferralTax) / 12 -
        inputs.monthlyInsurance -
        inputs.deferralMonthlyPayment
      : undefined

  const annualCashflow = yearRef.cfBeforeTax
  const monthlyCashflow = annualCashflow / 12

  let grossYield = 0
  let netYield = 0
  let cashOnCash = 0

  if (inputs.totalCost > 0) {
    // Rendement brut : définition usuelle = loyer annuel hors charges / coût total
    grossYield =
      (inputs.monthlyRent * 12 * Math.pow(1 + inputs.rentRevaluationRate, referenceYearIndex)) /
      inputs.totalCost
    netYield = (yearRef.revenue - yearRef.charges) / inputs.totalCost
  }
  if (inputs.ownFunds > 0) {
    cashOnCash = annualCashflow / inputs.ownFunds
  }

  const annualCashflowAfterTax = annualCashflow - yearRef.tax

  return {
    totalCost: inputs.totalCost,
    loanAmount: inputs.loanAmount,
    annualRentEffective: yearRef.revenue,
    annualCharges: yearRef.charges,
    annualLoanAndInsurance: yearRef.credit,
    annualCashflow,
    monthlyCashflow,
    grossYield,
    netYield,
    cashOnCash,
    annualTax: yearRef.tax,
    annualCashflowAfterTax,
    monthlyCashflowAfterTax: annualCashflowAfterTax / 12,
    annualDepreciation: yearRef.depreciation,
    referenceYear: referenceYearIndex + 1,
    deferralMonthlyCashflowAfterTax: deferralCashflow,
    microFoncierCapExceeded:
      inputs.taxRegime === 'micro_foncier' && inputs.monthlyRent * 12 > MICRO_FONCIER_CAP,
    microBicCapExceeded:
      inputs.taxRegime === 'lmnp_micro_bic' &&
      (inputs.monthlyRent + inputs.monthlyRecoverableCharges) * 12 > MICRO_BIC_CAP,
  }
}

export function computeLoanChartsData(
  values: SimulationFormValues,
): { year: number; principal: number; interest: number; ltv: number }[] {
  const inputs = parseInputs(values)
  if (inputs.loanAmount <= 0) return []

  const { schedule, totalCost } = inputs
  const data: { year: number; principal: number; interest: number; ltv: number }[] = []

  for (let y = 0; y < schedule.loanDurationYears; y++) {
    const principal = schedule.principalPerYear[y] ?? 0
    const interest = schedule.interestPerYear[y] ?? 0
    const balance = schedule.balanceEndOfYear[y] ?? 0
    const ltv = totalCost > 0 ? (balance / totalCost) * 100 : 0

    data.push({ year: y + 1, principal, interest, ltv })
  }

  return data
}

/**
 * TRI par Newton-Raphson, avec bissection en secours (convergence garantie
 * quand la fonction change de signe sur l'intervalle).
 * Retourne null si le TRI n'est pas calculable (apport nul, pas de changement
 * de signe, divergence) — à afficher « — », jamais 0 %.
 */
function computeIRR(cashFlows: number[], maxIterations = 100): number | null {
  if (cashFlows.length < 2 || cashFlows[0] >= 0) return null

  const npv = (r: number) => {
    let sum = 0
    for (let i = 0; i < cashFlows.length; i++) {
      sum += cashFlows[i] / Math.pow(1 + r, i)
    }
    return sum
  }

  const npvDerivative = (r: number) => {
    let sum = 0
    for (let i = 1; i < cashFlows.length; i++) {
      sum -= (i * cashFlows[i]) / Math.pow(1 + r, i + 1)
    }
    return sum
  }

  // Newton-Raphson
  let r = 0.1
  for (let i = 0; i < maxIterations; i++) {
    const v = npv(r)
    const dv = npvDerivative(r)
    if (Math.abs(v) < 1e-9) return r
    if (dv === 0) break
    r = r - v / dv
    if (r <= -0.99) r = -0.98
    if (r > 10) break
  }
  if (r > -0.99 && r <= 10 && Math.abs(npv(r)) < 1e-6) return r

  // Bissection de secours sur [-0.99, 10]
  let lo = -0.9899
  let hi = 10
  let vLo = npv(lo)
  const vHi = npv(hi)
  if (vLo === 0) return lo
  if (vHi === 0) return hi
  if (Math.sign(vLo) === Math.sign(vHi)) return null
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2
    const vMid = npv(mid)
    if (Math.abs(vMid) < 1e-9 || hi - lo < 1e-9) return mid
    if (Math.sign(vMid) === Math.sign(vLo)) {
      lo = mid
      vLo = vMid
    } else {
      hi = mid
    }
  }
  return (lo + hi) / 2
}

export type IRRDetail = {
  year: number
  irr: number | null
  cashFlows: number[]
  breakdown?: {
    initialInvestment: number
    annualCashflows: Array<{
      year: number
      revenue: number
      charges: number
      loanPayments: number
      tax: number
      cashflow: number
    }>
    saleProceeds: number
    saleTax: number
    loanBalance: number
  }
}

export function computeIRRByYearData(
  values: SimulationFormValues,
  includeDetails = false,
): { year: number; irr: number | null; details?: IRRDetail['breakdown'] }[] {
  const inputs = parseInputs(values)

  // Valeurs par défaut si le projet de revente n'est pas renseigné :
  // prix de revente = prix d'achat, durée de détention = durée du prêt
  const hasResale = hasResaleProject(values)
  const effectiveResalePrice = hasResale ? toNumber(values.resalePrice) : inputs.purchasePrice
  const effectiveResaleHoldingMonths = hasResale
    ? Math.min(toNumber(values.resaleHoldingMonths), MAX_DURATION_MONTHS)
    : inputs.loanDurationMonths

  const numYears = Math.max(1, Math.ceil(Math.max(1, effectiveResaleHoldingMonths) / 12))
  const rows = simulateYears(inputs, numYears)

  const data: { year: number; irr: number | null; details?: IRRDetail['breakdown'] }[] = []

  for (let saleYear = 1; saleYear <= numYears; saleYear++) {
    const cashFlows: number[] = [-inputs.ownFunds]
    const saleYearIndex = saleYear - 1
    const sale = computeSaleEvent(inputs, rows, saleYearIndex, effectiveResalePrice)

    const breakdown: IRRDetail['breakdown'] | undefined = includeDetails
      ? {
          initialInvestment: -inputs.ownFunds,
          annualCashflows: [],
          saleProceeds: effectiveResalePrice - sale.saleFees - sale.ira,
          saleTax: sale.saleTax + sale.flatTax,
          loanBalance: sale.crd,
        }
      : undefined

    for (let y = 0; y < saleYear; y++) {
      const row = rows[y]
      let annualCashflow = row.cfBeforeTax - row.tax
      if (y === saleYearIndex) {
        annualCashflow += sale.netCashDelta
      }
      cashFlows.push(annualCashflow)
      if (breakdown) {
        breakdown.annualCashflows.push({
          year: y + 1,
          revenue: row.revenue,
          charges: row.charges,
          loanPayments: row.credit,
          tax: row.tax,
          cashflow: annualCashflow,
        })
      }
    }

    const irr = computeIRR(cashFlows)
    data.push({
      year: saleYear,
      irr: irr != null ? irr * 100 : null,
      details: breakdown,
    })
  }

  return data
}

export function computeYearlyChartData(
  values: SimulationFormValues,
): YearlyChartPoint[] {
  const inputs = parseInputs(values)

  const resaleHoldingMonths = Math.min(toNumber(values.resaleHoldingMonths), MAX_DURATION_MONTHS)
  const resalePrice = toNumber(values.resalePrice ?? '0')
  const hasResale = hasResaleProject(values)
  const numYears = hasResale
    ? Math.max(1, Math.ceil(resaleHoldingMonths / 12))
    : inputs.schedule.loanDurationYears
  const resaleYearIndex = hasResale ? numYears - 1 : -1

  const rows = simulateYears(inputs, numYears)

  let saleTax = 0
  let crdAtSale = 0
  let saleFees = 0
  let ira = 0
  let flatTaxAmount = 0
  if (hasResale && resaleYearIndex >= 0) {
    const sale = computeSaleEvent(inputs, rows, resaleYearIndex, resalePrice)
    saleTax = sale.saleTax
    crdAtSale = sale.crd
    saleFees = sale.saleFees
    ira = sale.ira
    flatTaxAmount = sale.flatTax
  }

  return rows.map((row, y) => {
    const isResaleYear = hasResale && y === resaleYearIndex
    const saleTaxTotal = isResaleYear ? saleTax + flatTaxAmount : 0
    const saleCosts = isResaleYear ? saleFees + ira : 0
    const crd = isResaleYear ? crdAtSale : 0
    const totalCharges = row.charges + row.credit + row.tax + saleTaxTotal + saleCosts + crd
    const revenueWithResale = row.revenue + (isResaleYear ? resalePrice : 0)

    const breakdown: ChargesBreakdown = {
      propertyTax: inputs.annualPropertyTax * row.chargesFactor,
      copro: inputs.annualNonRecoverableCharges * row.chargesFactor + row.recoverablePaid,
      management: row.managementCost,
      maintenance: inputs.annualMaintenance * row.chargesFactor,
      insurance: inputs.annualInsurancePNO * row.chargesFactor,
      other: inputs.otherAnnualExpenses * row.chargesFactor,
      cfe: row.cfeCost,
      accounting: row.accountingCost,
      loanAndInsurance: row.credit,
      depreciation: row.depreciationUsed,
      carryforwardUsed: row.carryforwardUsed,
      tax: row.tax,
    }
    if (saleTaxTotal !== 0) {
      breakdown.saleTax = saleTaxTotal
      if (flatTaxAmount > 0) {
        breakdown.corporateTaxOnGain = saleTax
        breakdown.flatTax = flatTaxAmount
      }
    }
    if (isResaleYear && saleFees > 0) breakdown.saleFees = saleFees
    if (isResaleYear && ira > 0) breakdown.ira = ira
    if (crd > 0) breakdown.loanPayoff = crd

    return {
      year: `${row.year}`,
      revenue: revenueWithResale,
      charges: -totalCharges,
      cashflow: revenueWithResale - totalCharges,
      chargesBreakdown: breakdown,
      ...(isResaleYear ? { resalePrice } : {}),
    }
  })
}

export type FlatTaxDetail = {
  annualAccumulated: { year: number; amount: number; cfBeforeTax: number; corporateTax: number }[]
  resaleNet: number
  resalePrice: number
  crdAtResale: number
  /** Frais de revente et indemnité de remboursement anticipé */
  saleCosts: number
  corporateTaxOnGain: number
  totalAccumulated: number
  /** Apport remboursé en franchise d'impôt (le PFU ne frappe que le boni) */
  ownFundsReturned: number
  flatTaxRate: number
  flatTaxAmount: number
  totalResaleTax: number
}

export type YearlyTableRow = {
  year: number
  credit: number
  interest: number
  principal: number
  crd: number
  rent: number
  charges: number
  cfBeforeTax: number
  /** Amortissement calculé de l'année (avant toute limite) */
  depreciation: number
  /** Amortissement réellement déduit (réserve consommée comprise) */
  depreciationUsed: number
  /** Amortissement définitivement perdu — LMNP réel règles 2027 */
  depreciationLost: number
  taxBase: number
  tax: number
  carryforwardUsed: number
  /** Déficit foncier imputé sur le revenu global (max 10 700 €/an) */
  globalDeficitUsed: number
  /** Déficit reportable restant à fin d'année (cumulé non encore consommé) */
  deficitRemaining: number
  /** Réserve d'amortissement LMNP réel (reportée sans limite) */
  depreciationReserve: number
  cashDispo: number
  saleTax: number
  /** Frais de revente (agence, diagnostics) — année de revente */
  saleFees: number
  /** Indemnité de remboursement anticipé (IRA) — année de revente */
  ira: number
  resalePrice: number
  /** Détail du calcul PFU (si SCI IS + option retrait activée et année de revente) */
  flatTaxDetail?: FlatTaxDetail
}

export function computeYearlyTableData(
  values: SimulationFormValues,
): YearlyTableRow[] {
  const inputs = parseInputs(values)

  const resaleHoldingMonths = Math.min(toNumber(values.resaleHoldingMonths), MAX_DURATION_MONTHS)
  const resalePrice = toNumber(values.resalePrice ?? '0')
  const hasResale = hasResaleProject(values)
  const numYears = hasResale
    ? Math.max(1, Math.ceil(resaleHoldingMonths / 12))
    : inputs.schedule.loanDurationYears
  const resaleYearIndex = hasResale ? numYears - 1 : -1

  const rows = simulateYears(inputs, numYears)

  let saleTax = 0
  let crdAtSale = 0
  let saleFees = 0
  let ira = 0
  let flatTaxAmount = 0
  let saleNetCashDelta = 0
  if (hasResale && resaleYearIndex >= 0) {
    const sale = computeSaleEvent(inputs, rows, resaleYearIndex, resalePrice)
    saleTax = sale.saleTax
    crdAtSale = sale.crd
    saleFees = sale.saleFees
    ira = sale.ira
    flatTaxAmount = sale.flatTax
    saleNetCashDelta = sale.netCashDelta
  }

  const data: YearlyTableRow[] = rows.map((row, y) => {
    const isResaleYear = hasResale && y === resaleYearIndex
    const cashDispo = row.cfBeforeTax - row.tax + (isResaleYear ? saleNetCashDelta : 0)

    return {
      year: row.year,
      credit: row.credit,
      interest: row.interest,
      principal: row.principal,
      crd: row.crd,
      rent: row.revenue,
      charges: row.charges,
      cfBeforeTax: row.cfBeforeTax,
      depreciation: row.depreciation,
      depreciationUsed: row.depreciationUsed,
      depreciationLost: row.depreciationLost,
      taxBase: row.base,
      tax: row.tax,
      carryforwardUsed: row.carryforwardUsed,
      globalDeficitUsed: row.globalDeficitUsed,
      deficitRemaining: row.deficitRemaining,
      depreciationReserve: row.depreciationReserve,
      cashDispo,
      saleTax: isResaleYear ? saleTax + flatTaxAmount : 0,
      saleFees: isResaleYear ? saleFees : 0,
      ira: isResaleYear ? ira : 0,
      resalePrice: isResaleYear ? resalePrice : 0,
    }
  })

  // SCI IS + option retrait : PFU sur le boni de liquidation uniquement
  // (l'apport initial est remboursé en franchise d'impôt)
  if (inputs.withdrawFlatTax && hasResale && data.length > 0) {
    const annualAccumulated = data.map((row) => ({
      year: row.year,
      amount: row.cfBeforeTax - row.tax,
      cfBeforeTax: row.cfBeforeTax,
      corporateTax: row.tax,
    }))
    const sumAnnualAccumulated = annualAccumulated.reduce((s, a) => s + a.amount, 0)
    const resaleRow = data[resaleYearIndex]
    const corporateTaxOnGain = saleTax
    const resaleNet = resalePrice - saleFees - ira - crdAtSale - corporateTaxOnGain
    const totalAccumulated = sumAnnualAccumulated + resaleNet
    const ownFundsReturned = Math.min(inputs.ownFunds, Math.max(0, totalAccumulated))
    const totalResaleTax = corporateTaxOnGain + flatTaxAmount

    resaleRow.flatTaxDetail = {
      annualAccumulated,
      resaleNet,
      resalePrice,
      crdAtResale: crdAtSale,
      saleCosts: saleFees + ira,
      corporateTaxOnGain,
      totalAccumulated,
      ownFundsReturned,
      flatTaxRate: FLAT_TAX_RATE,
      flatTaxAmount,
      totalResaleTax,
    }
  }

  return data
}
