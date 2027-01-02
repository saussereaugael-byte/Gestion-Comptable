import { Router } from "express";

import { AuthRequest, authMiddleware, requireRole } from "../auth";
import {
  listerFournisseurs, enregistrerIdentifiants, supprimerIdentifiants, testerConnexion, synchroniserFournisseur, rapatrierViaConnecteurStudio, anneesDisponiblesStudio, fournisseurValide,
} from "../services/banque-connecteurs.service";
import {
  catalogueBanques, initierConsentement, finaliserConsentement, synchroniserViaIntegrateur,
} from "../services/integrateur.service";
import { limiteurRetourPublic } from "../http/rate-limit"; // Durcissement callbacks publics (STD §9.7)

/**
 * Routes Connexions bancaires réelles Qonto / Shine (BAN-01/02/03/10, BAN-17/18) —
 * chantier 4, étape 4 (docs/plan-decoupage-server.md). 7 routes déplacées à l'identique
 * depuis la section « Connexions bancaires réelles Qonto / Shine » de server.ts :
 * GET /connexions-bancaires, PUT/DELETE /connexions-bancaires/:fournisseur, POST
 * /connexions-bancaires/:fournisseur/tester, POST
 * /connexions-bancaires/:fournisseur/synchroniser, GET
 * /connexions-bancaires/:fournisseur/annees-disponibles (BAN-18), POST
 * /connexions-bancaires/:fournisseur/charger-ia (BAN-17). Comportement strictement
 * inchangé, corps des handlers préservés octet par octet. Montage dans server.ts :
 * app.use("/api/v1", connexionsBancairesRouter), juste après le montage du routeur
 * OAuth2 existant (app.use("/api/v1/connexions-bancaires", banqueOauthRouter)) qui
 * RESTE dans server.ts — l'ordre relatif est préservé et aucun chemin ne se chevauche
 * (les routes OAuth sont /SHINE/oauth/*, les présentes /:fournisseur/*).
 * Identifiants chiffrés au repos (cleApi BANQUE_<FOURNISSEUR>, AES-256-GCM), jamais
 * renvoyés — logique des services inchangée.
 * Filet de sécurité : tests/caracterisation-connexions-bancaires.test.ts (écrits AVANT
 * le déplacement) + tests/connexions-banques.test.ts, tests/connecteur-studio.test.ts,
 * tests/oauth-shine.test.ts, passés sans modification après.
 */

const router = Router();

router.get("/connexions-bancaires", authMiddleware, async (req: AuthRequest, res) => {
  res.json(await listerFournisseurs(req.user!.societeId));
});

// ---------- P1 lot 2 : intégrateur bancaire universel (BAN-19…22, STD §9.6) ----------
// Chemin littéral « integrateur » : aucune collision avec /:fournisseur/* — les routes
// paramétrées ci-dessous exigent des seconds segments littéraux (tester, synchroniser,
// charger-ia, annees-disponibles) et fournisseurValide rejette tout id hors QONTO/SHINE.
router.get("/connexions-bancaires/integrateur/banques", authMiddleware, async (req: AuthRequest, res) => {
  try {
    res.json(await catalogueBanques(req.user!.societeId));
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: (err as any).code ?? "ECHEC_CATALOGUE_INTEGRATEUR", message: (err as Error).message });
  }
});

router.post("/connexions-bancaires/integrateur/sessions", authMiddleware, requireRole("CLOTURE"), async (req: AuthRequest, res) => {
  try {
    const banqueId = String(req.body?.banqueId ?? "").trim();
    if (!banqueId) {
      return res.status(400).json({ code: "BAD_REQUEST", message: "banqueId requis (identifiant de l'établissement dans le catalogue)" });
    }
    const iban = req.body?.iban ? String(req.body.iban) : undefined;
    res.json(await initierConsentement(req.user!.societeId, banqueId, req.user!.id, iban));
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: (err as any).code ?? "ECHEC_SESSION_INTEGRATEUR", message: (err as Error).message });
  }
});

// URL de retour PUBLIQUE (redirection de la banque après consentement SCA, BAN-22) :
// pas d'authMiddleware — la session (UUID state token in-devignable) fait office de
// capability, même pattern que le callback OAuth2 Shine ; la connexion retrouvée porte
// son societeId (filtrage multi-sociétés préservé). HTTPS via tunnel en mode exposé (DEP-02).
// Finition (incrément 2) : un NAVIGATEUR (Accept: text/html, hors XHR) est redirigé en 302
// vers le front `${FRONT_URL}/banque/integrateur?integrateur=OK|ERREUR` — pattern du callback
// OAuth Shine — pour ne jamais afficher de JSON brut ; le cookie de session SameSite=Strict
// n'étant pas joint au retour cross-site, l'activation se fait ici côté serveur (sans cookie).
// Un appel fetch/API (Accept json ou absent) conserve le JSON inchangé (rétrocompatibilité).
// Durcissement (STD §9.7, guide MEP §7.2) : rate-limit dédié (limiteurRetourPublic,
// 30/15 min par IP par défaut, env RETOUR_RATE_LIMIT_MAX) — endpoint public exposé par
// le tunnel cantonné. F13 : avec COOKIE_SAMESITE=lax, le cookie de session EST joint à
// ce retour cross-site (navigation GET de premier niveau) ; l'activation reste côté
// serveur (state token), le cookie sert au front après la redirection 302.
router.get("/connexions-bancaires/integrateur/retour", limiteurRetourPublic(), async (req: AuthRequest, res) => {
  const veutHtml = !req.xhr && (req.headers.accept ?? "").includes("text/html");
  const front = (process.env.FRONT_URL ?? "").replace(/\/$/, "");
  const versFront = (flag: "OK" | "ERREUR") => res.redirect(`${front}/banque/integrateur?integrateur=${flag}`);
  try {
    // Lot 4 : Enable Banking retourne `state` (identique à celui envoyé dans POST /auth)
    // dans la query string du retour — il tient lieu de session locale. Les fournisseurs
    // génériques des lots 2–3 utilisaient le paramètre `session` : les deux sont lus.
    const code = String(req.query.code ?? "").trim();
    const session = String(req.query.session ?? req.query.state ?? "").trim();
    // Annulation/refus côté banque : error + error_description (OAuth 2.0), sans code.
    const erreurAmont = String(req.query.error ?? "").trim();
    if (erreurAmont) {
      const description = String(req.query.error_description ?? "").trim();
      if (veutHtml) return versFront("ERREUR");
      return res.status(400).json({
        code: "CONSENTEMENT_REFUSE",
        message: description || `Consentement SCA refusé ou annulé chez la banque (${erreurAmont})`,
      });
    }
    if (!code || !session) {
      if (veutHtml) return versFront("ERREUR");
      return res.status(400).json({ code: "BAD_REQUEST", message: "code et session requis (paramètres de l'URL de retour)" });
    }
    const r = await finaliserConsentement(code, session);
    if (veutHtml) return versFront("OK");
    res.json(r);
  } catch (err) {
    const st = (err as any).status ?? 422;
    if (veutHtml) return versFront("ERREUR");
    res.status(st).json({ code: (err as any).code ?? "ECHEC_RETOUR_INTEGRATEUR", message: (err as Error).message });
  }
});

// Lot 3 : synchronisation des écritures via l'intégrateur (RG10 : referenceExterne requis
// et connexion ACTIF ; anti-doublon BAN-16 ; filtre année BAN-18 ; virements internes BAN-07).
router.post("/connexions-bancaires/integrateur/synchroniser", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const connexionId = Number(req.body?.connexionId);
    if (!Number.isFinite(connexionId) || connexionId <= 0) {
      return res.status(400).json({ code: "BAD_REQUEST", message: "connexionId requis (identifiant de la connexion bancaire)" });
    }
    const annee = Number.isFinite(Number(req.body?.annee)) && req.body?.annee ? Number(req.body.annee) : undefined; // BAN-18
    res.json(await synchroniserViaIntegrateur(req.user!.societeId, connexionId, req.user!.id, annee));
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: (err as any).code ?? "ECHEC_SYNCHRO_INTEGRATEUR", message: (err as Error).message });
  }
});

router.put("/connexions-bancaires/:fournisseur", authMiddleware, requireRole("CLOTURE"), async (req: AuthRequest, res) => {
  try {
    const r = await enregistrerIdentifiants(req.user!.societeId, req.params.fournisseur, req.body?.identifiants ?? {}, req.user!.id);
    res.status(200).json(r);
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 404 ? "INCONNU" : st === 400 ? "BAD_REQUEST" : "UNPROCESSABLE", message: (err as Error).message });
  }
});

router.delete("/connexions-bancaires/:fournisseur", authMiddleware, requireRole("CLOTURE"), async (req: AuthRequest, res) => {
  try {
    res.json(await supprimerIdentifiants(req.user!.societeId, req.params.fournisseur, req.user!.id));
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 404 ? "INCONNU" : "UNPROCESSABLE", message: (err as Error).message });
  }
});

router.post("/connexions-bancaires/:fournisseur/tester", authMiddleware, async (req: AuthRequest, res) => {
  try {
    res.json(await testerConnexion(req.user!.societeId, req.params.fournisseur, req.user!.id));
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: "ECHEC_CONNEXION", message: (err as Error).message });
  }
});

router.post("/connexions-bancaires/:fournisseur/synchroniser", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const annee = Number.isFinite(Number(req.body?.annee)) && req.body?.annee ? Number(req.body.annee) : undefined; // BAN-18
    res.json(await synchroniserFournisseur(req.user!.societeId, req.params.fournisseur, req.user!.id, annee));
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: "ECHEC_SYNCHRO", message: (err as Error).message });
  }
});

// BAN-18 : années réellement disponibles chez le connecteur Studio Shine (peuple le filtre « Année à charger »)
router.get("/connexions-bancaires/:fournisseur/annees-disponibles", authMiddleware, async (req: AuthRequest, res) => {
  try {
    if (!fournisseurValide(req.params.fournisseur)) {
      return res.status(404).json({ code: "INCONNU", message: "Fournisseur inconnu" });
    }
    if (req.params.fournisseur.toUpperCase() !== "SHINE") {
      return res.status(422).json({ code: "UNPROCESSABLE", message: "Les années disponibles via connecteur Studio ne sont prévues que pour SHINE" });
    }
    res.json(await anneesDisponiblesStudio(req.user!.societeId));
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: "ECHEC_ANNEE_DISPONIBLES", message: (err as Error).message });
  }
});

// BAN-17 : chargement IA direct via le connecteur Studio Shine (sans tenter la connexion directe Shine)
router.post("/connexions-bancaires/:fournisseur/charger-ia", authMiddleware, async (req: AuthRequest, res) => {
  try {
    if (!fournisseurValide(req.params.fournisseur)) {
      return res.status(404).json({ code: "INCONNU", message: "Fournisseur inconnu" });
    }
    if (req.params.fournisseur.toUpperCase() !== "SHINE") {
      return res.status(422).json({ code: "UNPROCESSABLE", message: "Le chargement IA par connecteur Studio n'est prévu que pour SHINE" });
    }
    const annee = Number.isFinite(Number(req.body?.annee)) && req.body?.annee ? Number(req.body.annee) : undefined; // BAN-18
    res.json(await rapatrierViaConnecteurStudio(req.user!.societeId, annee, req.user!.id));
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 404 ? "INCONNU" : "ECHEC_CHARGEMENT_IA", message: (err as Error).message });
  }
});

export default router;
