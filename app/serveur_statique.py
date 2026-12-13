# -*- coding: utf-8 -*-
"""Serveur statique de l'application comptable (bibliothèque standard uniquement).

Sert le build Angular (web/dist/web) sur 127.0.0.1:4200 et proxifie /api/*
vers l'API Node (127.0.0.1:5060). Conçu pour être exposé derrière le portail
« accueil » via /app/compta/ (le portail retire le préfixe et réécrit les
URL absolues du HTML : <base href="/"> devient /app/compta/).
"""
import os
import urllib.request
import urllib.error
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
DIST = os.path.join(HERE, "web", "dist", "web", "browser")
if not os.path.isdir(DIST):
    DIST = os.path.join(HERE, "web", "dist", "web")
API = "http://127.0.0.1:5060"
PORT = int(os.environ.get("PORT_STATIQUE", "4200"))

HOP_BY_HOP = {"connection", "keep-alive", "transfer-encoding", "upgrade", "host", "content-length"}


class Handler(BaseHTTPRequestHandler):
    server_version = "ComptaStatique/1.0"
    protocol_version = "HTTP/1.1"

    def _proxy_api(self):
        longueur = int(self.headers.get("Content-Length") or 0)
        corps = self.rfile.read(longueur) if longueur else None
        req = urllib.request.Request(API + self.path, data=corps, method=self.command)
        for cle, val in self.headers.items():
            if cle.lower() not in HOP_BY_HOP:
                req.add_header(cle, val)
        try:
            resp = urllib.request.urlopen(req, timeout=60)
            data = resp.read()
            self.send_response(resp.status)
        except urllib.error.HTTPError as e:
            data = e.read()
            self.send_response(e.code)
        for cle, val in resp.headers.items() if 'resp' in dir() else []:
            if cle.lower() not in HOP_BY_HOP:
                self.send_header(cle, val)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _fichier(self, chemin):
        if chemin in ("/", ""):
            chemin = "/index.html"
        relatif = os.path.normpath(chemin.lstrip("/"))
        if relatif.startswith(".."):
            self.send_error(403)
            return
        complet = os.path.join(DIST, relatif)
        if not os.path.isfile(complet):
            complet = os.path.join(DIST, "index.html")  # fallback routing Angular
        with open(complet, "rb") as f:
            data = f.read()
        ext = os.path.splitext(complet)[1].lower()
        types = {".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8",
                 ".css": "text/css; charset=utf-8", ".ico": "image/x-icon", ".png": "image/png",
                 ".svg": "image/svg+xml", ".json": "application/json", ".woff2": "font/woff2"}
        self.send_response(200)
        self.send_header("Content-Type", types.get(ext, "application/octet-stream"))
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store" if ext in (".html", ".js") else "public, max-age=3600")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path.startswith("/api/"):
            self._proxy_api()
        else:
            self._fichier(self.path.partition("?")[0])

    def do_POST(self):
        if self.path.startswith("/api/"):
            self._proxy_api()
        else:
            self.send_error(404)

    def do_PUT(self):
        self._proxy_api() if self.path.startswith("/api/") else self.send_error(404)

    def do_PATCH(self):
        self._proxy_api() if self.path.startswith("/api/") else self.send_error(404)

    def do_DELETE(self):
        self._proxy_api() if self.path.startswith("/api/") else self.send_error(404)

    def log_message(self, *args):
        pass


def main():
    serveur = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"compta-statique sur http://127.0.0.1:{PORT} (dist={DIST})")
    serveur.serve_forever()


if __name__ == "__main__":
    main()
