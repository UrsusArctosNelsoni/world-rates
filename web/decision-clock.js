// Published decision dates belong to the issuing bank when its time zone is known.
const formatters=new Map();
function clockParts(now,zone){
  const key=zone || '';
  if(!formatters.has(key)){
    formatters.set(key,new Intl.DateTimeFormat('en-GB',{
      timeZone:zone || undefined,year:'numeric',month:'2-digit',day:'2-digit',
      hour:'2-digit',minute:'2-digit',hourCycle:'h23'
    }));
  }
  const p=Object.fromEntries(formatters.get(key).formatToParts(now).map(({type,value})=>[type,value]));
  return {today:p.year+'-'+p.month+'-'+p.day,time:p.hour+':'+p.minute};
}

export function nextDecision(policy,now=new Date()){
  const calendar=policy?.decisionCalendar;
  if(!calendar || policy.discontinued)return null;
  const {today,time}=clockParts(now,calendar.timeZone);
  const day=calendar.dates.find(d=>d>today || (d===today && (!calendar.releaseTime || time<calendar.releaseTime)));
  if(!day)return null;
  return {day,days:(Date.parse(day)-Date.parse(today))/864e5,
    url:calendar.sourcesByYear?.[day.slice(0,4)] || calendar.url,
    timeLabel:calendar.releaseTime ? calendar.releaseTime+' '+calendar.timeZone.split('/').pop().replaceAll('_',' ') : ''};
}

// Update a mounted view across midnight, a scheduled release, or a suspended tab.
export function watchDecisionClock(host,update){
  const tick=()=>{if(host.isConnected)update();else stop();};
  const timer=setInterval(tick,60000);
  const onHide=event=>{if(!event.persisted)stop();};
  function stop(){
    clearInterval(timer);
    document.removeEventListener('visibilitychange',tick);
    window.removeEventListener('pagehide',onHide);
  }
  document.addEventListener('visibilitychange',tick);
  window.addEventListener('pagehide',onHide);
}
