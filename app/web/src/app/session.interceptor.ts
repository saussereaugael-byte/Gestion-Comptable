import { Injectable } from "@angular/core";
import { HttpEvent, HttpHandler, HttpInterceptor, HttpRequest } from "@angular/common/http";
import { Observable } from "rxjs";

/**
 * Revue sécurité point 2 : ajoute `withCredentials: true` à toutes les requêtes sortantes
 * pour que le navigateur joigne automatiquement le cookie de session HttpOnly
 * (posé par l'API à la connexion). Le token n'a plus besoin d'être lu depuis le JS.
 */
@Injectable()
export class SessionInterceptor implements HttpInterceptor {
  intercept(req: HttpRequest<any>, next: HttpHandler): Observable<HttpEvent<any>> {
    return next.handle(req.clone({ withCredentials: true }));
  }
}
