const socket = io();
const $ = id => document.getElementById(id);
let currentRoom = null, myRole = null, latestRoom = null, lastResults = null, publicPoliceId = null, countdownHandle = null;
const screens = ["homeScreen","roomScreen","gameScreen","resultsScreen"];
function show(id){ screens.forEach(s => $(s).classList.toggle("active",s===id)); window.scrollTo(0,0); }
function toast(message){ const el=$("toast"); el.textContent=message;el.classList.add("show");clearTimeout(toast.t);toast.t=setTimeout(()=>el.classList.remove("show"),2600); }
function playerName(){
  const value=$("playerName").value.trim().replace(/[<>]/g,"").slice(0,18);
  if(!value){toast("Please enter your player name first.");$("playerName").focus();return null;}
  return value;
}
function validPlayerName(){return !!playerName();}
function runCountdown(elementId, seconds, label, onDone){
  if(countdownHandle) clearInterval(countdownHandle);
  let left=seconds; const el=$(elementId); if(!el)return;
  el.classList.remove("hidden");
  const draw=()=>{el.textContent=label.replace("{s}",left);};
  draw();
  countdownHandle=setInterval(()=>{left--;draw();if(left<=0){clearInterval(countdownHandle);countdownHandle=null;if(onDone)onDone();}},1000);
}
function emitAck(event,data){ return new Promise(resolve=>socket.emit(event,data,resolve)); }
function roleHint(role){ return role.id==="police"?"You must identify the Kallan. Your guess reveals every character.":role.id==="kallan"?"Stay calm. Your identity is hidden from everyone until the Police guesses.":"Keep your identity secret until the Police makes a guess."; }
function enterRoom(result){
  if(!result?.ok){toast(result?.error||"Could not join room.");return;}
  currentRoom=result.code;latestRoom=result.room; $("roomCodeDisplay").textContent=currentRoom;
  renderRoom(result.room);show("roomScreen");
}
$("createBtn").onclick=async()=>{const name=playerName();if(!name)return;enterRoom(await emitAck("room:create",{name,totalRounds:Number($("roundCount").value)}));};
$("joinBtn").onclick=async()=>{const name=playerName();if(!name)return;const code=$("roomCode").value.trim();if(!code)return toast("Enter a room code.");enterRoom(await emitAck("room:join",{name,code}));};
$("randomBtn").onclick=async()=>{const name=playerName();if(!name)return;enterRoom(await emitAck("match:join",{name}));};
$("copyCodeBtn").onclick=async()=>{try{await navigator.clipboard.writeText(currentRoom);toast("Room code copied!");}catch{toast("Your room code is "+currentRoom);}};
function renderRoom(room){
  latestRoom=room;$("roomCodeDisplay").textContent=room.code;$("playerCount").textContent=`${room.players.length}/12`;
  $("roomStatus").textContent=room.status.toUpperCase();
  $("playersGrid").innerHTML="";
  room.players.forEach((p,i)=>{
    const card=document.createElement("div");
    card.className="player-card";
    const avatar=document.createElement("div");
    avatar.className="avatar player-initial";
    const initials=String(p.name||"P").trim().split(/\\s+/).slice(0,2).map(part=>part.charAt(0)).join("").toUpperCase();
    avatar.textContent=initials || "P";
    const details=document.createElement("div");
    details.className="player-details";
    const name=document.createElement("b");
    name.className="player-name";
    name.textContent=p.name || "Player";
    const role=document.createElement("small");
    role.className=p.isHost?"player-badge host-badge":"player-badge";
    role.textContent=p.isHost?"ROOM HOST":"PLAYER";
    details.append(name,role);
    card.append(avatar,details);
    $("playersGrid").append(card);
  });
  const isHost=room.hostId===socket.id;
  $("startBtn").disabled=!isHost||room.players.length<3;
  $("startBtn").textContent=isHost?"Start game":"Waiting for host";
  $("roomHint").textContent=room.players.length<3?`Need ${3-room.players.length} more player(s) to start. Match: ${room.totalRounds} rounds.`:isHost?`Everyone is here. Match: ${room.totalRounds} rounds. Start when ready.`:`Match: ${room.totalRounds} rounds. Waiting for the room host.`;
}
$("startBtn").onclick=async()=>{const r=await emitAck("game:start",{});if(!r.ok)toast(r.error);};
function renderCourt(room){
  $("courtGrid").innerHTML="";$("guessChoices").innerHTML="";
  room.players.forEach(p=>{
    const card=document.createElement("div");card.className="court-card";card.innerHTML='<div class="avatar">❔</div><b></b><small></small>';card.querySelector("b").textContent=p.name;card.querySelector("small").textContent=p.id===publicPoliceId?"👮 POLICE · PUBLIC":"CHARACTER HIDDEN";if(p.id===publicPoliceId)card.classList.add("police-public");$("courtGrid").append(card);
    if(myRole?.id==="police"&&p.id!==socket.id){const b=document.createElement("button");b.className="guess-btn";b.textContent="❔ "+p.name;b.onclick=async()=>{if(!confirm(`Guess ${p.name} as the Kallan? All characters will be revealed.`))return;const r=await emitAck("game:guess",{targetId:p.id});if(!r.ok)toast(r.error);};$("guessChoices").append(b);}
  });
  $("policeControls").classList.toggle("hidden",myRole?.id!=="police");
  $("waitingPolice").classList.toggle("hidden",myRole?.id==="police");
}
socket.on("room:update",room=>{if(room.code!==currentRoom)return;renderRoom(room);if(room.status==="lobby"||room.status==="paused")show("roomScreen");});
socket.on("game:yourRole",data=>{myRole=data.role;$("roundLabel").textContent="ROUND "+data.round;$("myRoleEmoji").textContent=data.role.emoji;$("myRoleName").textContent=data.role.name;$("myRoleHint").textContent=roleHint(data.role);if(latestRoom)renderCourt(latestRoom);});
socket.on("game:policePublic",data=>{publicPoliceId=data.playerId;});
socket.on("game:started",data=>{
  $("roundLabel").textContent="ROUND "+data.round;
  $("roundTimer").classList.remove("hidden");
  runCountdown("roundTimer",20,"⏱ Police has {s} seconds to guess");
  show("gameScreen");if(latestRoom)renderCourt(latestRoom);
});
socket.on("game:paused",data=>toast(data.message));
socket.on("notice",msg=>toast(msg));
socket.on("game:results",data=>{
  lastResults=data;myRole=null;
  $("resultIcon").textContent=data.correct?"🎉":"🦹";
  $("resultTitle").textContent=data.correct?"The Police caught the Kallan!":"The Kallan escaped!";
  $("resultSummary").textContent=data.timedOut
    ? `${data.policeName} did not choose within 20 seconds. The Kallan is revealed automatically and receives 250 points. Police gets 0.`
    : (data.correct?`${data.policeName} guessed correctly. ${data.kallanName} gets 0 points; Police gets 250 points.`:`${data.policeName} guessed ${data.guessedName}. Wrong guess! Police gets 0; ${data.kallanName} gets 250 points.`)+` Round ${data.round} of ${data.totalRounds}.`;
  $("revealList").innerHTML="";
  data.reveal.forEach(p=>{const item=document.createElement("div");item.className="reveal-item";item.innerHTML='<span class="role-icon"></span><div><b></b><small></small></div><span class="points"></span>';item.querySelector(".role-icon").textContent=p.role.emoji;item.querySelector("b").textContent=p.name;item.querySelector("small").textContent=p.role.name+(data.matchComplete?` · ${p.wins||0} match wins`:"");item.querySelector(".points").textContent="+"+p.roundPoints;$("revealList").append(item);});
  $("scoreList").innerHTML="";
  [...data.reveal].sort((a,b)=>b.totalPoints-a.totalPoints).forEach(p=>{const row=document.createElement("div");row.className="score-row";const name=document.createElement("span");name.textContent=p.name+" · "+p.role.name;const score=document.createElement("strong");score.textContent=p.totalPoints+" pts";row.append(name,score);$("scoreList").append(row);});
  const isHost=latestRoom?.hostId===socket.id;
  $("nextRoundBtn").classList.add("hidden");
  $("newMatchBtn").classList.toggle("hidden",!isHost||!data.matchComplete);
  if(data.matchComplete){
    $("breakTimer").classList.add("hidden");
    $("resultTitle").textContent="Match complete!";
    const names=(data.matchWinners||[]).map(w=>w.name).join(", ");
    $("resultSummary").textContent=`${names} ${data.matchWinners?.length===1?"wins":"share the win"} with the highest total score after ${data.totalRounds} rounds.`;
    $("resultIcon").textContent="🏆";
  } else {
    runCountdown("breakTimer",10,"⏳ Next round begins in {s} seconds");
  }
  show("resultsScreen");
});
$("nextRoundBtn").onclick=async()=>{const r=await emitAck("game:next",{});if(!r.ok)toast(r.error);};
$("newMatchBtn").onclick=async()=>{const r=await emitAck("match:restart",{});if(!r.ok)toast(r.error);else{myRole=null;show("roomScreen");toast("New match ready. Players can start when ready.");}};
$("leaveBtn").onclick=$("gameLeaveBtn").onclick=()=>{socket.emit("room:leave");if(countdownHandle)clearInterval(countdownHandle);countdownHandle=null;currentRoom=null;latestRoom=null;myRole=null;publicPoliceId=null;show("homeScreen");};
$("backRoomBtn").onclick=()=>{$("gameLeaveBtn").click();};
socket.on("connect",()=>{});
socket.on("disconnect",()=>toast("Connection lost. Refresh and rejoin the room."));

// Optional creator chai-fund contribution modal.
const supportModal=$("supportModal");
$("supportBtn").onclick=()=>supportModal.classList.remove("hidden");
$("closeSupportBtn").onclick=()=>supportModal.classList.add("hidden");
supportModal.addEventListener("click",e=>{if(e.target===supportModal)supportModal.classList.add("hidden");});
document.addEventListener("keydown",e=>{if(e.key==="Escape")supportModal.classList.add("hidden");});
