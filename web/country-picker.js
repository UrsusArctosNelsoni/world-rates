// Enhance the native country selects so existing URLs, forms and change handlers
// continue to read the original option values.
(() => {
  const selector='select[data-country-picker]';
  const widgets=new WeakMap();
  let opened=null, nextId=0;
  const plain=text=>text.replace(/^\s*[\u{1F1E6}-\u{1F1FF}]{2}\s*/u,'').trim();
  const normalize=text=>plain(text).normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();

  function install(select){
    if(widgets.has(select))return;
    const id='country-search-'+(++nextId);
    const box=document.createElement('span'), input=document.createElement('input'), list=document.createElement('div');
    box.className='country-search';
    input.id=id;
    input.type='text';
    input.autocomplete='off';
    input.spellcheck=false;
    input.setAttribute('role','combobox');
    input.setAttribute('aria-autocomplete','list');
    input.setAttribute('aria-expanded','false');
    input.setAttribute('aria-controls',id+'-list');
    const labels=Array.from(select.labels||[]);
    const name=select.getAttribute('aria-label')||labels.map(label=>
      Array.from(label.childNodes).filter(n=>n!==select).map(n=>n.textContent).join(' ').trim()).join(' ')||'Country';
    input.setAttribute('aria-label',name);
    for(const label of labels)label.htmlFor=id;
    list.id=id+'-list';
    list.className='country-results';
    list.setAttribute('role','listbox');
    list.setAttribute('aria-label',name);
    select.after(box);
    box.append(input);
    select.hidden=true;
    let matches=[],active=-1;

    function sync(){
      input.disabled=select.disabled;
      if(opened===widget)return;
      const selected=select.selectedOptions[0];
      input.value=selected?.value ? selected.label : '';
      input.placeholder=selected?.value ? 'Type a country…' : selected?.label||'Type a country…';
    }
    function position(){
      if(!input.isConnected){close();return;}
      const r=input.getBoundingClientRect(),view=window.visualViewport;
      const top=view?.offsetTop||0,bottom=top+(view?.height||innerHeight);
      const left=view?.offsetLeft||0,right=left+(view?.width||innerWidth);
      if(r.bottom<=top||r.top>=bottom){close();return;}
      const below=bottom-r.bottom-8,above=r.top-top-8;
      const upward=below<140 && above>below;
      const width=Math.min(Math.max(r.width,190),right-left-12);
      list.style.width=width+'px';
      list.style.left=Math.max(left+6,Math.min(r.left,right-width-6))+'px';
      list.style.maxHeight=Math.max(0,Math.min(280,upward?above:below))+'px';
      list.style.top=(upward?r.top-list.offsetHeight-3:r.bottom+3)+'px';
    }
    function highlight(index,scroll){
      active=index;
      for(const [i,item] of Array.from(list.children).entries()){
        if(item.hasAttribute('aria-selected'))item.setAttribute('aria-selected',String(i===index));
      }
      if(index<0){input.removeAttribute('aria-activedescendant');return;}
      const item=list.children[index];
      input.setAttribute('aria-activedescendant',item.id);
      if(scroll)item.scrollIntoView({block:'nearest'});
    }
    function filter(){
      const query=normalize(input.value);
      matches=Array.from(select.options).filter(o=>!o.disabled&&!o.hidden&&(!query||(o.value&&normalize(o.label).startsWith(query))));
      list.replaceChildren();
      for(const [i,option] of matches.entries()){
        const item=document.createElement('div');
        item.id=id+'-option-'+i;
        item.setAttribute('role','option');
        item.setAttribute('aria-selected','false');
        item.textContent=option.label;
        list.append(item);
      }
      if(!matches.length){
        const empty=document.createElement('div');
        empty.setAttribute('role','status');empty.textContent='No matching countries';list.append(empty);
      }
      highlight(query && matches.length ? 0 : matches.findIndex(o=>o.selected),false);
      list.scrollTop=0;
      position();
      if(!query && active>0)list.children[active].scrollIntoView({block:'nearest'});
    }
    function open(){
      if(opened===widget||select.disabled)return;
      if(opened)opened.close();
      opened=widget;
      input.placeholder=input.value || input.placeholder;
      input.value='';
      document.body.append(list);
      input.setAttribute('aria-expanded','true');
      filter();
    }
    function close(){
      if(opened!==widget)return;
      opened=null;list.remove();
      input.setAttribute('aria-expanded','false');
      input.removeAttribute('aria-activedescendant');
      sync();
      if(document.activeElement===input)input.select();
    }
    function commit(index){
      const option=matches[index];
      if(!option)return;
      const changed=select.selectedIndex!==option.index;
      select.selectedIndex=option.index;
      close();
      if(changed){
        select.dispatchEvent(new Event('input',{bubbles:true}));
        select.dispatchEvent(new Event('change',{bubbles:true}));
      }
    }
    const widget={close,position,sync,box,list};
    widgets.set(select,widget);
    input.addEventListener('focus',open);
    input.addEventListener('click',open);
    input.addEventListener('input',()=>{
      if(opened!==widget){const text=input.value;open();input.value=text;}
      filter();
    });
    input.addEventListener('blur',close);
    input.addEventListener('keydown',e=>{
      if(e.isComposing)return;
      if(e.key==='ArrowDown'||e.key==='ArrowUp'){
        e.preventDefault();open();if(!matches.length)return;
        highlight(Math.max(0,Math.min(matches.length-1,active+(e.key==='ArrowDown'?1:-1))),true);
      }else if(e.key==='Enter' && opened===widget){
        e.preventDefault();if(active>=0)commit(active);
      }else if(e.key==='Escape' && opened===widget){
        e.preventDefault();e.stopPropagation();close();
      }
    });
    list.addEventListener('pointerdown',e=>{if(e.pointerType==='mouse')e.preventDefault();});
    // Keep focus on the input when mobile browsers synthesize a mouse event after a tap.
    list.addEventListener('mousedown',e=>e.preventDefault());
    list.addEventListener('click',e=>{
      const item=e.target.closest('[role=option]');
      if(item)commit(Array.prototype.indexOf.call(list.children,item));
    });
    select.addEventListener('change',sync);
    sync();
  }

  function scan(node){
    if(!(node instanceof HTMLElement))return;
    if(node.matches(selector))install(node);
    else if(node.firstElementChild)node.querySelectorAll(selector).forEach(install);
  }
  scan(document.documentElement);
  new MutationObserver(records=>{
    for(const record of records){
      const source=record.target.closest?.(selector);
      if(source)widgets.get(source)?.sync();
      for(const added of record.addedNodes)scan(added);
    }
    if(opened && !opened.box.isConnected)opened.close();
  }).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['disabled']});
  document.addEventListener('pointerdown',e=>{
    if(opened && !opened.box.contains(e.target) && !opened.list.contains(e.target))opened.close();
  },true);
  const reposition=()=>opened?.position();
  window.addEventListener('resize',reposition);
  window.visualViewport?.addEventListener('resize',reposition);
  window.visualViewport?.addEventListener('scroll',reposition);
  document.addEventListener('scroll',e=>{if(e.target!==opened?.list)reposition();},true);
  window.addEventListener('pageshow',()=>document.querySelectorAll(selector).forEach(s=>widgets.get(s)?.sync()));
})();
