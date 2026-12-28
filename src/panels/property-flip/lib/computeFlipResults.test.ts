import { describe, expect, it } from 'vitest'
import { computeFlipResults } from './computeFlipResults'
import type { ExtraChargeItem, LotItem, MarchandDeBiensValues } from '../model/types'
import { MB_INITIAL, withMarchandDefaults } from '../model/types'
import { validateMarchandData } from '../model/validation'

let lotCounter = 0
function lot(tvaRegime: LotItem['tvaRegime'], resalePrice: string): LotItem {
  return {
    id: `test-lot-${lotCounter++}`,
    type: 'appartement-t2',
    tvaRegime,
    superficie: '45',
    resalePrice,
  }
}

function makeValues(overrides: Partial<MarchandDeBiensValues>): MarchandDeBiensValues {
  return {
    ...MB_INITIAL,
    purchasePrice: '100000',
    agencyFees: '0',
    notaryFeesOverride: '',
    terrainProportion: '',
    apartments: [],
    huissierFees: '',
    geometreFees: '',
    architecteFees: '',
    fraisDivers: '',
    travauxHT: '0',
    travaux55: '',
    travaux10: '',
    travaux20: '',
    travauxDetailOpen: false,
    extraCharges: [],
    apportPercent: '100', // pas de financement par défaut → pas de frais financiers
    ratePerYear: '0',
    durationMonths: '12',
    ...overrides,
  }
}

describe('TVA sur marge — assiette légale (art. 268 CGI)', () => {
  it('marge taxable = prix de vente − quote-part du prix d’acquisition (achat + notaire)', () => {
    const r = computeFlipResults(
      makeValues({ apartments: [lot('marge', '200000')] }),
    )
    // Notaire auto 3 % → prix d'acquisition = 103 000 €
    expect(r.acquisitionBase).toBeCloseTo(103000, 2)
    expect(r.margeTaxable).toBeCloseTo(200000 - 103000, 2)
    expect(r.tvaSurMarge).toBeCloseTo(97000 * (0.2 / 1.2), 2)
  })

  it('les travaux ne réduisent PAS la marge taxable — leur TVA se déduit à part', () => {
    const sans = computeFlipResults(makeValues({ apartments: [lot('marge', '200000')] }))
    const avec = computeFlipResults(
      makeValues({ apartments: [lot('marge', '200000')], travauxHT: '20000' }),
    )
    // Même assiette de TVA sur marge…
    expect(avec.margeTaxable).toBeCloseTo(sans.margeTaxable, 2)
    expect(avec.tvaSurMarge).toBeCloseTo(sans.tvaSurMarge, 2)
    // …mais 2 000 € de TVA travaux (10 %) déductibles en plus
    expect(avec.tvaDeductible - sans.tvaDeductible).toBeCloseTo(2000, 2)
    expect(avec.tvaNette).toBeCloseTo(sans.tvaNette - 2000, 2)
  })

  it('un crédit de TVA n’est pas écrasé (F20) et améliore la marge nette', () => {
    // Vente à peine au-dessus du prix d'acquisition → TVA marge ≈ 0, travaux déductibles
    const r = computeFlipResults(
      makeValues({ apartments: [lot('marge', '100000')], travauxHT: '20000' }),
    )
    expect(r.tvaSurMarge).toBe(0)
    expect(r.tvaNette).toBeCloseTo(-2000, 2) // crédit remboursable
    // Le crédit augmente la marge nette (− (−2000) = +2000)
    const coutTotal = r.totalCostForMarge
    expect(r.margeNetteAvantIS).toBeCloseTo(100000 - coutTotal + 2000, 2)
  })

  it('les ventes exonérées réduisent la part de TVA déductible', () => {
    const r = computeFlipResults(
      makeValues({
        apartments: [lot('exonere', '100000'), lot('marge', '100000')],
        travauxHT: '20000',
      }),
    )
    expect(r.deductibleShare).toBeCloseTo(0.5, 6)
    expect(r.tvaDeductible).toBeCloseTo(1000, 2) // 2 000 × 50 %
  })

  it('TVA sur prix total : TVA collectée = prix TTC × 20/120', () => {
    const r = computeFlipResults(makeValues({ apartments: [lot('total', '120000')] }))
    expect(r.tvaCollecteeTotal).toBeCloseTo(20000, 2)
  })
})

/** Cas de base de l'audit : achat 150 000 €, agence 6 000 €, travaux 25 000 €, crédit 8 % sur 12 mois */
function baseCase(overrides: Partial<MarchandDeBiensValues>): MarchandDeBiensValues {
  return makeValues({
    purchasePrice: '150000',
    agencyFees: '6000',
    travauxHT: '25000',
    apportPercent: '20',
    ratePerYear: '8',
    durationMonths: '12',
    ...overrides,
  })
}

describe('répartition du prix d’achat entre lots (F22)', () => {
  // Ce test imposait auparavant ratioMarge ≤ 1 − part des VENTES en TVA totale : une
  // part saisie de 90 % était ramenée en silence à 50 %. La part manuelle est désormais
  // respectée ; ce sont les autres lots qui se partagent le reste, donc toujours ≥ 0.
  it('respecte la part manuelle et ne rend jamais un coût alloué négatif', () => {
    const r = computeFlipResults(
      makeValues({
        apartments: [lot('marge', '100000'), lot('total', '100000')],
        terrainProportion: '90',
      }),
    )
    expect(r.ratioMarge).toBeCloseTo(0.9, 6)
    expect(r.ratioTotal).toBeCloseTo(0.1, 6)
    expect(r.coutAlloueExonere).toBeCloseTo(0, 6)
    expect(r.coutAlloueExonere).toBeGreaterThanOrEqual(0)
  })

  it('part manuelle de 70 % sur le cas de base', () => {
    const r = computeFlipResults(
      baseCase({ apartments: [lot('marge', '120000'), lot('total', '130000')], terrainProportion: '70' }),
    )
    expect(r.tvaSurMarge).toBeCloseTo(1975, 2)
    expect(r.margeNetteAvantIS).toBeCloseTo(29826.33, 1)
  })

  it('partage le reste entre lots « total » et exonérés au prorata de leurs ventes', () => {
    const r = computeFlipResults(
      makeValues({
        apartments: [lot('marge', '100000'), lot('total', '150000'), lot('exonere', '50000')],
        terrainProportion: '60',
      }),
    )
    expect(r.ratioTotal).toBeCloseTo(0.3, 6)
    expect(r.ratioExonere).toBeCloseTo(0.1, 6)
  })

  it('borne la part manuelle entre 0 et 100 % et l’ignore sans lot sur marge', () => {
    const lots = [lot('marge', '100000'), lot('total', '100000')]
    expect(computeFlipResults(makeValues({ apartments: lots, terrainProportion: '150' })).ratioMarge).toBe(1)
    expect(computeFlipResults(makeValues({ apartments: lots, terrainProportion: '-5' })).ratioMarge).toBe(0)
    expect(
      computeFlipResults(makeValues({ apartments: [lot('total', '100000')], terrainProportion: '70' })).ratioTotal,
    ).toBe(1)
  })

  it('le mode automatique reste au prorata des prix de vente', () => {
    const r = computeFlipResults(
      makeValues({ apartments: [lot('marge', '120000'), lot('total', '80000'), lot('exonere', '40000')] }),
    )
    expect(r.ratioMarge).toBeCloseTo(0.5, 6)
    expect(r.ratioTotal).toBeCloseTo(80000 / 240000, 6)
    expect(r.ratioExonere).toBeCloseTo(40000 / 240000, 6)
  })
})

describe('taux de TVA par ligne de charge', () => {
  const withCharge = (vatRate?: ExtraChargeItem['vatRate']) =>
    computeFlipResults(
      makeValues({
        purchasePrice: '200000',
        apartments: [lot('exonere', '300000')],
        extraCharges: [{ id: 'c1', label: 'Taxe foncière', amount: '8000', vatRate }],
      }),
    )

  it('sans TVA : aucune taxe ajoutée', () => {
    expect(withCharge('0').margeNetteAvantIS).toBeCloseTo(86000, 2)
    expect(withCharge('0').tvaAutresCharges).toBe(0)
  })

  it('une ligne enregistrée sans taux reste à 20 %', () => {
    expect(withCharge(undefined).margeNetteAvantIS).toBeCloseTo(84400, 2)
    expect(withCharge('20').margeNetteAvantIS).toBeCloseTo(84400, 2)
  })

  it('taux réduits', () => {
    expect(withCharge('5.5').tvaAutresCharges).toBeCloseTo(440, 2)
    expect(withCharge('10').tvaAutresCharges).toBeCloseTo(800, 2)
  })
})

describe('apport hors limites', () => {
  const margin = (apportPercent: string) =>
    computeFlipResults(
      baseCase({ apartments: [lot('marge', '120000'), lot('marge', '130000')], apportPercent }),
    ).margeNetteAvantIS

  it('150 % se calcule comme 100 %, sans intérêts négatifs', () => {
    expect(margin('100')).toBeCloseTo(49583.33, 2)
    expect(margin('150')).toBeCloseTo(49583.33, 2)
  })

  it('un apport négatif se calcule comme 0 %', () => {
    expect(margin('-20')).toBeCloseTo(margin('0'), 6)
  })
})

describe('anciennes sauvegardes incomplètes', () => {
  const complete = baseCase({ apartments: [lot('marge', '120000'), lot('marge', '130000')] })
  const legacy = JSON.parse(JSON.stringify(complete)) as Record<string, unknown>
  delete legacy.notaryFeesOverride
  delete legacy.terrainProportion
  for (const a of legacy.apartments as Record<string, unknown>[]) delete a.tvaRegime

  it('un champ absent vaut « auto » (ou « marge »), pas un 0 saisi', () => {
    expect(computeFlipResults(legacy as unknown as MarchandDeBiensValues)).toEqual(
      computeFlipResults(complete),
    )
  })

  it('withMarchandDefaults complète les champs sans changer le résultat ni inventer de travaux', () => {
    delete legacy.travauxHT
    const loaded = withMarchandDefaults(legacy as unknown as MarchandDeBiensValues)
    expect(loaded.notaryFeesOverride).toBe('')
    expect(loaded.terrainProportion).toBe('')
    expect(loaded.travauxHT).toBe('')
    expect(loaded.apartments.every((a) => a.tvaRegime === 'marge')).toBe(true)
    expect(computeFlipResults(loaded)).toEqual(
      computeFlipResults(legacy as unknown as MarchandDeBiensValues),
    )
  })

  it('valide les lignes de charges avec ou sans taux, refuse un taux inconnu', () => {
    const withRate = (vatRate?: unknown) => ({
      ...complete,
      extraCharges: [{ id: 'c1', label: 'Assurance', amount: '500', vatRate }],
    })
    expect(validateMarchandData(withRate())).toBe(true)
    expect(validateMarchandData(withRate('0'))).toBe(true)
    expect(validateMarchandData(withRate('7'))).toBe(false)
  })
})

describe('résultat fiscal (IS + flat tax centralisés)', () => {
  it('IS à deux tranches sur le bénéfice', () => {
    const r = computeFlipResults(makeValues({ apartments: [lot('marge', '200000')] }))
    const expectedIS =
      Math.min(r.beneficeImposable, 42500) * 0.15 +
      Math.max(0, r.beneficeImposable - 42500) * 0.25
    expect(r.impotsSocietes).toBeCloseTo(expectedIS, 2)
  })

  it('flat tax 31,4 % sur les bénéfices nets distribués', () => {
    const r = computeFlipResults(makeValues({ apartments: [lot('marge', '200000')] }))
    expect(r.flatTaxRate).toBe(0.314)
    expect(r.flatTax).toBeCloseTo(Math.max(0, r.beneficesNets) * 0.314, 2)
    expect(r.dividendesEnPoche).toBeCloseTo(r.beneficesNets - r.flatTax, 2)
  })

  it('pas d’IS ni de flat tax en cas de perte', () => {
    const r = computeFlipResults(makeValues({ apartments: [lot('marge', '50000')] }))
    expect(r.margeNetteAvantIS).toBeLessThan(0)
    expect(r.impotsSocietes).toBe(0)
    expect(r.flatTax).toBe(0)
  })
})

describe('cohérence des hypothèses (F12)', () => {
  it('respecte les frais de notaire saisis manuellement', () => {
    const auto = computeFlipResults(makeValues({ apartments: [lot('marge', '200000')] }))
    const manuel = computeFlipResults(
      makeValues({ apartments: [lot('marge', '200000')], notaryFeesOverride: '10000' }),
    )
    expect(auto.effectiveNotaryFees).toBeCloseTo(3000, 2)
    expect(manuel.effectiveNotaryFees).toBe(10000)
    expect(manuel.acquisitionBase).toBe(110000)
  })

  it('utilise le détail des travaux par taux de TVA quand il est ouvert', () => {
    const r = computeFlipResults(
      makeValues({
        apartments: [lot('marge', '200000')],
        travauxDetailOpen: true,
        travaux55: '10000',
        travaux10: '10000',
        travaux20: '10000',
      }),
    )
    expect(r.travauxHT).toBe(30000)
    expect(r.tvaTravaux).toBeCloseTo(10000 * 0.055 + 10000 * 0.1 + 10000 * 0.2, 2)
  })

  it('intègre les frais financiers dans le coût de revient', () => {
    const r = computeFlipResults(
      makeValues({
        apartments: [lot('marge', '200000')],
        apportPercent: '20',
        ratePerYear: '6',
        durationMonths: '12',
      }),
    )
    // In fine : 80 % du montant d'opération × 6 % × 12/12
    expect(r.financialCost).toBeCloseTo(r.financementAmount * 0.06, 2)
    expect(r.totalCostForMarge).toBeCloseTo(r.amountOfOperation + r.financialCost, 2)
  })

  it('gère la virgule décimale française dans les saisies', () => {
    const r = computeFlipResults(
      makeValues({ apartments: [lot('marge', '200000,50')] }),
    )
    expect(r.totalRevente).toBeCloseTo(200000.5, 2)
  })
})
