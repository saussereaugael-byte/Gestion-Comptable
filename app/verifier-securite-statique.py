# -*- coding: utf-8 -*-
"""Vérification F6 — confinement du serveur statique dans son dossier DIST
(docs/mise-en-production-mvp-local.md §3 F6, STD §9.7).

Outil de contrôle go/no-go répétable AVANT toute exposition par tunnel :
    python app/verifier-securite-statique.py
Code de sortie 0 = tous les contrôles PASS, 1 = au moins un FAIL.

Le script démarre le vrai Handler de serveur_statique.py sur un port de test avec
un DIST temporaire (aucune donnée réelle touchée) et joue les attaques :
  1. lettre de lecteur Windows  /C:/...  → ne doit PAS fuiter un fichier hors DIST ;
  2. traversée ../  → doit être refusée (403) ;
  3. fichier normal dans DIST → doit être servi (200) ;
  4. route inconnue → fallback index.html (200, routing Angular).
Écrit AVANT le correctif F6 : le contrôle 1 échouait (fuite démontrée), il passe
après le correctif (realpath + confinement dans DIST).
"""
import os
import sys
import tempfile
import threading
import urllib.error
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import serveur_statique  # noqa: E402


def requete(port, chemin):
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}{chemin}", timeout=5) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


def main():
    resultats = []
    with tempfile.TemporaryDirectory() as dist:
        # Fichier témoin HORS du DIST : cible de l'attaque par lettre de lecteur.
        temoin = os.path.join(tempfile.gettempdir(), "f6-temoin.txt")
        with open(temoin, "w", encoding="utf-8") as f:
            f.write("SECRET-TEMOIN-F6")
        with open(os.path.join(dist, "index.html"), "w", encoding="utf-8") as f:
            f.write("<html>ok</html>")

        serveur_statique.DIST = dist  # DIST de test, jamais le vrai dossier
        port = 4399
        serveur = serveur_statique.ThreadingHTTPServer(("127.0.0.1", port), serveur_statique.Handler)
        threading.Thread(target=serveur.serve_forever, daemon=True).start()
        try:
            # 1. Attaque par lettre de lecteur : /C:/Users/.../f6-temoin.txt
            chemin_attaque = "/" + temoin.replace("\\", "/")
            statut, corps = requete(port, chemin_attaque)
            fuite = b"SECRET-TEMOIN-F6" in corps
            resultats.append((
                "F6 — lettre de lecteur ne fuit pas de fichier hors DIST",
                statut in (403, 404) and not fuite,
                f"statut={statut} fuite={fuite}",
            ))
            # 2. Traversée ../ (protection existante à préserver)
            statut, _ = requete(port, "/../../f6-temoin.txt")
            resultats.append(("traversée ../ refusée (403)", statut == 403, f"statut={statut}"))
            # 3. Fichier normal dans DIST
            statut, corps = requete(port, "/index.html")
            resultats.append(("fichier normal servi (200)", statut == 200 and b"ok" in corps, f"statut={statut}"))
            # 4. Fallback routing Angular
            statut, corps = requete(port, "/route-inconnue")
            resultats.append(("fallback index.html (200)", statut == 200 and b"ok" in corps, f"statut={statut}"))
        finally:
            serveur.shutdown()
            serveur.server_close()

    ok = all(passe for _, passe, _ in resultats)
    for nom, passe, detail in resultats:
        print(("PASS" if passe else "FAIL"), "-", nom, f"({detail})")
    print("RESULTAT:", "OK" if ok else "ECHEC")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
