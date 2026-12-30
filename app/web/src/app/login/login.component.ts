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
      <p class="muted"><a href="#" (click)="$event.preventDefault(); mode = mode === 'oublie' ? 'login' : 'oublie'">Mot de passe oublié ?</a></p>

      <!-- AUT-01 : auto-enregistrement (compte EN_ATTENTE, validé ensuite par l'administrateur) -->
      <p class="muted"><a href="#" (click)="$event.preventDefault(); mode = mode === 'register' ? 'login' : 'register'">Créer un compte</a></p>

      <form *ngIf="mode === 'oublie'" (ngSubmit)="oublie()">
        <h2>Mot de passe oublié (AUT-04)</h2>
        <label for="email-oublie">Adresse email</label>
        <input id="email-oublie" type="email" name="emailOublie" [(ngModel)]="email" required />
        <button class="btn-primary" type="submit">Envoyer le lien de réinitialisation</button>
      </form>

      <form *ngIf="mode === 'register'" (ngSubmit)="enregistrer()">
        <h2>Créer un compte (AUT-01)</h2>
        <label for="email-register">Email</label>
        <input id="email-register" type="email" name="emailRegister" [(ngModel)]="email" required />
        <label for="password-register">Mot de passe (12 caractères min.)</label>
        <input id="password-register" type="password" name="passwordRegister" [(ngModel)]="password" required minlength="12" autocomplete="new-password" />
        <button class="btn-primary" type="submit">S'enregistrer</button>
      </form>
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
  mode: "login" | "oublie" | "register" = "login";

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

  /** AUT-01 : auto-enregistrement → compte EN_ATTENTE de validation par l'administrateur. */
  enregistrer(): void {
    this.error = "";
    this.api.register(this.email, this.password).subscribe({
      next: (r: any) => {
        this.mode = "login";
        this.message = r.message ?? "Votre compte est en attente de validation par l'administrateur";
      },
      error: (e) => (this.error = e.error?.message ?? "Erreur lors de l'enregistrement"),
    });
  }

  /** AUT-04 : mot de passe oublié — réponse générique, email envoyé si le compte existe. */
  oublie(): void {
    this.error = "";
    this.api.motDePasseOublie(this.email).subscribe({
      next: (r: any) => {
        this.mode = "login";
        this.message = r.message ?? "Si cette adresse correspond à un compte, un email de réinitialisation a été envoyé";
      },
      error: (e) => (this.error = e.error?.message ?? "Erreur"),
    });
  }
}
