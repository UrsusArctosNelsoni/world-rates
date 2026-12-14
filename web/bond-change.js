// The tables use a borrower's perspective for yields and spreads, and a holder's for price.
export function formatBondChange(value, kind = 'yield') {
  if (!Number.isFinite(value)) return {text: '—', tone: ''};
  const percent = kind === 'price' || kind === 'cdsPercent';
  const digits = percent ? 2 : 1;
  const rounded = Number(value.toFixed(digits));
  const favorable = kind === 'price' ? rounded > 0 : rounded < 0;
  return {
    text: (rounded > 0 ? '+' : '') + rounded.toFixed(digits) + (percent ? '%' : ' bp'),
    tone: rounded === 0 ? '' : favorable ? 'pos' : 'neg'
  };
}

export function bondChangeCell(value, kind) {
  const {text, tone} = formatBondChange(value, kind);
  return tone ? '<span class="' + tone + '">' + text + '</span>' : text;
}
