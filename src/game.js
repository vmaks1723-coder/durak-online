const SUITS = ["♠", "♥", "♦", "♣"];
const RANKS = ["6", "7", "8", "9", "10", "J", "Q", "K", "A"];
function shuffle(a) { for (let i=a.length-1;i>0;i--) { const j=Math.floor(Math.random()*(i+1)); [a[i],a[j]]=[a[j],a[i]]; } return a; }
function createDeck(withJokers=true, playerCount=2) {
  // A larger room gets additional full decks, so every player can still receive six cards.
  const packs = Math.max(1, Math.ceil((playerCount * 6) / 38));
  const deck = [];
  for (let pack=0; pack<packs; pack++) {
    const suffix = packs > 1 ? `_${pack+1}` : "";
    deck.push(...SUITS.flatMap(suit => RANKS.map((rank,i)=>({
      id:`${rank}${suit}${suffix}`,rank,suit,value:i,joker:false
    }))));
    if (withJokers) deck.push(
      {id:`JOKER_RED${suffix}`,rank:"JOKER",suit:"🃏",color:"red",value:99,joker:true},
      {id:`JOKER_BLACK${suffix}`,rank:"JOKER",suit:"🃏",color:"black",value:100,joker:true}
    );
  }
  return shuffle(deck);
}
function createGame(players, mode="podkidnoy") {
 return {players:players.map(p=>({id:p.id,nick:p.nick})),hands:{},deck:[],trump:null,table:[],attacker:null,defender:null,phase:"playing",turn:null,winner:null,loser:null,mode,votes:{},roundStarted:Date.now()};
}
function startGame(players, mode="podkidnoy") {
 const g=createGame(players,mode); g.deck=createDeck(true, players.length);
 for(const p of players)g.hands[p.id]=[];
 for(let n=0;n<6;n++)for(const p of players)g.hands[p.id].push(g.deck.pop());
 g.trump=g.deck[g.deck.length-1]?.suit||"♠";
 const low=players.map(p=>({id:p.id,card:g.hands[p.id].filter(c=>c.suit===g.trump&&!c.joker).sort((a,b)=>a.value-b.value)[0]})).filter(x=>x.card).sort((a,b)=>a.card.value-b.card.value)[0];
 g.attacker=low?.id||players[0].id; g.defender=nextPlayer(g,g.attacker); g.turn=g.attacker; return g;
}
function nextPlayer(g,id,eligible=null) {
 const i=g.players.findIndex(p=>p.id===id);
 for(let n=1;n<=g.players.length;n++){const p=g.players[(i+n)%g.players.length];if((!eligible||eligible.includes(p.id))&&g.hands[p.id]?.length)return p.id;}
 return null;
}
function activeIds(g){return g.players.filter(p=>g.hands[p.id]?.length).map(p=>p.id);}
function cardById(g,pid,cid){const c=g.hands[pid]?.find(x=>x.id===cid);if(!c)throw Error("Этой карты нет у тебя на руках.");return c;}
function assertPlaying(g){if(!g||g.phase!=="playing")throw Error("Сейчас нельзя ходить.");}
function ranksOnTable(g){return new Set(g.table.flatMap(p=>[p.attack.rank,p.defend?.rank].filter(Boolean)));}
function playAttack(g,pid,cid){
 assertPlaying(g);const c=cardById(g,pid,cid);
 if(pid===g.defender)throw Error("Защищающийся не может подкидывать.");
 if(!g.table.length&&pid!==g.attacker)throw Error("Первую карту кладёт назначенный атакующий.");
 if(g.table.length&&!ranksOnTable(g).has(c.rank))throw Error("Можно подкидывать только карты с рангом, который уже есть на столе.");
 if(!activeIds(g).filter(x=>x!==g.defender).includes(pid))throw Error("Ты не можешь участвовать в этой атаке.");
 if(g.table.length>=6||g.table.length>=g.hands[g.defender].length)throw Error("Больше подкидывать нельзя.");
 g.hands[pid]=g.hands[pid].filter(x=>x.id!==cid);g.table.push({id:cryptoId(),attack:c,defend:null,by:pid});g.votes={};g.turn=g.defender;
}
function beats(a,d,trump){if(d.joker)return true;if(a.joker)return false;if(a.suit===d.suit)return d.value>a.value;return d.suit===trump&&a.suit!==trump;}
function playDefense(g,pid,cid,targetId){
 assertPlaying(g);if(pid!==g.defender)throw Error("Сейчас защищается другой игрок.");
 const pair=g.table.find(p=>p.id===targetId);if(!pair||pair.defend)throw Error("Выбери непокрытую карту атаки.");
 const c=cardById(g,pid,cid);if(!beats(pair.attack,c,g.trump))throw Error("Эта карта не бьёт атакующую.");
 g.hands[pid]=g.hands[pid].filter(x=>x.id!==cid);pair.defend=c;g.votes={};g.turn=g.attacker;
}
function playTransfer(g,pid,cid){
 assertPlaying(g);if(g.mode!=="perevodnoy")throw Error("Перевод доступен только в переводном дураке.");
 if(pid!==g.defender)throw Error("Переводить может только защищающийся.");
 if(!g.table.length||g.table.some(p=>p.defend))throw Error("Перевод возможен до первой отбивки.");
 const c=cardById(g,pid,cid);
 if(!g.table.some(p=>p.attack.rank===c.rank))throw Error("Для перевода нужна карта того же достоинства.");
 const next=nextPlayer(g,pid);
 if(!next||next===g.attacker)throw Error("Некому переводить атаку.");
 g.hands[pid]=g.hands[pid].filter(x=>x.id!==cid);
 g.table.push({id:cryptoId(),attack:c,defend:null,by:pid,transfer:true});
 g.defender=next;g.votes={};g.turn=next;
}
function drawUp(g,firstId){
 const start=Math.max(0,g.players.findIndex(p=>p.id===firstId));const order=g.players.slice(start).concat(g.players.slice(0,start));
 for(const p of order)while(g.hands[p.id].length<6&&g.deck.length)g.hands[p.id].push(g.deck.pop());
}
function takeCards(g,pid){
 assertPlaying(g);if(pid!==g.defender)throw Error("Карты может взять только защищающийся.");if(!g.table.length)throw Error("На столе пока нет карт.");
 for(const p of g.table){g.hands[pid].push(p.attack);if(p.defend)g.hands[pid].push(p.defend);}
 const old=g.defender;g.table=[];g.votes={};drawUp(g,g.attacker);
 g.attacker=nextPlayer(g,old)||activeIds(g)[0];g.defender=nextPlayer(g,g.attacker);g.turn=g.attacker;checkEnd(g);
}
function finishAttack(g,pid){
 assertPlaying(g);if(!g.table.length||g.table.some(p=>!p.defend))throw Error("Сначала нужно отбиться от всех карт.");
 const eligible=activeIds(g).filter(id=>id!==g.defender);
 if(!eligible.every(id=>g.votes[id]))throw Error("Нужно единогласное голосование за «Бито».");
 const old=g.defender;g.table=[];g.votes={};drawUp(g,g.attacker);
 g.attacker=old;if(!g.hands[g.attacker]?.length)g.attacker=nextPlayer(g,g.attacker);
 g.defender=g.attacker?nextPlayer(g,g.attacker):null;g.turn=g.attacker;checkEnd(g);
}
function voteFinish(g,pid){
 assertPlaying(g);if(!g.table.length||g.table.some(p=>!p.defend))throw Error("Сначала отбей все карты.");
 if(pid===g.defender||!activeIds(g).includes(pid))throw Error("За «Бито» голосуют игроки атакующей стороны.");
 g.votes[pid]=true;
 const eligible=activeIds(g).filter(id=>id!==g.defender);
 if(eligible.every(id=>g.votes[id]))finishAttack(g,pid);
}
function checkEnd(g){if(g.deck.length)return;const a=activeIds(g);if(a.length<=1){g.phase="finished";g.loser=a[0]||null;g.winner=a.length?g.players.filter(p=>p.id!==a[0]).map(p=>p.id):g.players.map(p=>p.id);}}
function cryptoId(){return Math.random().toString(36).slice(2,10);}
function publicState(g){
 if(!g)return null;
 return {players:g.players.map(p=>({id:p.id,nick:p.nick,count:g.hands[p.id]?.length||0})),deckCount:g.deck.length,trump:g.trump,trumpCard:g.deck[g.deck.length-1]||null,table:g.table,attacker:g.attacker,defender:g.defender,turn:g.turn,phase:g.phase,winner:g.winner,loser:g.loser,mode:g.mode,votes:g.votes};
}
module.exports={createGame,publicState,startGame,playAttack,playDefense,playTransfer,takeCards,finishAttack,voteFinish};
