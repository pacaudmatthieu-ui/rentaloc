export const LAND_PERCENT = 0.2
/** Durée retenue tant que le champ est vide (pendant la saisie) */
export const DEFAULT_LOAN_MONTHS = 240
/** 50 ans : au-delà c'est une faute de frappe (« 2035 »), et le calcul bloquerait l'écran */
export const MAX_DURATION_MONTHS = 600
export const FURNITURE_DEPRECIATION_RATE = 0.1
/** Taux moyen du bâti en LMNP réel et SCI IS (amortissement par composants) quand l'utilisateur n'en saisit pas */
export const DEFAULT_BUILDING_RATE_PERCENT = 3.5
/** Bailleur privé (LF 2026) : logement ancien rénové en loyer intermédiaire */
export const BAILLEUR_PRIVE_BUILDING_RATE = 0.03
/** Plafond annuel de la déduction (pas de l'économie d'impôt), par foyer fiscal */
export const BAILLEUR_PRIVE_DEDUCTION_CAP_EUR = 8000

/**
 * LMNP réel — règles de la loi de finances pour 2027 (art. 17, texte adopté en
 * lecture définitive le 18/12/2026 par 49.3, sous réserve de la décision du
 * Conseil constitutionnel). Location meublée longue durée (hors tourisme) :
 * amortissement de l'immeuble déductible dans la limite de 2,5 %/an de la
 * base hors terrain ET de 10 000 €/an par foyer fiscal ; les amortissements
 * non déduits ne sont plus reportables.
 */
export const LMNP_2027_BUILDING_RATE_CAP = 0.025
export const LMNP_2027_BUILDING_CAP_EUR = 10000
