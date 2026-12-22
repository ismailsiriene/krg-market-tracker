/**
 * Formats a distributor's pending return queue into a crisp WhatsApp-ready message
 * and copies it reliably across mobile and desktop browsers.
 */

export function formatShortDate(isoDate) {
  if (!isoDate) return '';
  const d = new Date(isoDate.length === 10 ? isoDate + 'T00:00:00' : isoDate);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function formatWhatsAppReturnList(distributorName, items) {
  const today = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  const expiryItems = items.filter((i) => i.type === 'expiry');
  const damagedItems = items.filter((i) => i.type === 'damaged');

  const lines = [
    `*KRG Market Return Request*`,
    `Distributor: *${distributorName}*`,
    `Date: ${today}`,
    ''
  ];

  if (expiryItems.length) {
    lines.push(`*Near Expiry (${expiryItems.length}):*`);
    expiryItems.forEach((item, idx) => {
      const exp = item.expiryDate ? formatShortDate(item.expiryDate) : 'N/A';
      let line = `${idx + 1}. ${item.productName} (${item.variantLabel}) - ${item.quantity} ${item.unit} | Exp: ${exp}`;
      if (item.note) line += ` | Note: ${item.note}`;
      lines.push(line);
    });
    lines.push('');
  }

  if (damagedItems.length) {
    lines.push(`*Damaged / Broken (${damagedItems.length}):*`);
    damagedItems.forEach((item, idx) => {
      const packText = item.packSize ? ` inside pack of ${item.packSize}` : '';
      let line = `${idx + 1}. ${item.productName} (${item.variantLabel}) - ${item.damagedCount} broken unit(s)${packText}`;
      if (item.note) line += ` | Note: ${item.note}`;
      lines.push(line);
    });
    lines.push('');
  }

  lines.push(`Total Pending Entries: ${items.length}`);
  lines.push(`Please confirm pickup / refund / replacement.`);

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
