const socket=io(),$=id=>document.getElementById(id);
let me=null,room=null,state=null,hand=[],selected=null,selectedTarget=null,isHost=false,roomMode="podkidnoy",emojiTimers={};
const params=new URLSearchParams(location.search);
// Windows 7-inspired terminal startup sequence.
(()=>{
 const intro=$("bootIntro"),lines=$("bootLines");
 if(!intro||!lines)return;
 const messages=["BOOT SEQUENCE STARTED","LOADING CARD ENGINE ........ OK","CONNECTING TO GAME SERVER ... READY","RESTORING TABLE INTERFACE ... OK","AERO GLASS SESSION .......... ACTIVE"];
 let i=0;
 const tick=()=>{if(i<messages.length){const row=document.createElement("div");row.textContent=`> ${messages[i++]}`;lines.append(row);setTimeout(tick,390);}else{setTimeout(()=>{const shards=intro.querySelector(".boot-shards");if(shards&&!shards.children.length)shapesFor(shards);intro.classList.add("boot-crack");setTimeout(()=>intro.remove(),1250);},420);}};
 const shapesFor=(host)=>{const shapes=["polygon(0 0,100% 0,72% 45%,35% 32%)","polygon(0 0,35% 32%,48% 100%,0 76%)","polygon(100% 0,100% 72%,48% 100%,72% 45%)","polygon(35% 32%,72% 45%,48% 100%)","polygon(0 76%,48% 100%,100% 72%,100% 100%,0 100%)","polygon(72% 45%,100% 0,100% 72%)"];shapes.forEach((shape,n)=>{const shard=document.createElement("i");shard.className="glass-shard";shard.style.clipPath=shape;shard.style.setProperty("--shard-x",`${(n%3-1)*180}px`);shard.style.setProperty("--shard-y",`${(n<3?-1:1)*180}px`);shard.style.setProperty("--shard-r",`${(n%2?1:-1)*28}deg`);host.append(shard);});};
 setTimeout(tick,220);
})();
let token=localStorage.getItem("durakToken")||"",nickSaved=localStorage.getItem("durakNick")||"";
$("nick").value=nickSaved;
function toast(m){$("toast").textContent=m;$("toast").classList.add("show");setTimeout(()=>$("toast").classList.remove("show"),2600);}
function showGame(code){room=code;$("lobby").classList.add("hidden");$("game").classList.remove("hidden");$("roomBadge").classList.remove("hidden");$("roomBadge").textContent=`КОМНАТА ${code}`;$("roomCodeLarge").textContent=code;}
function enter(event,payload){socket.emit(event,payload,res=>{if(res.error){$("lobbyError").textContent=res.error;return;}token=res.token;localStorage.setItem("durakToken",token);localStorage.setItem("durakNick",payload.nick);nickSaved=payload.nick;showGame(res.code);isHost=!!res.host;history.replaceState({},"",`/?room=${res.code}`);$("copyInvite").dataset.url=`${location.origin}/?room=${res.code}`;$("startMode").value=payload.mode||roomMode;});}
function payload(){return {nick:$("nick").value.trim(),token,mode:$("mode").value};}
$("createBtn").onclick=()=>{const p=payload();$("lobbyError").textContent="";enter("createRoom",p);};
$("soloBtn").onclick=()=>{const p=payload();$("lobbyError").textContent="";enter("createSolo",{...p,bots:2});};
$("joinBtn").onclick=()=>{const p=payload();enter("joinRoom",{...p,code:$("roomCode").value});};
$("refreshRooms").onclick=()=>socket.emit("listRooms");
$("copyInvite").onclick=async()=>{try{await navigator.clipboard.writeText($("copyInvite").dataset.url||location.href);toast("Ссылка скопирована");}catch{toast("Не удалось скопировать ссылку");}};
$("startBtn").onclick=()=>socket.emit("startGame",{mode:$("startMode").value});
$("attackBtn").onclick=()=>{if(selected)socket.emit("attack",{cardId:selected});else toast("Выбери карту");};
$("defendBtn").onclick=()=>{if(!selected)return toast("Выбери карту");const t=selectedTarget||state?.table.find(p=>!p.defend)?.id;if(t)socket.emit("defend",{cardId:selected,targetId:t});};
$("transferBtn").onclick=()=>{if(selected)socket.emit("transfer",{cardId:selected});else toast("Выбери карту для перевода");};
$("takeBtn").onclick=()=>socket.emit("take");
$("voteBtn").onclick=()=>socket.emit("voteFinish");
$("leaveBtn").onclick=()=>$("confirmExit").classList.remove("hidden");
$("minimizeWindow").onclick=()=>$("gameWindow").classList.toggle("window-minimized");
$("maximizeWindow").onclick=()=>$("gameWindow").classList.toggle("window-maximized");
$("closeWindow").onclick=()=>$("leaveBtn").click();
$("gameWindow").querySelector(".window-titlebar").ondblclick=e=>{if(!e.target.closest(".window-controls"))$("gameWindow").classList.toggle("window-maximized");};
$("cancelExit").onclick=()=>$("confirmExit").classList.add("hidden");
$("confirmExitBtn").onclick=()=>socket.emit("leaveRoom");
$("emojiBtn").onclick=()=>{
 const picker=$("emojiPicker");
 const opening=picker.classList.contains("hidden");
 picker.classList.toggle("hidden");
 if(opening) positionEmojiMenu();
};
document.addEventListener("click",e=>{
 if(!$("emojiPicker").contains(e.target)&&e.target!==$("emojiBtn"))$("emojiPicker").classList.add("hidden");
});
function positionEmojiMenu(){
 const picker=$("emojiPicker"),items=picker.querySelectorAll(".emoji-choice");
 const size=220,cx=size/2,cy=size/2,radius=82;
 items.forEach((b,i)=>{
   const a=(-Math.PI/2)+(Math.PI*2*i/items.length);
   b.style.left=`${cx+Math.cos(a)*radius-19}px`;
   b.style.top=`${cy+Math.sin(a)*radius-19}px`;
 });
}
const emojis=["😂","😎","😭","🤡","🔥","👏","💀","❤️","👍","🤔","😡","🃏"];
$("emojiPicker").innerHTML=emojis.map(e=>`<button type="button" class="emoji-choice">${e}</button>`).join("");
$("emojiPicker").querySelectorAll("button").forEach(b=>b.onclick=()=>{socket.emit("emoji",b.textContent);$("emojiPicker").classList.add("hidden");});
$("chatForm").onsubmit=e=>{e.preventDefault();const t=$("chatInput").value.trim();if(t)socket.emit("chat",t);$("chatInput").value="";};
socket.on("connect",()=>{socket.emit("listRooms");if(token&&params.get("room"))socket.emit("joinRoom",{code:params.get("room"),nick:nickSaved||$("nick").value||"Игрок",token},res=>{if(!res.error){isHost=!!res.host;showGame(res.code);$("copyInvite").dataset.url=`${location.origin}/?room=${res.code}`;}});});
socket.on("roomList",rooms=>{$("roomList").innerHTML=rooms.length?rooms.map(r=>`<button class="room-row" data-code="${r.code}"><span><b>${r.host}</b><small>${r.code} · ${r.mode==="perevodnoy"?"Переводной":"Подкидной"}</small></span><strong>${r.players}/6</strong><em>Войти →</em></button>`).join(""):'<span class="muted">Открытых комнат пока нет. Создай свою!</span>'; $("roomList").querySelectorAll("button").forEach(b=>b.onclick=()=>{const p=payload();enter("joinRoom",{...p,code:b.dataset.code});});});
socket.on("leftRoom",()=>{state=null;room=null;me=null;history.replaceState({},"", "/");$("game").classList.add("hidden");$("lobby").classList.remove("hidden");$("roomBadge").classList.add("hidden");$("confirmExit").classList.add("hidden");socket.emit("listRooms");});
socket.on("roomClosed",()=>{toast("Комната закрыта администратором");$("leaveBtn").click();});
socket.on("notice",toast);
socket.on("chat",m=>{const el=document.createElement("div");el.className=`chat-line ${m.system?"system":""}`;const b=document.createElement("b"),t=document.createElement("span");b.textContent=m.nick;t.textContent=m.text;el.append(b,t);$("chatMessages").append(el);$("chatMessages").scrollTop=$("chatMessages").scrollHeight;});
socket.on("emoji",m=>{const node=document.querySelector(`[data-player="${m.playerId}"]`);if(!node)return;let bubble=node.querySelector(".emoji-bubble");if(!bubble){bubble=document.createElement("span");bubble.className="emoji-bubble";node.append(bubble);}bubble.textContent=m.emoji;bubble.classList.remove("emoji-pop");void bubble.offsetWidth;bubble.classList.add("emoji-pop");clearTimeout(emojiTimers[m.playerId]);emojiTimers[m.playerId]=setTimeout(()=>bubble.remove(),2300);});
socket.on("state",s=>{state=s;me=s.you;hand=s.hand||[];roomMode=s.mode||"podkidnoy";if(!room)showGame(params.get("room")||"");render();});
function cardHTML(c,extra="",drag=false){
 const red=c.joker?c.color==="red":["♥","♦"].includes(c.suit);
 const court=["J","Q","K"].includes(c.rank),sn=({"♠":"spades","♥":"hearts","♦":"diamonds","♣":"clubs"})[c.suit];
 const art=c.joker?`<span class="joker-art ${c.color}"><b>🃏</b><i>${c.color==="red"?"★":"♠"}</i></span>`:court?`<span class="court-art" style="background-image:url('/cards/${c.rank.toLowerCase()}-${sn}.webp')"></span>`:"";
 const rank=c.joker?"★":c.rank,suit=c.joker?"🃏":c.suit;
 return `<div class="playing-card ${red?"red":""} ${court?"court-card":""} ${c.joker?"joker-card":""} ${extra}" data-card="${c.id}" ${drag?'draggable="true"':""}><span class="card-rank">${rank}</span><strong class="card-suit">${suit}</strong>${art}<small>${rank}${suit}</small></div>`;
}
function sendCard(id){if(!state||!id)return;if(me===state.defender){const target=selectedTarget||state.table.find(p=>!p.defend)?.id;if(!target)return toast("Нет непокрытой карты");socket.emit("defend",{cardId:id,targetId:target});}else socket.emit("attack",{cardId:id});selected=null;selectedTarget=null;}
function wireDrag(){document.querySelectorAll("#hand .playing-card").forEach(c=>{c.addEventListener("dragstart",e=>{selected=c.dataset.card;e.dataTransfer.setData("text/plain",selected);$("tableArea").classList.add("drop-ready");});c.addEventListener("dragend",()=>$("tableArea").classList.remove("drop-ready","drop-hover"));});}
$("tableArea").ondragover=e=>{e.preventDefault();$("tableArea").classList.add("drop-hover");};
$("tableArea").ondragleave=e=>{if(!$("tableArea").contains(e.relatedTarget))$("tableArea").classList.remove("drop-hover");};
$("tableArea").ondrop=e=>{e.preventDefault();$("tableArea").classList.remove("drop-ready","drop-hover");sendCard(e.dataTransfer.getData("text/plain"));};
function render(){
 if(!state)return;
 $("deckCount").textContent=state.deckCount;$("trumpBadge").textContent=`Козырь ${state.trump||"—"}`;$("handCount").textContent=`${hand.length} карт`;
 $("pauseNotice").classList.toggle("hidden",!state.paused);
 const players=$("players");players.innerHTML="";
 const total=state.players.length;
 const myIndex=Math.max(0,state.players.findIndex(p=>p.id===me));
 const others=state.players.filter(p=>p.id!==me);
 const seatPositions=new Map();
 seatPositions.set(me,{x:50,y:88});
 if(others.length===1) seatPositions.set(others[0].id,{x:50,y:20});
 else if(others.length===2){
   seatPositions.set(others[0].id,{x:21,y:53});
   seatPositions.set(others[1].id,{x:79,y:53});
 } else {
   others.forEach((p,i)=>{
     const angle=(205+(130*i/Math.max(1,others.length-1)))*Math.PI/180;
     seatPositions.set(p.id,{x:50+43*Math.cos(angle),y:50+37*Math.sin(angle)});
   });
 }
 state.players.forEach((p,i)=>{const pos=seatPositions.get(p.id)||{x:50,y:50};const x=pos.x,y=pos.y;const el=document.createElement("div");el.className=`seat ${p.id===me?"self":""} ${p.id===state.turn?"active":""}`;el.dataset.player=p.id;const connected=state.connected?.find(c=>c.id===p.id)?.connected!==false;el.style.left=`${x}%`;el.style.top=`${y}%`;const role=p.id===me?"ТЫ":p.id===state.defender?"ЗАЩИЩАЕТСЯ":p.id===state.attacker?"АТАКУЕТ":p.id===state.turn?"ХОДИТ":"ОЖИДАЕТ";el.innerHTML=`<span class="seat-name">${role}</span><span class="seat-count">${p.count} карт ${connected?"":"· нет связи"}</span>`;players.append(el);});
 $("waitingPlayers").innerHTML=state.players.map(p=>`<div class="waiting-player"><span>${escapeHTML(p.nick)}</span><b>${p.count} карт</b></div>`).join("");
 $("startBtn").style.display=state.phase==="waiting"&&isHost?"block":"none";$("startModeLabel").style.display=state.phase==="waiting"&&isHost?"block":"none";
 $("hand").innerHTML=hand.map((c,i)=>{const mid=(hand.length-1)/2,d=i-mid,angle=hand.length>1?d*Math.min(5.2,27/hand.length):0,lift=Math.abs(d)*Math.min(3.2,18/Math.max(1,hand.length));return `<div class="hand-slot" style="--fan-angle:${angle}deg;--fan-lift:${lift}px;--card-z:${selected===c.id?100:i+1}">${cardHTML(c,selected===c.id?"selected":"",true)}</div>`;}).join("");
 document.querySelectorAll("#hand .playing-card").forEach(el=>el.onclick=()=>{selected=selected===el.dataset.card?null:el.dataset.card;render();});
 $("tableCards").innerHTML=state.table.length?state.table.map(p=>`<div class="card-pair ${selectedTarget===p.id?"target-selected":""}" data-pair="${p.id}">${cardHTML(p.attack,"played-card")}${p.defend?cardHTML(p.defend,"defense-card played-card"):""}</div>`).join(""):'<span class="empty-table">Перетащи карту сюда</span>';
 document.querySelectorAll(".card-pair").forEach(el=>el.onclick=()=>{const p=state.table.find(x=>x.id===el.dataset.pair);if(p&&!p.defend&&me===state.defender){selectedTarget=p.id;render();}});
 wireDrag();$("trumpCard").innerHTML=state.trump?`<div class="trump-label">КОЗЫРЬ</div><div class="mini-card">${state.trump}</div>`:"";
 const defender=me===state.defender,attacker=me!==state.defender&&state.players.some(p=>p.id===me),all=state.table.length&&state.table.every(p=>p.defend),eligible=state.players.filter(p=>p.id!==state.defender&&p.count>0),voted=eligible.every(p=>state.votes?.[p.id]);
 $("attackBtn").disabled=!selected||!attacker||state.phase!=="playing"||state.paused;
 $("defendBtn").disabled=!selected||!defender||state.phase!=="playing"||state.paused;
 $("transferBtn").classList.toggle("hidden",roomMode!=="perevodnoy");$("transferBtn").disabled=!selected||!defender||!state.table.length||state.table.some(p=>p.defend)||state.paused;
 $("takeBtn").disabled=!defender||!state.table.length||state.paused;
 $("voteBtn").disabled=!all||defender||!!state.votes?.[me]||state.paused;$("voteBtn").textContent=state.votes?.[me]?"Голос учтён ✓":`Бито (${eligible.filter(p=>state.votes?.[p.id]).length}/${eligible.length})`;
 $("status").textContent=state.paused?"Матч на паузе":state.phase==="waiting"?"Ожидание игроков":state.phase==="finished"?"Игра окончена":defender?"Твоя очередь защищаться":me===state.attacker?"Твоя очередь атаковать":"Ход другого игрока";
 $("gameMessage").textContent=state.paused?"ПАУЗА · ждём подключения игрока":state.phase==="waiting"?"ОЖИДАНИЕ ИГРОКОВ":state.phase==="finished"?(state.loser===me?"ИГРА ОКОНЧЕНА · ТЫ ДУРАК":"ИГРА ОКОНЧЕНА · ПОБЕДА"):`${roomMode==="perevodnoy"?"ПЕРЕВОДНОЙ":"ПОДКИДНОЙ"}  •  АТАКУЕТ: ${nickOf(state.attacker)}  •  ЗАЩИЩАЕТСЯ: ${nickOf(state.defender)}${all?"  •  ЖДЁМ «БИТО»":""}`;
}
function nickOf(id){return state?.players.find(p=>p.id===id)?.nick||"—";}
function escapeHTML(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
