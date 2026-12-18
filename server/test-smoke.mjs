import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
const port=3200+Math.floor(Math.random()*500);
const proc=spawn(process.execPath,['server.js'],{cwd:new URL('.',import.meta.url),env:{...process.env,PORT:String(port),NP_BUY_PHASE_MS:'250',NP_ROUND_PHASE_MS:'20000',NP_BOMB_TIMER_MS:'15000'},stdio:'ignore'});
const connect=()=>new Promise((resolve,reject)=>{const ws=new WebSocket(`ws://127.0.0.1:${port}`);const messages=[];ws.onmessage=e=>messages.push(JSON.parse(e.data));ws.onopen=()=>resolve({ws,messages});ws.onerror=reject;});
const waitFor=async(obj,type,timeout=3000,from=0)=>{const until=Date.now()+timeout;while(Date.now()<until){const m=obj.messages.slice(from).find(x=>x.type===type);if(m)return m;await delay(20);}throw new Error(`timeout waiting ${type}`);};
try{
 await delay(350);const host=await connect(),guest=await connect();
 host.ws.send(JSON.stringify({type:'room:create',nick:'HOST',name:'SMOKE TEST',privacy:'private',max:5}));
 const created=await waitFor(host,'room:joined');const code=created.room.code;
 guest.ws.send(JSON.stringify({type:'room:join',code,nick:'GUEST'}));await waitFor(guest,'room:joined');
 host.ws.send(JSON.stringify({type:'player:ready',ready:true}));guest.ws.send(JSON.stringify({type:'player:ready',ready:true}));await delay(100);
 host.ws.send(JSON.stringify({type:'room:start'}));await waitFor(host,'match:start');await waitFor(guest,'match:start');
 const start=host.messages.find(x=>x.type==='match:start');const hostPlayer=start.players.find(x=>x.nick==='HOST');const guestPlayer=start.players.find(x=>x.nick==='GUEST');
 const sendState=(client,x,z)=>client.ws.send(JSON.stringify({type:'player:state',state:{x,y:0,z,yaw:0,pitch:0,weapon:0,firing:false}}));
 await waitFor(host,'match:event',2500); // buy phase -> live
 sendState(host,-19,-88);sendState(guest,-19,-88);await delay(120);
 const beforeSpoof=guest.messages.length;guest.ws.send(JSON.stringify({type:'game:event',event:'plant',site:'A'}));const rejected=await waitFor(guest,'error',1000,beforeSpoof);assert.match(rejected.message,/отклонил/);
 guest.ws.send(JSON.stringify({type:'game:event',event:'plant:start',site:'A'}));await delay(2900);const beforePlant=host.messages.length;guest.ws.send(JSON.stringify({type:'game:event',event:'plant',site:'A'}));const planted=await waitFor(host,'match:event',1500,beforePlant);assert.equal(planted.event,'plant');
 const resumeToken=created.resumeToken;host.ws.close();await delay(80);const rejoined=await connect();rejoined.ws.send(JSON.stringify({type:'room:join',code,nick:'HOST',resumeToken}));const resumed=await waitFor(rejoined,'room:joined');assert.equal(resumed.self,created.self);
 rejoined.ws.send(JSON.stringify({type:'game:event',event:'defuse:start'}));await delay(4900);const beforeDefuse=guest.messages.length;rejoined.ws.send(JSON.stringify({type:'game:event',event:'defuse'}));const defused=await waitFor(guest,'match:event',1500,beforeDefuse);assert.equal(defused.event,'defuse');
 rejoined.ws.send(JSON.stringify({type:'chat:send',text:'hello'}));await waitFor(guest,'chat:message');
 rejoined.ws.close();guest.ws.close();console.log(JSON.stringify({ok:true,room:code,hostTeam:hostPlayer.team,guestTeam:guestPlayer.team,chatBroadcast:true,plantAndDefuseBroadcast:true,spoofedPlantRejected:true,autoReconnectResume:true}));
}catch(e){console.error(e);process.exitCode=1;}finally{proc.kill();}
