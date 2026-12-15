// All chart renderers supply their own observation labels, units and rendered colors.
let sequence=0;
let activeTip;
const chartRemoval=typeof MutationObserver==='undefined'?null:new MutationObserver(()=>{
  if(activeTip&&!activeTip.anchorConnected())dismiss();
});
function dismiss(){activeTip?.hide();}
function part(tag,cls,text){
  const node=document.createElement(tag);
  node.className=cls;
  if(text!=null)node.textContent=text;
  return node;
}

export function chartTooltip(host){
  const tip=part('span','chart-hover-card');
  tip.hidden=true;tip.id='chart-observation-'+(++sequence);tip.setAttribute('role','tooltip');
  let contentKey,described;
  function clearDescription(){
    if(described){
      const ids=(described.getAttribute('aria-describedby')||'').split(' ').filter(id=>id!==tip.id && id);
      if(ids.length)described.setAttribute('aria-describedby',ids.join(' '));else described.removeAttribute('aria-describedby');
      described=null;
    }
  }
  function hide(){
    tip.hidden=true;tip.remove();clearDescription();
    if(activeTip===api){activeTip=null;chartRemoval?.disconnect();}
  }
  function show(heading,rows,point,anchor=host){
    if(!host.isConnected||!rows.length){hide();return;}
    if(!tip.isConnected){
      (host.closest('dialog[open]')||document.fullscreenElement||document.body).append(tip);
    }
    if(activeTip!==api){
      dismiss();activeTip=api;
      chartRemoval?.observe(document.body,{childList:true,subtree:true});
    }
    const key=JSON.stringify([heading,rows]);
    if(contentKey!==key){
      tip.replaceChildren(part('strong','chart-hover-title',heading));
      for(const [label,value,color,date] of rows){
        const row=part('span','chart-hover-row'),dot=part('i','chart-hover-swatch');
        dot.style.backgroundColor=color==='currentColor'?getComputedStyle(anchor).color:color;
        row.append(dot,part('span','chart-hover-label',label),part('b','chart-hover-value',value));
        if(date)row.append(part('small','chart-hover-date',date));
        tip.append(row);
      }
      contentKey=key;
    }
    if(described!==anchor){
      clearDescription();described=anchor;
      anchor.setAttribute('aria-describedby',[anchor.getAttribute('aria-describedby'),tip.id].filter(Boolean).join(' '));
    }
    tip.hidden=false;
    const rect=anchor.getBoundingClientRect(),x=point?.clientX??(rect.left+rect.width/2),y=point?.clientY??(rect.top+rect.height/2);
    const w=tip.offsetWidth,h=tip.offsetHeight;
    const position=(p,size,max)=>Math.max(5,Math.min(max-size-5,p+12+size<=max-5?p+12:p-size-12));
    tip.style.left=position(x,w,innerWidth)+'px';tip.style.top=position(y,h,innerHeight)+'px';
  }
  const api={show,hide,anchorConnected:()=>host.isConnected && described?.isConnected};
  return api;
}

if(typeof window!=='undefined'){
  window.addEventListener('scroll',dismiss,true);
  window.addEventListener('blur',dismiss);
  window.addEventListener('keydown',e=>{if(e.key==='Escape')dismiss();});
  window.addEventListener('pointerdown',e=>{if(activeTip&&!e.target.closest('svg,[data-info]'))dismiss();},true);
}
export function bindMark(mark,tip,describe){
  function show(e){
    const [title,rows]=describe();
    tip.show(title,rows,e.type==='focus'?null:e,mark);
  }
  for(const name of ['pointermove','pointerdown','focus'])mark.addEventListener(name,show);
  for(const name of ['pointerleave','blur','pointercancel'])mark.addEventListener(name,tip.hide);
}

export function bindAxis(graph,points){
  if(!points.length)return;
  const tip=chartTooltip(graph);
  let index=points.length-1;
  graph.setAttribute('tabindex','0');
  function show(e){
    const p=points[index],matrix=graph.getScreenCTM();
    if(!matrix)return;
    const screen=new DOMPoint(p.x,p.y).matrixTransform(matrix);
    tip.show(p.title,p.rows,e||{clientX:screen.x,clientY:screen.y});
  }
  function pointer(e){
    const matrix=graph.getScreenCTM();if(!matrix)return;
    const x=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse()).x;
    let lo=0,hi=points.length-1;
    while(lo<hi){const mid=(lo+hi)>>1;if(points[mid].x<x)lo=mid+1;else hi=mid;}
    index=lo && x-points[lo-1].x<points[lo].x-x?lo-1:lo;show(e);
  }
  graph.addEventListener('pointermove',pointer);graph.addEventListener('pointerdown',pointer);
  graph.addEventListener('focus',()=>show());
  for(const name of ['pointerleave','pointercancel','blur'])graph.addEventListener(name,tip.hide);
  graph.addEventListener('keydown',e=>{
    const keys={Home:0,End:points.length-1,ArrowLeft:Math.max(0,index-1),ArrowRight:Math.min(points.length-1,index+1)};
    if(Object.hasOwn(keys,e.key)){e.preventDefault();index=keys[e.key];show();}
  });
}
