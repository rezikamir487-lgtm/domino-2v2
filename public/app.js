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
 return points.map(([x,y])=>'<circle cx="'+(offset+15+x*15)+'" cy="'+(10+y*20)+'" r="4.4"/>').join('');
}
function dominoHTML(tile, cls='', selectable=false){
 const id='domino-clip-'+(++dominoRenderId);
 const classes=['domino',cls,(tile.a===tile.b?'double':'')].filter(Boolean).join(' ');
 return `<div class="${classes}" ${selectable?`data-tile="${tile.id}" draggable="true"`:''}><svg class="domino-art" viewBox="0 0 120 60" role="img" aria-label="${tile.a} إلى ${tile.b}"><defs><clipPath id="${id}"><rect x="1" y="1" width="118" height="58" rx="5"/></clipPath></defs><g clip-path="url(#${id})"><rect x="1" y="1" width="118" height="58" rx="5" fill="#f4ecd9"/><g fill="#172333">${pipHTML(tile.a,0)}${pipHTML(tile.b,60)}</g><path d="M60 2V58" stroke="#9d927e" stroke-width="2"/></g><rect x="1" y="1" width="118" height="58" rx="5" fill="none" stroke="#a99b80" stroke-width="2"/></svg></div>`;
}
function requestLandscape(){document.body.classList.remove('landscape-emulated');}
