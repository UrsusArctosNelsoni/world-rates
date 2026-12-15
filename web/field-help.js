import {fieldExplanation} from './economy-glossary.js';

let trigger, panel, pinned=false, timer;
const margin=8;
function position(){
  if(!trigger?.isConnected){close();return;}
  const anchor=trigger.getBoundingClientRect();
  if(anchor.bottom<=0 || anchor.top>=innerHeight || anchor.right<=0 || anchor.left>=innerWidth){close();return;}
  const box=panel.getBoundingClientRect();
  const left=Math.max(margin,Math.min(anchor.left,innerWidth-box.width-margin));
  const above=anchor.top-box.height-4;
  const top=anchor.bottom+box.height+margin<innerHeight ? anchor.bottom+4 : Math.max(margin,above);
  panel.style.left=left+'px';
  panel.style.top=Math.min(top,Math.max(margin,innerHeight-margin-box.height))+'px';
}
function cancel(){clearTimeout(timer);}
function close(){
  cancel();
  if(!trigger)return;
  trigger.removeAttribute('aria-describedby');
  panel.remove();
  trigger=null;pinned=false;
  document.removeEventListener('pointerdown',outside,true);
  document.removeEventListener('keydown',escape);
  window.removeEventListener('scroll',position,true);
  window.removeEventListener('resize',position);
  observer.disconnect();
}
function outside(e){if(!panel.contains(e.target) && !trigger.contains(e.target))close();}
function escape(e){if(e.key==='Escape')close();}
function leave(){
  cancel();
  timer=setTimeout(()=>{
    if(trigger && !pinned && document.activeElement!==trigger && !trigger.matches(':hover') && !panel.matches(':hover'))close();
  },160);
}
const observer=new MutationObserver(()=>{if(trigger && !trigger.isConnected)close();});

function open(button,title,paragraphs){
  cancel();
  if(trigger===button)return;
  close();trigger=button;
  panel=document.createElement('div');
  panel.className='field-explanation';panel.id='rates-field-explanation';panel.setAttribute('role','tooltip');
  const heading=document.createElement('strong');heading.textContent=title;panel.append(heading);
  for(const text of paragraphs){const p=document.createElement('p');p.textContent=text;panel.append(p);}
  panel.onpointerenter=cancel;panel.onpointerleave=leave;
  document.body.append(panel);button.setAttribute('aria-describedby',panel.id);
  position();
  if(!trigger)return;
  document.addEventListener('pointerdown',outside,true);
  document.addEventListener('keydown',escape);
  window.addEventListener('scroll',position,true);
  window.addEventListener('resize',position);
  observer.observe(document.querySelector('#app'),{childList:true,subtree:true});
}

export function addFieldHelp(host,key,label,series){
  const paragraphs=fieldExplanation(key) || (series?.note ? [series.note] : null);
  if(!paragraphs)return;
  const button=document.createElement('button');button.type='button';
  button.className='field-help';button.textContent='?';
  button.setAttribute('aria-label','About '+label);
  attachExplanation(button,label,paragraphs);
  host.append(button);
}

export function attachExplanation(button,label,paragraphs){
  const show=()=>open(button,label,paragraphs);
  button.onpointerenter=e=>{if(e.pointerType!=='touch')show();};
  button.onpointerleave=leave;button.onfocus=show;
  button.onblur=()=>{if(trigger===button){pinned=false;leave();}};
  button.onclick=e=>{
    e.stopPropagation();
    if(trigger===button && pinned){close();return;}
    show();pinned=true;
  };
}
