# -*- coding: utf-8 -*-
"""Lance l'application comptable complète (API Node + front Angular).

Démarre l'API (127.0.0.1:5060) en sous-processus si elle ne répond pas,
puis démarre le front Angular (`ng serve` sur http://localhost:4200) et
ouvre le navigateur sur la page de login.
"""
import os
import socket
import subprocess
import sys
import time
import webbrowser

HERE = os.path.dirname(os.path.abspath(__file__))
API_PORT = int(os.environ.get("PORT_API", "5060"))
WEB_PORT = int(os.environ.get("PORT_WEB", "4200"))


def port_ouvert(port):
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.5):
            return True
    except OSError:
        return False


def main():
    if not port_ouvert(API_PORT):
        subprocess.Popen(
            ["cmd", "/c", "npx tsx src/server.ts"],
            cwd=os.path.join(HERE, "api"),
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NEW_PROCESS_GROUP,
        )
        for _ in range(60):
            if port_ouvert(API_PORT):
                break
            time.sleep(0.5)
        else:
            print(f"API non joignable sur {API_PORT}", file=sys.stderr)
    subprocess.Popen(
        ["cmd", "/c", f"npx ng serve --port {WEB_PORT}"],
        cwd=os.path.join(HERE, "web"),
        creationflags=subprocess.CREATE_NEW_PROCESS_GROUP,
    )
    for _ in range(120):
        if port_ouvert(WEB_PORT):
            break
        time.sleep(0.5)
    webbrowser.open(f"http://localhost:{WEB_PORT}/login")
    print(f"Application ouverte sur http://localhost:{WEB_PORT}/login (API 127.0.0.1:{API_PORT})")
    try:
        while True:
            time.sleep(3600)
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
