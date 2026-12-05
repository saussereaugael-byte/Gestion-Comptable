import { Component } from "@angular/core";
import { CommonModule } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { Router } from "@angular/router";
import { ApiService } from "../api.service";

@Component({
  selector: "app-login",
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="login-card">
      <h1>Compta TPE/PME</h1>
      <p class="muted">Connexion (compte démo : demo&#64;compta.local / demo1234)</p>
      <label for="email">Email</label>
      <input id="email" type="email" [(ngModel)]="email" autocomplete="username">
      <label for="password">Mot de passe</label>
      <input id="password" type="password" [(ngModel)]="password" autocomplete="current-password">
      <button class="btn-primary" (click)="submit()" [disabled]="loading">Se connecter</button>
      <p class="error" *ngIf="error">{{ error }}</p>
    </div>
  `,
})
export class LoginComponent {
  email = "demo@compta.local";
  password = "demo1234";
  error = "";
  loading = false;

  constructor(private api: ApiService, private router: Router) {}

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
