import { beforeEach, describe, expect, it, vi } from 'vitest'
import { INITIAL_VALUES } from '../../panels/rental-investment/model/types'
import { MB_INITIAL, withMarchandDefaults } from '../../panels/property-flip/model/types'

const ID_KEY = 'rentaloc_current_simulation_comparison_id'
const rental = (purchasePrice: string) => ({ ...INITIAL_VALUES, purchasePrice })

/** Nouveau module = nouvelle page : la mémoire du store repart de zéro, pas localStorage */
async function loadPage() {
  vi.resetModules()
  const { useComparisonStore } = await import('./useComparisonStore')
  useComparisonStore.getState().initialize()
  return useComparisonStore
}

beforeEach(() => {
  const data = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  })
})

describe('simulation ouverte depuis la comparaison', () => {
  it('suit la saisie, puis plus rien après detachCurrentSimulation', async () => {
    const store = await loadPage()
    store.getState().addToComparison('rental', rental('100000'))
    localStorage.setItem(ID_KEY, store.getState().simulations[0].id)
    store.getState().updateSimulationData('rental', rental('100000'))
    store.getState().updateSimulationData('rental', rental('110000'))
    expect(store.getState().simulations[0].data).toMatchObject({ purchasePrice: '110000' })

    store.getState().detachCurrentSimulation()
    expect(localStorage.getItem(ID_KEY)).toBeNull()
    store.getState().updateSimulationData('rental', rental('999000'))
    expect(store.getState().simulations[0].data).toMatchObject({ purchasePrice: '110000' })
  })

  it('un lien partagé ouvert plus tard n’écrase pas la simulation comparée', async () => {
    let store = await loadPage()
    store.getState().addToComparison('rental', rental('100000'))
    localStorage.setItem(ID_KEY, store.getState().simulations[0].id)

    store = await loadPage()
    store.getState().updateSimulationData('rental', rental('999000'))
    expect(store.getState().simulations[0].data).toMatchObject({ purchasePrice: '100000' })
    expect(localStorage.getItem(ID_KEY)).toBeNull()
  })

  it('un simple rechargement de page garde le lien, même avec des champs plus récents', async () => {
    let store = await loadPage()
    const legacy = JSON.parse(JSON.stringify({ ...MB_INITIAL, purchasePrice: '200000' }))
    delete legacy.notaryFeesOverride
    delete legacy.apartments[0].tvaRegime
    store.getState().addToComparison('property-flipping', legacy)
    localStorage.setItem(ID_KEY, store.getState().simulations[0].id)

    store = await loadPage()
    const loaded = withMarchandDefaults(legacy)
    store.getState().updateSimulationData('property-flipping', loaded)
    store.getState().updateSimulationData('property-flipping', { ...loaded, purchasePrice: '210000' })
    expect(store.getState().simulations[0].data).toMatchObject({ purchasePrice: '210000' })
  })
})

describe('noms par défaut', () => {
  it('ne réutilise pas un nom encore présent après une suppression', async () => {
    const store = await loadPage()
    for (const price of ['1', '2', '3']) store.getState().addToComparison('rental', rental(price))
    store.getState().removeFromComparison(store.getState().simulations[0].id)
    store.getState().addToComparison('rental', rental('4'))
    expect(store.getState().simulations.map((s) => s.name)).toEqual([
      'Investissement locatif 2',
      'Investissement locatif 3',
      'Investissement locatif 4',
    ])
  })
})
