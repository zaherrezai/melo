(()=>{
 const icon=d=>'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+d+'"/></svg>'
 const top=document.querySelector('.app__top')
 if(top)new ResizeObserver(()=>document.documentElement.style.setProperty('--melody-top',top.getBoundingClientRect().height+'px')).observe(top)
 function update(){
 const bar=document.querySelector('.panel--melody .zoom:not([data-enhanced])')
 if(!bar||!bar.querySelector('select'))return
 bar.dataset.enhanced='1'
 for(const group of bar.querySelectorAll('.zoom__group')){
 const axis=group.querySelector('.zoom__axis')
 if(axis&&axis.textContent==='♪'){axis.innerHTML=icon('M9 18V5l12-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM21 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z');continue}
 if(group.querySelector('select')){
 axis.innerHTML=icon('M3 6h18M3 18h18M8 3v6M16 15v6M8 12h8')
 }else if(axis){
 axis.innerHTML=icon(axis.textContent==='↔'?'M3 6v12M21 6v12M6 12h12m-9-3-3 3 3 3m6-6 3 3-3 3':'M6 3h12M6 21h12M12 6v12m-3-9 3-3 3 3m-6 6 3 3 3-3')
 group.querySelectorAll('button').forEach((el,i)=>el.innerHTML=icon(i?'M5 12h14M12 5v14':'M5 12h14'))
 }else{
 const key=group.querySelector('button:last-child')
 key.classList.add('practice17')
 key.classList.add('icon-btn');key.innerHTML='<svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24"><rect x="1.5" y="5" width="21" height="14" rx="2" stroke="currentColor" stroke-width="1.5" fill="none"/><path stroke="currentColor" d="M5 5v14M8.5 5v14M12 5v14M15.5 5v14M19 5v14"/><path stroke="currentColor" stroke-width="2.5" d="M5 5v8M8.5 5v8M15.5 5v8M19 5v8"/></svg>';window.syncPianoIcon(key)
 }
 }
 }
 update()
 new MutationObserver(update).observe(document.querySelector('#app'),{childList:true,subtree:true})
})()
