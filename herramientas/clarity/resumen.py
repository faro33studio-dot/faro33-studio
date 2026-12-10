#!/usr/bin/env python3
"""Tendencias de Clarity a partir del registro diario (~/faro33-datos/clarity/AAAA-MM-DD/*.json).

Uso: python3 herramientas/clarity/resumen.py [días]   (por omisión 14)
Muestra por día: visitas reales, bots, origen, visitas que llegan por Google Ads a la portada
y su desplazamiento medio, y las páginas con clics muertos o de enojo.
"""
import json, os, sys
from collections import Counter, defaultdict

BASE = os.path.expanduser("~/faro33-datos/clarity")
DIAS = int(sys.argv[1]) if len(sys.argv) > 1 else 14


def cargar(dia, dim):
    p = os.path.join(BASE, dia, dim + ".json")
    try:
        with open(p) as f:
            return {m["metricName"]: m["information"] for m in json.load(f)}
    except (OSError, ValueError, KeyError, TypeError):
        return {}


def pagina(url):
    u = url.replace("https://faro33studio.com", "").replace("https://www.faro33studio.com", "")
    if any(k in u for k in ("gclid", "gad_", "wbraid")):
        return "/ (Google Ads)"
    return u.split("#")[0].split("?")[0] or "/"


dias = sorted(d for d in os.listdir(BASE) if len(d) == 10 and d[4] == "-")[-DIAS:] if os.path.isdir(BASE) else []
if not dias:
    sys.exit("Aún no hay registros en " + BASE)

print(f"{'día':<11}{'visitas':>8}{'bots':>6}{'Ads→/':>7}{'scroll Ads':>11}  origen")
paginas = Counter()
problemas = defaultdict(lambda: [0, 0])
for d in dias:
    dev = cargar(d, "Device").get("Traffic", [])
    vis = sum(r.get("totalSessionCount") or 0 for r in dev)
    bots = sum(r.get("totalBotSessionCount") or 0 for r in dev)
    src = cargar(d, "Source").get("Traffic", [])
    orig = ", ".join(f"{(r.get('Source') or 'directo')} {r.get('totalSessionCount')}"
                     for r in sorted(src, key=lambda r: -(r.get("totalSessionCount") or 0))
                     if r.get("totalSessionCount"))
    url = cargar(d, "URL")
    ads, sc = 0, []
    for r in url.get("Traffic", []):
        k = pagina(r.get("Url", ""))
        paginas[k] += r.get("totalSessionCount") or 0
        if k == "/ (Google Ads)":
            ads += r.get("totalSessionCount") or 0
    for r in url.get("ScrollDepth", []):
        if pagina(r.get("Url", "")) == "/ (Google Ads)" and r.get("averageScrollDepth") is not None:
            sc.append(r["averageScrollDepth"])
    for i, met in enumerate(("DeadClickCount", "RageClickCount")):
        for r in url.get(met, []):
            problemas[pagina(r.get("Url", ""))][i] += r.get("subTotal") or 0
    sc_txt = f"{sum(sc) / len(sc):.0f} %" if sc else "—"
    print(f"{d:<11}{vis:>8}{bots:>6}{ads:>7}{sc_txt:>11}  {orig}")

print("\nPáginas más visitadas:")
for k, v in paginas.most_common(10):
    print(f"  {v:>4}  {k}")
mal = sorted(((k, m, r) for k, (m, r) in problemas.items() if m or r), key=lambda x: -(x[1] + x[2]))
if mal:
    print("\nClics muertos / de enojo:")
    for k, m, r in mal[:8]:
        print(f"  {m:>4} / {r:<4} {k}")
