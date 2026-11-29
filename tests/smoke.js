// Shadowshift dependency-free smoke tests. Run: node tests/smoke.js
'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync('index.html','utf8');
const script=html.split('<script>')[1].split('</script>')[0];
assert.ok(script,'gameplay script must be present');
function run(width,height){
 const elements=new Map(),handlers={};
 const canvasContext=new Proxy({}, {get:(_,key)=>key==='createRadialGradient'||key==='createLinearGradient'?()=>({addColorStop(){}}):()=>{},set:()=>true});
 function element(){
  const classes=new Set(['hidden']);
  return {style:{},dataset:{},classList:{contains:k=>classes.has(k),add:k=>classes.add(k),remove:k=>classes.delete(k),toggle(k,force){if(force??!classes.has(k))classes.add(k);else classes.delete(k)}},setAttribute(){},appendChild(){},addEventListener(){},getContext(){return canvasContext},querySelector(){return element()}};
 }
 const document={hidden:false,getElementById(id){if(!elements.has(id))elements.set(id,element());return elements.get(id)},createElement:element,querySelectorAll:()=>[],addEventListener(k,cb){handlers[k]=cb}};
 const storage=new Map();
 const window={innerWidth:width,innerHeight:height,matchMedia:()=>({matches:false}),addEventListener(){},setInterval(){},clearInterval(){}};
 const sandbox={document,window,localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},requestAnimationFrame(){},setInterval(){return 1},clearInterval(){},console,Math,Set,Map};
 vm.createContext(sandbox);
 vm.runInContext(script,sandbox,{timeout:2000});
 const huntChecks=vm.runInContext(`(()=>{const oldFloor=s.floor,oldCells=s.cells,oldReward=s.lastRewardedFloor;let ok=true;for(let f=1;f<=40;f++){s.floor=f;s.lastRewardedFloor=0;for(let c=0;c<=3;c++){s.cells=c;ok=ok&&(demonHuntActive()===(f%5===0&&c===3))}}s.floor=10;s.cells=3;s.lastRewardedFloor=10;ok=ok&&!demonHuntActive();s.floor=oldFloor;s.cells=oldCells;s.lastRewardedFloor=oldReward;return ok})()`,sandbox);
 assert.equal(huntChecks,true,'Demon hunt activates only after all cells on every fifth floor');

 // Verify the companion has its own draw pass and that ownership survives save/restore.
 const companionChecks=vm.runInContext(`(()=>{
   s.owned=s.owned.filter(id=>id!=='bot');drawCompanion();
   const guard=drawCompanion.toString().includes("s.owned.includes('bot')");
   const recognizable=drawCompanion.toString().includes("fillText('BUDDY'");
   const separatePass=draw.toString().includes('drawPlayer();drawCompanion()');
   s.owned.push('bot');drawCompanion();save();
   const afterReload=restoreProgress(JSON.parse(localStorage.getItem('shadowshift_survival_v1'))).owned.includes('bot');
   return {guard,recognizable,separatePass,afterReload};
 })()`,sandbox);
 assert.deepEqual(JSON.parse(JSON.stringify(companionChecks)),{guard:true,recognizable:true,separatePass:true,afterReload:true},'Companion rendering and persistence');
 vm.runInContext('s=initial();save()',sandbox);
 // Adversarial crossover unlock and companion warning checks: no unearned ownership,
 // no duplicate purchase, persistent costume selection, no warning without gear.
 const crossoverChecks=vm.runInContext(`(()=>{
   const unique=new Set(crossoverMonsters.map(m=>m.id)).size===37&&crossoverMonsters.filter(m=>m.baseCost&&m.id!=='curlstorm').length===12&&crossoverMonsters.filter(m=>m.baseCost&&m.id!=='curlstorm').every(m=>m.cost===2*m.baseCost)&&crossoverMonsters.some(m=>m.id==='curlstorm'&&m.cost===5*m.baseCost)&&crossoverMonsters.filter(m=>m.theme==='Platform adventure').length===4&&crossoverMonsters.filter(m=>m.theme==='Speed adventure').length===4&&crossoverMonsters.filter(m=>m.kind.startsWith('mathhausen')).length===3&&crossoverMonsters.some(m=>m.id==='lemonpepperstepper'&&m.kind==='lemoncat'&&m.color==='#8dff2e');
   const costs=crossoverMonsters.every(m=>m.cost>0&&m.kind&&m.color)&&crossoverMonsters.filter(m=>m.theme==='K-pop demon-hunting fantasy').length===4;
   const original=s.owned.slice();s.owned=[];s.monsterSkin=null;
   monsters=[{x:p.x+.5,y:p.y+.5}];companionWarningCooldown=0;
   updateCompanionWarning(.1);const unownedSilent=!companionWarningActive;
   s.owned.push('bot');companionWarningCooldown=10;updateCompanionWarning(.1);
   const ownedWarns=companionWarningActive;
   const costume=crossoverMonsters[0];s.owned.push(costume.id);s.monsterSkin=costume.id;save();
   const saved=restoreProgress(JSON.parse(localStorage.getItem('shadowshift_survival_v1')));
   const persists=saved.owned.includes(costume.id)&&saved.monsterSkin===costume.id;
   s.owned=original;s.monsterSkin=null;monsters=[];save();
   return {unique,costs,unownedSilent,ownedWarns,persists};
 })()`,sandbox);
 assert.deepEqual(JSON.parse(JSON.stringify(crossoverChecks)),{unique:true,costs:true,unownedSilent:true,ownedWarns:true,persists:true},'Monster unlocks and companion warning');
 // Verify primary and backup saves, including recovery when the primary is corrupt.
 vm.runInContext('s.floor=10;s.lastRewardedFloor=9;s.coins=420;save()',sandbox);
 assert.equal(JSON.parse(storage.get('shadowshift_survival_v1')).floor,10,'primary save persists current floor');
 assert.equal(JSON.parse(storage.get('shadowshift_survival_backup_v1')).floor,10,'backup save persists current floor');
 storage.set('shadowshift_survival_v1','{corrupted');
 assert.equal(vm.runInContext('readSavedProgress().floor',sandbox),10,'backup restores floor after primary corruption');
 assert.equal(vm.runInContext('readSavedProgress().coins',sandbox),420,'backup restores earned coins');
 vm.runInContext('s=initial();save()',sandbox);
 // Damaged save files should not prevent the game from booting.
 const malformed=[
  '{"floor":-9,"coins":"oops","owned":null,"facts":[]}',
  '{"floor":2,"owned":["lamp",42,"lamp"],"loot":false,"holidayStarts":null}',
  '{"floor":3,"facts":{"2+2":null,"3+4":{"right":"bad","wrong":2}}}',
  'null'
 ];
 for(const raw of malformed){
  storage.set('shadowshift_survival_v1',raw);
  const restored=vm.runInContext('restoreProgress(JSON.parse(localStorage.getItem("shadowshift_survival_v1")))',sandbox);
  assert.ok(restored.floor>=1&&Number.isFinite(restored.coins)&&Array.isArray(restored.owned));
 }
 const missedGeometry=vm.runInContext('restoreProgress({mastery:{circles:3,algebra:2},facts:{"circles:Find the circumference. Diameter = 8 units. Use π = 3.14. Round to 2 decimals.":{right:1,wrong:2},"algebra:Solve for x: 2x + 3 = 13":{right:0,wrong:1}}})',sandbox);
 assert.equal(missedGeometry.mastery.circles,3);
 assert.equal(missedGeometry.mastery.algebra,2);
 assert.equal(Object.keys(missedGeometry.facts).length,2,'Geometry and algebra retries must survive reload');
 const inconsistent=vm.runInContext('restoreProgress({floor:4,cells:3,loot:["floor4term0","floor4term2"]})',sandbox);
 assert.equal(inconsistent.cells,2,'Recovered cell count must match restored terminals');
 storage.delete('shadowshift_survival_v1');
 const checks=`
 let problems=[];
 for(let floor=1;floor<=18;floor++){
  s.floor=floor;configureFloor();spawnMonsters();
  if(floor===1&&monsters.length!==2)problems.push('intro enemy count');
  for(let i=0;i<monsters.length;i++){
   const m=monsters[i];
   if(!traversable(Math.floor(m.x),Math.floor(m.y)))problems.push('wall spawn '+floor);
   for(let j=i+1;j<monsters.length;j++)if(Math.hypot(m.x-monsters[j].x,m.y-monsters[j].y)<1.5)problems.push('overlap '+floor);
  }
  for(const item of [...terminals,...chests,exit,missionPoint(),...hidingSpots]){
   if(!traversable(item.x,item.y)||!findPath(1.5,1.5,item.x+.5,item.y+.5).length)problems.push('unreachable '+floor);
  }
  for(const effects of [true,false]){visualEffects=effects;update(.016);draw()}
  if(!nextObjective().route)problems.push('compass '+floor);
 }
 s.floor=1;s.cells=0;configureFloor();activeTerminal=0;openMath();
 const incorrect=q.options.find(n=>n!==q.result),before=s.coins;
 answer(incorrect);
 if(s.coins!==before||s.cells!==0)problems.push('wrong answer reward');
 answer(q.result);const after=s.coins;answer(q.result);
 if(s.coins!==after||s.cells!==1)problems.push('duplicate answer reward');
 // Game simulation must freeze behind math puzzles and menus.
 const frozenTick=tick;
 $('mathOverlay').classList.remove('hidden');paused=false;
 update(.25);
 if(tick!==frozenTick)problems.push('simulation advanced under math overlay');
 $('mathOverlay').classList.add('hidden');
 view('shop');const menuTick=tick;
 update(.25);
 if(tick!==menuTick)problems.push('simulation advanced in shop');
 view('game');
 // A floor can be rewarded once, even after repeated interaction.
 s.cells=3;paused=false;
 const cleared=s.clears,clearCoins=s.coins;
 clearFloor();
 if(s.clears!==cleared+1||s.coins!==clearCoins+75)problems.push('floor reward missing');
 const savedAfterWin=JSON.parse(localStorage.getItem('shadowshift_survival_v1'));
 if(savedAfterWin.lastRewardedFloor!==1)problems.push('floor reward marker missing');
 const recovered=restoreProgress(savedAfterWin);
 if(recovered.lastRewardedFloor!==1)problems.push('floor reward marker lost on reload');
 const paid=s.coins;clearFloor();
 if(s.coins!==paid||s.clears!==cleared+1)problems.push('duplicate floor reward');
 advance();const advanced=s.floor;advance();
 if(advanced!==2||s.floor!==2||s.cells!==0)problems.push('floor advance repeated');
 // Confirm progress was persisted and can be parsed.
 if(!JSON.parse(localStorage.getItem('shadowshift_survival_v1')).floor)problems.push('save missing');
 // Campaign guidance, visible boss hazard, and modal isolation.
 s.floor=10;s.cells=0;s.loot=[];configureFloor();paused=false;
 const megaGoal=megaPoint();p={x:megaGoal.x+.5,y:megaGoal.y+.5};
 const goal=nextObjective();
 if(!goal||!['CELL','MEGA'].includes(goal.name))problems.push('objective navigation');
 p={x:9.5,y:5.5};hitCooldown=0;hiding=false;bossGuardianPulse();
 if(Math.hypot(p.x-1.5,p.y-1.5)>.01)problems.push('guardian danger zone');
 $('winOverlay').classList.remove('hidden');
 startPractice('circles');
 if(practiceChallenge)problems.push('practice opened over victory');
 $('winOverlay').classList.add('hidden');
 // Four mandatory boss milestones, distinct skins, and a 40-floor campaign cap.
 for(const floor of [10,20,30,40]){
  $('bossIntroOverlay').classList.add('hidden');s.floor=floor;s.cells=3;s.loot=[];paused=false;configureFloor();spawnMonsters();
  clearFloor();
  if(!bossChallenge||$('mathOverlay').classList.contains('hidden'))problems.push('boss gate '+floor);
  for(let seal=0;seal<3;seal++)answer(q.result);
  if(!s.loot.includes(milestoneId()))problems.push('boss seal '+floor);
  clearFloor();
  if(!s.owned.includes(milestones[floor].skin)||$('winOverlay').classList.contains('hidden'))problems.push('boss reward '+floor);
  if(floor===40){const before=s.floor;advance();if(s.floor!==before)problems.push('campaign exceeded 40')}
  else {advance();if(!$('bossIntroOverlay').classList.contains('hidden'))dismissBossIntro()}
  $('winOverlay').classList.add('hidden');paused=false;
 }
 // Calculator adversarial tests: arithmetic, decimals, division by zero, and Mega-only visibility.
 const calculatorChecks=vm.runInContext(`(()=>{
  showMegaCalculator(true);calcKey('7');calcKey('×');calcKey('8');calcKey('=');const multiply=$('calcDisplay').textContent==='56';
  calcKey('C');calcKey('9');calcKey('÷');calcKey('2');calcKey('=');const decimal=$('calcDisplay').textContent==='4.5';
  calcKey('C');calcKey('5');calcKey('÷');calcKey('0');calcKey('=');const zero=$('calcDisplay').textContent==='Error';
  showMegaCalculator(false);const hidden=$('megaCalculator').classList.contains('hidden');
  return {multiply,decimal,zero,hidden};
 })()`,sandbox);
 assert.deepEqual(JSON.parse(JSON.stringify(calculatorChecks)),{multiply:true,decimal:true,zero:true,hidden:true},'Mega calculator arithmetic and visibility');
 // Mini bosses: four unique floors, two seals, and no duplicate reward on revisit.
 const miniChecks=vm.runInContext(`(()=>{
 const original=s.floor,originalLoot=[...s.loot];
 const floors=[5,15,25,35];const all=floors.every(f=>{s.floor=f;const b=currentBoss();const q=makeBossQ();return b&&b.mini&&bossSealCount()===2&&Number.isFinite(q.result)&&b.coins>0});
 const majors=[10,20,30,40].every(f=>{s.floor=f;return currentBoss()&&!currentBoss().mini&&bossSealCount()===3});
 s.floor=original;s.loot=originalLoot;return {all,majors};
 })()`,sandbox);
 assert.deepEqual(JSON.parse(JSON.stringify(miniChecks)),{all:true,majors:true},'Mini boss floors and original major bosses');
 // Optional Mega Cell must offer a harder circle challenge and unlock all three cells.
 s.floor=3;s.cells=0;s.loot=[];configureFloor();monsters=[];
 const mega=megaPoint();
 if(!findPath(1.5,1.5,mega.x+.5,mega.y+.5).length)problems.push('Mega Cell unreachable');
 p={x:mega.x+.5,y:mega.y+.5};paused=false;interact();
 if(!megaChallenge||q.topic!=='circles')problems.push('Mega Cell challenge not opened');
 else {
  answer(q.options.find(n=>n!==q.result));
  if(s.cells!==0)problems.push('wrong Mega Cell answer rewarded');
  if($('megaTryAgain').classList.contains('hidden'))problems.push('Mega retry unavailable');
  const beforeExit=[s.coins,s.xp,s.cells];exitMega();
  if(megaChallenge||!$('mathOverlay').classList.contains('hidden'))problems.push('Mega exit blocked');
  if(JSON.stringify(beforeExit)!==JSON.stringify([s.coins,s.xp,s.cells]))problems.push('Mega exit penalty');
  paused=false;openMega();if(!megaChallenge)problems.push('Mega cannot reopen');
  answer(q.result);
  if(s.cells!==3||!s.loot.includes('floor3mega'))problems.push('Mega Cell did not unlock exit');
  const reward=s.coins;answer(q.result);
  if(s.coins!==reward)problems.push('Mega Cell duplicate reward');
  const restoredMega=restoreProgress(JSON.parse(localStorage.getItem('shadowshift_survival_v1')));
  if(restoredMega.cells!==3)problems.push('Mega Cell progress not saved');
 }
 // Teacher-aligned geometry and pre-algebra generate valid answer choices.
 for(const topic of ['circles','algebra']){
  for(let i=0;i<50;i++){
   const question=makeLearningQ(topic);
   if(!question.options.includes(question.result)||new Set(question.options).size!==4||!question.hint)problems.push('invalid '+topic+' question');
  }
 }
 // Rare mastery skins require the goal and a correct final answer.
 const relic=masteryRelics[0];s.mastery.circles=0;
 startMastery(relic);
 if(masteryChallenge)problems.push('rare unlocked too early');
 s.mastery.circles=relic.goal;view('shop');startMastery(relic);
 if(masteryChallenge!==relic)problems.push('rare challenge did not open');
 else {
  answer(q.options.find(n=>n!==q.result));
  if(s.owned.includes(relic.id))problems.push('wrong rare answer unlocked skin');
  answer(q.result);
  if(!s.owned.includes(relic.id)||s.skin!==relic.id)problems.push('rare skin not equipped');
  const restoredRare=restoreProgress(JSON.parse(localStorage.getItem('shadowshift_survival_v1')));
  if(!restoredRare.owned.includes(relic.id)||restoredRare.mastery.circles!==relic.goal)problems.push('rare save failed');
 }
 // Seasonal challenge unlocks once, and cannot be completed twice.
 const holiday=holidays[0];s.correct=holiday.goal;s.holidayStarts[holiday.id]=0;
 holidayStart(holiday);
 if(!holidayChallenge)problems.push('seasonal challenge did not open');
 else {
  answer(q.result);
  if(!s.owned.includes(holiday.id))problems.push('seasonal unlock missing');
  const ownedCount=s.owned.filter(id=>id===holiday.id).length;
  answer(q.result);holidayStart(holiday);
  if(s.owned.filter(id=>id===holiday.id).length!==ownedCount)problems.push('seasonal duplicate');
 }
 problems;`;
 const problems=vm.runInContext(checks,sandbox,{timeout:5000});
 assert.equal(problems.length,0,problems.join('; '));
 console.log('PASS',width+'x'+height,'18 floors, pathfinding, enemy placement, effects, math rewards');
}
run(390,844);run(1280,800);
