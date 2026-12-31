import { Routes } from "@angular/router";
import { authGuard } from "./auth.guard";
import { LoginComponent } from "./login/login.component";
import { EcrituresComponent } from "./ecritures/ecritures.component";
import { EcritureFormComponent } from "./ecriture-form/ecriture-form.component";
import { BalanceComponent } from "./balance/balance.component";
import { AffectationComponent } from "./affectation/affectation.component";
import { OdComponent } from "./od/od.component";
import { EtatsComponent } from "./etats/etats.component";
import { DashboardComponent } from "./dashboard/dashboard.component";
import { BanqueComponent } from "./banque/banque.component";
import { IntegrateurComponent } from "./banque/integrateur.component";
import { FeComponent } from "./fe/fe.component";
import { TvaComponent } from "./tva/tva.component";
import { EdiComponent } from "./edi/edi.component";
import { ConfigurationComponent } from "./configuration/configuration.component";
import { FacturesComponent } from "./factures/factures.component";
import { AccessibiliteComponent } from "./accessibilite/accessibilite.component";

import { OrganisationComponent } from "./organisation/organisation.component";

import { ComparaisonComponent } from "./comparaison/comparaison.component";

import { ExportCrComponent } from "./export-cr/export-cr.component";

// ACC-07 : chaque écran déclare un titre unique et explicite, repris par le routeur
// (DefaultTitleStrategy) pour renseigner la balise <title> du document.
export const routes: Routes = [
  { path: "login", component: LoginComponent, title: "Connexion — Gestion comptable TPE/PME" },
  { path: "tableau-de-bord", component: DashboardComponent, canActivate: [authGuard], title: "Tableau de bord — Gestion comptable TPE/PME" },
  { path: "affectation", component: AffectationComponent, canActivate: [authGuard], title: "Affectation bancaire — Gestion comptable TPE/PME" },
  { path: "od", component: OdComponent, canActivate: [authGuard], title: "Opérations diverses — Gestion comptable TPE/PME" },
  { path: "etats", component: EtatsComponent, canActivate: [authGuard], title: "États financiers — Gestion comptable TPE/PME" },
  { path: "banque", component: BanqueComponent, canActivate: [authGuard], title: "Banque — Gestion comptable TPE/PME" },
  { path: "banque/integrateur", component: IntegrateurComponent, canActivate: [authGuard], title: "Intégrateur universel — Gestion comptable TPE/PME" },
  { path: "factures", component: FacturesComponent, canActivate: [authGuard], title: "Factures clients — Gestion comptable TPE/PME" },
  { path: "fe", component: FeComponent, canActivate: [authGuard], title: "Facturation électronique — Gestion comptable TPE/PME" },
  { path: "tva", component: TvaComponent, canActivate: [authGuard], title: "TVA — Gestion comptable TPE/PME" },
  { path: "edi", component: EdiComponent, canActivate: [authGuard], title: "EDI fiscal — Gestion comptable TPE/PME" },
  { path: "configuration", component: ConfigurationComponent, canActivate: [authGuard], title: "Configuration — Gestion comptable TPE/PME" },
  { path: "accessibilite", component: AccessibiliteComponent, title: "Déclaration d'accessibilité — Gestion comptable TPE/PME" },
  { path: "ecritures", component: EcrituresComponent, canActivate: [authGuard], title: "Écritures — Gestion comptable TPE/PME" },
  { path: "ecritures/nouvelle", component: EcritureFormComponent, canActivate: [authGuard], title: "Nouvelle écriture — Gestion comptable TPE/PME" },
  { path: "ecritures/:id/editer", component: EcritureFormComponent, canActivate: [authGuard], title: "Corriger une écriture — Gestion comptable TPE/PME" },
  { path: "balance", component: BalanceComponent, canActivate: [authGuard], title: "Balance générale — Gestion comptable TPE/PME" },
  { path: "organisation", component: OrganisationComponent, canActivate: [authGuard], title: "Organisation — Gestion comptable TPE/PME" },
  { path: "comparaison", component: ComparaisonComponent, canActivate: [authGuard], title: "Comparaison d'exercices — Gestion comptable TPE/PME" },
  { path: "export-cr", component: ExportCrComponent, canActivate: [authGuard], title: "Export compte de résultats — Gestion comptable TPE/PME" },
  { path: "", redirectTo: "/tableau-de-bord", pathMatch: "full" },
  { path: "**", redirectTo: "/tableau-de-bord" },
];
