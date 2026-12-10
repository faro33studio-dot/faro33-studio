#!/usr/bin/env python3
"""Valida los datos estructurados (JSON-LD) y su correspondencia con la FAQ visible.
Uso: python3 herramientas/seo/validar_jsonld.py  (desde la raíz del sitio)."""

from collections import Counter
from html.parser import HTMLParser
import json
from pathlib import Path
import re
from urllib.parse import unquote, urlsplit

TRABAJO = Path(__file__).resolve().parents[2]
INVENTARIO = TRABAJO.parent / "referencias" / "imagenes-existentes.txt"
DOMINIO = "https://faro33studio.com/"
TERMINOS = re.compile(r"\b(?:SAME\s+MUEBLES|IVA)\b|\$", re.IGNORECASE)
VACIOS = set("area base br col embed hr img input link meta param source track wbr".split())
PROYECTOS = {
    "un-rincon-cerca-del-cielo", "casa-en-la-colina", "casa-quintas",
    "cocina-oxford", "rincon-de-delicias", "caso-oshio", "un-pedacito-de-cielo",
}
SERVICIOS = PROYECTOS | {"cocinas", "centros-de-entretenimiento"}


class TextoHTML(HTMLParser):
    def __init__(self):
        super().__init__()
        self.partes = []

    def handle_starttag(self, tag, attrs):
        if tag in {"br", "div", "li", "p"}:
            self.partes.append(" ")

    def handle_endtag(self, tag):
        if tag in {"div", "li", "p"}:
            self.partes.append(" ")

    def handle_data(self, data):
        self.partes.append(data)

    def texto(self):
        return " ".join("".join(self.partes).split())


def normalizar(texto):
    lector = TextoHTML()
    lector.feed(texto)
    lector.close()
    return lector.texto()


class Pagina(HTMLParser):
    def __init__(self):
        super().__init__()
        self.scripts = []
        self.faq = []
        self.texto_faq = []
        self._script = None
        self._detalle = None
        self._sumario = False
        self._seccion = 0
        self._ocultos = []

    def handle_starttag(self, tag, attrs):
        atributos = dict(attrs)
        if tag == "script" and (atributos.get("type") or "").lower() == "application/ld+json":
            self._script = []
        if tag == "section" and (atributos.get("id") == "preguntas" or self._seccion):
            self._seccion += 1
        if tag == "details" and "faq-item" in (atributos.get("class") or "").split():
            self._detalle = (self.getpos()[0], TextoHTML(), TextoHTML())
        if self._detalle is not None and tag == "summary":
            self._sumario = True
        if tag not in VACIOS and (
            self._ocultos or "hidden" in atributos or tag in {"script", "style", "template"}
        ):
            self._ocultos.append(tag)
        if self._detalle is not None and not self._ocultos:
            self._detalle[1 if self._sumario else 2].handle_starttag(tag, attrs)

    def handle_endtag(self, tag):
        if tag == "script" and self._script is not None:
            self.scripts.append("".join(self._script))
            self._script = None
        if self._detalle is not None:
            if not self._ocultos:
                self._detalle[1 if self._sumario else 2].handle_endtag(tag)
            if tag == "summary":
                self._sumario = False
            elif tag == "details":
                linea, pregunta, respuesta = self._detalle
                self.faq.append((linea, pregunta.texto(), respuesta.texto()))
                self._detalle = None
        if tag == "section" and self._seccion:
            self._seccion -= 1
        if self._ocultos and tag == self._ocultos[-1]:
            self._ocultos.pop()

    def handle_data(self, data):
        if self._script is not None:
            self._script.append(data)
        if not self._ocultos:
            if self._detalle is not None:
                self._detalle[1 if self._sumario else 2].handle_data(data)
            if self._seccion:
                self.texto_faq.append(data)

    def close(self):
        super().close()
        problemas = []
        if self._script is not None:
            problemas.append("Bloque JSON-LD sin cierre.")
        if self._detalle is not None:
            problemas.append(f"FAQ visible sin cierre en la línea {self._detalle[0]}.")
        return problemas


def rechazar_constante(valor):
    raise ValueError(f"{valor} no es un valor JSON válido")


def preguntas_schema(nodo, errores):
    entidades = nodo.get("mainEntity")
    if not isinstance(entidades, list) or not entidades:
        errores.append("FAQPage requiere una lista mainEntity con preguntas.")
        return
    for posicion, entidad in enumerate(entidades, 1):
        if isinstance(entidad, dict) and entidad.get("@type") == "Question":
            pregunta = entidad.get("name")
            respuesta = entidad.get("acceptedAnswer")
            if isinstance(respuesta, dict) and respuesta.get("@type") == "Answer":
                texto = respuesta.get("text")
                if isinstance(pregunta, str) and isinstance(texto, str):
                    pregunta, texto = normalizar(pregunta), normalizar(texto)
                    if pregunta and texto:
                        yield pregunta, texto
                        continue
        errores.append(f"Pregunta {posicion} de FAQPage incompleta o mal formada.")


def revisar_url(valor, campo, imagen, heredada, inventario, errores, avisos):
    if not isinstance(valor, str) or not valor.startswith(DOMINIO):
        errores.append(f"{campo} debe empezar con {DOMINIO}: {valor!r}")
        return
    if imagen and unquote(urlsplit(valor).path).lstrip("/") not in inventario:
        mensaje = f"imagen fuera del inventario en {campo}: {valor}"
        if valor == heredada:
            avisos.append(f"Referencia preexistente, {mensaje}")
        else:
            errores.append(mensaje)


def revisar_datos(
    nodo, campo, slug, inventario, errores, avisos, faq,
    *, es_url=False, es_imagen=False, heredada=None,
):
    if isinstance(nodo, list):
        if es_imagen and not nodo:
            errores.append(f"{campo} contiene una lista de imágenes vacía.")
        for i, valor in enumerate(nodo):
            revisar_datos(
                valor, f"{campo}[{i}]", slug, inventario, errores, avisos, faq,
                es_url=es_url, es_imagen=es_imagen, heredada=heredada,
            )
        return
    if not isinstance(nodo, dict):
        if es_imagen or es_url:
            revisar_url(nodo, campo, es_imagen, heredada, inventario, errores, avisos)
        if isinstance(nodo, str) and (coincidencia := TERMINOS.search(normalizar(nodo))):
            errores.append(f"Texto restringido en {campo}: {coincidencia[0]!r}.")
        return

    tipo = nodo.get("@type")
    if tipo == "FAQPage" or (isinstance(tipo, list) and "FAQPage" in tipo):
        faq.extend(preguntas_schema(nodo, errores))
    if es_imagen and "url" not in nodo and "contentUrl" not in nodo:
        errores.append(f"{campo} requiere url o contentUrl para comprobar la imagen.")
    if es_url:
        errores.append(f"{campo} debe ser una URL.")

    # Las únicas excepciones del inventario pertenecen a bloques del sitio original.
    negocio_original = (
        slug in SERVICIOS and tipo == "ProfessionalService"
        and nodo.get("@id") == DOMINIO + "#business"
    )
    foto_original = None
    if negocio_original:
        foto_original = DOMINIO + "og-image.jpg"
    elif slug in PROYECTOS and tipo == "Article":
        foto_original = f"{DOMINIO}{slug}/og-image.jpg"

    for clave, valor in nodo.items():
        if negocio_original and clave == "priceRange" and valor == "$$$":
            continue
        ruta = f"{campo}.{clave}"
        revisar_datos(
            valor, ruta, slug, inventario, errores, avisos, faq,
            es_url=clave in {"url", "contentUrl"} or (clave == "item" and tipo == "ListItem" and isinstance(valor, str)),
            es_imagen=clave == "image" or (es_imagen and clave in {"url", "contentUrl"}),
            heredada=foto_original if clave == "image" else None,
        )


def validar_pagina(archivo, inventario):
    pagina = Pagina()
    pagina.feed(archivo.read_text(encoding="utf-8"))
    errores, avisos, preguntas = pagina.close(), [], []
    slug = archivo.parent.relative_to(TRABAJO).as_posix()

    for posicion, script in enumerate(pagina.scripts, 1):
        campo = f"JSON-LD {posicion}"
        try:
            datos = json.loads(script, parse_constant=rechazar_constante)
        except ValueError as error:
            errores.append(f"{campo}: {error}")
            continue
        if not isinstance(datos, (dict, list)):
            errores.append(f"{campo} debe contener un objeto o un arreglo JSON-LD.")
            continue
        revisar_datos(datos, campo, slug, inventario, errores, avisos, preguntas)

    visibles = Counter()
    for linea, pregunta, respuesta in pagina.faq:
        if not pregunta or not respuesta:
            errores.append(f"FAQ visible incompleta en la línea {linea}.")
        if coincidencia := TERMINOS.search(f"{pregunta} {respuesta}"):
            errores.append(f"Texto restringido en la FAQ visible, línea {linea}: {coincidencia[0]!r}.")
        visibles[pregunta, respuesta] += 1
    if coincidencia := TERMINOS.search(" ".join(pagina.texto_faq)):
        errores.append(f"Texto restringido en la sección de preguntas: {coincidencia[0]!r}.")
    estructuradas = Counter(preguntas)
    for origen, diferencias in (
        ("FAQ visible sin coincidencia en JSON-LD", visibles - estructuradas),
        ("FAQPage sin coincidencia visible", estructuradas - visibles),
    ):
        for (pregunta, _), cantidad in diferencias.items():
            errores.append(f"{origen} ({cantidad}): {pregunta!r}")

    return len(pagina.scripts), len(pagina.faq), errores, avisos


def main():
    inventario = {
        str(f.relative_to(TRABAJO)) for f in (TRABAJO / "assets").rglob("*")
        if f.suffix.lower() in {".jpg", ".jpeg", ".webp", ".png"}
    }
    paginas = sorted(SERVICIOS | {"cuestionario", "centros-de-entretenimiento/maqueta"})
    archivos = [TRABAJO / p / "index.html" for p in paginas]
    if not archivos:
        print("ERROR: no hay páginas index.html bajo trabajo/.")
        return 1
    total_errores = total_avisos = total_scripts = total_faq = 0
    for archivo in archivos:
        scripts, preguntas, errores, avisos = validar_pagina(archivo, inventario)
        ruta = archivo.relative_to(TRABAJO)
        etiqueta = "ERROR" if errores else "OK"
        print(f"{etiqueta} {ruta}: {scripts} bloques JSON-LD, {preguntas} preguntas visibles")
        for error in errores:
            print(f"  ERROR: {error}")
        for aviso in avisos:
            print(f"  AVISO: {aviso}")
        total_errores += len(errores)
        total_avisos += len(avisos)
        total_scripts += scripts
        total_faq += preguntas
    print(
        f"Total: {len(archivos)} páginas, {total_scripts} bloques JSON-LD, "
        f"{total_faq} preguntas visibles, {total_errores} errores, {total_avisos} avisos."
    )
    return int(total_errores > 0)


if __name__ == "__main__":
    raise SystemExit(main())
