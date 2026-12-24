/*
 * RentaLoc — chargeur pour l'intégration WordPress (sans iframe).
 *
 * Pourquoi : jsDelivr autorise les navigateurs à garder rentaloc.js en cache
 * pendant 7 jours. Sans ce chargeur, une mise à jour mettait jusqu'à une
 * semaine à atteindre les visiteurs qui avaient déjà ouvert la page.
 *
 * Comment : on lit version.json SANS cache navigateur (cache: 'no-store'),
 * puis on charge rentaloc.css / rentaloc.js avec ?v=<version>. Le navigateur
 * ne re-télécharge donc le simulateur que quand la version change.
 * Ce fichier-ci est volontairement stable : il peut rester en cache.
 */
(function () {
  var BASE =
    (typeof window !== 'undefined' && window.RENTALOC_BASE) ||
    'https://cdn.jsdelivr.net/gh/pacaudmatthieu-ui/rentaloc@main/dist-wp/'

  function inject(version) {
    var q = version ? '?v=' + encodeURIComponent(version) : ''
    var css = document.createElement('link')
    css.rel = 'stylesheet'
    css.href = BASE + 'rentaloc.css' + q
    document.head.appendChild(css)
    var js = document.createElement('script')
    js.type = 'module'
    js.src = BASE + 'rentaloc.js' + q
    document.head.appendChild(js)
  }

  if (typeof fetch !== 'function') {
    inject('')
    return
  }
  fetch(BASE + 'version.json', { cache: 'no-store' })
    .then(function (r) { return r.ok ? r.json() : null })
    .then(function (j) { inject(j && j.version ? String(j.version) : '') })
    .catch(function () { inject('') })
})()
