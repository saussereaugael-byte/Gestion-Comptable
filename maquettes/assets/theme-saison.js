/* ============================================================
   Visuels saisonniers : sélection automatique selon la date du jour
   + switch manuel en haut à droite de chaque page (choix persisté).
   Hiver (Iceberg) : 21/12 → 20/03  ·  Printemps : 20/03 → 21/06
   Été : 21/06 → 23/09               ·  Automne : 23/09 → 21/12
   Tous les visuels respectent la déclaration d'accessibilité (AA).
   ============================================================ */
(function () {
  'use strict';
  var SAISONS = [
    { nom: 'hiver',     label: 'Hiver (Iceberg)', css: null },
    { nom: 'printemps', label: 'Printemps',       css: 'assets/theme-printemps.css' },
    { nom: 'ete',       label: 'Été',             css: 'assets/theme-ete.css' },
    { nom: 'automne',   label: 'Automne',         css: 'assets/theme-automne.css' }
  ];
  var CLE = 'theme-saison'; /* localStorage : 'auto' | hiver | printemps | ete | automne */

  function saisonDuJour(d) {
    var m = d.getMonth() + 1, j = d.getDate();
    if ((m === 12 && j >= 21) || (m <= 3 && (m < 3 || j < 20))) return 'hiver';
    if ((m === 3 && j >= 20) || (m > 3 && m < 6) || (m === 6 && j < 21)) return 'printemps';
    if ((m === 6 && j >= 21) || (m > 6 && m < 9) || (m === 9 && j < 23)) return 'ete';
    return 'automne'; /* 23/09 → 20/12 */
  }

  function saisonDef(nom) {
    for (var i = 0; i < SAISONS.length; i++) if (SAISONS[i].nom === nom) return SAISONS[i];
    return null;
  }

  function appliquer(nom) {
    var s = saisonDef(nom);
    var existant = document.getElementById('theme-saison-css');
    if (s && s.css) {
      if (!existant) {
        var link = document.createElement('link');
        link.id = 'theme-saison-css';
        link.rel = 'stylesheet';
        document.head.appendChild(link);
        existant = link;
      }
      if (existant.getAttribute('href') !== s.css) existant.setAttribute('href', s.css);
    } else if (existant) {
      existant.remove();
    }
    if (document.body) document.body.setAttribute('data-saison', nom);
    var sel = document.getElementById('theme-switch');
    if (sel) sel.value = nom;
  }

  function themeChoisi() {
    var v = null;
    try { v = localStorage.getItem(CLE); } catch (e) {}
    if (!v) v = document.documentElement.getAttribute('data-theme-saison');
    if (v && v !== 'auto' && saisonDef(v)) return v;
    return saisonDuJour(new Date());
  }

  function definirTheme(nom, persister) {
    appliquer(nom);
    if (persister) { try { localStorage.setItem(CLE, nom); } catch (e) {} }
  }

  function construireSwitch() {
    var topbar = document.querySelector('.topbar');
    if (!topbar || document.getElementById('theme-switch')) return;
    var wrap = document.createElement('div');
    wrap.className = 'theme-switch';
    var label = document.createElement('label');
    label.className = 'sr-only';
    label.setAttribute('for', 'theme-switch');
    label.textContent = 'Choisir le visuel (thème saisonnier)';
    var sel = document.createElement('select');
    sel.id = 'theme-switch';
    sel.setAttribute('aria-label', 'Visuel saisonnier : automatique selon la date, ou thème fixe');
    var optAuto = document.createElement('option');
    optAuto.value = 'auto'; optAuto.textContent = 'Auto (saison du jour)';
    sel.appendChild(optAuto);
    for (var i = 0; i < SAISONS.length; i++) {
      var o = document.createElement('option');
      o.value = SAISONS[i].nom; o.textContent = SAISONS[i].label;
      sel.appendChild(o);
    }
    var choix = null; try { choix = localStorage.getItem(CLE); } catch (e) {}
    sel.value = (choix && choix !== 'auto') ? choix : 'auto';
    sel.addEventListener('change', function () {
      if (sel.value === 'auto') {
        try { localStorage.setItem(CLE, 'auto'); } catch (e) {}
        appliquer(saisonDuJour(new Date()));
      } else {
        definirTheme(sel.value, true);
      }
    });
    wrap.appendChild(label);
    wrap.appendChild(sel);
    topbar.appendChild(wrap); /* flex space-between : se place à droite */
  }

  function init() {
    construireSwitch();
    appliquer(themeChoisi());
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  /* API publique pour les maquettes (index) */
  window.definirTheme = definirTheme;
  window.saisonDuJour = saisonDuJour;
})();
