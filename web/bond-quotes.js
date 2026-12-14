import {bondSymbols} from './bond-symbols.js';

export function bondQuotes(country, code, expanded) {
  const duration = t => parseInt(t,10) * (t.endsWith('MY') ? 1 : 12);
  const terms = bondSymbols[code]?.split(' ').sort((a,b)=>duration(a)-duration(b));
  if (!terms?.length) return null;
  const panel = document.createElement('details');
  panel.className = 'us-box';
  const heading = document.createElement('summary');
  heading.textContent = 'Market yields by maturity · ' + country;
  const opening = document.createElement('p');
  opening.className = 'us-muted';
  opening.textContent = 'Government benchmark quotes by residual maturity. Select a maturity for its trading history.';
  const container = document.createElement('div');
  container.className = 'tradingview-widget-container';
  const widget = document.createElement('div');
  widget.className = 'tradingview-widget-container__widget';
  const attribution = document.createElement('div');
  attribution.className = 'tradingview-widget-copyright';
  const link = document.createElement('a');
  const reference = terms.includes('10Y') ? '10Y' : terms.at(-1);
  link.href = 'https://www.tradingview.com/symbols/TVC-' + code + reference + '/yield-curve/';
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = country + ' yield curve and historical comparisons on TradingView ↗';
  attribution.append(link);
  container.append(widget, attribution);
  panel.append(heading, opening, container);
  let mounted = false;
  function mount() {
    if (!panel.open || mounted) return;
    mounted = true;
    const script = document.createElement('script');
    script.async = true;
    script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-market-quotes.js';
    const symbols = terms.map(term => ({
      name: 'TVC:' + code + term,
      displayName: parseInt(term, 10) + (term.endsWith('MY') ? ' month' : ' year') + (parseInt(term, 10) === 1 ? '' : 's')
    }));
    script.textContent = JSON.stringify({
      width: '100%', height: Math.min(580, 110 + 42*symbols.length), locale: 'en',
      colorTheme: 'dark', isTransparent: true, showSymbolLogo: false,
      symbolsGroups: [{ name: country, symbols }]
    });
    script.onerror = () => { opening.textContent = 'The market quote panel could not load. Open the country yield curve below.'; };
    container.append(script);
  }
  panel.addEventListener('toggle', mount);
  panel.open = expanded;
  return panel;
}
