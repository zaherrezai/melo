(()=>{
let ctx,stream,timer,epoch=0
function pitch(x,sr){
 let power=0
 for(const a of x)power+=a*a
 if(power/x.length<.00005)return 0
 let last=0,ready=false
 for(let d=1;d<Math.min(sr/63,x.length/2);d++){
 let a=0,b=0
 for(let i=0;i<x.length/2;i+=2){a+=x[i]*x[i+d];b+=x[i]**2+x[i+d]**2}
 const c=2*a/b
 if(c<.65)ready=true; if(d>sr/1100&&ready&&last>.87&&c<last)return Math.round(69+12*Math.log2(sr/(d-1)/440))
 last=c
 }
 return 0
}
function stop(){
 epoch++;clearInterval(timer);stream?.getTracks().forEach(t=>t.stop());stream=null;release('mic')
 mic.setAttribute('aria-pressed','false')
}
async function listen(){
 if(stream||mic.getAttribute('aria-pressed')==='true')return stop()
 ctx??=new (window.AudioContext||window.webkitAudioContext)();ctx.resume();mic.textContent="Live Mic";const token=++epoch,btn=mic
 btn.setAttribute('aria-pressed','true')
 try{
 const input=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true}})
 if(token!==epoch)return input.getTracks().forEach(t=>t.stop())
 stream=input
 const a=ctx.createAnalyser();a.fftSize=ctx.sampleRate>60000?4096:2048
 ctx.createMediaStreamSource(stream).connect(a)
 const x=new Float32Array(a.fftSize)
 let prev,count=0
 mic.title='Live Mic'
 timer=setInterval(()=>{
 a.getFloatTimeDomainData(x)
 const n=pitch(x,ctx.sampleRate)
 count=n===prev?count+1:1;prev=n
 if(count>=(n?3:4))play('mic',n)
 },20)
 }catch{stop();mic.title='Mic unavailable · Retry';mic.textContent='Mic !'}
}
const held=new Map(),api=()=>window.roll19
let turn=false,base=57,normal,wide,roll,sc,pins,step=16,span=19,height=420,lastRoll
const mic=document.createElement('button'),write=document.createElement('button'),slide=document.createElement('input')
mic.id='voice';mic.textContent='Live Mic';mic.onclick=listen
write.title='Add played and Live Mic notes to the grid';write.textContent='Write Notes';write.onclick=()=>{api().toggle();window.syncWrite19()}
for(const el of [mic,write]){el.type='button';el.className='switch19';el.setAttribute('aria-pressed','false')}
window.syncWrite19=()=>{write.setAttribute('aria-pressed',String(api().write()));write.textContent='Write Notes · '+(api().write()?'On':'Off')}
slide.type='range';slide.className='slide19';slide.step=1;slide.setAttribute('aria-label','Piano position')
slide.oninput=()=>move(starts[+slide.value])
slide.onpointerup=()=>slide.blur()
function release(id){
 const n=held.get(id);if(n==null)return
 held.delete(id)
 if(![...held.values()].includes(n))api().up(n)
}
function play(id,n){
 if(held.get(id)===n)return
 release(id)
 const [low,high]=api().range()
 if(n<low||n>high||!api().active())return
 if(![...held.values()].includes(n))api().down(n)
 held.set(id,n)
}
function clear(){for(const id of held.keys())release(id)}
window.addEventListener('blur',clear)
document.addEventListener('visibilitychange',()=>{if(document.hidden){clear();stop()}})
const whiteCodes='KeyA KeyS KeyD KeyF KeyG KeyH KeyJ KeyK KeyL Semicolon Quote Backslash'.split(' ')
const blackCodes='KeyW KeyE KeyR KeyT KeyY KeyU KeyI KeyO KeyP BracketLeft BracketRight'.split(' ')
const black=n=>[1,3,6,8,10].includes(n%12)
let starts=[],mapping={}
function rebuild(){
 const whites=[]
 for(let n=base;n<=base+span;n++)if(!black(n))whites.push(n)
 mapping={}
 whites.forEach((n,i)=>mapping[i===whites.length-1?'Backslash':whiteCodes[i]]=n)
 // Each upper-row key sits in the gap between adjacent white keys.
 whites.slice(1).forEach((right,i)=>{
   if(right-whites[i]===2)mapping[blackCodes[i]]=right-1
 })
 const names=['W','E','R','T','Z','U','I','O','P','Ü','+']

 slide.dataset.blackKeys=blackCodes.map((code,i)=>mapping[code]!=null?names[i]:'').filter(Boolean).join(' ')
}
for(const type of ['keydown','keyup'])window.addEventListener(type,e=>{
 if(type==='keyup'&&held.has(e.code)){release(e.code);e.stopImmediatePropagation();return}
 if(!api()?.active()||!roll?.isConnected||e.ctrlKey||e.altKey||e.metaKey||e.target.closest?.('input:not(.slide19),textarea,select,dialog,[contenteditable]'))return
 let offset=mapping[e.key==='#'?'Backslash':e.code]
 const octave=e.code==='KeyZ'||e.code==='KeyX'
 if(offset===undefined&&!octave)return
 e.preventDefault();e.stopImmediatePropagation()
 if(type!=='keydown'||e.repeat)return
 if(octave)return move(base+(e.code==='KeyX'?12:-12))
 play(e.code,offset)
},true)
function move(n){
 if(!sc||!roll.isConnected||!starts.length)return
 const [lo,hi]=api().range()
 base=starts.reduce((a,b)=>Math.abs(b-n)<Math.abs(a-n)?b:a);rebuild()
 slide.value=starts.indexOf(base)
 sc.scrollTop=(hi-base-span)*step
 const labels=[base,base+span].map(n=>api().label(n)+(Math.floor(n/12)-1))
 slide.title='A → '+labels[0]+'    # → '+labels[1]
 slide.title+=' | Black keys (DE): '+slide.dataset.blackKeys
 slide.setAttribute('aria-valuetext',slide.title)
 pins.forEach((p,i)=>p.title=labels[i]+' · '+slide.title)
}
function layout(){
 if(!roll?.isConnected||!roll.clientWidth)return
 const [lo,hi]=api().range()
 span=Math.min(19,hi-lo)
 starts=[]
 for(let n=lo;n<=hi-span;n++){
 let count=0
 for(let k=n;k<=n+span;k++)if(!black(k))count++
 if(!black(n)&&!black(n+span)&&count===Math.min(12,1+7*(hi-lo)/12))starts.push(n)
 }
 if(!starts.length)starts=[lo]
 const svg=roll.querySelector('.keyboard__svg'),g=+svg.getAttribute('width')
 step=+svg.getAttribute('height')/(hi-lo+1)
 const ruler=+roll.querySelector('.roll__ruler').getAttribute('height')
 const width=roll.clientWidth-(turn?0:26)
 const h=turn?Math.max(height,g+245):Math.max(height,(span+1)*step+ruler+4)
 roll.style.height=h+2+(turn?26:0)+'px'
 if(turn){
 for(const k of svg.querySelectorAll('.key--black'))k.setAttribute('x',g-Number(k.getAttribute('width')))
 for(const k of svg.querySelectorAll('text')){
 k.setAttribute('text-anchor','middle')
 k.setAttribute('x',k.parentNode===svg.lastElementChild?g*.74:Math.min(18,g*.18))
 }
 }
 const axis=turn?width:h
 roll.style.padding=turn?"0 0 26px":"0 0 0 26px";sc.style.left=turn?"0":"26px"
 const scale=Math.min(1,(axis-ruler-2)/((span+1)*step))
 const size=Math.floor(axis/scale)
 const pad=Math.max(0,Math.floor((size-ruler-step*(span+1))/2))
 sc.style.width=(turn?h:width)+'px';sc.style.height=size+'px'
 sc.style.transform=turn?'matrix(0,-1,'+(-scale)+',0,'+width+','+h+')':'none'
 for(const el of sc.children){
 el.style.paddingBottom=(pad+4)+'px'
 el.lastElementChild.style.marginTop=pad+'px'
 }
 pins.forEach((p,i)=>{
 const y=ruler+pad+(i?0.5:span+.5)*step
 p.style.left=(turn?width-y*scale:13)+'px'
 p.style.top=(turn?h+13:y)+'px'
 let d=20
 p.style.width=p.style.height=d+'px';p.style.fontSize=Math.min(13,d*.72)+'px'
 })
 slide.min=0;slide.max=starts.length-1;slide.disabled=starts.length<2;slide.hidden=!turn&&!matchMedia("(any-pointer: coarse), (max-width: 800px)").matches
 move(base)
}
const timeline=document.createElement('input');timeline.type='range';timeline.className='timelineScroll101';timeline.min=0;timeline.step=1;timeline.setAttribute('aria-label','Melody timeline position');timeline.title='Melody timeline position';
function syncTimeline(){if(!sc||!roll?.isConnected)return;const max=Math.max(0,sc.scrollWidth-sc.clientWidth);timeline.max=max;timeline.disabled=max<1;timeline.value=Math.min(max,Math.max(0,sc.scrollLeft));}
timeline.oninput=()=>{if(sc)sc.scrollLeft=Number(timeline.value)};
const gridObserver=new ResizeObserver(syncTimeline);
const resize=new ResizeObserver(()=>{layout();syncTimeline()})
window.syncPianoIcon=key=>{if(!key)return;key.title=turn?"Rotate 90° · Piano on the left":"Rotate 90° · Piano below";key.setAttribute("aria-label",key.title);key.setAttribute("aria-pressed",String(turn))}
window.resize19=n=>{height=Math.min(n,Math.max(420,innerHeight*.85));layout()};window.rotate19=()=>{
 if(!api().active())return
 if(turn)wide=api().zoom();else normal=api().zoom()
 turn=!turn;window.syncPianoIcon?.(document.querySelector('.practice17'))
 api().scale(turn?(wide||{x:normal.x,y:7}):normal)
}
window.mount19=(host,mode)=>{
 if(mode!=='melody'){stop();clear();if(mode==='drums')drumMount(host);return}
 drumStop()
 const bar=host.querySelector('.zoom'),next=host.querySelector('.roll')
 if(!bar||!next)return
 bar.append(write,mic);window.syncWrite19()
 window.syncPianoIcon(bar.querySelector('.practice17'))
 if(next===roll){roll.after(slide,timeline);layout();syncTimeline();return}
 resize.disconnect();gridObserver.disconnect();roll=next;sc=roll.querySelector('.roll__scroll')
 roll.classList.add('r19');roll.classList.toggle('turn',turn)
 pins=['A','#'].map(label=>{let p=document.createElement('span');p.className='pin';p.textContent=label;roll.append(p);return p})
 roll.after(slide,timeline);sc.addEventListener("scroll",syncTimeline,{passive:true});gridObserver.observe(roll.querySelector(".roll__grid"));gridObserver.observe(sc)
 roll.addEventListener('wheel',e=>{
 if(e.ctrlKey||e.metaKey)return
 e.preventDefault()
 const delta=Math.abs(e.deltaX)>Math.abs(e.deltaY)?e.deltaX:e.deltaY
 if(e.shiftKey||turn&&!e.target.closest('.keyboard')&&Math.abs(e.deltaY)>Math.abs(e.deltaX)){
 sc.scrollLeft+=turn?-delta:delta
 }else move(starts[Math.max(0,Math.min(starts.length-1,starts.indexOf(base)+Math.sign(delta)*(turn?1:-1)))])
 },{passive:false})
 resize.observe(roll);layout();syncTimeline()
}
// Live Mic for drums: every loud hit from the microphone plays (and, with writing on, writes) a drum.
let dStream,dTimer,dEpoch=0
const dMic=document.createElement('button')
dMic.type='button';dMic.className='switch19';dMic.textContent='Live Mic';dMic.title='Live Mic · hit sounds into drums (low = kick, middle = snare, bright = hi-hat)';dMic.setAttribute('aria-pressed','false')
dMic.onclick=()=>dStream||dMic.getAttribute('aria-pressed')==='true'?drumStop():drumListen()
const dApi=()=>window.drum19
function drumStop(){dEpoch++;clearInterval(dTimer);dStream?.getTracks().forEach(t=>t.stop());dStream=null;dMic.setAttribute('aria-pressed','false')}
function lanePitch(kind){
 const rows=dApi()?.lanes()||[],target=dApi()?.target()
 if(target&&target!=='auto'){const row=rows.find(r=>r.id===target);if(row)return row.pitch}
 const order={kick:[/^kick/,/^lowTom/],snare:[/^snare/,/^clap/,/^rim/],hat:[/^closedHat/,/hat/i,/^shaker/]}[kind]
 for(const re of order){const row=rows.find(r=>re.test(r.id));if(row)return row.pitch}
 return rows[0]?.pitch
}
function hit(kind){
 const api=dApi(),n=lanePitch(kind);if(!api?.active()||n==null)return
 api.down(n);setTimeout(()=>api.up(n),90)
}
async function drumListen(){
 ctx??=new (window.AudioContext||window.webkitAudioContext)();ctx.resume();const token=++dEpoch
 dMic.setAttribute('aria-pressed','true');dMic.textContent='Live Mic'
 try{
 const input=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:false,autoGainControl:false}})
 if(token!==dEpoch)return input.getTracks().forEach(t=>t.stop())
 dStream=input
 const a=ctx.createAnalyser();a.fftSize=1024;a.smoothingTimeConstant=0
 ctx.createMediaStreamSource(input).connect(a)
 const x=new Float32Array(a.fftSize),fq=new Float32Array(a.frequencyBinCount),bin=ctx.sampleRate/a.fftSize
 let env=0,last=0,pending=0
 dTimer=setInterval(()=>{
 a.getFloatTimeDomainData(x)
 let e=0;for(let i=x.length-256;i<x.length;i++)e+=x[i]*x[i];const rms=Math.sqrt(e/256),now=performance.now()
 if(pending&&now-pending>=12){
 pending=0;a.getFloatFrequencyData(fq)
 let sum=0,w=0;for(let i=1;i<fq.length;i++){const m=10**(fq[i]/20);sum+=m;w+=m*i*bin}
 const c=sum?w/sum:0
 hit(c<1100?'kick':c>4200?'hat':'snare')
 }else if(rms>.025&&rms>env*2.4&&now-last>110){last=now;pending=now}
 env=env*.85+rms*.15
 },8)
 }catch{drumStop();dMic.title='Mic unavailable · Retry';dMic.textContent='Mic !'}
}
function drumMount(host){
 const bar=host.querySelector('.zoom')||host.querySelector('.panel__actions')||host.querySelector('.panel__header')
 if(bar&&dMic.parentNode!==bar)bar.append(dMic)
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)drumStop()})
new MutationObserver(()=>{if(dStream&&!dApi()?.active())drumStop()}).observe(document.documentElement,{childList:true,subtree:true})
new MutationObserver(()=>{if(stream&&(!roll?.isConnected||!api()?.active())){if(!api()?.active())stop()}}).observe(document.documentElement,{childList:true,subtree:true})
})()
