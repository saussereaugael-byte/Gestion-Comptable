import { Component } from "@angular/core";
import { CommonModule } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { ActivatedRoute, Router } from "@angular/router";
import { ApiService } from "../api.service";

@Component({
  selector: "app-login",
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="login-card">
      <h1>Compta TPE/PME</h1>
      <p class="muted">Connexion (compte démo : demo&#64;compta.local / demo1234)</p>
      <p class="muted" *ngIf="message" role="status" aria-live="polite">{{ message }}</p>
      <label for="email">Email</label>
      <input id="email" type="email" [(ngModel)]="email" autocomplete="username">
      <label for="password">Mot de passe</label>
      <input id="password" type="password" [(ngModel)]="password" autocomplete="current-password">
      <button class="btn-primary" (click)="submit()" [disabled]="loading">{{ deconnecte ? "Se reconnecter" : "Se connecter" }}</button>
      <p class="error" *ngIf="error" role="alert">{{ error }}</p>
    </div>
  `,
})
export class LoginComponent {
  email = "demo@compta.local";
  password = "demo1234";
  error = "";
  loading = false;
  deconnecte = false;
  message = "";

  constructor(private api: ApiService, private router: Router, private route: ActivatedRoute) {
    // Après une déconnexion manuelle (ou un token devenu invalide), on revient ici pour se reconnecter.
    this.route.queryParamMap.subscribe((q) => {
      this.deconnecte = q.get("deconnecte") === "1";
      this.message = this.deconnecte ? "Session fermée — veuillez vous reconnecter." : "";
    });
    const email = localStorage.getItem("compta_email");
    if (email) this.email = email;
  }

  submit(): void {
    this.loading = true;
    this.error = "";
    this.api.login(this.email, this.password).subscribe({
      next: () => this.router.navigate(["/ecritures"]),
      error: () => {
        this.loading = false;
        this.error = "Identifiants invalides";
      },
    });
  }
}
