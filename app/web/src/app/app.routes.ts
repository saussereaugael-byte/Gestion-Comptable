import { Routes } from "@angular/router";
import { authGuard } from "./auth.guard";
import { LoginComponent } from "./login/login.component";
import { EcrituresComponent } from "./ecritures/ecritures.component";
import { EcritureFormComponent } from "./ecriture-form/ecriture-form.component";
import { BalanceComponent } from "./balance/balance.component";
import { AffectationComponent } from "./affectation/affectation.component";
import { OdComponent } from "./od/od.component";
import { EtatsComponent } from "./etats/etats.component";

export const routes: Routes = [
  { path: "login", component: LoginComponent },
  { path: "affectation", component: AffectationComponent, canActivate: [authGuard] },
  { path: "od", component: OdComponent, canActivate: [authGuard] },
  { path: "etats", component: EtatsComponent, canActivate: [authGuard] },
  { path: "ecritures", component: EcrituresComponent, canActivate: [authGuard] },
  { path: "ecritures/nouvelle", component: EcritureFormComponent, canActivate: [authGuard] },
  { path: "balance", component: BalanceComponent, canActivate: [authGuard] },
  { path: "", redirectTo: "/ecritures", pathMatch: "full" },
  { path: "**", redirectTo: "/ecritures" },
];
