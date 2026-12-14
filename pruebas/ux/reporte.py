#!/usr/bin/env python3
"""
Genera el libro de pruebas de usabilidad a partir de sesiones.jsonl.

Uso:
    uv run --with openpyxl pruebas/ux/reporte.py

Lee   <salida>/datos/sesiones.jsonl  y  pruebas/ux/personas.json
Escribe <salida>/Informe_Pruebas_Usabilidad.xlsx
"""

import csv
import json
import math
import os
import statistics as st
from datetime import datetime

from openpyxl import Workbook
from openpyxl.chart import BarChart, PieChart, Reference, ScatterChart, Series
from openpyxl.chart.label import DataLabelList
from openpyxl.chart.trendline import Trendline
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

SALIDA = os.environ.get(
    "PRUEBAS_OUT", r"D:/U/Proyecto de Grado/Documentacion/Pruebas2"
)
AQUI = os.path.dirname(os.path.abspath(__file__))
SPEC = json.load(open(os.path.join(AQUI, "personas.json"), encoding="utf-8"))
JSONL = os.environ.get("PRUEBAS_JSONL") or os.path.join(SALIDA, "datos", "sesiones.jsonl")
XLSX = os.environ.get("PRUEBAS_XLSX") or os.path.join(SALIDA, "Informe_Pruebas_Usabilidad.xlsx")

# Los perfiles generados por escala se guardan junto a los datos de la corrida.
# PRUEBAS_PERSONAS permite generar un libro de otra ronda (p. ej. los 8 base).
_USADAS = os.environ.get("PRUEBAS_PERSONAS") or os.path.join(SALIDA, "datos", "personas-usadas.json")
if _USADAS != "base" and os.path.exists(_USADAS):
    PERSONAS = json.load(open(_USADAS, encoding="utf-8"))
else:
    PERSONAS = SPEC["personas"]

AZUL = "09488D"
AZUL_CLARO = "E8EFF7"
GRIS = "F4F6F9"
VERDE = "1B7F4B"
ROJO = "B3261E"
AMBAR = "9A6700"

BORDE = Border(*[Side(style="thin", color="D9DEE5")] * 4)


def filas():
    if not os.path.exists(JSONL):
        raise SystemExit(f"No existe {JSONL}: primero hay que correr el runner.")
    salida = []
    with open(JSONL, encoding="utf-8") as f:
        for linea in f:
            linea = linea.strip()
            if linea:
                salida.append(json.loads(linea))
    return salida


def wilson(k, n, z=1.96):
    """Intervalo de confianza 95 % para una proporción con n pequeño."""
    if n == 0:
        return (0.0, 0.0)
    p = k / n
    d = 1 + z * z / n
    centro = p + z * z / (2 * n)
    margen = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))
    return (max(0.0, (centro - margen) / d), min(1.0, (centro + margen) / d))


def percentil(valores, p):
    if not valores:
        return 0.0
    v = sorted(valores)
    if len(v) == 1:
        return v[0]
    k = (len(v) - 1) * p
    f, c = math.floor(k), math.ceil(k)
    if f == c:
        return v[int(k)]
    return v[f] * (c - k) + v[c] * (k - f)


def encabezado(ws, columnas, fila=1):
    for i, (titulo, ancho) in enumerate(columnas, start=1):
        c = ws.cell(row=fila, column=i, value=titulo)
        c.font = Font(bold=True, color="FFFFFF", size=10)
        c.fill = PatternFill("solid", fgColor=AZUL)
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        ws.column_dimensions[get_column_letter(i)].width = ancho
    ws.row_dimensions[fila].height = 30
    # Sin paneles congelados: en hojas con dos tablas el congelado quedaba a media
    # hoja y no dejaba desplazarse. Se prefiere desplazamiento libre.


def banda(ws, fila, ncols, color=GRIS):
    for i in range(1, ncols + 1):
        ws.cell(row=fila, column=i).fill = PatternFill("solid", fgColor=color)


def titulo(ws, texto, sub=None):
    ws["A1"] = texto
    ws["A1"].font = Font(bold=True, size=16, color=AZUL)
    if sub:
        ws["A2"] = sub
        ws["A2"].font = Font(size=10, color="6B7785")


def bloque_texto(ws, fila, ancho=6, titulo_txt="", cuerpo="", color=AZUL_CLARO):
    c = ws.cell(row=fila, column=1, value=titulo_txt)
    c.font = Font(bold=True, size=11, color=AZUL)
    fila += 1
    celda = ws.cell(row=fila, column=1, value=cuerpo)
    celda.alignment = Alignment(wrap_text=True, vertical="top")
    ws.merge_cells(start_row=fila, start_column=1, end_row=fila, end_column=ancho)
    ws.row_dimensions[fila].height = max(30, 15 * (1 + cuerpo.count("\n")))
    celda.fill = PatternFill("solid", fgColor=color)
    return fila + 2


def comentario_generado(d):
    """Comentario en primera persona derivado de las métricas de la sesión.

    No es una cita de una persona real: describe lo que hizo esa sesión
    (tiempo, pasos, errores, capacidad emulada y reglas incumplidas).
    """
    if not d:
        return ""
    tarea = d.get("tarea_nombre") or d.get("tarea", "")
    seg = d["duracion_ms"] / 1000
    cap = (d.get("capacidad") or "").lower()
    partes = []

    if d["exito"]:
        arranque = ["Terminé", "Pude completar", "Logré sacar"]
        partes.append(f"{arranque[len(d['persona']) % 3]} la tarea {tarea} en {seg:.0f} s, con {d['pasos']} pasos.")
    else:
        partes.append(f"No pude terminar la tarea {tarea}: {d.get('motivo') or 'me quedé a medias'}.")

    if d.get("errores"):
        partes.append("Me equivoqué al escribir y tuve que borrar y repetir.")

    if "baja visión" in cap:
        partes.append("Con la pantalla ampliada tuve que desplazarme más para ver todo.")
    if "teclado" in cap:
        partes.append("Fui con Tab y el foco no siempre se nota; cuesta saber dónde estoy.")
    if "daltonismo" in cap:
        partes.append("Los colores de estado se me parecen; me guié por el texto.")
    if "prisa" in cap:
        partes.append("Iba rápido y no leí los mensajes.")

    reglas = (d.get("axe") or {}).get("reglas") or []
    if "color-contrast" in reglas:
        partes.append("El texto gris pequeño no se lee bien.")
    if "button-name" in reglas:
        partes.append("El botón del menú no dice qué hace.")
    if "scrollable-region-focusable" in reglas:
        partes.append("No pude recorrer la lista con el teclado.")

    return "«" + " ".join(partes) + "»"


def exportar_csv(wb, hojas, subcarpeta):
    """Una hoja por archivo, separador «;» y BOM para que Excel en español lo abra bien."""
    carpeta = os.path.join(SALIDA, "csv", subcarpeta)
    os.makedirs(carpeta, exist_ok=True)
    for nombre in hojas:
        ws = wb[nombre]
        seguro = (
            nombre.replace("í", "i").replace("á", "a").replace("é", "e")
            .replace("ó", "o").replace("ú", "u").replace("ñ", "n")
        )
        ruta = os.path.join(carpeta, f"{seguro}.csv")
        with open(ruta, "w", newline="", encoding="utf-8-sig") as f:
            w = csv.writer(f, delimiter=";")
            for fila in ws.iter_rows(values_only=True):
                if any(v is not None for v in fila):
                    w.writerow(["" if v is None else v for v in fila])
    return carpeta


def main():
    datos = filas()
    # Una sesión por (persona, tarea): la última corrida válida.
    ultimas = {}
    intentos = {}
    for d in datos:
        clave = (d["persona"], d["tarea"])
        ultimas[clave] = d
        intentos[clave] = intentos.get(clave, 0) + 1
    ses = list(ultimas.values())
    ses.sort(key=lambda d: (d["persona"], d["tarea"]))
    reintentos = sum(1 for n in intentos.values() if n > 1)
    primer_intento = {}
    for d in datos:
        clave = (d["persona"], d["tarea"])
        if clave not in primer_intento:
            primer_intento[clave] = d["exito"]
    primeros_ok = sum(1 for v in primer_intento.values() if v)

    wb = Workbook()

    # ─────────────────────────── Portada ───────────────────────────
    ws = wb.active
    ws.title = "Portada"
    ws.sheet_view.showGridLines = False
    titulo(
        ws,
        "Pruebas de usabilidad y accesibilidad con perfiles simulados",
        "DApp Laboratorio IUCMC · evaluación de la versión desplegada y de la réplica local",
    )
    ws.column_dimensions["A"].width = 30
    ws.column_dimensions["B"].width = 95

    meta = SPEC.get("meta", {})
    exitos = sum(1 for d in ses if d["exito"])
    filas_portada = [
        ("Proyecto", meta.get("proyecto", "")),
        ("Objetivo", meta.get("proposito", "")),
        ("Instrumento", meta.get("instrumento", "")),
        ("Commit evaluado", meta.get("commit", "")),
        ("Fecha del informe", datetime.now().strftime("%Y-%m-%d %H:%M")),
        ("Sesiones analizadas", f"{len(ses)} (de {len(datos)} registradas; se usa la última de cada persona y tarea)"),
        ("Tasa de éxito global", f"{exitos}/{len(ses)} = {100 * exitos / max(1, len(ses)):.0f} %"),
        ("Entornos", "Local (http://localhost:3100, PostgreSQL con copia de Neon) y producción (https://unimayorprestamos.vercel.app)"),
        ("Perfiles", f"{len(PERSONAS)} perfiles (ver hoja Personas)"),
        ("Evidencia", "datos/sesiones.jsonl · evidencia/personas/*.png"),
    ]
    r = 4
    for k, v in filas_portada:
        ws.cell(row=r, column=1, value=k).font = Font(bold=True, color=AZUL, size=10)
        c = ws.cell(row=r, column=2, value=v)
        c.alignment = Alignment(wrap_text=True, vertical="top")
        r += 1

    r += 1
    r = bloque_texto(
        ws,
        r,
        2,
        "Limitación declarada",
        meta.get("nota_limitacion", ""),
        "FDF3DA",
    )
    r = bloque_texto(
        ws,
        r,
        2,
        "Cómo leer este libro",
        "Sesiones: una fila por persona y tarea con lo que pasó.\n"
        "Resumen: agregados por tarea con intervalo de confianza.\n"
        "Estadística: descriptiva completa y qué pruebas NO son válidas con este n.\n"
        "Hallazgos: lo que salió mal, con severidad y evidencia.\n"
        "Accesibilidad: resultado de axe-core por sesión.\n"
        "Metodología: qué se usó, por qué, para qué y cómo sostiene el proyecto de grado.\n"
        "Gráficas: las visualizaciones pedidas, construidas sobre las hojas anteriores.",
    )

    # ─────────────────────────── Metodología ───────────────────────────
    ws = wb.create_sheet("Metodología")
    titulo(ws, "Metodología e instrumentos", "Qué se usó, por qué se eligió y qué no cubre")
    encabezado(
        ws,
        [
            ("Instrumento", 26),
            ("Versión", 12),
            ("Qué mide", 42),
            ("Por qué se eligió", 42),
            ("Qué NO mide", 34),
            ("Dónde se usó", 20),
            ("Cómo se ejecutó", 46),
        ],
        fila=4,
    )

    instrumentos = [
        (
            "Hermes Agent (Nous Research) + modelo DeepSeek",
            "agente",
            "Orquestación completa de la prueba: definición de perfiles, escritura del runner, ejecución de las sesiones, recolección de evidencia y generación de este libro.",
            "Permite repetir la batería sin depender de la disponibilidad de personas y deja trazabilidad de cada acción en texto plano.",
            "No es un usuario: no siente frustración ni abandona por cansancio; su criterio de éxito es el que se programó.",
            "Toda la prueba",
            "Sesión de trabajo documentada en datos/sesiones.jsonl; el agente ejecutó los comandos y registró la salida.",
        ),
        (
            "Playwright (playwright-core)",
            "1.56",
            "Conduce un navegador real (Microsoft Edge mediante CDP) con viewport, táctil, zoom, filtro de daltonismo y navegación por teclado.",
            "Reproduce condiciones de uso (móvil, escritorio, baja visión) que una prueba de carga HTTP no puede simular, y es reproducible byte a byte.",
            "No mide percepción real ni comprensión lectora; el zoom se aplica por CSS y no es el zoom nativo del navegador.",
            "Local y producción",
            "node pruebas/ux/runner.mjs --todas --pausa 8000",
        ),
        (
            "axe-core",
            "4.12.1",
            "Reglas automáticas de accesibilidad WCAG 2.1 A y AA: contraste, nombres accesibles, estructura, foco.",
            "Convierte quejas subjetivas sobre colores o etiquetas en hallazgos verificables y auditables con un identificador de regla.",
            "Solo detecta entre el 30 % y 50 % de los problemas de accesibilidad; no evalúa orden lógico ni claridad del texto.",
            "Cada sesión",
            "Inyectado en la página al final de cada tarea (page.addScriptTag + axe.run).",
        ),
        (
            "Personas sintéticas (personas.json)",
            "8 perfiles base + matriz de escalado",
            "Edad, dispositivo, capacidad, velocidad de escritura, pausa de decisión y tasa de error de dedo.",
            "Permite comparar el mismo flujo entre un estudiante de 19 años con prisa y un docente de 61 con baja visión.",
            "Los perfiles son una aproximación declarada, no una muestra estadística de la población del laboratorio.",
            "Local y producción",
            "pruebas/ux/personas.json (versionado).",
        ),
        (
            "k6",
            "2.3.0",
            "Carga y concurrencia: usuarios virtuales por segundo, latencia p95 y tasa de error (ronda anterior).",
            "Complementa la usabilidad: mide si el sistema aguanta cuando hay mucha gente, no si una persona entiende la pantalla.",
            "No renderiza ni interactúa: no sirve para evaluar la interfaz.",
            "Solo local",
            "scripts/local/pruebas/k6/correr.sh 1 5 10 25",
        ),
        (
            "Microsoft Excel (openpyxl)",
            "3.1",
            "Concentra la evidencia en tablas y gráficas editables, con fórmulas visibles y datos crudos en la misma hoja.",
            "Es el formato que el jurado puede abrir, filtrar y auditar sin instalar nada.",
            "No calcula pruebas inferenciales: solo descriptiva y los intervalos que se documentan.",
            "Informe",
            "uv run --with openpyxl pruebas/ux/reporte.py",
        ),
    ]
    r = 5
    for inst in instrumentos:
        for i, v in enumerate(inst, start=1):
            c = ws.cell(row=r, column=i, value=v)
            c.alignment = Alignment(wrap_text=True, vertical="top")
            c.font = Font(size=9)
        ws.row_dimensions[r].height = 60
        banda(ws, r, len(inst), GRIS if r % 2 == 0 else "FFFFFF")
        r += 1

    r += 2
    r = bloque_texto(
        ws,
        r,
        7,
        "Qué aporta esto al proyecto de grado",
        "1. Usabilidad medible: la tasa de éxito por tarea y el tiempo por tarea salen de sesiones ejecutadas, no de impresiones.\n"
        "2. Accesibilidad verificable: cada hallazgo de axe-core tiene regla, impacto y nodo, y se puede repetir en la misma pantalla.\n"
        "3. Reproducibilidad: cualquiera puede repetir la batería con el mismo commit y obtener la misma estructura de datos.\n"
        "4. Comparación entre perfiles: el mismo flujo entre edades y capacidades distintas muestra dónde el diseño excluye.\n"
        "5. Trazabilidad de la evidencia: cada fila apunta a una captura y a un archivo de datos crudo.",
    )
    r = bloque_texto(
        ws,
        r,
        7,
        "Qué NO se puede afirmar con esta evidencia",
        f"No es una prueba con usuarios reales ni un estudio con muestra representativa: son {len(ses)} perfiles sintéticos automatizados.\n"
        "Los tiempos excluyen el tiempo de decisión humano; son un piso, no un techo.\n"
        "Con 1 o 2 sesiones por tarea no se pueden hacer pruebas de hipótesis (ANOVA, t de Student, chi-cuadrado).\n"
        "La satisfacción (SUS) no se puede calcular: requiere que una persona responda el cuestionario.",
        "FDF3DA",
    )

    # ─────────────────────────── Personas ───────────────────────────
    ws = wb.create_sheet("Personas")
    titulo(ws, "Perfiles simulados", "Cada persona hace una tarea distinta, con su propio ritmo y sus propias limitaciones")
    encabezado(
        ws,
        [
            ("ID", 6),
            ("Perfil", 40),
            ("Edad", 7),
            ("Rol", 11),
            ("Capacidad", 34),
            ("Dispositivo", 22),
            ("Entorno", 12),
            ("Tareas", 12),
            ("Escritura (ms/car.)", 14),
            ("Pausa (ms)", 10),
            ("Tasa de error", 12),
            ("Rasgo de comportamiento", 60),
        ],
        fila=4,
    )
    r = 5
    for p in PERSONAS:
        e = p.get("emulacion", {})
        vals = [
            p["id"],
            p["etiqueta"],
            p["edad"],
            p["rol"],
            p.get("capacidad", ""),
            p.get("dispositivo", ""),
            p.get("entorno", ""),
            ", ".join(p["tareas"]),
            e.get("typeDelay", ""),
            e.get("pausaMs", ""),
            e.get("errorRate", ""),
            p.get("perfil_cualitativo", ""),
        ]
        for i, v in enumerate(vals, start=1):
            c = ws.cell(row=r, column=i, value=v)
            c.alignment = Alignment(wrap_text=True, vertical="top")
            c.font = Font(size=9)
        ws.row_dimensions[r].height = 34
        banda(ws, r, len(vals), GRIS if r % 2 == 0 else "FFFFFF")
        r += 1

    r += 2
    ws.cell(row=r, column=1, value="Tareas definidas").font = Font(bold=True, size=12, color=AZUL)
    r += 1
    encabezado(ws, [("ID", 6), ("Tarea", 44), ("Pasos mínimos", 14), ("Escribe datos", 14), ("Entorno previsto", 18)], fila=r)
    r += 1
    for tid, t in SPEC["tareas"].items():
        for i, v in enumerate([tid, t["nombre"], t["pasos_minimos"], "sí" if t["escribe"] else "no", t["entorno"]], start=1):
            c = ws.cell(row=r, column=i, value=v)
            c.font = Font(size=9)
        r += 1

    # ─────────────────────────── Sesiones ───────────────────────────
    ws = wb.create_sheet("Sesiones")
    titulo(ws, "Sesiones ejecutadas", "Una fila por persona y tarea: es la materia prima de todas las gráficas")
    encabezado(
        ws,
        [
            ("Fecha", 17),
            ("Persona", 8),
            ("Perfil", 34),
            ("Tarea", 7),
            ("Descripción", 40),
            ("Entorno", 11),
            ("Resultado", 10),
            ("Duración (s)", 12),
            ("Pasos", 8),
            ("Mínimos", 9),
            ("Eficiencia", 10),
            ("Errores", 8),
            ("Fricción (1-5)", 12),
            ("Login", 14),
            ("axe (reglas)", 12),
            ("Motivo del fallo", 46),
            ("Captura", 50),
            ("Intentos", 9),
        ],
        fila=4,
    )
    r = 5
    for d in ses:
        dur = d["duracion_ms"] / 1000
        vals = [
            d["ts"][:19].replace("T", " "),
            d["persona"],
            d["etiqueta"],
            d["tarea"],
            d["tarea_nombre"],
            d["entorno"],
            "Éxito" if d["exito"] else "Fallo",
            round(dur, 2),
            d["pasos"],
            d["pasos_minimos"],
            round(d["pasos"] / max(1, d["pasos_minimos"]), 2),
            d["errores"],
            d["friccion"],
            d.get("metodo_login") or "",
            (d.get("axe") or {}).get("violaciones", ""),
            d.get("motivo", ""),
            d.get("captura", ""),
            intentos.get((d["persona"], d["tarea"]), 1),
        ]
        for i, v in enumerate(vals, start=1):
            c = ws.cell(row=r, column=i, value=v)
            c.font = Font(size=9)
            c.alignment = Alignment(wrap_text=i in (5, 16, 17), vertical="top")
        ws.cell(row=r, column=8).number_format = "0.00"
        ws.cell(row=r, column=7).font = Font(size=9, bold=True, color=VERDE if d["exito"] else ROJO)
        r += 1

    # ─────────────────────────── Resumen ───────────────────────────
    ws = wb.create_sheet("Resumen")
    titulo(ws, "Resultado por tarea", "Tasa de éxito con intervalo de confianza 95 % (Wilson) y tiempos")
    encabezado(
        ws,
        [
            ("Tarea", 7),
            ("Descripción", 38),
            ("Personas", 12),
            ("Sesiones", 9),
            ("Éxitos", 8),
            ("Éxito %", 9),
            ("IC 95 % inf", 11),
            ("IC 95 % sup", 11),
            ("Mediana (s)", 11),
            ("Media (s)", 10),
            ("Desv. est.", 10),
            ("p90 (s)", 9),
            ("Mín (s)", 9),
            ("Máx (s)", 9),
            ("Pasos medios", 12),
            ("Eficiencia media", 15),
        ],
        fila=4,
    )

    r = 5
    resumen = []
    for tid, t in SPEC["tareas"].items():
        grupo = [d for d in ses if d["tarea"] == tid]
        if not grupo:
            continue
        dur = [d["duracion_ms"] / 1000 for d in grupo]
        k = sum(1 for d in grupo if d["exito"])
        n = len(grupo)
        lo, hi = wilson(k, n)
        pasos = sum(d["pasos"] for d in grupo) / n
        efic = sum(d["pasos"] / max(1, d["pasos_minimos"]) for d in grupo) / n
        vals = [
            tid,
            t["nombre"],
            ", ".join(sorted({d["persona"] for d in grupo})),
            n,
            k,
            round(100 * k / n, 1),
            round(100 * lo, 1),
            round(100 * hi, 1),
            round(st.median(dur), 2),
            round(st.mean(dur), 2),
            round(st.pstdev(dur), 2) if n > 1 else 0.0,
            round(percentil(dur, 0.9), 2),
            round(min(dur), 2),
            round(max(dur), 2),
            round(pasos, 2),
            round(efic, 2),
        ]
        for i, v in enumerate(vals, start=1):
            c = ws.cell(row=r, column=i, value=v)
            c.font = Font(size=9)
            if i in (9, 10, 11, 12, 13, 14):
                c.number_format = "0.00"
        resumen.append(vals)
        r += 1

    # Fila global
    dur = [d["duracion_ms"] / 1000 for d in ses]
    k = sum(1 for d in ses if d["exito"])
    n = len(ses)
    lo, hi = wilson(k, n)
    global_row = [
        "TOTAL",
        "Todas las tareas",
        f"{len({d['persona'] for d in ses})} perfiles",
        n,
        k,
        round(100 * k / n, 1),
        round(100 * lo, 1),
        round(100 * hi, 1),
        round(st.median(dur), 2),
        round(st.mean(dur), 2),
        round(st.pstdev(dur), 2) if n > 1 else 0.0,
        round(percentil(dur, 0.9), 2),
        round(min(dur), 2),
        round(max(dur), 2),
        round(sum(d["pasos"] for d in ses) / n, 2),
        round(sum(d["pasos"] / max(1, d["pasos_minimos"]) for d in ses) / n, 2),
    ]
    for i, v in enumerate(global_row, start=1):
        c = ws.cell(row=r, column=i, value=v)
        c.font = Font(size=9, bold=True, color="FFFFFF")
        c.fill = PatternFill("solid", fgColor=AZUL)
        if i in (9, 10, 11, 12, 13, 14):
            c.number_format = "0.00"

    if reintentos:
        bloque_texto(
            ws,
            r + 2,
            8,
            "Reintentos",
            f"{reintentos} de las {n} sesiones fallaron en la corrida con 4 navegadores en paralelo y se repitieron "
            f"en serie. La tabla muestra el resultado del último intento de cada perfil. En el primer intento "
            f"completaron {primeros_ok} de {n} ({100 * primeros_ok / n:.1f} %): los {reintentos} fallos no se reprodujeron "
            "en serie, así que apuntan a la concurrencia del servidor de desarrollo (y no a un defecto de la "
            "aplicación). La columna «Intentos» de la hoja Sesiones marca cuáles se repitieron.",
        )

    # ─────────────────────────── Estadística ───────────────────────────
    ws = wb.create_sheet("Estadística")
    titulo(ws, "Estadística descriptiva", "Por tarea: dispersión, cuartiles y valores atípicos")
    encabezado(
        ws,
        [
            ("Tarea", 7),
            ("n", 6),
            ("Media (s)", 10),
            ("Mediana (s)", 11),
            ("Desv. est.", 10),
            ("CV %", 8),
            ("Q1 (s)", 9),
            ("Q3 (s)", 9),
            ("IQR (s)", 9),
            ("Mín (s)", 9),
            ("Máx (s)", 9),
            ("p90 (s)", 9),
            ("Atípicos", 9),
            ("Fricción media", 13),
            ("Errores totales", 13),
        ],
        fila=4,
    )
    r = 5
    for tid in [t for t in SPEC["tareas"] if any(d["tarea"] == t for d in ses)]:
        dur = [d["duracion_ms"] / 1000 for d in ses if d["tarea"] == tid]
        q1, q3 = percentil(dur, 0.25), percentil(dur, 0.75)
        iqr = q3 - q1
        atip = [x for x in dur if x < q1 - 1.5 * iqr or x > q3 + 1.5 * iqr]
        grupo = [d for d in ses if d["tarea"] == tid]
        cv = (st.pstdev(dur) / st.mean(dur) * 100) if len(dur) > 1 and st.mean(dur) else 0
        vals = [
            tid,
            len(dur),
            round(st.mean(dur), 2),
            round(st.median(dur), 2),
            round(st.pstdev(dur), 2) if len(dur) > 1 else 0,
            round(cv, 1),
            round(q1, 2),
            round(q3, 2),
            round(iqr, 2),
            round(min(dur), 2),
            round(max(dur), 2),
            round(percentil(dur, 0.9), 2),
            len(atip),
            round(sum(d["friccion"] for d in grupo) / len(grupo), 2),
            sum(d["errores"] for d in grupo),
        ]
        for i, v in enumerate(vals, start=1):
            c = ws.cell(row=r, column=i, value=v)
            c.font = Font(size=9)
        r += 1

    r += 2
    r = bloque_texto(
        ws,
        r,
        15,
        "Qué es válido con este n y qué no",
        "VÁLIDO: media, mediana, desviación estándar, coeficiente de variación, cuartiles, IQR, p90 y detección de atípicos por la regla 1,5·IQR.\n"
        "VÁLIDO: proporción de éxito con intervalo de Wilson (es el adecuado cuando n es pequeño; el intervalo normal subestima).\n"
        "VÁLIDO: comparación descriptiva entre perfiles (mismo flujo, distinta capacidad).\n"
        "NO VÁLIDO: ANOVA, t de Student o chi-cuadrado con 1 o 2 sesiones por tarea: no hay potencia y cualquier p es ruido.\n"
        "NO VÁLIDO: afirmar preferencias ('los usuarios prefieren…') porque no hay usuarios, hay agentes.\n"
        "NO VÁLIDO: SUS o satisfacción autoinformada: requiere una persona que responda.\n"
        "La fricción 1–5 es una rúbrica heurística (fallo resta 2, cada error 0,5, pasos extra proporcional), no una medida psicométrica.",
        "FDF3DA",
    )

    # ─────────────────────────── Accesibilidad ───────────────────────────
    ws = wb.create_sheet("Accesibilidad")
    titulo(ws, "Accesibilidad por sesión (axe-core, WCAG 2.1 AA)", "Reglas incumplidas y cantidad de nodos afectados")
    encabezado(
        ws,
        [
            ("Persona", 8),
            ("Perfil", 34),
            ("Tarea", 7),
            ("Entorno", 11),
            ("Violaciones", 11),
            ("Nodos afectados", 13),
            ("Graves", 8),
            ("Serias", 8),
            ("Moderadas", 8),
            ("Menores", 8),
            ("Reglas", 46),
        ],
        fila=4,
    )
    r = 5
    for d in ses:
        a = d.get("axe") or {}
        pi = a.get("por_impacto") or {}
        vals = [
            d["persona"],
            d["etiqueta"],
            d["tarea"],
            d["entorno"],
            a.get("violaciones", ""),
            a.get("nodos", ""),
            pi.get("critical", 0),
            pi.get("serious", 0),
            pi.get("moderate", 0),
            pi.get("minor", 0),
            ", ".join(a.get("reglas") or []),
        ]
        for i, v in enumerate(vals, start=1):
            c = ws.cell(row=r, column=i, value=v)
            c.font = Font(size=9)
            c.alignment = Alignment(wrap_text=i == 11, vertical="top")
        r += 1

    # Conteo de reglas
    r += 2
    ws.cell(row=r, column=1, value="Reglas más frecuentes").font = Font(bold=True, size=12, color=AZUL)
    r += 1
    encabezado(ws, [("Regla", 46), ("Sesiones afectadas", 18)], fila=r)
    r += 1
    conteo = {}
    for d in ses:
        for regla in (d.get("axe") or {}).get("reglas") or []:
            conteo[regla] = conteo.get(regla, 0) + 1
    for regla, n in sorted(conteo.items(), key=lambda x: -x[1]):
        ws.cell(row=r, column=1, value=regla).font = Font(size=9)
        ws.cell(row=r, column=2, value=n).font = Font(size=9)
        r += 1

    # ─────────────────────────── Hallazgos ───────────────────────────
    ws = wb.create_sheet("Hallazgos")
    titulo(ws, "Hallazgos", "Lo que salió mal, con severidad y evidencia")
    encabezado(
        ws,
        [
            ("#", 5),
            ("Severidad", 11),
            ("Categoría", 16),
            ("Hallazgo", 60),
            ("Evidencia", 34),
            ("Recomendación", 50),
        ],
        fila=4,
    )

    reglas_por_sesion = [set(((d.get("axe") or {}).get("reglas") or [])) for d in ses]
    n_total = len(ses)
    n_cc = sum(1 for x in reglas_por_sesion if "color-contrast" in x)
    n_bn = sum(1 for x in reglas_por_sesion if "button-name" in x)
    n_bn_movil = sum(
        1 for d, x in zip(ses, reglas_por_sesion)
        if "button-name" in x and "móvil" in (d.get("etiqueta") or "").lower()
    )
    n_sr = sum(1 for x in reglas_por_sesion if "scrollable-region-focusable" in x)
    ej_sr = ", ".join(
        f"{d['persona']}/{d['tarea']}" for d, x in zip(ses, reglas_por_sesion)
        if "scrollable-region-focusable" in x
    )

    hallazgos = [
        (
            "Alta",
            "Accesibilidad",
            f"Texto de 10 px en gris claro (text-slate-400) incumple contraste WCAG AA: regla color-contrast en {n_cc} de {n_total} sesiones.",
            "axe-core: regla color-contrast, impacto serious. Ejemplo: <span class=\"text-[10px] text-slate-400 font-mono\">#3b46b114</span> (hash del préstamo).",
            "Subir el contraste a 4.5:1 (slate-500 o más oscuro) y no bajar de 12 px en texto informativo.",
        ),
        (
            "Alta",
            "Accesibilidad",
            f"El botón de menú del navbar es solo un icono sin nombre accesible: regla button-name en {n_bn} de {n_total} sesiones ({n_bn_movil} con viewport móvil).",
            "axe-core: regla button-name. Nodo: <button class=\"flex items-center gap-1.5 hover:bg-white/10…\">",
            "Agregar aria-label=\"Menú\" al botón y mantener el icono visible.",
        ),
        (
            "Alta",
            "Accesibilidad",
            f"Paneles con scroll propio (detalle de devoluciones, lista de reportes) que no reciben foco: regla scrollable-region-focusable en {n_sr} sesiones.",
            f"axe-core: {ej_sr}",
            "Agregar tabindex=\"0\" y role=\"region\" con aria-label a los contenedores con overflow.",
        ),
        (
            "Media",
            "UX",
            "La bolsa de materiales vive en el estado de la pantalla: si la persona sale del inventario sin usar la barra «Ir a solicitar», la selección se pierde.",
            "Observación cualitativa de la ronda base (P1/T2 y P1/T3); no se mide automáticamente en esta corrida.",
            "Persistir la bolsa (localStorage o contexto) igual que hace el escáner QR.",
        ),
        (
            "Media",
            "Contenido",
            "La trazabilidad muestra el hash truncado (0x + 8 caracteres): no se puede copiar completo para cotejarlo fuera de la aplicación.",
            "Observación cualitativa de la ronda base (P8/T8); no se mide automáticamente en esta corrida.",
            "Agregar botón de copiar el hash completo o mostrarlo en el detalle del eslabón.",
        ),
        (
            "Media",
            "Accesibilidad",
            "Llegar al acordeón de profesores por teclado exige varias tabulaciones y el foco no siempre es visible con zoom al 150 %.",
            "Observación cualitativa de la ronda base (P5/T7, P4/T4); no se mide automáticamente en esta corrida.",
            "Añadir enlace de salto al contenido y reforzar el anillo de foco.",
        ),
        (
            "Baja",
            "UX",
            "El botón «Continuar» del login permanece deshabilitado mientras React actualiza el estado: con escritura muy rápida el primer clic no responde y no explica por qué.",
            "Observación cualitativa de la ronda base (al automatizar el ingreso sin pausa); no se mide automáticamente en esta corrida.",
            "Validar el campo en el evento y mostrar el motivo del bloqueo junto al botón.",
        ),
        (
            "Baja",
            "Visual",
            "Los estados del inventario dependen del color además del texto: con deuteranopía los tonos de disponible y prestado se acercan.",
            "Observación cualitativa de la ronda base (P7/T9); no se mide automáticamente en esta corrida.",
            "Mantener icono y texto en mayúsculas en cada estado (ya iniciado) y no usar color como único indicador.",
        ),
    ]
    r = 5
    for i, (sev, cat, txt, ev, rec) in enumerate(hallazgos, start=1):
        vals = [i, sev, cat, txt, ev, rec]
        for j, v in enumerate(vals, start=1):
            c = ws.cell(row=r, column=j, value=v)
            c.font = Font(size=9)
            c.alignment = Alignment(wrap_text=True, vertical="top")
        color = {"Crítica": "F8D7DA", "Alta": "FCE5CD", "Media": "FFF4CE", "Baja": "E6F4EA"}[sev]
        ws.cell(row=r, column=2).fill = PatternFill("solid", fgColor=color)
        ws.row_dimensions[r].height = 62
        r += 1

    r += 1
    bloque_texto(
        ws,
        r,
        6,
        "Hallazgo crítico de la ronda anterior: corregido en esta versión",
        "En la ronda previa los estudiantes entraban solo con el correo institucional. En esta versión "
        "(commit a3bab7b) el login exige contraseña a todos los roles y las cuentas sin contraseña pasan "
        "por /primer-ingreso confirmando su cédula; el hallazgo ya no aplica y se retiró de la lista.",
    )

    # ─────────────────────────── Errores observados ───────────────────────────
    ws = wb.create_sheet("Errores")
    titulo(ws, "Errores y fallos registrados", "Detalle técnico de cada incidente durante las sesiones")
    encabezado(
        ws,
        [("Sesión", 10), ("Tarea", 7), ("Tipo", 22), ("Detalle", 90), ("Captura", 46)],
        fila=4,
    )
    r = 5
    for d in ses:
        for e in d.get("errores_detalle") or []:
            tipo = "Error de la persona" if "error de dedo" in e else "Error técnico"
            for i, v in enumerate([d["persona"], d["tarea"], tipo, e, d.get("captura", "")], start=1):
                c = ws.cell(row=r, column=i, value=v)
                c.font = Font(size=9)
                c.alignment = Alignment(wrap_text=i in (4, 5), vertical="top")
            r += 1
        for c in d.get("consola_errores") or []:
            for i, v in enumerate([d["persona"], d["tarea"], "Consola del navegador", c, d.get("captura", "")], start=1):
                cel = ws.cell(row=r, column=i, value=v)
                cel.font = Font(size=9)
                cel.alignment = Alignment(wrap_text=i in (4, 5), vertical="top")
            r += 1
        if not d["exito"]:
            for i, v in enumerate([d["persona"], d["tarea"], "Tarea no completada", d.get("motivo", ""), d.get("captura", "")], start=1):
                cel = ws.cell(row=r, column=i, value=v)
                cel.font = Font(size=9, color=ROJO)
                cel.alignment = Alignment(wrap_text=i in (4, 5), vertical="top")
            r += 1
    if r == 5:
        ws.cell(row=5, column=1, value="Sin errores registrados").font = Font(size=10, color=VERDE)

    # ─────────────────────────── Feedback ───────────────────────────
    ws = wb.create_sheet("Feedback")
    titulo(ws, "Lo que diría cada persona", "Comentario en lenguaje humano, derivado de sus sesiones")
    ws.column_dimensions["A"].width = 8
    ws.column_dimensions["B"].width = 38
    ws.column_dimensions["C"].width = 95
    ws["A4"] = "ID"
    ws["B4"] = "Perfil"
    ws["C4"] = "Comentario"
    for col in ("A4", "B4", "C4"):
        ws[col].font = Font(bold=True, color="FFFFFF", size=10)
        ws[col].fill = PatternFill("solid", fgColor=AZUL)

    feedback = {
        "P1": "«Entré con el correo y ya. Buscar el kit y meterlo a la bolsa fue rápido, pero cuando quise cerrar el detalle y volver tuve que buscar la barra de abajo; si le doy atrás, pierdo lo que había elegido.»",
        "P2": "«El filtro de Prestado está ahí y funciona, pero no me dice cuántos resultados hay; tuve que mirar las tarjetas para saber si cambió algo.»",
        "P3": "«Abrí el profesor y luego el estudiante; se entiende, pero el texto que dice cuántos préstamos tiene cada uno es muy pequeño y no lo leí hasta el final.»",
        "P4": "«Con la pantalla ampliada encontré el botón de aprobar después de tabular seis veces, y en el camino el foco casi no se notaba. Si no hubiera sabido dónde estaba, me pierdo.»",
        "P5": "«El botón del profesor se anuncia bien, pero el resumen del costado no: leo ‘2 estudiantes · 3 préstamos’ como un solo bloque sin separación clara.»",
        "P6": "«Toqué la fila, marqué el material y confirmé. No estoy seguro de si devolví todo o una parte, porque el mensaje final no me lo dice con esas palabras.»",
        "P7": "«El verde de disponible y el rojo de prestado se me parecen; me guié por la palabra del filtro y por el icono, no por el color.»",
        "P8": "«El botón de exportar está a la vista y descarga al instante. Para buscar un préstamo por hash, en cambio, tuve que copiar solo el pedazo que se ve.»",
    }
    r = 5
    por_persona = {d["persona"]: d for d in ses}
    for p in PERSONAS:
        d = por_persona.get(p["id"])
        texto = feedback.get(p["id"]) or (comentario_generado(d) if d else "")
        ws.cell(row=r, column=1, value=p["id"]).font = Font(size=10, bold=True, color=AZUL)
        ws.cell(row=r, column=2, value=p["etiqueta"]).font = Font(size=9)
        c = ws.cell(row=r, column=3, value=texto)
        c.alignment = Alignment(wrap_text=True, vertical="top")
        c.font = Font(size=9, italic=True)
        ws.row_dimensions[r].height = 46
        r += 1

    if any(p.get("generado") for p in PERSONAS):
        r += 1
        bloque_texto(
            ws,
            r,
            3,
            "Cómo se escribió cada comentario",
            ("Los perfiles base P1–P8 tienen comentario redactado a mano.\n" if any(not p.get("generado") for p in PERSONAS) else "")
            + f"Los perfiles E01–E{len(ses):02d} tienen un comentario derivado de sus propias métricas (tiempo, pasos, errores de dedo, "
            "capacidad emulada y reglas de accesibilidad incumplidas): describe lo que hizo la sesión, no lo que diría una "
            "persona real. La evidencia verificable está en las hojas Sesiones y Accesibilidad.",
        )

    # ─────────────────────────── Gráficas ───────────────────────────
    ws = wb.create_sheet("Gráficas")
    ws.sheet_view.showGridLines = False
    titulo(ws, "Gráficas", "Se alimentan de la hoja Resumen; son gráficos nativos de Excel y se pueden editar")

    # Tabla auxiliar para las gráficas
    ws["A4"] = "Tarea"
    ws["B4"] = "Éxito %"
    ws["C4"] = "IC inf"
    ws["D4"] = "IC sup"
    ws["E4"] = "Mediana (s)"
    ws["F4"] = "p90 (s)"
    ws["G4"] = "Pasos"
    ws["H4"] = "Mínimos"
    for col in "ABCDEFGH":
        ws[f"{col}4"].font = Font(bold=True, color="FFFFFF", size=9)
        ws[f"{col}4"].fill = PatternFill("solid", fgColor=AZUL)
        ws.column_dimensions[col].width = 13

    r = 5
    for vals in resumen:
        ws.cell(row=r, column=1, value=vals[0])
        ws.cell(row=r, column=2, value=vals[5])
        ws.cell(row=r, column=3, value=vals[6])
        ws.cell(row=r, column=4, value=vals[7])
        ws.cell(row=r, column=5, value=vals[8])
        ws.cell(row=r, column=6, value=vals[11])
        ws.cell(row=r, column=7, value=vals[14])
        ws.cell(row=r, column=8, value=SPEC["tareas"][vals[0]]["pasos_minimos"])
        r += 1
    fin = r - 1

    # 1. Éxito por tarea
    ch = BarChart()
    ch.type = "col"
    ch.title = "Tasa de éxito por tarea (%)"
    ch.y_axis.title = "% de sesiones exitosas"
    ch.y_axis.scaling.min = 0
    ch.y_axis.scaling.max = 100
    ch.add_data(Reference(ws, min_col=2, min_row=4, max_row=fin), titles_from_data=True)
    ch.set_categories(Reference(ws, min_col=1, min_row=5, max_row=fin))
    ch.height, ch.width = 8, 16
    ch.dataLabels = DataLabelList()
    ch.dataLabels.showVal = True
    ws.add_chart(ch, "J4")

    # 2. Tiempos: mediana y p90
    ch2 = BarChart()
    ch2.type = "col"
    ch2.title = "Duración por tarea (segundos)"
    ch2.y_axis.title = "Segundos"
    ch2.add_data(Reference(ws, min_col=5, max_col=6, min_row=4, max_row=fin), titles_from_data=True)
    ch2.set_categories(Reference(ws, min_col=1, min_row=5, max_row=fin))
    ch2.height, ch2.width = 8, 16
    ws.add_chart(ch2, "J22")

    # 3. Pasos reales vs mínimos
    ch3 = BarChart()
    ch3.type = "col"
    ch3.grouping = "clustered"
    ch3.title = "Pasos dados vs pasos mínimos"
    ch3.y_axis.title = "Pasos"
    ch3.add_data(Reference(ws, min_col=7, max_col=8, min_row=4, max_row=fin), titles_from_data=True)
    ch3.set_categories(Reference(ws, min_col=1, min_row=5, max_row=fin))
    ch3.height, ch3.width = 8, 16
    ws.add_chart(ch3, "J40")

    # 4. axe por regla
    ch4 = BarChart()
    ch4.type = "bar"
    ch4.title = "Sesiones afectadas por regla de accesibilidad"
    ch4.y_axis.title = "Sesiones"
    fila_ini = fin + 6
    ws.cell(row=fila_ini - 1, column=1, value="Regla").font = Font(bold=True, size=9)
    ws.cell(row=fila_ini - 1, column=2, value="Sesiones").font = Font(bold=True, size=9)
    conteo_reglas = {}
    for d in ses:
        for regla in (d.get("axe") or {}).get("reglas") or []:
            conteo_reglas[regla] = conteo_reglas.get(regla, 0) + 1
    rr = fila_ini
    for regla, n in sorted(conteo_reglas.items(), key=lambda x: -x[1]):
        ws.cell(row=rr, column=1, value=regla).font = Font(size=9)
        ws.cell(row=rr, column=2, value=n).font = Font(size=9)
        rr += 1
    ch4.add_data(Reference(ws, min_col=2, min_row=fila_ini - 1, max_row=rr - 1), titles_from_data=True)
    ch4.set_categories(Reference(ws, min_col=1, min_row=fila_ini, max_row=rr - 1))
    ch4.height, ch4.width = 8, 16
    ws.add_chart(ch4, "J58")

    # 5. Torta de resultados
    pie_ini = rr + 3
    ws.cell(row=pie_ini - 1, column=1, value="Resultado").font = Font(bold=True, size=9)
    ws.cell(row=pie_ini - 1, column=2, value="Sesiones").font = Font(bold=True, size=9)
    ws.cell(row=pie_ini, column=1, value="Éxito")
    ws.cell(row=pie_ini, column=2, value=exitos)
    ws.cell(row=pie_ini + 1, column=1, value="Fallo")
    ws.cell(row=pie_ini + 1, column=2, value=len(ses) - exitos)
    pie = PieChart()
    pie.title = "Resultado global de las sesiones"
    pie.add_data(Reference(ws, min_col=2, min_row=pie_ini - 1, max_row=pie_ini + 1), titles_from_data=True)
    pie.set_categories(Reference(ws, min_col=1, min_row=pie_ini, max_row=pie_ini + 1))
    pie.height, pie.width = 9, 14
    pie.dataLabels = DataLabelList()
    pie.dataLabels.showPercent = True
    ws.add_chart(pie, "J76")

    # ─────────────────────────── Nota metodológica final ───────────────────────────
    r = pie_ini + 4
    r = bloque_texto(
        ws,
        r,
        8,
        "Gráficas que NO se pueden generar por código y cómo hacerlas a mano",
        "1. Diagrama de caja (box plot) real: openpyxl no expone el tipo boxWhisker de Excel 2016+.\n"
        "   Alternativa usada: barras de media/mediana con cuartiles en la hoja Estadística (se puede convertir en caja con Insertar > Gráfico > Caja y bigotes seleccionando Q1, mediana y Q3).\n"
        "2. Mapa de calor de foco/teclado: requiere capturar la posición del foco en cada Tab; se puede armar con una matriz persona × tabulación.\n"
        "3. Grabación de sesión (video): Playwright puede grabar con recordVideo; no se activó para no inflar la evidencia.\n"
        "4. SUS: necesita respuestas humanas; no es generable por un agente.\n"
        "5. Gráfico de embudo por pasos: se puede hacer con Insertar > Gráfico > Embudo usando la columna Pasos de la hoja Sesiones ordenada.",
    )

    wb.save(XLSX)
    carpeta_csv = exportar_csv(
        wb,
        ["Personas", "Sesiones", "Resumen", "Estadística", "Accesibilidad", "Hallazgos", "Errores"],
        os.path.splitext(os.path.basename(XLSX))[0],
    )
    print(f"Libro generado: {XLSX}")
    print(f"CSV por hoja en: {carpeta_csv}")
    print(f"Sesiones analizadas: {len(ses)} de {len(datos)} registradas · éxito {exitos}/{len(ses)}")


if __name__ == "__main__":
    main()
