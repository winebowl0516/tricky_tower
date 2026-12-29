const es=require('esbuild'),assert=require('node:assert/strict');
const src=es.buildSync({stdin:{contents:"export * from './src/net/cloudSave';export * from './src/career';export * from './src/net/profile'",resolveDir:process.cwd()},bundle:true,format:'cjs',external:['firebase/database','./firebase'],write:false}).outputFiles[0].text
const saves={},auth={currentUser:{uid:'alice'}};
function device(){
 const local=new Map(),m={exports:{}}
 const db={ref:(d,k)=>k,onValue:(k,cb)=>{cb({val:()=>k==='.info/connected'?true:saves[k]??null});return ()=>{}},
 runTransaction:async(k,fn)=>{saves[k]=fn(saves[k]??null);return {committed:true,snapshot:{val:()=>saves[k]}}}}
 new Function('module','require','window','localStorage',src)(m,id=>id==='firebase/database'?db:{auth,db},{setTimeout:()=>0},{getItem:k=>local.get(k),setItem:(k,v)=>local.set(k,v)})
 return m.exports
}
const a=device(),b=device()
const open=(api,uid='alice')=>{auth.currentUser.uid=uid;const c=new api.CloudSave(uid,()=>{});c.start();return c}
const tick=()=>new Promise(r=>setImmediate(r))
;(async()=>{
a.countSolo('puzzle');a.recordTuck()
let x=open(a), y=open(b)
assert.equal(x.profile.stats.tuck,0)
const guest=a.guestCareer();x.importGuest({stats:guest});x.importGuest({stats:guest})
x.add({records:{...a.newProfile().records,raceBestSeconds:{15:20}},skin:'wood'})
y.add({records:{...a.newProfile().records,raceBestSeconds:{15:17}},cheer:'fae'})
a.countSolo('race');b.countSolo('race')
for(let i=0;i<5;i++)a.countMatch({code:'ABCD',createdAt:50,roundId:i,awardedRoundId:i,lastRoundOrder:['alice','bob'],mode:'race',lastAwarded:{alice:3},championId:i===4?'alice':null},'alice')
x.flush();y.flush();await tick();x.stop();y.stop();
x=open(a);assert.equal(x.profile.stats.solo.race,2);assert.equal(x.profile.stats.solo.puzzle,1)
assert.equal(x.profile.stats.tuck,1);assert.equal(x.profile.stats.bestStreak,5)
assert.equal(x.profile.stats.titles,1);assert.equal(x.profile.stats.cups,15)
assert.equal(x.profile.records.raceBestSeconds[15],17);assert.equal(x.profile.cheer,'fae');assert.equal(x.profile.skin,'wood')
x.connected=false;a.countSolo('survival');x.stop()
x=open(a,'bob');assert.equal(x.profile.stats.solo.race,0);assert.equal(x.profile.stats.tuck,0);x.stop()
x=open(a);await tick();assert.equal(x.profile.stats.solo.survival,1);assert.equal(x.canImport,false)
x.stop();y=open(b);assert.equal(y.profile.stats.solo.survival,1)
const q=[{seq:1,change:{stats:guest}}],p=a.replay(a.newProfile(),'d',q)
assert.deepEqual(a.replay(p,'d',q),p);console.log('OK')
})()
