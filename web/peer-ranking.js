// The ranking measures structural similarity independently of the yields being compared.
const incomes = ['LIC','LMC','UMC','HIC'];
const grades = 'AAA AA+ AA AA- A+ A A- BBB+ BBB BBB- BB+ BB BB- B+ B B- CCC+ CCC CCC- CC C'.split(' ');

export function peerFit(home, peer, homeGrade, peerGrade) {
  const factors = [];
  function add(points, label) {
    if (points > 0) factors.push({points, label});
  }
  const year = Object.keys(home.gdp || {}).sort().reverse().find(y => home.gdp[y] > 0 && peer.gdp?.[y] > 0);
  if (year) {
    const ratio = Math.max(home.gdp[year],peer.gdp[year]) / Math.min(home.gdp[year],peer.gdp[year]);
    add(4 - Math.log2(ratio), 'GDP size ' + ratio.toFixed(1) + '× apart (' + year + ')');
  }
  const h = grades.indexOf(homeGrade), p = grades.indexOf(peerGrade);
  if (h >= 0 && p >= 0) {
    const distance = Math.abs(h-p);
    add(3 - 0.5*distance, distance ? 'S&P ' + distance + (distance === 1 ? ' notch' : ' notches') + ' apart' : 'Same S&P grade');
  }
  const a = incomes.indexOf(home.income), b = incomes.indexOf(peer.income);
  if (a >= 0 && b >= 0) add(3 - 2*Math.abs(a-b), a === b ? 'Same income group' : 'Adjacent income groups');
  if (home.region && home.region === peer.region) add(2, 'Same World Bank region');
  if (home.currency && home.currency === peer.currency) add(2, 'Shared currency');
  return {score:factors.reduce((n,f) => n+f.points,0), reasons:factors.sort((x,y)=>y.points-x.points).map(f=>f.label)};
}
