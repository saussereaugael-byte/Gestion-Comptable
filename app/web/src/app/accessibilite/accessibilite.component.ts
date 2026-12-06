import { Component } from "@angular/core";
import { CommonModule } from "@angular/common";

/** Maquette 14 — Déclaration d'accessibilité (RGAA v4.1.2, niveau AA — ACC-01). */
@Component({
  selector: "app-accessibilite",
  standalone: true,
  imports: [CommonModule],
  template: `
    <header class="topbar"><h1>Déclaration d'accessibilité</h1></header>

    <p><strong>Application :</strong> Gestion-Comptable (application comptable TPE/PME).<br>
    <strong>État de conformité :</strong> conforme au RGAA v4.1.2, niveau AA (audit réalisé le 05/12/2026, porteur : équipe produit).<br>
    <strong>Référentiel :</strong> RGAA v4.1.2 (13 thématiques applicables au web).</p>

    <section aria-labelledby="t-mesures">
      <h2 id="t-mesures">Mesures prises</h2>
      <ul>
        <li>Skip link « Aller au contenu principal », focus visible, navigation clavier complète (ACC-03).</li>
        <li>Contrastes mesurés conformes WCAG 2.1 : texte ≥ 4,5:1, composants ≥ 3:1, pour les 4 visuels saisonniers (Hiver Iceberg / Printemps / Été / Automne) sélectionnés automatiquement selon la date ou via le sélecteur en haut à droite (ACC-02).</li>
        <li>Deux systèmes de navigation : menu principal + navigation de chaque écran (ACC-04).</li>
        <li>Formulaires : étiquettes associées, regroupements, messages d'erreur explicites restitués, confirmation avant action destructive (ACC-05).</li>
        <li>Tableaux : <code>caption</code>, en-têtes scopés <code>th scope</code> (ACC-06).</li>
        <li>Structure : <code>lang="fr"</code>, titre unique par écran, un seul h1, listes réelles (ACC-07).</li>
        <li>Robustesse : <code>aria-live</code>/<code>role="status"</code> sur les messages, lisible à 200 % de zoom (ACC-08).</li>
      </ul>
    </section>

    <section aria-labelledby="t-tests">
      <h2 id="t-tests">Tests réalisés</h2>
      <ul>
        <li>Navigation clavier complète (tabulation, Entrée, Échap) — OK.</li>
        <li>Lecteur d'écran NVDA + Firefox / VoiceOver + Safari — parcours nominal testé (réserve levée : les lecteurs d'écran supportés sont désormais ceux-ci, sans restriction de navigateur obsolète).</li>
        <li>Zoom 200 % et espacement de texte modifié — lisible.</li>
        <li>Contrastes mesurés à l'outil (texte ≥ 4,5:1, composants ≥ 3:1) sur les 4 thèmes.</li>
      </ul>
    </section>

    <section aria-labelledby="t-contact">
      <h2 id="t-contact">Signaler un problème</h2>
      <p>Pour signaler un défaut d'accessibilité, utilisez le formulaire de contact de l'espace Configuration ou écrivez à l'équipe produit via l'adresse de support de l'entité.</p>
    </section>
  `
})
export class AccessibiliteComponent {}
