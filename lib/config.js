'use strict'
/**
 * Configuración editable desde la app (tabla `tr_app_config`).
 *
 * REGISTRO es la única lista de claves: cada una con su tipo, valor por defecto
 * y descripción. La tabla solo guarda lo que el usuario cambió, así que la app
 * funciona igual si la tabla todavía no existe o está vacía.
 *
 * Acá NO van secretos (contraseñas, llaves, tokens): esos viven en el entorno.
 * Tampoco lo que describe a una fila: el tipo de cuenta va en `cuentas`, los
 * límites de tarjeta en `tarjeta_config`, las tasas en `tasas_cambio` y los
 * comercios en `cat_rules`.
 */
const db = require('../db')

const REGISTRO = {
  // ── General ────────────────────────────────────────────────────────────────
  'general.zona_horaria': { tipo: 'texto', def: 'America/Santo_Domingo', grupo: 'General', nombre: 'Zona horaria', ayuda: 'Define qué día es "hoy" en vencimientos y proyecciones.', valida: v => { try { new Intl.DateTimeFormat('en', { timeZone: v }); return true } catch { return false } } },
  'moneda.usd_dop_respaldo': { tipo: 'numero', def: 59.5, min: 1, max: 1000, grupo: 'General', nombre: 'Tasa de respaldo (RD$ por US$)', ayuda: 'Solo se usa si no hay ninguna tasa mensual registrada.' },

  // ── Inicio ─────────────────────────────────────────────────────────────────
  'inicio.horizonte_dias': { tipo: 'numero', def: 30, min: 7, max: 120, entero: true, grupo: 'Inicio', nombre: 'Días de proyección', ayuda: 'Hasta dónde mira Inicio al responder si te alcanza.' },
  'inicio.colchon_minimo': { tipo: 'numero', def: 0, min: 0, grupo: 'Inicio', nombre: 'Colchón mínimo (RD$)', ayuda: 'Saldo por debajo del cual Inicio avisa, aunque no llegues a cero.' },
  'inicio.vencidos_dias': { tipo: 'numero', def: 45, min: 7, max: 365, entero: true, grupo: 'Inicio', nombre: 'Días hacia atrás para vencidos', ayuda: 'Los pagos vencidos más viejos se revisan en Pagos, no en Inicio.' },
  'inicio.meses_promedio': { tipo: 'numero', def: 6, min: 1, max: 24, entero: true, grupo: 'Inicio', nombre: 'Meses para calcular lo habitual', ayuda: 'Base de "lo habitual" en gasto del mes, rubros y presupuesto.' },

  // ── Avisos y alertas ───────────────────────────────────────────────────────
  'alertas.correo_horas': { tipo: 'numero', def: 24, min: 1, grupo: 'Alertas', nombre: 'Horas sin correos para avisar', ayuda: 'Si no entra ningún correo del banco en este tiempo, Inicio lo muestra.' },
  'alertas.correo_horas_critico': { tipo: 'numero', def: 72, min: 1, grupo: 'Alertas', nombre: 'Horas sin correos para alarma', ayuda: 'A partir de aquí se marca como falla de la ingesta.' },
  'alertas.presupuesto_pct': { tipo: 'numero', def: 80, min: 1, max: 100, grupo: 'Alertas', nombre: 'Aviso de presupuesto (%)', ayuda: 'Uso del presupuesto a partir del cual un rubro se marca.' },
  'estados.dias_gracia': { tipo: 'numero', def: 6, min: 0, max: 30, entero: true, grupo: 'Alertas', nombre: 'Días que tarda en llegar un estado', ayuda: 'Después del corte. Hasta entonces no se marca como atrasado.' },
  'estados.dias_faltante': { tipo: 'numero', def: 30, min: 1, max: 180, entero: true, grupo: 'Alertas', nombre: 'Días de atraso para dar un estado por faltante', ayuda: 'Pasado este tiempo ya no se espera: hay que conseguirlo y subirlo.' },
  'ingesta.flujo_nombre': { tipo: 'texto', def: '', max: 200, vacio: true, grupo: 'Alertas', nombre: 'Nombre del flujo en n8n', ayuda: 'Se muestra cuando la ingesta se detiene, para saber qué revisar.' },

  // ── Movimientos por revisar ────────────────────────────────────────────────
  'revision.dias': { tipo: 'numero', def: 120, min: 7, max: 3650, entero: true, grupo: 'Revisión', nombre: 'Días que se revisan', ayuda: 'Los cargos más viejos no aparecen en Por revisar.' },
  'revision.desvios': { tipo: 'numero', def: 3, min: 1, max: 10, grupo: 'Revisión', nombre: 'Desvíos para monto atípico', ayuda: 'Cuántas desviaciones estándar sobre el promedio de la tarjeta.' },
  'revision.muestras_min': { tipo: 'numero', def: 10, min: 3, entero: true, grupo: 'Revisión', nombre: 'Cargos mínimos para comparar', ayuda: 'Con menos cargos en la tarjeta no se calculan atípicos.' },
  'revision.monto_grande': { tipo: 'numero', def: 50000, min: 0, grupo: 'Revisión', nombre: 'Monto grande (RD$)', ayuda: 'Gastos sin categoría o redondos por encima de este monto.' },
  'revision.redondo': { tipo: 'numero', def: 10000, min: 1, entero: true, grupo: 'Revisión', nombre: 'Múltiplo de un monto redondo (RD$)', ayuda: 'Con 10,000 se señalan 60,000 o 100,000, si pasan del monto grande.' },
  'revision.rafaga': { tipo: 'numero', def: 3, min: 2, entero: true, grupo: 'Revisión', nombre: 'Cargos iguales en un día', ayuda: 'Mismo comercio esta cantidad de veces el mismo día.' },

  // ── Conciliación ───────────────────────────────────────────────────────────
  'conciliacion.ventana_dias': { tipo: 'numero', def: 7, min: 0, max: 60, entero: true, grupo: 'Conciliación', nombre: 'Días entre aviso y cargo', ayuda: 'Diferencia máxima de fechas para unir un aviso con su línea del estado.' },
  'conciliacion.sin_liquidar_dias': { tipo: 'numero', def: 45, min: 7, max: 365, entero: true, grupo: 'Conciliación', nombre: 'Días para dar por caído un aviso', ayuda: 'Pasado este tiempo sin aparecer en un estado, se marca sin liquidar.' },
  'conciliacion.delta_pct': { tipo: 'numero', def: 0.25, min: 0, max: 1, grupo: 'Conciliación', nombre: 'Tolerancia de monto (fracción)', ayuda: '0.25 acepta hasta 25% de diferencia: propina, cambio de moneda.' },
  'conciliacion.delta_min': { tipo: 'numero', def: 5, min: 0, grupo: 'Conciliación', nombre: 'Tolerancia mínima (RD$)', ayuda: 'Diferencia que siempre se acepta, aunque el porcentaje dé menos.' },
  'amazon.ventana_dias': { tipo: 'numero', def: 30, min: 1, max: 180, entero: true, grupo: 'Conciliación', nombre: 'Días entre un pedido de Amazon y su cargo', ayuda: 'Amazon cobra al enviar: hasta cuántos días después del pedido se busca el cargo.' },
  'transferencias.ventana_dias': { tipo: 'numero', def: 7, min: 0, max: 60, entero: true, grupo: 'Conciliación', nombre: 'Días entre las dos patas de una transferencia', ayuda: 'Para emparejar salida y entrada entre cuentas propias.' },
  'transferencias.tolerancia_pct': { tipo: 'numero', def: 0.02, min: 0, max: 1, grupo: 'Conciliación', nombre: 'Tolerancia en transferencias (fracción)', ayuda: 'Diferencia aceptada entre las dos patas.' },

  // ── Facturas ───────────────────────────────────────────────────────────────
  'facturas.dia_vencimiento': { tipo: 'numero', def: 15, min: 1, max: 31, entero: true, grupo: 'Pagos', nombre: 'Día de vencimiento por defecto', ayuda: 'Cuando una plantilla no lo indica.' },
  'facturas.horizonte_dias': { tipo: 'numero', def: 45, min: 7, max: 366, entero: true, grupo: 'Pagos', nombre: 'Días que muestra la agenda', ayuda: 'Con 45 siempre se ve entero el próximo mes.' },
  'facturas.variacion_monto': { tipo: 'numero', def: 0.3, min: 0, max: 1, grupo: 'Pagos', nombre: 'Variación de una factura estimada (fracción)', ayuda: '0.3: un pago desde 70% de lo estimado la da por pagada.' },
  'facturas.tolerancia_cambio': { tipo: 'numero', def: 0.03, min: 0, max: 0.2, grupo: 'Pagos', nombre: 'Diferencia de tasa al pagar en otra moneda (fracción)', ayuda: 'El banco no usa la tasa del mes: hasta esta diferencia se da por saldada.' },

  // ── Rubros con un papel especial (ids de `categorias`) ─────────────────────
  'rubros.pago_tarjeta': { tipo: 'rubro', def: 1416, grupo: 'Rubros', nombre: 'Pago de tarjeta', ayuda: 'Identifica las facturas que son pagos de tarjeta.' },
  'rubros.transferencias': { tipo: 'rubro', def: 12, grupo: 'Rubros', nombre: 'Transferencias', ayuda: 'Se deja fuera de las listas de comercios y consumos.' },
  'rubros.personal': { tipo: 'rubro', def: 365, grupo: 'Rubros', nombre: 'Personal', ayuda: 'Rubro que usa la categorización con IA para envíos a personas.' },
  'rubros.negocio': { tipo: 'rubro', def: 366, grupo: 'Rubros', nombre: 'Negocio', ayuda: 'Rubro que usa la categorización con IA para cobros de clientes.' },
  'rubros.supermercados': { tipo: 'rubro', def: 5, grupo: 'Rubros', nombre: 'Supermercados', ayuda: 'Comida en casa, para Hábitos.' },
  'rubros.restaurantes': { tipo: 'rubro', def: 4, grupo: 'Rubros', nombre: 'Restaurantes', ayuda: 'Comida fuera, para Hábitos.' },
  'rubros.delivery': { tipo: 'rubro', def: 3, grupo: 'Rubros', nombre: 'Delivery', ayuda: 'Comida a domicilio, para Hábitos.' },
  'rubros.transporte': { tipo: 'rubros', def: [2, 9], grupo: 'Rubros', nombre: 'Transporte', ayuda: 'Viajes y combustible, para Hábitos.' },
  'rubros.necesidades': { tipo: 'rubros', def: [1, 5, 6, 8, 9, 10, 11, 1417], grupo: 'Rubros', nombre: 'Necesidades', ayuda: 'Rubros que cuentan como necesidad en la regla 50/30/20.' },
  'rubros.gustos': { tipo: 'rubros', def: [2, 3, 4, 7, 365, 1642], grupo: 'Rubros', nombre: 'Gustos', ayuda: 'Rubros que cuentan como gusto en la regla 50/30/20.' },

  // ── Metas ──────────────────────────────────────────────────────────────────
  'metas.necesidades_pct': { tipo: 'numero', def: 50, min: 0, max: 100, grupo: 'Metas', nombre: 'Meta de necesidades (%)', ayuda: 'Parte del ingreso para necesidades.' },
  'metas.gustos_pct': { tipo: 'numero', def: 30, min: 0, max: 100, grupo: 'Metas', nombre: 'Meta de gustos (%)', ayuda: 'Parte del ingreso para gustos.' },
  'metas.ahorro_pct': { tipo: 'numero', def: 20, min: 0, max: 100, grupo: 'Metas', nombre: 'Meta de ahorro (%)', ayuda: 'Parte del ingreso que quieres guardar.' },
  'habitos.gasto_chico': { tipo: 'numero', def: 500, min: 0, grupo: 'Metas', nombre: 'Gasto chico (RD$)', ayuda: 'Compras por debajo de este monto se suman aparte en Hábitos.' },

  // ── Comercios ──────────────────────────────────────────────────────────────
  'comercios.excluidos': { tipo: 'lista', def: ['TRANSFERENCIA', 'DEBITO ACH', 'CREDITO', 'NOM:', 'PAGOTC', 'DEPOSITO'], grupo: 'Comercios', nombre: 'Conceptos que no son comercios', ayuda: 'Se excluyen de las listas de comercios si el concepto empieza así.' },
  'comercios.amazon': { tipo: 'lista', def: ['AMAZON', 'AMZN'], grupo: 'Comercios', nombre: 'Textos de Amazon', ayuda: 'Identifican cargos de Amazon en los estados.' },
  'comercios.apple': { tipo: 'lista', def: ['APPLE.COM/BILL'], grupo: 'Comercios', nombre: 'Textos de Apple', ayuda: 'Para unir recibos de Apple con su cargo.' },

  // ── Integraciones ──────────────────────────────────────────────────────────
  'ia.modelo': { tipo: 'texto', def: 'claude-haiku-4-5', max: 80, grupo: 'Integraciones', nombre: 'Modelo para categorizar', ayuda: 'Modelo de Claude que sugiere categorías.' },
  'ia.confianza_min': { tipo: 'numero', def: 0.4, min: 0, max: 1, grupo: 'Integraciones', nombre: 'Confianza mínima', ayuda: 'Las sugerencias por debajo no se aplican.' },
  'ia.lote_max': { tipo: 'numero', def: 100, min: 1, max: 200, entero: true, grupo: 'Integraciones', nombre: 'Comercios por consulta', ayuda: 'Tope por cada llamada a la IA.' },
  'odoo.cache_horas': { tipo: 'numero', def: 24, min: 1, max: 720, grupo: 'Integraciones', nombre: 'Horas de caché de Odoo', ayuda: 'Cada cuánto se vuelven a pedir los cobros.' },
}

const TTL_MS = 60_000
let guardados = {}
let cargadoEn = 0
let enCurso = null

class ConfigError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; this.expuesto = true }
}

function validar(clave, v) {
  const r = REGISTRO[clave]
  if (!r) throw new ConfigError(`Clave de configuración desconocida: ${clave}`, 404)
  const mal = (msg) => { throw new ConfigError(`${r.nombre}: ${msg}`) }
  if (r.tipo === 'numero') {
    if (typeof v !== 'number' || !Number.isFinite(v)) mal('debe ser un número')
    if (r.entero && !Number.isInteger(v)) mal('debe ser un número entero')
    if (r.min != null && v < r.min) mal(`no puede ser menor que ${r.min}`)
    if (r.max != null && v > r.max) mal(`no puede ser mayor que ${r.max}`)
  } else if (r.tipo === 'texto') {
    if (typeof v !== 'string') mal('debe ser texto')
    v = v.trim()
    if (!v && !r.vacio) mal('no puede quedar vacío')
    if (v.length > (r.max || 200)) mal('es demasiado largo')
    if (v && r.valida && !r.valida(v)) mal('no es un valor válido')
  } else if (r.tipo === 'rubro') {
    if (!Number.isInteger(v) || v < 1) mal('elige una categoría')
  } else if (r.tipo === 'rubros') {
    if (!Array.isArray(v) || v.some(x => !Number.isInteger(x) || x < 1)) mal('debe ser una lista de categorías')
    v = [...new Set(v)]
  } else if (r.tipo === 'lista') {
    if (!Array.isArray(v) || v.some(x => typeof x !== 'string')) mal('debe ser una lista de textos')
    v = [...new Set(v.map(x => x.trim()).filter(Boolean))]
    if (v.length > 50) mal('admite hasta 50 textos')
  }
  return v
}

/** Lee la tabla. Si falla, la app sigue con lo último leído o los valores por defecto. */
async function cargar() {
  if (enCurso) return enCurso
  enCurso = (async () => {
    try {
      const filas = await db.query('SELECT clave, valor, updated_at FROM tr_app_config')
      const leidos = {}
      for (const f of filas) {
        if (!REGISTRO[f.clave]) continue
        try { leidos[f.clave] = { valor: validar(f.clave, JSON.parse(f.valor)), en: f.updated_at } } catch (e) {
          console.warn(`[config] valor inválido en tr_app_config.${f.clave}, uso el de fábrica: ${e.message}`)
        }
      }
      guardados = leidos
    } catch (e) {
      console.error('[config] no pude leer tr_app_config:', e.message)
    } finally {
      cargadoEn = Date.now()
      enCurso = null
    }
  })()
  return enCurso
}

/** Tras escribir: una lectura que ya iba en camino trae lo de antes, hay que hacer otra. */
async function recargar() {
  await enCurso
  await cargar()
}

/** Valor vigente. Síncrono: lee el caché y lo refresca por detrás cada minuto. */
function valor(clave) {
  const r = REGISTRO[clave]
  if (!r) throw new Error(`[config] clave no registrada: ${clave}`)
  if (cargadoEn && Date.now() - cargadoEn > TTL_MS) cargar()
  return guardados[clave] ? guardados[clave].valor : r.def
}

function listar() {
  return {
    valores: Object.entries(REGISTRO).map(([clave, r]) => ({
      clave, grupo: r.grupo, nombre: r.nombre, ayuda: r.ayuda, tipo: r.tipo,
      min: r.min ?? null, max: r.max ?? null, entero: !!r.entero,
      valor: valor(clave), por_defecto: r.def, modificado: !!guardados[clave], modificado_en: guardados[clave]?.en || null,
    })),
  }
}

/**
 * Los rubros que se agregan tienen que existir: con un id suelto la pantalla que lo
 * usa queda vacía sin avisar. Uno que ya estaba y se borró no impide editar los demás.
 */
async function exigirRubros(clave, v) {
  const { tipo, nombre } = REGISTRO[clave]
  const ids = tipo.startsWith('rubro') ? [v].flat().filter(id => ![valor(clave)].flat().includes(id)) : []
  if (!ids.length) return
  const hay = await db.query(`SELECT id FROM tr_categorias WHERE id IN (${ids.map(() => '?').join(',')})`, ids)
  if (hay.length < ids.length) throw new ConfigError(`${nombre}: esa categoría ya no existe`)
}

async function guardar(clave, v) {
  const limpio = validar(clave, v)
  await exigirRubros(clave, limpio)
  await db.run('INSERT INTO tr_app_config (clave, valor) VALUES (?, ?) ON DUPLICATE KEY UPDATE valor = VALUES(valor)', [clave, JSON.stringify(limpio)])
  await recargar()
  return valor(clave)
}

async function restaurar(clave) {
  if (!REGISTRO[clave]) throw new ConfigError(`Clave de configuración desconocida: ${clave}`, 404)
  await db.run('DELETE FROM tr_app_config WHERE clave = ?', [clave])
  await recargar()
  return valor(clave)
}

module.exports = { REGISTRO, ConfigError, cargar, valor, listar, guardar, restaurar, validar }
