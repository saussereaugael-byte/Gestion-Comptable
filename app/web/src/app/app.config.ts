import { APP_INITIALIZER, ApplicationConfig } from "@angular/core";
import { provideRouter } from "@angular/router";
import { provideHttpClient, withInterceptorsFromDi, HTTP_INTERCEPTORS } from "@angular/common/http";
import { firstValueFrom, of } from "rxjs";
import { catchError } from "rxjs/operators";
import { routes } from "./app.routes";
import { SessionInterceptor } from "./session.interceptor";
import { ApiService } from "./api.service";

/**
 * Revue sécurité point 2 : restaure la session depuis le cookie HttpOnly AVANT le premier
 * rendu, pour que le guard (synchrone) voie l'état correct après un rechargement de page.
 * En cas d'échec (pas de cookie valide), on continue sans session — l'app affiche /login.
 */
function initialiserSession(api: ApiService): () => Promise<unknown> {
  return () =>
    firstValueFrom(api.restaurerSession().pipe(catchError(() => of(null)))).catch(() => null);
}

export const appConfig: ApplicationConfig = {
  providers: [
    provideRouter(routes),
    provideHttpClient(withInterceptorsFromDi()),
    // Revue sécurité point 2 : withCredentials sur toutes les requêtes (cookie de session HttpOnly).
    { provide: HTTP_INTERCEPTORS, useClass: SessionInterceptor, multi: true },
    {
      provide: APP_INITIALIZER,
      useFactory: initialiserSession,
      deps: [ApiService],
      multi: true,
    },
  ],
};
