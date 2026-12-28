const socket = io();
const $ = id => document.getElementById(id);
let state = null, mySeat = -1, selectedTile = null, myName = 'لاعب', roomCode = '', chatMine = [], offlineMode = false, botTimer = null, dragMode = false, localHistory = [];
// WebRTC mesh: private voice is relayed only between the four seats in this room.
let localStream = null, voiceEnabled = false, speakerEnabled = true;
const peerConnections = new Map();
const screens = ['home','lobby','game'];
const SESSION_KEY='domino-session';
function readSession(store){try{return JSON.parse(window[store].getItem(SESSION_KEY));}catch{return null;}}
function writeSession(s){for(const store of ['sessionStorage','localStorage']){try{s?window[store].setItem(SESSION_KEY,JSON.stringify(s)):window[store].removeItem(SESSION_KEY);}catch{}}}
function savedSession(){return readSession('sessionStorage')||readSession('localStorage');}
function closeVoicePeer(seat){peerConnections.get(seat)?.close();peerConnections.delete(seat);$('remote-audio-'+seat)?.remove();}
function updateGameOrientation(){document.body.classList.remove('landscape-emulated');}
function show(id){screens.forEach(s=>$(s).classList.toggle('hidden',s!==id));document.body.classList.toggle('in-game',id==='game');updateGameOrientation();}
function toast(msg){const t=$('toast');t.textContent=msg;t.classList.add('show');setTimeout(()=>t.classList.remove('show'),2600);}
function esc(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
const PIP_LAYOUTS={0:[],1:[[1,1]],2:[[0,0],[2,2]],3:[[0,0],[1,1],[2,2]],4:[[0,0],[2,0],[0,2],[2,2]],5:[[0,0],[2,0],[1,1],[0,2],[2,2]],6:[[0,0],[2,0],[0,1],[2,1],[0,2],[2,2]]};
let dominoRenderId=0;
function pipHTML(value,offset){
 const points=PIP_LAYOUTS[value]||[];
 return points.map(([x,y])=>'<circle cx="'+(offset+14+x*16)+'" cy="'+(10+y*20)+'" r="5.6"/>').join('');
}
function dominoHTML(tile, cls='', selectable=false){
 const id='domino-clip-'+(++dominoRenderId);
 const classes=['domino',cls,(tile.a===tile.b?'double':'')].filter(Boolean).join(' ');
 return `<div class="${classes}" ${selectable?`data-tile="${tile.id}" draggable="true"`:''}><svg class="domino-art" viewBox="0 0 120 60" role="img" aria-label="${tile.a} إلى ${tile.b}"><defs><clipPath id="${id}"><rect x="1" y="1" width="118" height="58" rx="5"/></clipPath></defs><g clip-path="url(#${id})"><rect x="1" y="1" width="118" height="58" rx="5" fill="#f4ecd9"/><g fill="#172333">${pipHTML(tile.a,0)}${pipHTML(tile.b,60)}</g><path d="M60 2V58" stroke="#9d927e" stroke-width="2"/></g><rect x="1" y="1" width="118" height="58" rx="5" fill="none" stroke="#a99b80" stroke-width="2"/></svg></div>`;
}
function requestLandscape(){document.body.classList.remove('landscape-emulated');}

function showLocalSidePicker(tileId){
 document.getElementById('sidePicker')?.remove();const box=document.createElement('div');box.id='sidePicker';box.className='choice-backdrop';box.innerHTML='<div class="choice-card" dir="rtl"><div class="choice-icon">↔</div><h3>اختر جهة اللعب</h3><p>هذه القطعة تناسب طرفي السلسلة.</p><div class="choice-actions"><button class="btn primary" data-side="right">الطرف الأيمن ←</button><button class="btn secondary" data-side="left">→ الطرف الأيسر</button></div><button class="choice-cancel">إلغاء</button></div>';
 box.querySelectorAll('[data-side]').forEach(b=>b.onclick=()=>{localMove(0,tileId,b.dataset.side);selectedTile=null;box.remove();runOfflineBots();});
 box.querySelector('.choice-cancel').onclick=()=>{selectedTile=null;box.remove();renderGame(state);};document.body.appendChild(box);
}

function showSidePicker(tileId){document.getElementById('sidePicker')?.remove();const box=document.createElement('div');box.id='sidePicker';box.className='choice-backdrop';box.innerHTML='<div class="choice-card" dir="rtl"><div class="choice-icon">↔</div><h3>أين تريد وضع القطعة؟</h3><p>القطعة تناسب طرفي السلسلة.</p><div class="choice-actions"><button class="btn primary" data-side="right">الطرف الأيمن ←</button><button class="btn secondary" data-side="left">→ الطرف الأيسر</button></div><button class="choice-cancel">إلغاء</button></div>';
box.querySelectorAll('[data-side]').forEach(b=>b.onclick=()=>{socket.emit('game:play',{tileId,side:b.dataset.side});selectedTile=null;box.remove();});box.querySelector('.choice-cancel').onclick=()=>{selectedTile=null;box.remove();renderGame(state);};document.body.appendChild(box);}
socket.on('connect',()=>{$('connectionDot').parentElement.classList.add('online');$('connectionText').textContent=offlineMode?'وضع أوفلاين':'متصل';
 const own=readSession('sessionStorage'),s=own||readSession('localStorage');
 if(s&&!s.left)socket.emit('room:rejoin',{code:s.code,token:s.token,takeover:!!own});});
socket.on('disconnect',()=>{$('connectionDot').parentElement.classList.remove('online');$('connectionText').textContent=offlineMode?'وضع أوفلاين':'انقطع الاتصال';[...peerConnections.keys()].forEach(closeVoicePeer);});
socket.on('room:session',({code,token})=>writeSession({code,token}));
socket.on('room:session-expired',()=>{writeSession(null);if(state){toast('انتهت صلاحية الغرفة.');state=null;document.getElementById('roundOverlay')?.remove();show('home');}});
socket.on('voice:reset',({seat})=>closeVoicePeer(seat));
socket.on('room:created',({code})=>{roomCode=code;$('inviteCode').textContent=code;show('lobby');});
socket.on('room:update',room=>{
 if(offlineMode)return;
 state=room;roomCode=room.code; $('inviteCode').textContent=room.code;$('gameRoomCode').textContent=room.code;
 mySeat=room.yourSeat;
 syncVoicePeers(room);
 if(room.status==='waiting'){
  show('lobby'); $('hostRules').classList.toggle('hidden',mySeat!==room.hostSeat);
  $('maxPip').value=room.rules.maxPip; $('handSize').value=room.rules.handSize; $('targetScore').value=room.rules.targetScore; $('allowDraw').value=String(room.rules.allowDraw);
  [...$('handSize').options].forEach(o=>o.disabled=Number(o.value)*4>(room.rules.maxPip+1)*(room.rules.maxPip+2)/2);
  renderSeats(room); const count=room.players.filter(Boolean).length;
  $('startBtn').disabled=mySeat!==room.hostSeat||room.players.filter(p=>p?.connected).length!==4; $('startBtn').textContent=`ابدأ المباراة (${count}/4)`;
  $('lobbyHint').textContent=count===4?'اكتمل الفريقان. يمكن لمنشئ الغرفة بدء المباراة.':'شارك الرمز مع ثلاثة أصدقاء للبدء.';
 } else {show('game');renderGame(room);}
});
socket.on('app:error',toast);
socket.on('chat:message',m=>{chatMine.push(m);renderChat();});
socket.on('voice:signal', async ({fromSeat,payload}={}) => {
 try {
  const pc = getPeerConnection(fromSeat);
  if(payload?.description){
   await pc.setRemoteDescription(payload.description);
   if(payload.description.type==='offer'){await pc.setLocalDescription(await pc.createAnswer());sendVoiceSignal(fromSeat,{description:pc.localDescription});}
  } else if(payload?.candidate){await pc.addIceCandidate(payload.candidate);}
 } catch(err){console.warn('Voice signaling error',err);toast('تعذر إنشاء الاتصال الصوتي مع أحد اللاعبين.');}
});
socket.on('voice:error', msg=>toast(msg));
function sendVoiceSignal(targetSeat,payload){socket.emit('voice:signal',{targetSeat,payload});}
function getPeerConnection(seat){
 if(peerConnections.has(seat)) return peerConnections.get(seat);
 const pc=new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'},{urls:'stun:stun1.l.google.com:19302'}]});
 peerConnections.set(seat,pc);
 if(localStream) localStream.getTracks().forEach(track=>pc.addTrack(track,localStream));
 pc.onicecandidate=e=>{if(e.candidate)sendVoiceSignal(seat,{candidate:e.candidate});};
 pc.ontrack=e=>{let audio=$('remote-audio-'+seat);if(!audio){audio=document.createElement('audio');audio.id='remote-audio-'+seat;audio.autoplay=true;audio.playsInline=true;$('remoteAudios').appendChild(audio);}audio.srcObject=e.streams[0];audio.muted=!speakerEnabled;audio.play().catch(()=>{});};
 pc.onconnectionstatechange=()=>renderVoicePeers();
 return pc;
}
async function negotiateVoice(seat){
 const pc=getPeerConnection(seat);
 if(pc.signalingState==='stable'){
  try{await pc.setLocalDescription(await pc.createOffer());sendVoiceSignal(seat,{description:pc.localDescription});}catch(e){console.warn(e);}
 }
}
function syncVoicePeers(room){
 if(mySeat<0||!room?.players)return;
 const present=new Set();
 room.players.forEach((player,seat)=>{if(player&&seat!==mySeat&&player.connected){present.add(seat);getPeerConnection(seat);if(mySeat<seat)negotiateVoice(seat);}});
 for(const [seat,pc] of peerConnections){if(!present.has(seat)){pc.close();peerConnections.delete(seat);$('remote-audio-'+seat)?.remove();}}
 renderVoicePeers();
}
function renderVoicePeers(){
 const names=state?.players||[];
 const peers=[...peerConnections.keys()].map(seat=>{const pc=peerConnections.get(seat);const p=names[seat];return `<span class="voice-peer">${esc(p?.name||'لاعب '+(seat+1))}: ${pc.connectionState==='connected'?'متصل صوتياً':'جارٍ الاتصال'}</span>`;});
 $('voicePeers').innerHTML=peers.join('')||'بانتظار اتصال اللاعبين...';
 $('voiceStatus').textContent=voiceEnabled?'الميكروفون مفعّل — أعضاء الغرفة فقط':'الميكروفون متوقف';
 $('micBtn').textContent=voiceEnabled?'🎙 إيقاف الميكروفون':'🎙 تشغيل الميكروفون';$('micBtn').classList.toggle('active',voiceEnabled);$('micBtn').setAttribute('aria-pressed',String(voiceEnabled));
 $('speakerBtn').textContent=speakerEnabled?'🔊 الصوت يعمل':'🔇 كتم الصوت';$('speakerBtn').classList.toggle('active',!speakerEnabled);$('speakerBtn').setAttribute('aria-pressed',String(!speakerEnabled));
}
async function toggleMicrophone(){
 if(voiceEnabled){voiceEnabled=false;localStream?.getAudioTracks().forEach(t=>t.enabled=false);renderVoicePeers();return;}
 try{
  if(!navigator.mediaDevices?.getUserMedia)throw new Error('المتصفح لا يدعم الوصول إلى الميكروفون. استخدم HTTPS.');
  if(!localStream) localStream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false});
  localStream.getAudioTracks().forEach(track=>track.enabled=true);
  voiceEnabled=true;
  for(const [seat,pc] of peerConnections){
   const senders=pc.getSenders();
   for(const track of localStream.getAudioTracks()){const sender=senders.find(x=>x.track?.kind==='audio');if(sender)await sender.replaceTrack(track);else pc.addTrack(track,localStream);}
   await negotiateVoice(seat);
  }
  renderVoicePeers();
 }catch(err){voiceEnabled=false;toast(err.name==='NotAllowedError'?'اسمح للمتصفح باستخدام الميكروفون.':(err.message||'تعذر تشغيل الميكروفون.'));renderVoicePeers();}
}
function toggleSpeaker(){speakerEnabled=!speakerEnabled;document.querySelectorAll('#remoteAudios audio').forEach(a=>a.muted=!speakerEnabled);renderVoicePeers();}
$('micBtn').onclick=toggleMicrophone;$('speakerBtn').onclick=toggleSpeaker;
window.addEventListener('beforeunload',()=>{localStream?.getTracks().forEach(t=>t.stop());peerConnections.forEach(pc=>pc.close());});
function renderSeats(room){
 const seatHTML=(p,i)=>p?`<div class="seat ${p.connected?'':'offline'}"><div class="avatar">${i+1}</div><div><div class="seat-name">${esc(p.name)} ${i===mySeat?'(أنت)':''}</div><small>${p.connected?'متصل':'غير متصل'} · المقعد ${i+1}</small></div></div>`:`<div class="seat"><div class="avatar">＋</div><div><div class="seat-name">بانتظار لاعب</div><small>المقعد ${i+1}</small></div></div>`;
 $('teamA').innerHTML=seatHTML(room.players[0],0)+seatHTML(room.players[2],2);$('teamB').innerHTML=seatHTML(room.players[1],1)+seatHTML(room.players[3],3);
}
function renderGame(room){
 const g=room.game;if(!g)return;
 $('scoreA').textContent=g.scores[0];$('scoreB').textContent=g.scores[1];
 const slots=[{el:$('seat1'),area:'left'},{el:$('seat2'),area:'top'},{el:$('seat3'),area:'right'}];
 slots.forEach((slot,i)=>{
  const seat=(mySeat+i+1)%4,el=slot.el,p=room.players[seat],count=g.handCounts[seat]||0;
  el.style.gridArea=slot.area;
  el.innerHTML=`<span class="seat-avatar ${g.current===seat?'turn-active':''}">♟</span><span class="seat-info"><b>${esc(p?.name||'لاعب '+(seat+1))}</b><small>${count} قطع</small><span class="opponent-tiles" aria-label="أحجار مخفية">${Array.from({length:Math.min(count,12)},()=>'<i class="hidden-tile"></i>').join('')}</span></span>${p&&!p.connected?'<small>انقطع الاتصال</small>':''}`;
  el.classList.toggle('active',g.current===seat);
 });
 $('hand-head-name')?.remove();
 const handTitle=document.querySelector('.hand-head b');
 if(handTitle)handTitle.textContent=(room.players[mySeat]?.name||'أنت')+' · أحجارك';
 $('board').innerHTML=g.board.length?g.board.map(t=>dominoHTML({a:t.left,b:t.right},'board-tile'+(t.a===t.b?' double':''))).join(''):'<span class="empty-board">ابدأ بوضع أول قطعة من المنتصف</span>';
 $('leftEnd').textContent=g.ends?g.ends.left:'—';$('rightEnd').textContent=g.ends?g.ends.right:'—';
 const mine=g.hands[mySeat]||[];$('hand').innerHTML=mine.map(t=>dominoHTML(t,selectedTile===t.id?'selected':'',true)).join('');$('handCount').textContent=`${mine.length} قطع`;
 $('turnText').textContent='';$('turnPill').textContent=room.status==='finished'?`انتهت المباراة · الفريق ${g.winner+1}`:room.status==='round-over'?'انتهت الجولة':`${room.players[g.current]?.name||'اللاعب'} · ${g.handCounts[g.current]||0} قطع`;
 $('teamPill').textContent='الفريق 1: المقعدان 1 و3 · الفريق 2: المقعدان 2 و4';
 $('boneyardCount').textContent=String(g.boneyardCount??g.boneyard?.length??0);$('drawBtn').classList.toggle('empty-stock',(g.boneyardCount??g.boneyard?.length??0)===0);$('drawBtn').title=(g.boneyardCount??g.boneyard?.length??0)===0?'المخزون فارغ':'سحب حجر';$('drawBtn').disabled=room.status!=='playing'||g.current!==mySeat||!room.rules.allowDraw||!g.boneyardCount||!!(mine.length&&g.ends&&mine.some(t=>t.a===g.ends.left||t.b===g.ends.left||t.a===g.ends.right||t.b===g.ends.right));
 const canPlay=g.ends?mine.some(t=>[t.a,t.b].some(n=>n===g.ends.left||n===g.ends.right)):mine.length>0;
 $('passBtn').disabled=room.status!=='playing'||g.current!==mySeat||canPlay||(room.rules.allowDraw&&g.boneyardCount>0);$('hand').querySelectorAll('[data-tile]').forEach(el=>{const t=mine.find(x=>x.id===el.dataset.tile);const valid=!g.ends||t&&(t.a===g.ends.left||t.b===g.ends.left||t.a===g.ends.right||t.b===g.ends.right);el.classList.toggle('valid-tile',valid&&g.current===mySeat);el.classList.toggle('invalid-tile',!valid);});
 if(room.status==='round-over'||room.status==='finished'){
  document.getElementById('roundOverlay')?.remove();
  {const ov=document.createElement('div');ov.id='roundOverlay';ov.className='panel';ov.style.cssText='position:fixed;z-index:5;inset:50% auto auto 50%;transform:translate(-50%,-50%);width:min(90%,420px);text-align:center';ov.innerHTML=`<h2>${room.status==='finished'?'انتهت المباراة!':'انتهت الجولة'}</h2><p class="muted">${esc(g.lastAction)}</p><button id="nextRound" class="btn primary full" ${room.status==='round-over'&&g.roundWinner!==undefined&&g.roundWinner!==-1&&mySeat%2!==g.roundWinner?'disabled':''}>${room.status==='finished'?'العودة إلى الانتظار':'الجولة التالية'}</button>`;document.body.appendChild(ov);$('nextRound').onclick=()=>{ov.remove();if(room.status==='round-over'){if(offlineMode){startOfflinePractice(g.roundWinner);}else socket.emit('game:next');}else{writeSession(null);location.reload();}};}
 }else document.getElementById('roundOverlay')?.remove();
}

function shuffled(items){for(let i=items.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[items[i],items[j]]=[items[j],items[i]];}return items;}
function startOfflinePractice(winningTeam=null){
 offlineMode=true;document.body.classList.add('offline-game');clearTimeout(botTimer);localHistory=[];mySeat=0;myName=($('playerName').value||'لاعب').trim().slice(0,18)||'أنت';roomCode='OFFLINE';
 const pile=shuffled(Array.from({length:28},(_,i)=>{let id=0;for(let a=0;a<=6;a++)for(let b=a;b<=6;b++){if(id++===i)return {id:String(i),a,b};}}));
 const hands=[[],[],[],[]];for(let n=0;n<7;n++)for(let s=0;s<4;s++)hands[s].push(pile.pop());
 let start=0,best=-1;if(winningTeam===0||winningTeam===1)start=[winningTeam,winningTeam+2][Math.floor(Math.random()*2)];else hands.forEach((hand,s)=>hand.forEach(t=>{const v=t.a===t.b?100+t.a:t.a+t.b;if(v>best){best=v;start=s;}}));
 state={code:'OFFLINE',yourSeat:0,hostSeat:0,status:'playing',rules:{maxPip:6,handSize:7,targetScore:100,allowDraw:true},players:[{name:myName,connected:true},{name:'لاعب آلي 1',connected:true},{name:'لاعب آلي 2',connected:true},{name:'لاعب آلي 3',connected:true}],game:{hands,handCounts:hands.map(h=>h.length),board:[],current:start,ends:null,scores:[0,0],boneyard:pile, boneyardCount:pile.length,passes:0,lastAction:'بدأ التدريب دون إنترنت',round:1}};
 chatMine=[];$('connectionText').textContent='وضع أوفلاين';$('connectionDot').parentElement.classList.remove('online');
 $('chatMessages').innerHTML='<div class="chat-empty">الدردشة غير متاحة في وضع الأوفلاين</div>';$('chatInput').disabled=true;$('chatForm').querySelector('button').disabled=true;
 $('micBtn').disabled=true;$('speakerBtn').disabled=true;$('voiceStatus').textContent='الصوت غير متاح دون إنترنت';
 show('game');renderGame(state);runOfflineBots();
}
function localMove(seat,tileId,side){
 const g=state.game,hand=g.hands[seat],idx=hand.findIndex(t=>t.id===String(tileId));if(idx<0)return false;
 if(seat===0)localHistory.push(JSON.stringify(state));const tile=hand[idx];let placed;
 if(!g.ends){placed={...tile,left:tile.a,right:tile.b};g.board.push(placed);g.ends={left:tile.a,right:tile.b};}
 else if(side==='left'){if(tile.a===g.ends.left)placed={...tile,left:tile.b,right:tile.a};else if(tile.b===g.ends.left)placed={...tile,left:tile.a,right:tile.b};else return false;g.board.unshift(placed);g.ends.left=placed.left;}
 else {if(tile.a===g.ends.right)placed={...tile,left:tile.a,right:tile.b};else if(tile.b===g.ends.right)placed={...tile,left:tile.b,right:tile.a};else return false;g.board.push(placed);g.ends.right=placed.right;}
 hand.splice(idx,1);g.handCounts=g.hands.map(h=>h.length);g.passes=0;g.lastAction=state.players[seat].name+' لعب قطعة';
 if(!hand.length){state.status='round-over';g.roundWinner=seat%2;g.lastAction+=' وأنهى أحجاره!';}
 else g.current=(seat+1)%4;
 renderGame(state);return true;
}
function runOfflineBots(){
 clearTimeout(botTimer);if(!offlineMode||state?.status!=='playing'||state.game.current===0)return;
 botTimer=setTimeout(()=>{
  if(!offlineMode||state?.status!=='playing')return;
  const g=state.game,seat=g.current,hand=g.hands[seat];let options=[];
  hand.forEach(t=>{if(!g.ends)options.push({t,side:'right'});else{if(t.a===g.ends.left||t.b===g.ends.left)options.push({t,side:'left'});if(t.a===g.ends.right||t.b===g.ends.right)options.push({t,side:'right'});}});
  if(options.length){const pick=options[Math.floor(Math.random()*options.length)];localMove(seat,pick.t.id,pick.side);}
  else if(g.boneyard.length){hand.push(g.boneyard.pop());g.handCounts=g.hands.map(h=>h.length);g.boneyardCount=g.boneyard.length;g.lastAction=state.players[seat].name+' سحب قطعة';g.current=(seat+1)%4;renderGame(state);}
  else {g.passes++;g.lastAction=state.players[seat].name+' مرّر الدور';g.current=(seat+1)%4;if(g.passes>=4){state.status='round-over';g.lastAction='انتهت الجولة — لا توجد حركات متاحة';}renderGame(state);}
  if(state.status==='playing'&&g.current!==0)runOfflineBots();
 },850);
}

function renderChat(){const box=$('chatMessages');box.innerHTML=chatMine.map(m=>`<div class="chat-message ${m.seat===mySeat?'mine':''}"><small>${esc(m.name)}</small>${esc(m.text)}</div>`).join('')||'<div class="chat-empty">ابدأ الحديث مع فريقك 👋</div>';box.scrollTop=box.scrollHeight;}
$('offlineBtn').onclick=startOfflinePractice;
$('createBtn').onclick=()=>{offlineMode=false;clearTimeout(botTimer);$('chatInput').disabled=false;$('chatForm').querySelector('button').disabled=false;$('micBtn').disabled=false;$('speakerBtn').disabled=false;myName=($('playerName').value||'لاعب').trim().slice(0,18);socket.emit('room:create',{name:myName,rules:{maxPip:6,handSize:7,targetScore:100,allowDraw:true}});};
$('joinBtn').onclick=()=>{myName=($('playerName').value||'لاعب').trim().slice(0,18);const code=$('roomCode').value.trim().toUpperCase(),s=savedSession();socket.emit('room:join',{name:myName,code,token:s?.code===code?s.token:undefined});};
$('copyCode').onclick=async()=>{try{await navigator.clipboard.writeText(roomCode);toast('تم نسخ رمز الغرفة');}catch{toast('رمز الغرفة: '+roomCode);}};
$('startBtn').onclick=()=>{socket.emit('game:start');};
$('rotateBtn')?.addEventListener('click',requestLandscape);
window.addEventListener('resize',updateGameOrientation);
window.addEventListener('orientationchange',updateGameOrientation);
$('maxPip').onchange=$('handSize').onchange=$('targetScore').onchange=$('allowDraw').onchange=()=>socket.emit('room:rules',{maxPip:$('maxPip').value,handSize:$('handSize').value,targetScore:$('targetScore').value,allowDraw:$('allowDraw').value});
$('undoBtn').onclick=()=>{if(selectedTile){selectedTile=null;renderGame(state);return;}if(offlineMode&&localHistory.length){state=JSON.parse(localHistory.pop());renderGame(state);runOfflineBots();}else toast('لا توجد خطوة محلية قابلة للتراجع.');};
$('menuBtn').onclick=()=>$('quickMenu').classList.toggle('hidden');
$('leaveQuick').onclick=()=>$('leaveGame').click();
$('rulesQuick').onclick=()=>{toast('القواعد الحالية: '+state.rules.maxPip+' نقاط كحد أقصى، '+state.rules.handSize+' قطع لكل لاعب');$('quickMenu').classList.add('hidden');};
$('soundQuick').onclick=()=>{$('speakerBtn').click();$('quickMenu').classList.add('hidden');};
$('fitBoard').onclick=()=>{const b=$('board');b.scrollTo({left:Math.max(0,(b.scrollWidth-b.clientWidth)/2),top:0,behavior:'smooth'});b.classList.remove('zoomed');};
$('layoutToggle').onclick=()=>document.body.classList.toggle('compact-layout');
$('dragToggle').onclick=()=>{dragMode=!dragMode;$('dragToggle').textContent=dragMode?'السحب: تشغيل':'السحب: إيقاف';$('dragToggle').setAttribute('aria-pressed',String(dragMode));};
$('hand').addEventListener('dragstart',e=>{const el=e.target.closest('[data-tile]');if(!el||!dragMode||!state||state.game.current!==mySeat){e.preventDefault();return;}e.dataTransfer.setData('text/plain',el.dataset.tile);});
$('board').addEventListener('dragover',e=>{if(dragMode)e.preventDefault();});
$('board').addEventListener('drop',e=>{if(!dragMode)return;e.preventDefault();const id=e.dataTransfer.getData('text/plain');if(!id||!state)return;const side=e.clientX<$('board').getBoundingClientRect().left+$('board').clientWidth/2?'left':'right';if(offlineMode){localMove(0,id,side);runOfflineBots();}else socket.emit('game:play',{tileId:id,side});selectedTile=null;});
$('hand').onclick=e=>{const el=e.target.closest('[data-tile]');if(!el||!state||state.game.current!==mySeat)return;selectedTile=el.dataset.tile;const tile=(state.game.hands[mySeat]||[]).find(t=>t.id===selectedTile);if(!tile)return;
 if(!state.game.ends){if(offlineMode){localMove(0,selectedTile,'right');runOfflineBots();}else socket.emit('game:play',{tileId:selectedTile,side:'right'});selectedTile=null;return;}
 const l=tile.a===state.game.ends.left||tile.b===state.game.ends.left;const r=tile.a===state.game.ends.right||tile.b===state.game.ends.right;
 if(l&&r){if(offlineMode){showLocalSidePicker(selectedTile);}else showSidePicker(selectedTile);}
 else if(l){if(offlineMode){localMove(0,selectedTile,'left');runOfflineBots();}else socket.emit('game:play',{tileId:selectedTile,side:'left'});selectedTile=null;}
 else if(r){if(offlineMode){localMove(0,selectedTile,'right');runOfflineBots();}else socket.emit('game:play',{tileId:selectedTile,side:'right'});selectedTile=null;}
 else {selectedTile=null;toast('هذه القطعة لا تناسب أي طرف.');}
};
$('drawBtn').onclick=()=>{if(offlineMode){const g=state.game;if(g.current!==0)return;if(g.boneyard.length){g.hands[0].push(g.boneyard.pop());g.handCounts=g.hands.map(h=>h.length);g.boneyardCount=g.boneyard.length;g.current=1;renderGame(state);runOfflineBots();}else toast('لا توجد أحجار للسحب.');}else socket.emit('game:draw');};$('passBtn').onclick=()=>{if(offlineMode){const g=state.game;if(g.current===0&&g.boneyard.length===0&&!g.hands[0].some(t=>g.ends&&[t.a,t.b].some(n=>n===g.ends.left||n===g.ends.right))){g.passes++;g.current=1;renderGame(state);runOfflineBots();}}else socket.emit('game:pass');};
$('chatForm').onsubmit=e=>{e.preventDefault();const text=$('chatInput').value.trim();if(text){socket.emit('chat:send',{text});$('chatInput').value='';}};
$('leaveLobby').onclick=$('leaveGame').onclick=()=>{socket.emit('room:leave');const s=savedSession();if(s)writeSession(state?.status==='waiting'?null:{...s,left:true});toast('غادرت الواجهة. يمكنك تحديث الصفحة للانضمام إلى غرفة أخرى.');setTimeout(()=>location.reload(),700);};
