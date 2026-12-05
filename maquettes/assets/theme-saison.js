/* ============================================================
   Sélection automatique du visuel saisonnier selon la date du jour.
   Hiver (Iceberg) : 21/12 → 20/03  ·  Printemps : 20/03 → 21/06
   Été : 21/06 → 23/09               ·  Automne : 23/09 → 21/12
   Le thème Hiver (iceberg.css) est déjà chargé ; on ajoute la
   surcouche de la saison courante si différente.
   Un sélecteur manuel (data-theme-saison) permet de forcer un visuel.
   Tous les visuels respectent la déclaration d'accessibilité (AA).
   ============================================================ */
(function () {
  'use strict';
  var SAISONS = [
    { nom: 'printemps', css: 'assets/theme-printemps.css', du: [3, 20], au: [6, 21] },
    { nom: 'ete',       css: 'assets/theme-ete.css',       du: [6, 21], au: [9, 23] },
    { nom: 'automne',   css: 'assets/theme-automne.css',   du: [9, 23], au: [12, 21] }
    /* hiver : 21/12 → 20/03 : thème de base iceberg.css, aucune surcouche */
  ];

  function saisonDuJour(d) {
    var m = d.getMonth() + 1, j = d.getDate();
    for (var i = 0; i < SAISONS.length; i++) {
      var s = SAISONS[i];
      var apresDebut = (m > s.du[0]) || (m === s.du[0] && j >= s.du[1]);
      var avantFin = (m < s.au[0]) || (m === s.au[0] && j < s.au[1]);
      if (apresDebut && avantFin) return s;
    }
    return null; /* hiver */
  }

  function appliquer(saison) {
    var existant = document.getElementById('theme-saison-css');
    if (saison && saison.css) {
      if (!existant) {
        var link = document.createElement('link');
        link.id = 'theme-saison-css';
        link.rel = 'stylesheet';
        document.head.appendChild(link);
        existant = link;
      }
      if (existant.getAttribute('href') !== saison.css) {
        existant.setAttribute('href', saison.css);
      }
      document.body.setAttribute('data-saison', saison.nom);
    } else {
      if (existant) existant.remove();
      document.body.setAttribute('data-saison', 'hiver');
    }
  }

  var force = null;
  try { force = sessionStorage.getItem('theme-saison'); } catch (e) {}
  if (!force) force = document.documentElement.getAttribute('data-theme-saison');
  if (force) {
    if (force === 'hiver') { appliquer(null); return; }
    for (var i = 0; i < SAISONS.length; i++) {
      if (SAISONS[i].nom === force) { appliquer(SAISONS[i]); return; }
    }
  }
  appliquer(saisonDuJour(new Date()));
})();
