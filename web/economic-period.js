// Annual observations end in Q4. For equal period ends prefer the published annual figure.
export function latestPeriod(values, through='9999-Q4'){
  let latest, best='';
  for(const [period,value] of Object.entries(values || {})){
    if(!Number.isFinite(value) || !/^\d{4}(-Q[1-4])?$/.test(period))continue;
    const annual=period.length===4;
    const end=annual?period+'-Q4':period;
    const rank=end+(annual?'A':'');
    if(end<=through && rank>best){latest=period;best=rank;}
  }
  return latest;
}

export function periodSource(series, quarterly){
  return (quarterly && series?.quarterly) || series || {};
}

// Allow six months after a quarter end and eighteen after an annual period end.
export function olderObservation(end, quarterly, now=Date.now()){
  return now-end>(quarterly?183:548)*86400000;
}

export function currentMonitorScore(score,quarter,maxAgeDays,now=Date.now()){
  if(!Number.isFinite(score) || !/^\d{4}-Q[1-4]$/.test(quarter) || !Number.isFinite(maxAgeDays))return null;
  const end=Date.UTC(Number(quarter.slice(0,4)),3*Number(quarter.at(-1)),0);
  return now-end<=(maxAgeDays+1)*86400000?score:null;
}

// Investor snapshots store pressure for the indicator and contribution breakdowns.
export function displayMonitorScore(storedScore, investor){
  if(!Number.isFinite(storedScore))return null;
  return investor?100-storedScore:storedScore;
}
