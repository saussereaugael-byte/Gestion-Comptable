# -*- coding: utf-8 -*-
"""Lance l'application comptable complète (API Node + front statique).

Lancé par le portail « accueil » (commande de config.json) : démarre l'API
(127.0.0.1:5060) en sous-processus, attend qu'elle réponde, puis sert le
build Angular + proxy /api sur 127.0.0.1:4200 (serveur-statique.py).
L'arrêt par le portail (taskkill /T) tue tout l'arbre.
"""
import os
import socket
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
API_PORT = int(os.environ.get("PORT_API", "5060"))
STATIQUE_PORT = int(os.environ.get("PORT_STATIQUE", "4200"))


def port_ouvert(port):
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.5):
            return True
    except OSError:
        return False


def main():
    if not port_ouvert(API_PORT):
        api_dir = os.path.join(HERE, "api")
        # Journal persistant de l'API (anomalie du 31/12/2026 : la sortie partait
        # en DEVNULL, rendant tout crash invisible et le diagnostic impossible).
        # Append UTF-8 avec bannière datée ; même fichier que le server.log
        # historique des démarrages manuels.
        journal = open(os.path.join(api_dir, "server.log"), "a", encoding="utf-8", errors="replace")
        journal.write(f"\n===== API lancée le {time.strftime('%d/%m/%Y %H:%M:%S')} par lancer_compta.py =====\n")
        journal.flush()
        subprocess.Popen(
            ["cmd", "/c", "npx tsx src/server.ts"],
            cwd=api_dir,
            stdout=journal,
            stderr=subprocess.STDOUT,
            creationflags=subprocess.CREATE_NEW_PROCESS_GROUP,
        )
        # Démarrage à froid de npx/tsx mesuré à ~60-90 s : attendre jusqu'à
        # 120 x 0,5 s (60 s) avant de déclarer l'API non joignable — le
        # sous-processus continue de toute façon et ouvrira le port dès prêt.
        for _ in range(120):
            if port_ouvert(API_PORT):
                break
            time.sleep(0.5)
        else:
            msg = f"API non joignable sur {API_PORT}"
            print(msg, file=sys.stderr)
            journal.write(msg + "\n")
            journal.flush()
    os.environ["PORT_STATIQUE"] = str(STATIQUE_PORT)
    sys.path.insert(0, HERE)
    import serveur_statique
    serveur_statique.main()


if __name__ == "__main__":
    main()
