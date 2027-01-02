// F2/F3/F4 (STD §9.7, docs/mise-en-production-mvp-local.md §3) : helpers du
// « mode exposé » (exposition web par tunnel HTTPS, DEP-02). Le mode exposé durcit
// la configuration de l'installation :
//   - F2 : ORIGINES_AUTORISEES OBLIGATOIRE (fail-fast au démarrage) — sans elle,
//     l'anti-CSRF est inactif et le CORS reflète toute origine (comportement dev) ;
//   - F3 : 2FA TOTP obligatoire (totpObligatoire) ;
//   - F4 : cookie Secure paramétrable (cookieSecure).
// Le mode est un paramètre d'installation (DEP-01), pas une branche de code.

// MODE_EXPOSE=true active le mode exposé (casse et espaces tolérés ; toute autre
// valeur — absente, « false », « 1 » — laisse le mode local/dev).
export function modeExpose(): boolean {
  return (process.env.MODE_EXPOSE || "").trim().toLowerCase() === "true";
}

// Même parsing que http/middlewares.ts (ORIGINES_AUTORISEES) mais évalué à
// l'appel — nécessaire pour le fail-fast au démarrage et pour les tests.
export function origininesAutorisees(): string[] {
  return (process.env.ORIGINES_AUTORISEES ?? "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
}

// F2 : en mode exposé, refuser de démarrer sans ORIGINES_AUTORISEES — sans elle,
// antiCsrf laisse passer toutes les mutations et le CORS reflète toute origine.
export function verifierConfigurationExposition(): void {
  if (modeExpose() && origininesAutorisees().length === 0) {
    throw new Error(
      "MODE_EXPOSE=true sans ORIGINES_AUTORISEES : démarrage refusé en mode exposé " +
        "(anti-CSRF inactif et CORS permissif sinon). Renseigner " +
        "ORIGINES_AUTORISEES=https://<url-du-tunnel> dans app/api/.env.",
    );
  }
}

// F3 : 2FA TOTP obligatoire (paramètre d'installation TOTP_OBLIGATOIRE=true,
// à activer en mode exposé — DEP-03). Orthogonal à MODE_EXPOSE pour permettre
// l'enrôlement en local (mode non exposé) avant exposition.
export function totpObligatoire(): boolean {
  return (process.env.TOTP_OBLIGATOIRE || "").trim().toLowerCase() === "true";
}

// F4 : drapeau Secure du cookie de session PARAMÉTRABLE (COOKIE_SECURE) —
// aujourd'hui lié à NODE_ENV === "production", ce qui ne permet pas d'exposer via
// tunnel HTTPS sans casser l'accès local http (et inversement). Valeurs : « true »
// → Secure, « false » → non Secure, absent → repli sur NODE_ENV (compatibilité).
export function cookieSecure(): boolean {
  const v = (process.env.COOKIE_SECURE || "").trim().toLowerCase();
  if (v === "true") return true;
  if (v === "false") return false;
  return process.env.NODE_ENV === "production";
}

// F13 : SameSite du cookie de session PARAMÉTRABLE (COOKIE_SAMESITE) — le retour SCA
// cross-site (redirection de la banque dans le navigateur) ne joint pas un cookie
// SameSite=Strict : constaté en sandbox le 02/01/2027, le navigateur retombait sur
// /login après la redirection 302 vers le front alors que le consentement était bien
// activé côté serveur (F13 du guide MEP). « lax » laisse le cookie sur les navigations
// GET de premier niveau (pattern callback OAuth) tout en bloquant les mutations
// cross-site (POST/PUT/PATCH/DELETE — couverts par l'anti-CSRF) ; « strict » reste le
// DÉFAUT (comportement inchangé). « none » est refusé (exige Secure + cross-site XHR,
// hors besoin). Audit Lax (02/01/2027) : les seuls GET à effet de bord sont les deux
// callbacks publics, protégés par state token et non par le cookie ; les GET
// authentifiés par cookie sont des lectures (réponse illisible cross-site).
export function cookieSameSite(): "strict" | "lax" {
  return (process.env.COOKIE_SAMESITE || "").trim().toLowerCase() === "lax" ? "lax" : "strict";
}
