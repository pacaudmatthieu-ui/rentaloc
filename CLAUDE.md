# RentaLoc — Contexte pour Claude

Document de passation : tout ce qu'une nouvelle session doit savoir pour
continuer le travail. Dernière mise à jour : 30/07/2026 (après PR #12).

## Le projet et l'utilisateur

- **RentaLoc** : simulateur d'investissement locatif + bilan marchand de biens.
  React 19 + TypeScript + Vite 7, Supabase (auth magic-link + sauvegardes),
  Recharts, html2pdf.js, lz-string. Déployé sur **Vercel** (auto-deploy de
  `main`), embarqué sur https://jmacademie.com/simulateur-d-investissement-locatif/
- **Matthieu Pacaud** (pacaudmatthieu-ui, pacaudmatthieu@gmail.com) : fondateur
  de **JM Académie** (formation en investissement immobilier). **Non technique**
  — toujours lui répondre en français simple, sans jargon, avec des preuves
  visuelles (captures d'écran envoyées via SendUserFile).
- Objectif business : outil irréprochable (calculs fiscaux fiables) qui attire
  des prospects vers JM Académie.

## Méthode de travail établie (validée par Matthieu)

1. `git fetch origin main && git checkout -B claude/<nom-du-pack> origin/main`
   — le fetch est OBLIGATOIRE (on s'est déjà fait avoir avec un origin/main périmé)
2. Implémenter → `npx tsc --noEmit` → `npx vitest run` → `npm run build`
3. Smoke test Playwright headless + capture d'écran envoyée à Matthieu :
   - `npx vite preview --port 4173 &`
   - script : `import { chromium } from '/opt/node22/lib/node_modules/playwright/index.mjs'`
     avec `chromium.launch({ executablePath: '/opt/pw-browsers/chromium' })`
4. Commit avec message français détaillé → push → PR → **merge immédiat**
   (pattern accepté : « tu peux pousser ça sur la version en ligne ? » → on
   merge direct, Vercel déploie `main` en 1-2 min)
5. Réponse en français avec le résumé et la capture.

Historique : PRs #1 à #12 toutes fusionnées (moteur fiscal, refonte visuelle,
parité MDB, bulles d'aide, pack confiance, pack vitesse, pack croissance,
opt-in RGPD, PDF, pack réalisme, charges sans pré-remplissage, estimateur travaux).

## Contraintes CRITIQUES (ne jamais enfreindre)

- **Protection des élèves JM Académie** : `api/subscribe.ts` ne doit JAMAIS
  modifier un contact Systeme.io existant. Lookup par email d'abord ; s'il
  existe → retour `{status:'ok'}` sans rien toucher. Seuls les NOUVEAUX
  contacts sont créés + tagués « RentaLoc - Simulateur ».
- **Ne jamais interroger directement le Supabase de production** (REST/SQL) :
  le classificateur de permissions le bloque (« Production Reads »). Si besoin
  d'agir sur la base : écrire un script SQL idempotent que Matthieu colle dans
  le SQL Editor de Supabase.
- **Apostrophes françaises dans strings.ts** : toute chaîne française contenant
  une apostrophe doit être entre guillemets doubles (`"L'impôt…"`) — les quotes
  simples ont déjà cassé le build deux fois.
- Ne pas créer de PR sans la merger (sauf demande contraire) ; ne jamais
  pousser sur une autre branche que celle créée pour le pack.

## Architecture — fichiers clés

- `src/panels/rental-investment/lib/calculations.ts` — moteur locatif unique :
  `parseInputs → simulateYears → applyFiscalYear(FiscalState)` ; revente via
  `computeSaleEvent` (frais de revente + IRA + impôt PV + CRD) consommé par le
  TRI, le graphique annuel et le tableau. Tous les régimes : micro-foncier,
  réel foncier/SCI IR, LMNP micro-BIC, LMNP réel (art. 39C), SCI IS, bailleur privé.
- `src/entities/finance/fiscal.ts` — constantes/fonctions fiscales 2026 :
  PFU 31,4 % (dividendes, depuis 01/01/2026), PS 18,6 % en meublé (LMNP) et 17,2 % en nu et sur les plus-values, IS 15/25 %
  (seuil 42 500 €), déficit foncier 10 700 € (art. 156), réintégration
  amortissements LMNP (LF 2025, art. 150 VB III), surtaxe PV (art. 1609 nonies G),
  frais de cession déductibles (art. 150 VA), IRA = min(6 mois d'intérêts,
  3 % du CRD) (art. L313-47).
- Régime `lmnp_reel_2027` (LF 2027, art. 7, adoptée 18/12/2026 sous réserve du
  Conseil constitutionnel) : amortissement du bâti plafonné à min(2,5 % × base
  hors terrain, 10 000 €/an/foyer), aucun report des amortissements non déduits
  (plus de réserve 39 C), mobilier hors plafond, PV : réintégration des seuls
  amortissements déduits. Constantes dans `lib/constants.ts`.
- Règles vérifiées par l'audit du 28/12/2026 (ne pas revenir dessus sans source) :
  - Prélèvements sociaux : champ vide, 17,2 ou 18,6 = suit le régime ; autre valeur respectée.
  - Réel foncier / SCI IR : budget travaux déduit l'année 1 (entretien, amélioration) ;
    la synthèse porte alors sur l'année 2.
  - LMNP réel et SCI IS : intérêts COURUS (différé total compris) ; terrain (20 %) retiré
    du prix seulement, travaux amortis à 100 %.
  - Plus-value en nom propre : frais réels ou 7,5 %, travaux réels ou 15 % (plus de 5 ans) ;
    seul l'amortissement du prix d'achat est réintégré, suivi par composant.
  - SCI IS : la vente entre dans le résultat de l'exercice (VNC sans les frais déjà
    passés en charges, IRA déduite, déficits imputés) ; flat tax comptée dans le TRI.
  - Bailleur privé : 8 000 € plafonnent la DÉDUCTION ; amortissement avant les déficits.
  - Marchand de biens : TVA choisie sur chaque charge libre, apport limité à 100 %.
- Le PDF est rendu hors de `.rentaloc-app` : il ne reçoit aucun style de l'application.
- Taux d'amortissement du bâti en LMNP réel et SCI IS : champ `buildingDepreciationPercent`
  (vide = 3,5 %, hypothèse à valider par un comptable).
  Amortissement linéaire arrêté à 100 % (bâti et mobilier). Dans le tableau :
  `depreciation` = calculé, `depreciationUsed` = déduit, `depreciationLost` = perdu.
- `src/panels/property-flip/lib/computeFlipResults.ts` — moteur MDB unifié
  (TVA sur marge art. 268 CGI, TVA récupérable, quote-part déductible).
- `src/panels/rental-investment/model/types.ts` — `SimulationFormValues`
  (tout en string) + `INITIAL_VALUES`. Champs de charges VIDES par défaut
  (choix de Matthieu : pas de pré-remplissage, budgets estimés dans les bulles) ;
  vacance et gestion à 0. Champs optionnels récents : `chargesRevaluationPercent`,
  `resaleFeesPercent`, `annualCFE`, `annualAccountingFees`, `surfaceM2`.
- `src/panels/rental-investment/model/presets.ts` — 3 exemples complets
  (studio 25 m², T2 45 m², immeuble 160 m²) qui, eux, restent pré-remplis.
- `src/panels/rental-investment/ui/RentalPanelPage.tsx` — panneau locatif ;
  contient l'estimateur travaux (3 typologies : 200/550/1100 €/m² × surface).
- `src/shared/i18n/strings.ts` — ~600 clés FR/EN. Toute string UI passe par là.
- `src/shared/ui/` — FormField (champ vide = valide = 0), HelpTip (bulles,
  position:fixed), VerdictBar, SavedSimulationsPanel (opt-in newsletter à la
  connexion → /api/subscribe).
- `src/features/export-pdf/report.ts` — rapport PDF brandé (pagebreak CSS,
  détail d'acquisition) ; `src/features/share-link/lib.ts` — partage par lien
  (lz-string `#s=…`).
- `api/subscribe.ts` — capture email → Systeme.io (protection élèves, voir plus haut).
- `api/keepalive.ts` + `vercel.json` — cron quotidien 6h UTC qui ping Supabase
  (évite la mise en pause du projet gratuit après 7 jours → « load failed »).
- Tests : `npx vitest run` — 121 tests (5 fichiers). Dans
  `calculations.test.ts`, `makeValues()` neutralise explicitement tous les
  champs (y compris les champs Réalisme à '0') : la modifier avec précaution.

## Intégrations externes (IDs à connaître)

- **Supabase** : projet `yrruaymlqncyltkgticg` (URL et clé publishable
  hardcodées dans `src/shared/lib/supabase.ts` — c'est la clé publique, OK).
  RLS activée sur `saved_simulations` (4 policies `auth.uid() = user_id`).
- **Systeme.io** (connecteur MCP dispo) : tag « RentaLoc - Simulateur »
  = **2079709** ; tag « Bienvenue - JM Académie » (porte d'entrée de la séquence
  de bienvenue) = **2075599** ; règle d'automatisation RentaLoc→Bienvenue
  = **2353104** (créée par Claude, active). La clé API est dans Vercel
  (`SYSTEME_IO_API_KEY`) — ne jamais la demander en chat.
- **Vercel** : projet lié au repo, auto-deploy `main`, previews sur PR.
  Un doublon `rentaloc-rmnu` existe peut-être encore (à supprimer par Matthieu).
- **GitHub MCP** pour les PR/merges (pas de gh CLI en environnement distant).

## Intégration WordPress sans iframe

- Tous les styles sont confinés sous `.rentaloc-app` (postcss.config.cjs,
  postcss-prefix-selector) : ne JAMAIS écrire de CSS global (:root, body).
- `npm run build:wp` produit `dist-wp/rentaloc.js` + `rentaloc.css` (noms
  stables, un seul fichier, base './'). Le workflow
  `.github/workflows/build-wp.yml` reconstruit et committe dist-wp/ à
  chaque push sur main puis purge jsDelivr. La page WordPress charge :
  `<div id="rentaloc-root"></div>` + le CSS/JS via
  https://cdn.jsdelivr.net/gh/pacaudmatthieu-ui/rentaloc@main/dist-wp/…
- Anti-cache : jsDelivr laisse les navigateurs garder les fichiers 7 jours.
  La page WordPress ne charge donc que `dist-wp/loader.js` (stable), qui lit
  `dist-wp/version.json` en `cache: 'no-store'` puis charge rentaloc.css/js
  avec `?v=<version>`. `scripts/wp-postbuild.mjs` (dans `build:wp`) génère
  version.json et copie `wp/loader.js` ; le workflow purge les 4 fichiers.
- Le portail de la modale d'import réapplique la classe `.rentaloc-app`.
- api/subscribe.ts autorise le CORS depuis jmacademie.com (préflight OPTIONS).

## Environnement de vérification

- Lint : 23 erreurs PRÉEXISTANTES (react-hooks compiler dans App.tsx et
  FlipPanelPage) — ne pas s'alarmer, vérifier seulement qu'on n'en ajoute pas.
- Proxy réseau : jmacademie.com et *.vercel.app souvent bloqués en WebFetch ;
  `curl https://rentaloc.vercel.app/api/...` fonctionne pour tester les
  fonctions serveur.

## Reste à faire / idées en attente

- Matthieu doit tester le PDF sur son téléphone (correctif PR #9).
- Éventuellement : étendre l'estimateur travaux au panneau marchand de biens ;
  ajuster les ratios €/m² si Matthieu fournit les siens.
- Vérification en conditions réelles de la chaîne prospect (email inconnu →
  contact créé + 2 tags + premier email de la séquence de bienvenue).
