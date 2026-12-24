/**
 * Formats a distributor's pending return queue into a crisp WhatsApp-ready message
 * localized in English, Kurdish Sorani, or Arabic and copies it reliably across browsers.
 */

import { formatMoney, getEffectiveQty, getCurrency, getLanguage } from './store.js';
import { t, getUnitLabel } from './i18n.js';

export function formatShortDate(isoDate) {
  if (!isoDate) return '';
  const d = new Date(isoDate.length === 10 ? isoDate + 'T00:00:00' : isoDate);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function formatLinePrice(item, fallbackCurrency) {
  const unitPrice = Number(item.unitPrice) || 0;
  if (unitPrice <= 0) return '';
  const cur = item.currency === 'USD' ? 'USD' : (item.currency === 'IQD' ? 'IQD' : fallbackCurrency);
  const qty = getEffectiveQty(item);
  const total = Number(item.totalPrice) > 0 ? Number(item.totalPrice) : qty * unitPrice;
  const unitStr = cur === 'USD' ? formatMoney(unitPrice, cur) : Math.round(unitPrice).toLocaleString('en-US');
  return ` × ${unitStr} = ${formatMoney(total, cur)}`;
}

export function formatWhatsAppReturnList(distributorName, items, fallbackCurrency = getCurrency(), lang = getLanguage()) {
  const today = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  const expiryItems = items.filter((i) => i.type === 'expiry');
  const damagedItems = items.filter((i) => i.type === 'damaged');

  let totalUnits = 0;
  const totalsByCurrency = {};
  for (const item of items) {
    const qty = getEffectiveQty(item);
    totalUnits += qty;
    const unitPrice = Number(item.unitPrice) || 0;
    const lineTotal = Number(item.totalPrice) > 0 ? Number(item.totalPrice) : qty * unitPrice;
    if (lineTotal > 0) {
      const cur = item.currency === 'USD' ? 'USD' : (item.currency === 'IQD' ? 'IQD' : fallbackCurrency);
      totalsByCurrency[cur] = (totalsByCurrency[cur] || 0) + lineTotal;
    }
  }

  const lines = [
    `*${t('wa.title', {}, lang)}*`,
    `${t('wa.distributor', {}, lang)}: *${distributorName}*`,
    `${t('wa.date', {}, lang)}: ${today}`,
    ''
  ];

  if (expiryItems.length) {
    lines.push(`*${t('wa.nearExpiry', { n: expiryItems.length }, lang)}*`);
    expiryItems.forEach((item, idx) => {
      const exp = item.expiryDate ? formatShortDate(item.expiryDate) : t('wa.na', {}, lang);
      const variantPart = item.variantLabel ? ` (${item.variantLabel})` : '';
      const unitLabel = getUnitLabel(item.unit || 'pcs', item.quantity, lang);
      let line = `${idx + 1}. ${item.productName}${variantPart} - ${item.quantity} ${unitLabel}${formatLinePrice(item, fallbackCurrency)} | ${t('wa.exp', {}, lang)}: ${exp}`;
      if (item.note) line += ` | ${t('wa.note', {}, lang)}: ${item.note}`;
      lines.push(line);
    });
    lines.push('');
  }

  if (damagedItems.length) {
    lines.push(`*${t('wa.damaged', { n: damagedItems.length }, lang)}*`);
    damagedItems.forEach((item, idx) => {
      const variantPart = item.variantLabel ? ` (${item.variantLabel})` : '';
      const packText = item.packSize ? ` ${t('wa.packOf', { n: item.packSize }, lang)}` : '';
      const unitLabel = getUnitLabel('damaged', item.damagedCount, lang);
      let line = `${idx + 1}. ${item.productName}${variantPart} - ${item.damagedCount} ${unitLabel}${packText}${formatLinePrice(item, fallbackCurrency)}`;
      if (item.note) line += ` | ${t('wa.note', {}, lang)}: ${item.note}`;
      lines.push(line);
    });
    lines.push('');
  }

  lines.push(t('wa.totalEntries', { n: items.length, units: totalUnits }, lang));
  const formattedTotals = Object.entries(totalsByCurrency)
    .filter(([, val]) => val > 0)
    .map(([cur, val]) => formatMoney(val, cur));
  if (formattedTotals.length) {
    lines.push(t('wa.estValue', { value: formattedTotals.join(' + ') }, lang));
  }
  lines.push(t('wa.footer', {}, lang));

  return lines.join('\n');
}

export async function copyTextToClipboard(text) {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall through to textarea copy
    }
  }

  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  ta.style.top = '0';
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  document.body.removeChild(ta);
  return ok;
}
