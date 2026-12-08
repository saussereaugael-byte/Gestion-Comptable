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
import { FeComponent } from "./fe/fe.component";
import { TvaComponent } from "./tva/tva.component";
import { EdiComponent } from "./edi/edi.component";
import { ConfigurationComponent } from "./configuration/configuration.component";
import { FacturesComponent } from "./factures/factures.component";
import { AccessibiliteComponent } from "./accessibilite/accessibilite.component";

export const routes: Routes = [
  { path: "login", component: LoginComponent },
  { path: "tableau-de-bord", component: DashboardComponent, canActivate: [authGuard] },
  { path: "affectation", component: AffectationComponent, canActivate: [authGuard] },
  { path: "od", component: OdComponent, canActivate: [authGuard] },
  { path: "etats", component: EtatsComponent, canActivate: [authGuard] },
  { path: "banque", component: BanqueComponent, canActivate: [authGuard] },
  { path: "factures", component: FacturesComponent, canActivate: [authGuard] },
  { path: "fe", component: FeComponent, canActivate: [authGuard] },
  { path: "tva", component: TvaComponent, canActivate: [authGuard] },
  { path: "edi", component: EdiComponent, canActivate: [authGuard] },
  { path: "configuration", component: ConfigurationComponent, canActivate: [authGuard] },
  { path: "accessibilite", component: AccessibiliteComponent },
  { path: "ecritures", component: EcrituresComponent, canActivate: [authGuard] },
  { path: "ecritures/nouvelle", component: EcritureFormComponent, canActivate: [authGuard] },
  { path: "ecritures/:id/editer", component: EcritureFormComponent, canActivate: [authGuard] },
  { path: "balance", component: BalanceComponent, canActivate: [authGuard] },
  { path: "", redirectTo: "/tableau-de-bord", pathMatch: "full" },
  { path: "**", redirectTo: "/tableau-de-bord" },
];
