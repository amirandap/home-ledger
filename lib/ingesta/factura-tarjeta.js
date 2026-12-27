'use strict'
/** El estado de una tarjeta crea (o corrige) su período por pagar: balance al corte, pago mínimo y fecha límite. */
const config = require('../config')
const { ultimos4 } = require('../cuentas')
const { esISO, mesDe } = require('../fechas')

/** Plantilla de pago de esa tarjeta: por número o, si la tarjeta se renovó, por los últimos 4 de cualquiera de sus terminales. */
async function plantillaDeTarjeta(tx, numeros) {
  const plantillas = await tx.query(
    'SELECT id, name, provider_account_number AS numero FROM tr_bill_templates WHERE is_active = 1 AND (provider_account_number IS NOT NULL OR category_id = ?)',
    [config.valor('rubros.pago_tarjeta')])
  const exacta = plantillas.find(p => p.numero && numeros.includes(p.numero))
  if (exacta) return exacta
  const digitos = numeros.map(ultimos4).filter(Boolean)
  const parecidas = plantillas.filter(p => digitos.some(d => `${p.numero || ''} ${p.name}`.includes(d)))
  return parecidas.length === 1 ? parecidas[0] : null // con más de una no se adivina
}

async function facturaDeTarjeta(tx, { numeros, banco, fechaCorte, facturacion, archivoId }) {
  const dop = facturacion?.balanceCorteDop > 0 ? facturacion.balanceCorteDop : 0
  const usd = facturacion?.balanceCorteUsd > 0 ? facturacion.balanceCorteUsd : null
  const vence = facturacion?.fechaLimitePago
  if (!fechaCorte || !esISO(vence) || (!dop && !usd)) return null
  const p = await plantillaDeTarjeta(tx, numeros)
  if (!p) return null

  const montos = {
    bill_date: fechaCorte, due_date: vence,
    original_amount: dop, total_amount: dop, statement_balance_amount: dop, minimum_due_amount: facturacion.pagoMinimoDop ?? null,
    total_amount_usd: usd, statement_balance_amount_usd: usd, minimum_due_amount_usd: facturacion.pagoMinimoUsd > 0 ? facturacion.pagoMinimoUsd : null,
  }
  const previo = await tx.get('SELECT id FROM tr_bill_instances WHERE bill_template_id = ? AND period_label = ?', [p.id, mesDe(fechaCorte)])
  let id = previo?.id
  if (id) {
    // Hay bancos que mandan un documento por moneda: la que este no trae se queda como estaba.
    const trae = c => (/minimum/.test(c) ? facturacion[c.endsWith('usd') ? 'pagoMinimoUsd' : 'pagoMinimoDop'] : /amount/.test(c) ? facturacion[c.endsWith('usd') ? 'balanceCorteUsd' : 'balanceCorteDop'] : true) != null
    const cambia = Object.entries(montos).filter(([c]) => trae(c))
    await tx.run(`UPDATE tr_bill_instances SET ${cambia.map(([c]) => c).map(c => `${c} = ?`).join(', ')}, updated_at = NOW() WHERE id = ?`, [...cambia.map(([, v]) => v), id])
  } else {
    const columnas = Object.keys(montos)
    id = (await tx.run(`
      INSERT INTO tr_bill_instances (bill_template_id, period_label, name_snapshot, vendor_name_snapshot, status, source_type, ${columnas.join(', ')})
      VALUES (?, ?, ?, ?, 'pending', 'auto', ${columnas.map(() => '?').join(', ')})`,
    [p.id, mesDe(fechaCorte), p.name, banco, ...Object.values(montos)])).insertId
  }
  await tx.run('UPDATE tr_files SET bill_template_id = ?, bill_instance_id = ? WHERE id = ?', [p.id, id, archivoId])
  return { action: previo ? 'updated' : 'created', instanceId: id, templateId: p.id, templateName: p.name }
}

module.exports = { facturaDeTarjeta }
