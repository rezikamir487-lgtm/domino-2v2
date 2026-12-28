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
const PIP_LAYOUTS={
 0:[],1:[[1,1]],2:[[0,0],[2,2]],3:[[0,0],[1,1],[2,2]],
 4:[[0,0],[2,0],[0,2],[2,2]],5:[[0,0],[2,0],[1,1],[0,2],[2,2]],
 6:[[0,0],[2,0],[0,1],[2,1],[0,2],[2,2]],
 7:[[0,0],[2,0],[0,1],[1,1],[2,1],[0,2],[2,2]],
 8:[[0,0],[1,0],[2,0],[0,1],[2,1],[0,2],[1,2],[2,2]],
 9:[[0,0],[1,0],[2,0],[0,1],[1,1],[2,1],[0,2],[1,2],[2,2]],
 10:[[0,0],[1,0],[2,0],[0,1],[2,1],[0,2],[2,2],[0,3],[1,3],[2,3]],
 11:[[0,0],[1,0],[2,0],[0,1],[1,1],[2,1],[0,2],[2,2],[0,3],[1,3],[2,3]],
 12:[[0,0],[1,0],[2,0],[0,1],[1,1],[2,1],[0,2],[1,2],[2,2],[0,3],[1,3],[2,3]]
};
let dominoRenderId=0;
function pipHTML(value,offset){
 const points=PIP_LAYOUTS[value]||[];
 return points.map(([x,y])=>value<=9
  ?'<circle cx="'+(offset+14+x*16)+'" cy="'+(10+y*20)+'" r="5.6"/>'
  :'<circle cx="'+(offset+10+x*18)+'" cy="'+(6+y*14)+'" r="4.5"/>').join('');
}
function dominoHTML(tile, cls='', selectable=false){
 const id='domino-clip-'+(++dominoRenderId);
 const classes=['domino',cls,(tile.a===tile.b?'double':'')].filter(Boolean).join(' ');
 return `<div class="${classes}" ${selectable?`data-tile="${tile.id}"`:''}><svg class="domino-art" viewBox="0 0 120 60" role="img" aria-label="${tile.a} إلى ${tile.b}"><defs><clipPath id="${id}"><rect x="1" y="1" width="118" height="58" rx="5"/></clipPath></defs><g clip-path="url(#${id})"><rect x="1" y="1" width="118" height="58" rx="5" fill="#f4ecd9"/><g fill="#172333">${pipHTML(tile.a,0)}${pipHTML(tile.b,60)}</g><path d="M60 2V58" stroke="#9d927e" stroke-width="2"/></g><rect x="1" y="1" width="118" height="58" rx="5" fill="none" stroke="#a99b80" stroke-width="2"/></svg></div>`;
}
function requestLandscape(){document.body.classList.remove('landscape-emulated');}

function clearSideTargets(){
 $('leftTarget').classList.remove('available');$('rightTarget').classList.remove('available');
 $('board').classList.remove('choosing-side');selectedTile=null;
}
function showSideTargets(tileId){
 selectedTile=tileId;
 const tile=(state?.game?.hands?.[mySeat]||[]).find(t=>t.id===tileId);
 if(!tile||!state?.game?.ends)return;
 const left=tile.a===state.game.ends.left||tile.b===state.game.ends.left;
 const right=tile.a===state.game.ends.right||tile.b===state.game.ends.right;
 $('leftTarget').classList.toggle('available',left);
 $('rightTarget').classList.toggle('available',right);
 $('board').classList.add('choosing-side');
}
function playAtSide(side){
 if(!selectedTile||!state)return;
 const id=selectedTile;clearSideTargets();
 if(offlineMode){localMove(mySeat,id,side);runOfflineBots();}
 else socket.emit('game:play',{tileId:id,side});
}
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
 $('micBtn').textContent=voiceEnabled?'🎙':'🎙';$('micBtn').classList.toggle('active',voiceEnabled);$('micBtn').setAttribute('aria-pressed',String(voiceEnabled));$('micBtn').setAttribute('aria-label',voiceEnabled?'إيقاف الميكروفون':'تشغيل الميكروفون');
 $('speakerBtn').textContent=speakerEnabled?'🔊':'🔇';$('speakerBtn').classList.toggle('active',!speakerEnabled);$('speakerBtn').setAttribute('aria-pressed',String(speakerEnabled));$('speakerBtn').setAttribute('aria-label',speakerEnabled?'إيقاف السماعات':'تشغيل السماعات');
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
function buildBoardBranch(direction){
 const path=[];
 if(direction==='up'){
  // From the center: left, up, right, then down along the upper lane.
  for(let x=3;x>=0;x--)path.push({x,y:6});
  for(let y=5;y>=0;y--)path.push({x:0,y});
  for(let x=1;x<=8;x++)path.push({x,y:0});
  for(let y=1;y<=5;y++)path.push({x:8,y});
  for(let x=7;x>=5;x--)path.push({x,y:5});
 }else{
  // From the center: right, down, then left along the lower lane.
  for(let x=5;x<=8;x++)path.push({x,y:6});
  for(let y=7;y<=12;y++)path.push({x:8,y});
  for(let x=7;x>=0;x--)path.push({x,y:12});
  for(let y=11;y>=7;y--)path.push({x:0,y});
  for(let x=1;x<=7;x++)path.push({x,y:7});
 }
 return path;
}
const BOARD_UP_PATH=buildBoardBranch('up');
const BOARD_DOWN_PATH=buildBoardBranch('down');
function renderBoardChain(tiles,anchorId){
 const found=tiles.findIndex(t=>String(t.id)===String(anchorId));
 const anchor=found<0?0:found, center={x:4,y:6};
 return tiles.map((tile,index)=>{
  let point=center,angle=0,isTurn=false,outgoingAngle=0;
  if(index<anchor){
   const d=anchor-index, path=BOARD_UP_PATH;
   point=path[d-1]||path[path.length-1];
   const prev=d===1?center:path[d-2], next=path[d]||null;
   // Tile order runs from the outer end back toward the anchor.
   angle=Math.atan2(prev.y-point.y,prev.x-point.x)*180/Math.PI;
   if(next){
    const inX=point.x-next.x,inY=point.y-next.y;
    const outX=prev.x-point.x,outY=prev.y-point.y;
    isTurn=inX!==outX||inY!==outY;
    outgoingAngle=angle;
   }
  }else if(index>anchor){
   const d=index-anchor,path=BOARD_DOWN_PATH;
   point=path[d-1]||path[path.length-1];
   const prev=d===1?center:path[d-2], next=path[d]||null;
   angle=Math.atan2(point.y-prev.y,point.x-prev.x)*180/Math.PI;
   if(next){
    const inX=point.x-prev.x,inY=point.y-prev.y;
    const outX=next.x-point.x,outY=next.y-point.y;
    isTurn=inX!==outX||inY!==outY;
    outgoingAngle=Math.atan2(outY,outX)*180/Math.PI;
   }
  }
  if(index===anchor)angle=tile.a===tile.b?0:90;
  else if(tile.a===tile.b){
   // A double at the start of a corner follows the new direction.
   if(isTurn)angle=outgoingAngle;
   else angle+=90;
  }
  const left=((point.x+0.5)/9)*100,top=((point.y+0.5)/13)*100;
  const cls='board-tile'+(tile.a===tile.b?' double':'');
  return '<div class="board-cell" style="left:'+left+'%;top:'+top+'%;--tile-angle:rotate('+angle+'deg)">'+dominoHTML({a:tile.left,b:tile.right},cls)+'</div>';
 }).join('');
}
function renderGame(room){
 const g=room.game;if(!g)return;
 $('scoreA').textContent=g.scores[0];$('scoreB').textContent=g.scores[1];
 const slots=[{el:$('seat1'),area:'left'},{el:$('seat2'),area:'top'},{el:$('seat3'),area:'right'}];
 slots.forEach((slot,i)=>{
  const seat=(mySeat+i+1)%4,el=slot.el,p=room.players[seat],count=g.handCounts[seat]||0;
  el.innerHTML='<span class="seat-avatar '+(g.current===seat?'turn-active':'')+'">●</span><span class="seat-info"><b>'+esc(p?.name||'لاعب '+(seat+1))+'</b><small>'+count+' أحجار</small></span>'+(p&&!p.connected?'<small>انقطع الاتصال</small>':'');
  el.classList.toggle('active',g.current===seat);
 });
 const handTitle=document.querySelector('.hand-head b');
 if(handTitle)handTitle.textContent=(room.players[mySeat]?.name||'أنت')+' · أحجارك';
 $('board').innerHTML=g.board.length?renderBoardChain(g.board,g.anchorTileId):'<span class="empty-board">ابدأ الجولة بحجر 6-6</span>';
 $('leftTarget').classList.remove('available');$('rightTarget').classList.remove('available');$('board').classList.remove('choosing-side');
 const mine=g.hands[mySeat]||[];
 $('hand').innerHTML=mine.map(t=>dominoHTML(t,selectedTile===t.id?'selected':'',true)).join('');
 $('handCount').textContent=mine.length+' حجر';
 $('turnText').textContent='';
 $('turnPill').textContent=room.status==='finished'?'انتهت المباراة':room.status==='round-over'?'انتهت الجولة':(room.players[g.current]?.name||'اللاعب')+' · '+(g.handCounts[g.current]||0)+' أحجار';
 $('teamPill').textContent=g.current===mySeat?'دورك الآن':'بانتظار دور اللاعب';
 const canPlay=g.ends?mine.some(t=>[t.a,t.b].some(n=>n===g.ends.left||n===g.ends.right)):mine.length>0;
 $('passBtn').disabled=room.status!=='playing'||g.current!==mySeat||canPlay;
 $('hand').querySelectorAll('[data-tile]').forEach(el=>{
  const t=mine.find(x=>x.id===el.dataset.tile);
  const valid=!g.ends?(g.round!==1||!!t&&(t.a===6&&t.b===6)):!!t&&(t.a===g.ends.left||t.b===g.ends.left||t.a===g.ends.right||t.b===g.ends.right);
  el.classList.toggle('valid-tile',valid&&g.current===mySeat);
  el.classList.toggle('invalid-tile',!valid);
 });
 $('drawBtn')?.classList.add('hidden');
 const reveal=g.revealedHands||[];
 if(room.status==='round-over'||room.status==='finished'){
  document.getElementById('roundOverlay')?.remove();
  const winner=g.roundWinner??g.winner;
  const losingSeats=winner===0?[1,3]:winner===1?[0,2]:[];
  const revealed=losingSeats.map(seat=>{
   const hand=reveal[seat];
   if(!hand?.length)return '';
   return '<div class="revealed-player"><b>'+esc(room.players[seat]?.name||('اللاعب '+(seat+1)))+'</b><div class="revealed-tiles">'+hand.map(t=>dominoHTML(t,'revealed-tile')).join('')+'</div></div>';
  }).join('');
  const ov=document.createElement('div');ov.id='roundOverlay';ov.className='result-overlay';
  ov.innerHTML='<div class="result-card"><div class="result-kicker">'+(room.status==='finished'?'النتيجة النهائية':'نتيجة الجولة')+'</div><h2>'+(winner===-1?'تعادل':room.status==='finished'?'الفريق '+(g.winner+1)+' فاز بالمباراة':'الفريق '+(winner+1)+' فاز بالجولة')+'</h2><p>'+esc(g.lastAction||'')+'</p>'+(revealed?'<div class="loser-reveal"><b>أحجار الفريق الخاسر المتبقية</b>'+revealed+'</div>':'')+(room.status==='finished'?'<div class="result-actions"><button id="nextRound" class="btn primary">إعادة المباراة</button><button id="resultExit" class="btn ghost">خروج</button></div>':'<button id="nextRound" class="btn primary full">الجولة التالية</button>')+'</div>';
  document.body.appendChild(ov);
  $('nextRound').onclick=()=>{
   ov.remove();
   if(room.status==='round-over'){if(offlineMode)startOfflinePractice(g.roundWinner,true);else socket.emit('game:next');}
   else if(offlineMode)startOfflinePractice(null,false);else socket.emit('game:rematch');
  };
  $('resultExit')?.addEventListener('click',()=>confirmLeaveGame());
 }else document.getElementById('roundOverlay')?.remove();
}

function shuffled(items){for(let i=items.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[items[i],items[j]]=[items[j],items[i]];}return items;}
function startOfflinePractice(winningTeam=null,preserve=false){
 offlineMode=true;document.body.classList.add('offline-game');clearTimeout(botTimer);localHistory=[];mySeat=0;myName=($('playerName').value||'لاعب').trim().slice(0,18)||'أنت';roomCode='OFFLINE';
 const previous=preserve&&state?.game?state.game:null;
 const pile=shuffled(Array.from({length:28},(_,i)=>{let id=0;for(let a=0;a<=6;a++)for(let b=a;b<=6;b++){if(id++===i)return {id:String(i),a,b};}}));
 const hands=[[],[],[],[]];for(let n=0;n<7;n++)for(let s=0;s<4;s++)hands[s].push(pile.pop());
 let start=0;
 if(winningTeam===0||winningTeam===1)start=[winningTeam,winningTeam+2][Math.floor(Math.random()*2)];
 else start=hands.findIndex(h=>h.some(t=>t.a===6&&t.b===6));
 const board=[];let ends=null;
 state={code:'OFFLINE',yourSeat:0,hostSeat:0,status:'playing',rules:{maxPip:6,handSize:7,targetScore:100,allowDraw:false},players:[{name:myName,connected:true},{name:'لاعب آلي 1',connected:true},{name:'لاعب آلي 2',connected:true},{name:'لاعب آلي 3',connected:true}],game:{hands,handCounts:hands.map(h=>h.length),board,anchorTileId:null,current:start,ends,scores:previous?[...previous.scores]:[0,0],boneyard:[],boneyardCount:0,passes:0,lastAction:preserve?'الفريق الفائز يبدأ الجولة بحجر من اختياره':'الجولة الأولى تبدأ بحجر 6-6',round:previous?previous.round+1:1}};
 chatMine=[];$('connectionText').textContent='وضع أوفلاين';$('connectionDot').parentElement.classList.remove('online');
 $('chatMessages').innerHTML='<div class="chat-empty">الدردشة غير متاحة في وضع الأوفلاين</div>';$('chatInput').disabled=true;$('chatForm').querySelector('button').disabled=true;
 $('micBtn').disabled=true;$('speakerBtn').disabled=true;$('chatToggle').disabled=true;$('voiceStatus').textContent='الصوت غير متاح دون إنترنت';$('chatPanel').classList.add('hidden');
 show('game');renderGame(state);runOfflineBots();
}
function localMove(seat,tileId,side){
 const g=state.game,hand=g.hands[seat],idx=hand.findIndex(t=>t.id===String(tileId));if(idx<0)return false;
 if(seat===0)localHistory.push(JSON.stringify(state));const tile=hand[idx];let placed;
 if(!g.ends){placed={...tile,left:tile.a,right:tile.b};g.board.push(placed);g.anchorTileId=placed.id;g.ends={left:tile.a,right:tile.b};}
 else if(side==='left'){if(tile.a===g.ends.left)placed={...tile,left:tile.b,right:tile.a};else if(tile.b===g.ends.left)placed={...tile,left:tile.a,right:tile.b};else return false;g.board.unshift(placed);g.ends.left=placed.left;}
 else {if(tile.a===g.ends.right)placed={...tile,left:tile.a,right:tile.b};else if(tile.b===g.ends.right)placed={...tile,left:tile.b,right:tile.a};else return false;g.board.push(placed);g.ends.right=placed.right;}
 hand.splice(idx,1);g.handCounts=g.hands.map(h=>h.length);g.passes=0;g.lastAction=state.players[seat].name+' لعب قطعة';
 if(!hand.length){g.roundWinner=seat%2;g.lastAction+=' وأنهى أحجاره!';finishOfflineRound();}
 else g.current=(seat+1)%4;
 renderGame(state);return true;
}
function finishOfflineRound(){
 const g=state.game,totals=[0,0];
 g.hands.forEach((h,s)=>totals[s%2]+=h.reduce((n,t)=>n+t.a+t.b,0));
 let winner=g.roundWinner;
 if(winner!==0&&winner!==1)winner=totals[0]===totals[1]?-1:(totals[0]<totals[1]?0:1);
 const points=winner<0?0:g.hands.reduce((sum,h,s)=>sum+(s%2===winner?0:h.reduce((n,t)=>n+t.a+t.b,0)),0);
 g.roundWinner=winner;g.roundPoints=points;g.scores[winner>=0?winner:0]+=points;
 g.revealedHands=[null,null,null,null];
 if(winner>=0)g.hands.forEach((h,s)=>{if(s%2!==winner)g.revealedHands[s]=h.map(t=>({...t}));});
 state.status=winner>=0&&g.scores[winner]>=state.rules.targetScore?'finished':'round-over';
 if(state.status==='finished')g.winner=winner;
}
function runOfflineBots(){
 clearTimeout(botTimer);if(!offlineMode||state?.status!=='playing'||state.game.current===0)return;
 botTimer=setTimeout(()=>{
  if(!offlineMode||state?.status!=='playing')return;
  const g=state.game,seat=g.current,hand=g.hands[seat];let options=[];
  hand.forEach(t=>{if(!g.ends){if(g.round!==1||(t.a===6&&t.b===6))options.push({t,side:'right'});}else{if(t.a===g.ends.left||t.b===g.ends.left)options.push({t,side:'left'});if(t.a===g.ends.right||t.b===g.ends.right)options.push({t,side:'right'});}});
  if(options.length){const pick=options[Math.floor(Math.random()*options.length)];localMove(seat,pick.t.id,pick.side);}
  else {g.passes++;g.lastAction=state.players[seat].name+' مرّر الدور';g.current=(seat+1)%4;if(g.passes>=4){finishOfflineRound();}renderGame(state);}
  if(state.status==='playing'&&g.current!==0)runOfflineBots();
 },850);
}

function renderChat(){const box=$('chatMessages');box.innerHTML=chatMine.map(m=>`<div class="chat-message ${m.seat===mySeat?'mine':''}"><small>${esc(m.name)}</small>${esc(m.text)}</div>`).join('')||'<div class="chat-empty">ابدأ الحديث مع فريقك 👋</div>';box.scrollTop=box.scrollHeight;}
$('offlineBtn').onclick=startOfflinePractice;
$('createBtn').onclick=()=>{offlineMode=false;clearTimeout(botTimer);$('chatInput').disabled=false;$('chatForm').querySelector('button').disabled=false;$('micBtn').disabled=false;$('speakerBtn').disabled=false;$('chatToggle').disabled=false;myName=($('playerName').value||'لاعب').trim().slice(0,18);socket.emit('room:create',{name:myName,rules:{maxPip:6,handSize:7,targetScore:100,allowDraw:true}});};
$('joinBtn').onclick=()=>{offlineMode=false;document.body.classList.remove('offline-game');$('chatInput').disabled=false;$('chatForm').querySelector('button').disabled=false;$('micBtn').disabled=false;$('speakerBtn').disabled=false;$('chatToggle').disabled=false;myName=($('playerName').value||'لاعب').trim().slice(0,18);const code=$('roomCode').value.trim().toUpperCase(),s=savedSession();socket.emit('room:join',{name:myName,code,token:s?.code===code?s.token:undefined});};
$('copyCode').onclick=async()=>{try{await navigator.clipboard.writeText(roomCode);toast('تم نسخ رمز الغرفة');}catch{toast('رمز الغرفة: '+roomCode);}};
$('startBtn').onclick=()=>{socket.emit('game:start');};
$('rotateBtn')?.addEventListener('click',requestLandscape);
window.addEventListener('resize',updateGameOrientation);
window.addEventListener('orientationchange',updateGameOrientation);
$('maxPip').onchange=$('handSize').onchange=$('targetScore').onchange=$('allowDraw').onchange=()=>socket.emit('room:rules',{maxPip:$('maxPip').value,handSize:$('handSize').value,targetScore:$('targetScore').value,allowDraw:$('allowDraw').value});

function confirmLeaveGame(){
 if(document.getElementById('leaveConfirm'))return;
 const box=document.createElement('div');box.id='leaveConfirm';box.className='result-overlay';
 box.innerHTML='<div class="result-card"><h3>مغادرة المباراة؟</h3><p>هل أنت متأكد أنك تريد الخروج من المباراة؟</p><div class="result-actions"><button id="cancelLeave" class="btn ghost">إلغاء</button><button id="confirmLeave" class="btn primary">خروج</button></div></div>';
 document.body.appendChild(box);
 $('cancelLeave').onclick=()=>box.remove();
 $('confirmLeave').onclick=()=>{box.remove();leaveCurrentGame();};
}
function leaveCurrentGame(){
 if(offlineMode){clearTimeout(botTimer);document.body.classList.remove('offline-game');show('home');return;}
 socket.emit('room:leave');const s=savedSession();if(s)writeSession(state?.status==='waiting'?null:{...s,left:true});
 toast('غادرت المباراة');setTimeout(()=>location.reload(),500);
}
$('chatToggle').onclick=()=>$('chatPanel').classList.toggle('hidden');
$('chatClose').onclick=()=>$('chatPanel').classList.add('hidden');
$('leaveGame').onclick=confirmLeaveGame;
$('leftTarget').onclick=()=>playAtSide('left');
$('rightTarget').onclick=()=>playAtSide('right');
$('hand').onclick=e=>{
 const el=e.target.closest('[data-tile]');if(!el||!state||state.game.current!==mySeat)return;
 const id=el.dataset.tile,tile=(state.game.hands[mySeat]||[]).find(x=>x.id===id);if(!tile)return;
 const ends=state.game.ends;
 if(!ends){if(state.game.round===1&&(tile.a!==6||tile.b!==6)){toast('الجولة الأولى تبدأ بحجر 6-6 فقط.');return;}clearSideTargets();if(offlineMode){localMove(mySeat,id,'right');runOfflineBots();}else socket.emit('game:play',{tileId:id,side:'right'});return;}
 const l=tile.a===ends.left||tile.b===ends.left,r=tile.a===ends.right||tile.b===ends.right;
 if(l&&r)showSideTargets(id);
 else if(l){clearSideTargets();if(offlineMode){localMove(mySeat,id,'left');runOfflineBots();}else socket.emit('game:play',{tileId:id,side:'left'});}
 else if(r){clearSideTargets();if(offlineMode){localMove(mySeat,id,'right');runOfflineBots();}else socket.emit('game:play',{tileId:id,side:'right'});}
 else toast('هذا الحجر لا يناسب أي طرف.');
};
$('passBtn').onclick=()=>{
 if(!state||state.game.current!==mySeat)return;
 if(offlineMode){const g=state.game;const can=g.hands[mySeat].some(t=>g.ends&&[t.a,t.b].some(n=>n===g.ends.left||n===g.ends.right));if(!can){g.passes++;g.current=(mySeat+1)%4;g.lastAction=myName+' مرّر الدور';if(g.passes>=4)finishOfflineRound();renderGame(state);runOfflineBots();}}
 else socket.emit('game:pass');
};
$('chatForm').onsubmit=e=>{e.preventDefault();const text=$('chatInput').value.trim();if(text){socket.emit('chat:send',{text});$('chatInput').value='';}};
$('leaveLobby').onclick=()=>{socket.emit('room:leave');writeSession(null);show('home');};
