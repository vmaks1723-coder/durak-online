const express=require("express"),http=require("http"),crypto=require("crypto"),path=require("path");
const {Server}=require("socket.io");
const {publicState,startGame,playAttack,playDefense,playTransfer,takeCards,finishAttack,voteFinish}=require("./src/game");
const app=express(),server=http.createServer(app),io=new Server(server);
const PORT=process.env.PORT||3000,rooms=new Map(),ADMIN_KEY=process.env.ADMIN_KEY||"";
app.use(express.static(path.join(__dirname,"public")));
app.get("/health",(_q,r)=>r.status(200).send("ok"));
app.get("/admin",(_q,r)=>r.sendFile(path.join(__dirname,"public","admin.html")));
app.get("*",(_q,r)=>r.sendFile(path.join(__dirname,"public","index.html")));
function makeCode(){return crypto.randomBytes(3).toString("hex").toUpperCase();}
function clientIP(s){const forwarded=s.handshake.headers["x-forwarded-for"];return String(forwarded||s.handshake.address||"").split(",")[0].trim().replace(/^::ffff:/,"");}
function emitRoom(room){
 const base=room.game?publicState(room.game):{players:room.players.map(p=>({id:p.id,nick:p.nick,count:0})),deckCount:38,trump:null,trumpCard:null,table:[],attacker:null,defender:null,turn:null,phase:"waiting",winner:null,loser:null,mode:room.mode,votes:{}};
 for(const p of room.players){const s=io.sockets.sockets.get(p.socketId);if(s)s.emit("state",{...base,you:p.id,hand:room.game?.hands[p.id]||[],paused:!!room.paused,hostId:room.hostId,connected:room.players.map(x=>({id:x.id,connected:!!x.connected}))});}
}
function roomBySocket(s){return s.data.room?rooms.get(s.data.room):null;}
function playerFor(r,s){return r?.players.find(p=>p.id===s.data.playerId);}
function notice(s,m){s.emit("notice",m);}
function attach(r,s,p){p.socketId=s.id;p.connected=true;p.ip=clientIP(s);s.data.room=r.code;s.data.playerId=p.id;s.join(r.code);}
function refreshPause(r){if(r.game&&r.game.phase==="playing"){r.paused=r.players.some(p=>!p.isBot&&!p.connected);if(r.paused&&!r.pauseAnnounced){io.to(r.code).emit("chat",{nick:"Система",text:"Игрок отключился. Матч приостановлен до его возвращения.",system:true});r.pauseAnnounced=true;}if(!r.paused&&r.pauseAnnounced){io.to(r.code).emit("chat",{nick:"Система",text:"Все игроки вернулись. Матч продолжается.",system:true});r.pauseAnnounced=false;}}}
function roomList(){return [...rooms.values()].filter(r=>!r.game&&r.players.length<6).map(r=>({code:r.code,players:r.players.length,max:6,mode:r.mode,host:r.players[0]?.nick||"Игрок"}));}
function emitLists(){io.emit("roomList",roomList());}
function canMove(r,s){if(!r?.game)return false;if(r.paused){notice(s,"Матч на паузе: ждём возвращения отключившегося игрока.");return false;}return true;}
function botPlayer(r,id){return r.players.find(p=>p.id===id&&p.isBot);}
function botDefense(g,id){const h=g.hands[id]||[];for(const p of g.table){if(p.defend)continue;const c=h.find(x=>x.joker||(p.attack.suit===x.suit&&x.value>p.attack.value)||(x.suit===g.trump&&!p.attack.joker&&p.attack.suit!==g.trump));if(c)return {cardId:c.id,targetId:p.id};}return null;}
function botAttack(g,id){const h=g.hands[id]||[];if(!g.table.length)return h.slice().sort((a,b)=>a.value-b.value)[0];const ranks=new Set(g.table.flatMap(p=>[p.attack.rank,p.defend?.rank].filter(Boolean)));return h.find(c=>ranks.has(c.rank));}
function scheduleBots(r,delay=850){
 clearTimeout(r.botTimer);if(!r.game||r.game.phase!=="playing"||r.paused)return;
 r.botTimer=setTimeout(()=>{const g=r.game;if(!g||r.paused||g.phase!=="playing")return;
  const d=botPlayer(r,g.defender);
  if(d&&g.table.length){const m=botDefense(g,d.id);try{if(m)playDefense(g,d.id,m.cardId,m.targetId);else takeCards(g,d.id);}catch(e){console.error(e.message);}emitRoom(r);scheduleBots(r);return;}
  if(g.table.length&&g.table.every(p=>p.defend)){
   const eligible=g.players.map(p=>p.id).filter(id=>id!==g.defender&&(g.hands[id]||[]).length);
   const b=eligible.find(id=>botPlayer(r,id)&&!g.votes?.[id]);
   if(b){try{voteFinish(g,b);}catch(e){}emitRoom(r);scheduleBots(r);return;}
   return;
  }
  const a=botPlayer(r,g.attacker);
  if(a&&!g.table.length){const c=botAttack(g,a.id);if(c){try{playAttack(g,a.id,c.id);}catch(e){}}emitRoom(r);scheduleBots(r);return;}
  const thrower=r.players.find(p=>p.isBot&&p.id!==g.defender&&(g.hands[p.id]||[]).some(c=>g.table.some(t=>t.attack.rank===c.rank||t.defend?.rank===c.rank)));
  if(g.table.length&&thrower&&g.table.every(p=>!p.defend)&&g.table.length<6&&g.table.length<(g.hands[g.defender]||[]).length){const c=botAttack(g,thrower.id);if(c)try{playAttack(g,thrower.id,c.id);}catch(e){}emitRoom(r);scheduleBots(r);}
 },delay);
}
io.on("connection",s=>{
 s.on("listRooms",()=>s.emit("roomList",roomList()));
 s.on("createSolo",({nick,token,bots=2,mode="podkidnoy"}={},cb=()=>{})=>{
  nick=String(nick||"").trim().slice(0,18);if(!nick)return cb({error:"Введи ник."});
  const human={id:crypto.randomUUID(),token:token||crypto.randomUUID(),nick,socketId:s.id,connected:true,ip:clientIP(s)};
  const ps=[human];for(let i=1;i<=Math.max(1,Math.min(5,Number(bots)||2));i++)ps.push({id:crypto.randomUUID(),token:"bot-"+crypto.randomUUID(),nick:"Бот "+i,connected:true,isBot:true});
  let code;do{code=makeCode();}while(rooms.has(code));const r={code,players:ps,game:null,chat:[],mode,solo:true,paused:false};
  rooms.set(code,r);attach(r,s,human);r.game=startGame(ps,mode);cb({code,token:human.token,solo:true});emitRoom(r);emitLists();scheduleBots(r,1000);
 });
 s.on("createRoom",({nick,token,mode="podkidnoy"}={},cb=()=>{})=>{
  nick=String(nick||"").trim().slice(0,18);if(!nick)return cb({error:"Введи ник."});
  let code;do{code=makeCode();}while(rooms.has(code));
  const p={id:crypto.randomUUID(),token:token||crypto.randomUUID(),nick,connected:true,ip:clientIP(s)};
  const r={code,hostId:p.id,players:[p],game:null,chat:[],mode,paused:false};rooms.set(code,r);attach(r,s,p);cb({code,token:p.token,host:true});emitRoom(r);emitLists();
 });
 s.on("joinRoom",({code,nick,token}={},cb=()=>{})=>{
  code=String(code||"").trim().toUpperCase();nick=String(nick||"").trim().slice(0,18);const r=rooms.get(code);if(!r)return cb({error:"Комната не найдена."});if(!nick)return cb({error:"Введи ник."});
  let p=token&&r.players.find(x=>x.token===token&&!x.isBot);
  if(!p){const matches=r.players.filter(x=>!x.connected&&!x.isBot&&x.ip===clientIP(s));if(matches.length===1)p=matches[0];}
  if(p){attach(r,s,p);refreshPause(r);cb({code,token:p.token,reconnected:true,host:r.hostId===p.id});emitRoom(r);scheduleBots(r);return;}
  if(r.game)return cb({error:"Игра уже началась. Новые игроки не принимаются."});if(r.players.length>=6)return cb({error:"В комнате уже 6 игроков."});
  p={id:crypto.randomUUID(),token:crypto.randomUUID(),nick,connected:true,ip:clientIP(s)};r.players.push(p);attach(r,s,p);cb({code,token:p.token,host:r.hostId===p.id});emitRoom(r);emitLists();io.to(code).emit("chat",{nick:"Система",text:`${nick} присоединился к комнате.`,system:true});
 });
 s.on("startGame",({mode}={})=>{const r=roomBySocket(s);if(!r)return;if(r.hostId!==s.data.playerId)return notice(s,"Начать игру может создатель комнаты.");if(r.players.length<2)return notice(s,"Для игры нужно минимум 2 игрока.");r.mode=mode||r.mode;r.game=startGame(r.players,r.mode);r.paused=false;emitRoom(r);emitLists();scheduleBots(r);});
 s.on("attack",({cardId}={})=>{const r=roomBySocket(s);if(!canMove(r,s))return;try{playAttack(r.game,s.data.playerId,cardId);emitRoom(r);scheduleBots(r);}catch(e){notice(s,e.message);}});
 s.on("defend",({cardId,targetId}={})=>{const r=roomBySocket(s);if(!canMove(r,s))return;try{playDefense(r.game,s.data.playerId,cardId,targetId);emitRoom(r);scheduleBots(r);}catch(e){notice(s,e.message);}});
 s.on("transfer",({cardId}={})=>{const r=roomBySocket(s);if(!canMove(r,s))return;try{playTransfer(r.game,s.data.playerId,cardId);emitRoom(r);scheduleBots(r);}catch(e){notice(s,e.message);}});
 s.on("take",()=>{const r=roomBySocket(s);if(!canMove(r,s))return;try{takeCards(r.game,s.data.playerId);emitRoom(r);scheduleBots(r);}catch(e){notice(s,e.message);}});
 s.on("voteFinish",()=>{const r=roomBySocket(s);if(!canMove(r,s))return;try{voteFinish(r.game,s.data.playerId);emitRoom(r);scheduleBots(r);}catch(e){notice(s,e.message);}});
 s.on("finishAttack",()=>{const r=roomBySocket(s);if(!canMove(r,s))return;try{finishAttack(r.game,s.data.playerId);emitRoom(r);scheduleBots(r);}catch(e){notice(s,e.message);}});
 s.on("emoji",emoji=>{const r=roomBySocket(s),p=playerFor(r,s);if(!r||!p||!["😂","😎","😭","🤡","🔥","👏","💀","❤️","👍","🤔","😡","🃏"].includes(emoji))return;io.to(r.code).emit("emoji",{playerId:p.id,emoji});});
 s.on("leaveRoom",()=>{const r=roomBySocket(s),p=playerFor(r,s);if(!r||!p)return;clearTimeout(r.botTimer);r.players=r.players.filter(x=>x.id!==p.id);if(r.hostId===p.id)r.hostId=r.players.find(x=>!x.isBot)?.id;if(r.players.length===0)rooms.delete(r.code);else{if(r.game){r.game.players=r.game.players.filter(x=>x.id!==p.id);delete r.game.hands[p.id];if(r.game.defender===p.id)r.game.defender=r.game.players[0]?.id||null;if(r.game.attacker===p.id)r.game.attacker=r.game.players[0]?.id||null;}emitRoom(r);}s.leave(r.code);s.data.room=null;s.data.playerId=null;emitLists();s.emit("leftRoom");});
 s.on("chat",txt=>{const r=roomBySocket(s),p=playerFor(r,s);txt=String(txt||"").trim().slice(0,300);if(!r||!p||!txt)return;io.to(r.code).emit("chat",{nick:p.nick,text:txt,system:false});});
 s.on("adminAuth",(key,cb=()=>{})=>{if(!ADMIN_KEY||Buffer.byteLength(String(key))!==Buffer.byteLength(ADMIN_KEY)||!crypto.timingSafeEqual(Buffer.from(String(key)),Buffer.from(ADMIN_KEY))){return cb({error:"Неверный ключ администратора или ADMIN_KEY не настроен."});}s.data.admin=true;cb({ok:true,rooms:[...rooms.values()].map(r=>({code:r.code,players:r.players.length,phase:r.game?.phase||"waiting",mode:r.mode,paused:!!r.paused}))});});
 s.on("adminRefresh",cb=>{if(!s.data.admin)return;cb([...rooms.values()].map(r=>({code:r.code,players:r.players.length,phase:r.game?.phase||"waiting",mode:r.mode,paused:!!r.paused})));});
 s.on("adminCloseRoom",code=>{if(!s.data.admin)return;const r=rooms.get(code);if(!r)return;clearTimeout(r.botTimer);io.to(code).emit("chat",{nick:"Администратор",text:"Комната закрыта администратором.",system:true});for(const p of r.players){const ps=io.sockets.sockets.get(p.socketId);if(ps)ps.emit("roomClosed");}rooms.delete(code);emitLists();});
 s.on("disconnect",()=>{const r=roomBySocket(s),p=playerFor(r,s);if(!r||!p)return;p.connected=false;p.socketId=null;p.ip=clientIP(s);refreshPause(r);io.to(r.code).emit("chat",{nick:"Система",text:`${p.nick} отключился. Матч поставлен на паузу до возвращения.`,system:true});emitRoom(r);});
});
setInterval(()=>{for(const [c,r] of rooms)if(r.players.length===0)rooms.delete(c);},60000).unref();
server.listen(PORT,"0.0.0.0",()=>console.log(`Durak running on ${PORT}`));
