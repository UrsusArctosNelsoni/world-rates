import {chartTooltip,bindMark} from './chart-tooltip.js';

const healthColors=[
  'var(--rate-negative)',
  'color-mix(in srgb, var(--rate-negative) 60%, var(--accent))',
  'var(--accent)',
  'var(--rate-positive)',
  '#13a390'
];
const pressureColors=[...healthColors].reverse();

export function pressureBand(score){
  return !Number.isFinite(score)?'Unrated':score>=67?'Hot':score>=34?'Warm':'Cool';
}

export function healthDialColor(value,max=5,higherIsPressure=false){
  if(!Number.isFinite(value))return null;
  const sector=Math.round(max===5?value-1:4*value/max);
  return (higherIsPressure?pressureColors:healthColors)[sector]??null;
}

// Five equal sectors. Scores of 1 and 5 point into the first and last sectors.
export function healthDial(value,title,label,max=5,higherIsPressure=false){
  const score=value===null?null:max===5?value:1+4*value/max;
  const ns='http://www.w3.org/2000/svg';
  function shape(tag,attrs){
    const node=document.createElementNS(ns,tag);
    for(const [key,value] of Object.entries(attrs))node.setAttribute(key,value);
    return node;
  }
  const svg=shape('svg',{viewBox:'0 0 220 112',class:'fx-dial',role:'img',tabindex:0,'aria-label':title+' · '+label});
  function point(angle,r){
    const rad=angle*Math.PI/180;
    return [110+r*Math.cos(rad),105-r*Math.sin(rad)];
  }
  const colors=higherIsPressure?pressureColors:healthColors;
  const activeColor=healthDialColor(value,max,higherIsPressure);
  colors.forEach((color,i)=>{
    const start=180-i*36;
    const path='M '+point(start-1,88).join(' ')+' A 88 88 0 0 1 '+point(start-35,88).join(' ');
    const active=color===activeColor;
    svg.append(shape('path',{d:path,fill:'none',stroke:color,'stroke-width':14,opacity:active?1:activeColor?0.68:0.42}));
    const [x,y]=point(start-18,67);
    const tick=shape('text',{x,y,'text-anchor':'middle','dominant-baseline':'middle'});
    tick.textContent=max===5?i+1:i*25;svg.append(tick);
  });
  if(score!==null){
    const [x,y]=point(162-(score-1)*36,85);
    svg.append(shape('line',{x1:110,y1:105,x2:x,y2:y,stroke:'currentColor','stroke-width':2.5,'stroke-linecap':'round'}),shape('circle',{cx:110,cy:105,r:4,fill:'currentColor'}));
  }
  bindMark(svg,chartTooltip(svg),()=>[title,[[label,score===null?'—':value+' / '+max,activeColor||'#a4b1c0']]]);
  return svg;
}
