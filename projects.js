// IndexedDB keeps one active document and the snapshot before the last switch.
let projectDB, projectEpoch=0, switching=true, saveTicket=0, revision=0
const projectId='storyboard:'+location.pathname.replace(/index\.html$/,'')
const previousId=projectId+':previous'
let workId=crypto.randomUUID()
const snapshot=()=>({workId,format:'storyboard',version:1,cover:coverSource,data})

// Older exports can contain URI-encoded SVG stickers. Render only as images.
const isEmbeddedVector=src=>src.startsWith('data:image/svg+xml;charset=utf-8,')
function updateTitle(){
 const title=data.title?.trim()||'새 이야기'
 projectName.textContent=coverTitle.textContent=title
 document.title=title+' · 스토리 보드'
}
renameProject.onclick=()=>{
 showProjectMenu(false)
 modal.innerHTML='<form><h2>작품 제목 변경</h2><label>제목<input name="title" required maxlength="60"></label><div class=row><span class=sp></span><button type=button onclick="modal.close()">취소</button><button class=primary>저장</button></div></form>'
 const form=modal.querySelector('form'),input=form.elements.title
 input.value=projectName.textContent
 form.onsubmit=e=>{
  e.preventDefault()
  if(!input.value.trim())return input.focus()
  record()
  data.title=input.value.trim()
  updateTitle()
  modal.close()
  save()
 }
 modal.showModal()
 input.select()
}
function storageStatus(message,failed=false){
 statusEl.textContent=projectStatus.textContent=message
 projectStatus.classList.toggle('failed',failed)
}
function openProjects(){
 return new Promise((resolve,reject)=>{
  const request=indexedDB.open('storyboard-public-projects',1)
  request.onupgradeneeded=()=>request.result.createObjectStore('projects')
  request.onerror=()=>reject(request.error)
  request.onblocked=()=>reject(new Error('blocked'))
  request.onsuccess=()=>resolve(request.result)
 })
}
function readProject(id,existsOnly=false,tx=projectDB.transaction('projects')){
 return new Promise((resolve,reject)=>{
  const store=tx.objectStore('projects')
  const request=existsOnly?store.count(id):store.get(id)
  request.onsuccess=()=>resolve(request.result)
  request.onerror=()=>reject(request.error)
 })
}
// The revision check and both writes share a transaction, including on quota failure.
function commitProject(project,previous){
 return new Promise((resolve,reject)=>{
  const tx=projectDB.transaction('projects','readwrite')
  const store=tx.objectStore('projects')
  const check=store.get(projectId+':revision')
  let conflict=false
  tx.oncomplete=()=>{revision++;resolve()}
  tx.onabort=()=>reject(conflict?new Error('conflict'):tx.error)
  check.onsuccess=()=>{
   if((check.result??0)!==revision){conflict=true;tx.abort();return}
   try{
    if(previous)store.put(previous,previousId)
    store.put(project,projectId)
    store.put(revision+1,projectId+':revision')
   }catch{tx.abort()}
  }
 })
}
async function save(){
 if(readingLink)return false
 const ticket=++saveTicket
 storageStatus('저장 중…')
 try{
  await commitProject(structuredClone(snapshot()))
  if(ticket===saveTicket)storageStatus('저장됨')
  return true
 }catch(error){
  if(ticket===saveTicket){
   storageStatus('자동 저장 실패',true)
   say(error?.message==='conflict'?'다른 탭에서 변경됐어요. 파일로 저장하고 새로고침하세요.':'자동 저장 실패 · 프로젝트 파일로 저장해 주세요.')
  }
  return false
 }
}
function displayProject(project){
 workId=project.workId||crypto.randomUUID()
 data=project.data
 showAppearance(false)
 coverSource=project.cover
 coverPhoto.hidden=!coverSource
 if(coverSource)coverPhoto.src=coverSource
 else coverPhoto.removeAttribute('src')
 updateTitle()
 projectEpoch++
 historyStack.length=0
 drag=null
 priorView=null
 panel.hidden=true
 activeProfile=undefined
 mode(false)
 initialView()
}
async function initializeProjects(){
 document.body.inert=true
 try{
  projectDB=await openProjects()
  const tx=projectDB.transaction('projects')
  const [current,hasPrevious,rev]=await Promise.all([
   readProject(projectId,false,tx),readProject(previousId,true,tx),readProject(projectId+':revision',false,tx)
  ])
  revision=rev??0
  restoreProject.hidden=!hasPrevious
  if(current){
   displayProject(current)
   storageStatus('저장됨')
  }else{
   displayProject(snapshot())
   if(!await save())throw new Error('migration')
  }
 }catch{
  if(!projectEpoch)displayProject(snapshot())
  projectDB=null
  importProject.disabled=restoreProject.disabled=true
  storageStatus('자동 저장 불가',true)
  coverNote.hidden=false
  coverNote.textContent='자동 저장을 사용할 수 없어요. 작업을 파일로 저장하세요.'
 }finally{
  if(data.characters){switching=false;document.body.inert=false}
 }
}

function showProjectMenu(open){
 projectMenu.hidden=!open
 projectToggle.setAttribute('aria-expanded',String(open))
}
projectToggle.onclick=()=>showProjectMenu(projectMenu.hidden)
document.addEventListener('pointerdown',e=>{
 if(!projectTools.contains(e.target))showProjectMenu(false)
})
projectTools.addEventListener('focusout',e=>{
 if(e.relatedTarget&&!projectTools.contains(e.relatedTarget))showProjectMenu(false)
})
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'&&!projectMenu.hidden){
  e.stopImmediatePropagation()
  showProjectMenu(false)
  projectToggle.focus()
 }
},true)

exportProject.onclick=()=>{
 showProjectMenu(false)
 try{
  const blob=new Blob([JSON.stringify(snapshot())],{type:'application/octet-stream'})
  const link=document.createElement('a')
  link.href=URL.createObjectURL(blob)
  link.download=coverTitle.textContent.replace(/[\\/:*?"<>|]/g,'_')+'.storyboard' 
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(()=>URL.revokeObjectURL(link.href),60000)
 }catch{say('프로젝트 파일을 만들지 못했어요.')}
}

// Only accept the fields used by the renderer. In particular, never load remote images.
async function verifyProject(project){
 function check(ok){if(!ok)throw new Error('invalid project')}
 const text=value=>typeof value==='string'
 const positive=value=>Number.isFinite(value)&&value>0
 const images=new Set()
 function picture(src){
  check(text(src))
  if(isEmbeddedVector(src)){images.add(src);return}
  check(/^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/]+=*$/i.test(src))
  images.add(src)
 }
 check(!project.workId||typeof project.workId==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(project.workId))
 check(project.format==='storyboard'&&project.version===1)
 if(project.cover!=='')picture(project.cover)
 const d=project.data
 check(d.title===undefined||text(d.title))
 check(d.accent===undefined||validAccent(d.accent))
 check([d.characters,d.frames,d.nodes,d.arts,d.edges,d.leads].every(Array.isArray))
 check(d.frames.length&&Number.isSafeInteger(d.next))
 const member=i=>Number.isInteger(i)&&i>=0&&i<d.characters.length
 check(d.leads.every(member))
 check(d.characterOrder===undefined||(Array.isArray(d.characterOrder)&&d.characterOrder.every(member)))
 for(const p of d.characters){
  check([p.name,p.role,p.personality,p.story].every(text))
  if(p.photo!=='')picture(p.photo)
 }
 const ids=new Set(),frames=new Set()
 function position(o){
  check(Number.isSafeInteger(o.id)&&o.id>0&&o.id<d.next&&!ids.has(o.id))
  check(Number.isFinite(o.x)&&Number.isFinite(o.y))
  check(o.f==null||frames.has(o.f))
  ids.add(o.id)
 }
 for(const f of d.frames){
  position(f)
  check(text(f.title)&&(f.number===undefined||text(f.number))&&positive(f.w)&&positive(f.h)&&!f.src&&!f.cast)
  frames.add(f.id)
 }
 for(const n of d.nodes){
  position(n)
  check(!n.src&&!n.h&&(n.w===undefined||positive(n.w))&&text(n.body))
  check(Array.isArray(n.cast)&&n.cast.every(member)&&Array.isArray(n.notes)&&n.notes.every(text))
 }
 for(const pair of d.edges)check(Array.isArray(pair)&&pair.length===2&&pair.every(id=>ids.has(id))&&pair[0]!==pair[1])
 for(const a of d.arts){
  position(a)
  check(!a.h&&!a.cast&&positive(a.w)&&Number.isFinite(a.a))
  picture(a.src)
 }
 for(const src of images){
  const image=new Image()
  image.src=src
  await image.decode()
 }
 return project
}

function confirmSwitch(project,restore){
 modal.innerHTML='<form method="dialog"><h2></h2><p></p><p>현재 작업은 직전 작업으로 보관돼요. 이전 복구본은 교체됩니다.</p><div class=row><span class=sp></span><button value="cancel" autofocus>취소</button><button class=primary value="open"></button></div></form>'
 modal.querySelector('h2').textContent=restore?'직전 작업을 복구할까요?':'프로젝트를 불러올까요?'
 const d=project.data
 modal.querySelector('p').textContent=d.frames[0].title+' · 사건 '+d.frames.length+'개 · 장면 '+d.nodes.length+'개'
 modal.querySelector('.primary').textContent=restore?'복구':'불러오기'
 modal.returnValue=''
 return new Promise(resolve=>{
  modal.addEventListener('close',()=>resolve(modal.returnValue==='open'),{once:true})
  modal.showModal()
 })
}
async function switchProject(file){
 if(switching)return
 showProjectMenu(false)
 switching=true
 workspace.inert=true
 let writing=false
 try{
  const project=file?await verifyProject(JSON.parse(await file.text())):await readProject(previousId)
  if(file&&!project.data.title)project.data.title=file.name.replace(/\.storyboard$/i,'')
  if(!await confirmSwitch(project,!file))return
  writing=true
  await commitProject(project,snapshot())
  displayProject(project)
  restoreProject.hidden=false
  storageStatus('저장됨')
  say(file?'프로젝트를 불러왔어요.':'직전 작업을 복구했어요.')
 }catch(error){
  say(error?.message==='conflict'?'다른 탭에서 변경됐어요. 파일로 저장하고 새로고침하세요.':
   writing?'저장하지 못했어요. 저장 공간을 확인하세요.':'파일을 읽을 수 없어요. 기존 작업은 유지됩니다.')
 }finally{
  switching=false
  workspace.inert=false
 }
}
importProject.onclick=()=>{showProjectMenu(false);projectFile.click()}
projectFile.onchange=()=>{
 const file=projectFile.files[0]
 projectFile.value=''
 if(file)switchProject(file)
}
restoreProject.onclick=()=>switchProject()
