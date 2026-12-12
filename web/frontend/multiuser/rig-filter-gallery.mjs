import {filterName, validateFilter, loadFilterCatalog, loadFilterPoster, loadFilterClip} from './rig-filters.mjs';

/** Ready-made videos use the same file-selection flow as a customer's upload. */
export function createFilterGallery({select, current, canSelect, restore=null, document:doc=document}) {
  const el=id=>doc.getElementById(id), section=el('filterGallery'), list=el('filterList'), dialog=el('filterDialog');
  const lifetime=new AbortController(), posters=new Map(), cards=new Map();
  let disposed=false, preview=null, previewUrl=null, restoration=null;
  // Only public catalog metadata is saved. The clip is verified again before
  // it becomes the selected video; personal media never enters this storage.
  try {
    if(typeof restore?.metadata==='string'&&restore.metadata.length<=8192) {
      const saved=JSON.parse(restore.metadata),filter=saved?.version===1?validateFilter(saved.filter):null;
      if(filter)restoration={filter,abort:new AbortController(),started:false};
    }
  } catch {}
  const on=(node,event,handler)=>node?.addEventListener(event,handler,{signal:lifetime.signal});
  const language=()=>doc.documentElement.lang.split('-')[0]||'nl';
  function credit(link,filter) {
    link.textContent=`Video van ${filter.maker} · Pexels`;
    link.href=filter.source;link.target='_blank';link.rel='noopener noreferrer';
  }
  function clearPreview() {
    preview?.abort.abort();preview=null;
    const video=el('filterVideo');video.pause();video.removeAttribute('src');video.load();
    if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl=null;
  }
  function cancelRestore(){restoration?.abort.abort();restoration=null;}
  async function restoreSelection() {
    const operation=restoration;
    if(!operation||operation.started||disposed||!restore.canApply())return;
    operation.started=true;
    try {
      const file=await loadFilterClip(operation.filter,{signal:operation.abort.signal});
      if(disposed||restoration!==operation||operation.abort.signal.aborted||!restore.canApply())return;
      select(file,operation.filter,{restored:true});render();
    } catch { /* A missing saved clip never blocks the customer's own uploads. */ }
  }
  function render() {
    const chosen=current()?.id, available=canSelect();
    for(const [id,card] of cards) {
      card.button.disabled=!available;
      card.button.setAttribute('aria-pressed',String(chosen===id));
      card.wrapper.classList.toggle('is-selected',chosen===id);
    }
    if(preview)el('filterUse').disabled=!available||(!preview.file&&!preview.failed);
    void restoreSelection();
  }
  async function open(filter) {
    if(disposed||!canSelect())return;
    cancelRestore();
    clearPreview();
    const operation={filter,abort:new AbortController(),file:null,failed:false};preview=operation;
    const active=()=>!disposed&&preview===operation&&!operation.abort.signal.aborted;
    el('filterTitle').textContent=filterName(filter,language());
    credit(el('filterCredit'),filter);
    el('filterHint').textContent=`${filter.seconds} seconden · `+(filter.bestInVideo?'Je foto komt in deze video.':'Kies straks waar je foto komt.');
    el('filterStatus').textContent='Video laden…';el('filterUse').textContent='Gebruik deze video';
    const poster=posters.get(filter.poster);el('filterVideo').poster=poster??'';
    if(!dialog.open)dialog.showModal();render();
    try {
      const file=await loadFilterClip(filter,{signal:operation.abort.signal});
      if(!active())return;
      operation.file=file;previewUrl=URL.createObjectURL(file);
      el('filterVideo').src=previewUrl;el('filterStatus').textContent='';
      void el('filterVideo').play().catch(()=>{});
    } catch(error) {
      if(!active())return;
      operation.failed=true;el('filterStatus').textContent='Deze video kon niet worden geladen. Probeer opnieuw.';
      el('filterUse').textContent='Opnieuw proberen';
    }
    if(active())render();
  }
  on(el('filterClose'),'click',()=>dialog.close());
  on(dialog,'close',clearPreview);
  on(el('filterUse'),'click',()=>{
    const item=preview;if(!item||!canSelect())return;
    if(item.failed){void open(item.filter);return;}
    if(item.file){
      const outcome=select(item.file,item.filter);
      if(outcome?.error){el('filterStatus').textContent=outcome.error;return;}
      if(outcome!==false){dialog.close();render();}
    }
  });
  async function load() {
    try {
      const filters=await loadFilterCatalog({signal:lifetime.signal});
      if(disposed||!filters.length)return;
      for(const filter of filters) {
        const wrapper=doc.createElement('article');wrapper.className='filter-card';
        const button=doc.createElement('button');button.type='button';button.className='filter-poster-button';
        button.setAttribute('aria-label',`Bekijk ${filterName(filter,language())}`);
        button.setAttribute('aria-haspopup','dialog');button.dataset.filterId=filter.id;
        const image=doc.createElement('img');image.alt='';image.loading='lazy';button.append(image);
        const name=doc.createElement('strong');name.textContent=filterName(filter,language());
        const source=doc.createElement('a');source.className='filter-credit';credit(source,filter);
        wrapper.append(button,name,source);list.append(wrapper);cards.set(filter.id,{wrapper,button});
        on(button,'click',()=>void open(filter));
        void loadFilterPoster(filter,{signal:lifetime.signal}).then(blob=>{
          if(disposed)return;
          const url=URL.createObjectURL(blob);posters.set(filter.poster,url);image.src=url;
        }).catch(()=>{if(!disposed)button.classList.add('filter-poster-missing');});
      }
      section.hidden=false;render();
    } catch { /* An unavailable gallery does not block choosing a personal video. */ }
  }
  function dispose() {
    if(disposed)return;disposed=true;lifetime.abort();cancelRestore();clearPreview();
    for(const url of posters.values())URL.revokeObjectURL(url);posters.clear();
    if(dialog.open)dialog.close();
  }
  void load();void restoreSelection();return {render,dispose,cancelRestore};
}
