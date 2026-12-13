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
        subprocess.Popen(
            ["cmd", "/c", "npx tsx src/server.ts"],
            cwd=api_dir,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NEW_PROCESS_GROUP,
        )
        for _ in range(60):
            if port_ouvert(API_PORT):
                break
            time.sleep(0.5)
        else:
            print("API non joignable sur 5060", file=sys.stderr)
    os.environ["PORT_STATIQUE"] = str(STATIQUE_PORT)
    sys.path.insert(0, HERE)
    import serveur_statique
    serveur_statique.main()


if __name__ == "__main__":
    main()
