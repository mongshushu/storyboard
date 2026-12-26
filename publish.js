const service='https://storyboard-publisher.minopo53.workers.dev'
const readingLink=location.hash.startsWith('#read=')
let session='',busy=false
const messages={401:'인증이 만료됐어요. 다시 로그인하세요.',403:'발행은 지정된 작가 계정만 할 수 있어요.',409:'발행 상태가 바뀌었어요. 창을 닫고 다시 확인하세요.',413:'파일 용량을 확인하세요.',429:'요청이 많아요. 잠시 후 다시 시도하세요.',502:'노션 연결을 확인하지 못했어요. 발행 목록을 다시 확인하세요.',503:'GitHub 로그인이 아직 설정되지 않았어요.'}
async function request(path,params={},auth=true){
 const headers={}
 if(auth&&session)headers.Authorization='Bearer '+session
 if(!(params instanceof Blob))headers['Content-Type']='application/json'
 const res=await fetch(service+path,{method:'POST',headers,cache:'no-store',credentials:'omit',redirect:'error',
  body:params instanceof Blob?params:JSON.stringify(params)})
 if(!res.ok){
  if(res.status===401||res.status===403)session=''
  throw Error(messages[res.status]||'처리할 수 없어요. 잠시 후 다시 시도하세요.')
 }
 return res
}
const api=async(...args)=>(await request(...args)).json()
const paint=(body)=>{publishBox.innerHTML='<div class=pubHead><h2>발행 관리</h2><button aria-label="닫기" id=pubClose>✕</button></div>'+body+'<p role=status></p>'
 publishBox.querySelector('#pubClose').onclick=()=>publishBox.close()
 publishBox.scrollTop=0
}
const notice=msg=>publishBox.querySelector('[role=status]').textContent=msg
publishBox.oncancel=e=>{if(busy)e.preventDefault()}
async function run(task){
 if(busy)return
 busy=true
 const lock=state=>publishBox.querySelectorAll('button').forEach(b=>b.disabled=state)
 lock(true)
 try{await task()}catch(e){
  if(!session)signIn()
  notice(e.message==='Failed to fetch'?'연결이 끊겼어요. 다시 열어 발행 상태를 확인하세요.':e.message)
 }finally{busy=false;lock(false)}
}
function signIn(){
 paint('<p>발행은 작가 전용입니다. GitHub 계정을 확인한 뒤 공유할 내용을 선택하세요. 로그인만으로 작품이 공개되지는 않습니다.</p><button class=primary>GitHub로 로그인</button>')
 publishBox.querySelector('.primary').onclick=()=>run(async()=>{
  if(!await save())throw Error('현재 작업을 저장하지 못했어요. 로그인 전에 파일로 백업하세요.')
  const {client,callback}=await api('/auth',{},false)
  const state=crypto.randomUUID(),verifier=(crypto.randomUUID()+crypto.randomUUID()).replaceAll('-','')
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))
  const challenge=btoa(String.fromCharCode(...new Uint8Array(digest))).replaceAll('+','-').replaceAll('/','_').replaceAll('=','')
  sessionStorage.setItem('storyboard-oauth',JSON.stringify({state,verifier,time:Date.now()}))
  location.assign('https://github.com/login/oauth/authorize?'+new URLSearchParams({
   client_id:client,redirect_uri:callback,scope:'',state,code_challenge:challenge,code_challenge_method:'S256'
  }))
 })
}
async function finishLogin(params){
 const saved=JSON.parse(sessionStorage.getItem('storyboard-oauth')||'null')
 sessionStorage.removeItem('storyboard-oauth')
 if(!saved||saved.state!==params.get('state')||Date.now()-saved.time>600000||!params.get('code'))throw Error('로그인이 취소되었거나 만료됐어요.')
 const result=await api('/login',{code:params.get('code'),verifier:saved.verifier},false)
 session=result.session
 await manage()
}
function action(parent,label,handler,primary=false){
 const button=document.createElement('button')
 button.textContent=label
 if(primary)button.className='primary'
 button.onclick=()=>run(handler)
 parent.append(button)
}
function controls(parent,item){
 const row=document.createElement('div')
 row.className='pubActions'
 parent.append(row)
 if(item?.link){
  action(row,'링크 복사',async()=>{
   try{await navigator.clipboard.writeText(item.link);notice('열람 링크를 복사했어요.')}
   catch{window.prompt('이 주소를 복사하세요.',item.link)}
  })
  action(row,'열람하기 ↗',()=>window.open(item.link,'_blank','noopener,noreferrer'))
  action(row,'발행 취소',async()=>{
   if(!confirm('「'+item.title+'」의 링크를 차단할까요? 다시 발행하면 새 링크가 생깁니다.'))return
   await api('/cancel',{id:item.id,version:item.version})
   await manage('발행을 취소했습니다. 기존 링크로는 다시 열 수 없어요.')
  })
 }
 return row
}
async function manage(message=''){
 paint('<p>발행 내역을 확인하고 있어요.</p>')
 const list=[]
 let cursor=null
 do{
  const batch=await api('/list',{cursor})
  list.push(...batch.items)
  cursor=batch.cursor
 }while(cursor)
 const item=list.find(i=>i.id===workId)
 const live=!!item?.link
 paint('<small class="'+(live?'live':'')+'">'+(live?'발행 중 · '+esc(item.date?.slice(0,10)):(item?'발행 취소됨':'미발행'))+
  '</small><div class=pubTitle>'+esc(projectName.textContent)+'</div><p>표지와 이미지, 모든 장면과 캐릭터 설정이 포함됩니다. 링크를 받은 누구나 로그인 없이 읽고 복사할 수 있어요.</p>'+
  '<div class=pubRow id=currentPublication></div><details><summary>다른 발행 작품</summary></details><button id=endSession>로그아웃</button>')
 const current=publishBox.querySelector('#currentPublication')
 if(live)current.textContent='기존 발행본 · '+item.title
 const row=controls(current,item)
 action(row,live?'같은 링크로 재발행':'새 링크로 발행',()=>publish(item),true)
 const others=publishBox.querySelector('details')
 for(const other of list.filter(i=>i.link&&i.id!==workId)){
  const group=document.createElement('div')
  group.className='pubRow'
  group.textContent=other.title
  controls(group,other)
  others.append(group)
 }
 others.hidden=others.children.length===1
 publishBox.querySelector('#endSession').onclick=()=>{session='';signIn()}
 notice(message)
}
async function publish(item){
 const title=projectName.textContent
 if(!confirm(item?.link?'「'+item.title+'」의 기존 링크에 현재 작품 전체를 다시 발행할까요?':'「'+title+'」 전체를 링크가 있는 모든 사람에게 공개할까요?'))return
 if(!await save())throw Error('자동 저장을 먼저 확인하세요.')
 const project=await verifyProject(structuredClone(snapshot()))
 delete project.workId
 // Only the active document is sent. Backup, undo history and session remain local.
 const bytes=new Blob([JSON.stringify(project)])
 const step=4*1024*1024,files=[]
 if(bytes.size>20*step)throw Error('발행본은 최대 80MiB까지 지원해요. 이미지 크기를 줄여 주세요.')
 for(let i=0;i<bytes.size;i+=step){
  notice('발행본 준비 중 · '+(files.length+1)+' / '+Math.ceil(bytes.size/step))
  const part=await api('/upload',bytes.slice(i,i+step,'text/plain'))
  files.push(part.file)
 }
 await api('/publish',{id:workId,title,version:item?.version||0,files})
 await manage('발행했습니다. 링크 복사로 공유하세요.')
}
publishMenu.onclick=()=>{
 if(readingLink||editorView||switching)return
 showProjectMenu(false)
 publishBox.showModal()
 if(session)run(()=>manage())
 else signIn()
}
window.addEventListener('hashchange',()=>location.reload())
async function startStoryboard(){
 if(readingLink){
  document.body.inert=true
  readWait.hidden=false
  workspace.classList.add('reading')
  editorView={}
  changeCover.hidden=previewToggle.hidden=true
  previewToggle.disabled=projectToggle.disabled=true
  try{
   const [id,key]=location.hash.slice(6).split('.')
   const res=await request('/read',{id,key},false)
   const doc=await verifyProject(await res.json())
   displayProject(doc)
   document.body.inert=false
   switching=false
   readWait.hidden=true
  }catch{readWait.textContent='이야기를 열 수 없어요. 공유 링크와 발행 상태를 확인해 주세요.'}
  return
 }
 const oauth=location.hash.startsWith('#oauth&')?new URLSearchParams(location.hash.slice(7)):null
 if(oauth)history.replaceState(null,'',location.pathname)
 await initializeProjects()
 if(oauth){
  showProgress(1)
  publishBox.showModal()
  paint('<p>작가 계정을 확인하고 있어요.</p>')
  await run(()=>finishLogin(oauth))
 }
}
