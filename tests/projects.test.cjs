const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {JSDOM} = require('jsdom');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root,'index.html'),'utf8');

async function fixture() {
  const dom = new JSDOM(html.replace(/<style>[\s\S]*?<\/style>/g,''),{url:'https://example.test/',runScripts:'outside-only',pretendToBeVisual:true});
  const ctx=dom.getInternalVMContext();
  const today=new Date();
  const ymd=`${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,'0')}-${String(today.getDate()).padStart(2,'0')}`;
  const db={tasks:[
    {id:'unscheduled',user_id:'owner',text:'日付未定の作業',project_id:'project',category:'準備',date:null,done:false,order:1,duration_minutes:30},
    {id:'future',user_id:'owner',text:'将来の作業',project_id:'project',category:'制作',date:'2099-01-01',done:false,order:2,duration_minutes:60},
    {id:'old-done',user_id:'owner',text:'以前完了した作業',project_id:'project',category:'準備',date:'2020-01-01',done:true,order:3},
    {id:'existing',user_id:'owner',text:'既存のタスク',date:ymd,done:false,order:4},
    {id:'divider1',user_id:'owner',text:'::急ぎ',date:ymd,done:false,order:-2},
    {id:'divider2',user_id:'owner',text:'::今日中',date:ymd,done:false,order:-1}
  ],task_projects:[{id:'project',user_id:'owner',name:'テストプロジェクト'}]};
  let failNext=false;
  function query(table){
    let action='select',payload,filters=[],start=0,end=Infinity;
    const q={select(){return q;},eq(k,v){filters.push(r=>r[k]===v);return q;},in(k,vs){filters.push(r=>vs.includes(r[k]));return q;},or(){return q;},order(){return q;},limit(n){end=n-1;return q;},range(a,b){start=a;end=b;return q;},update(v){action='update';payload=v;return q;},insert(v){action='insert';payload=v;return q;},delete(){action='delete';return q;},single(){q.one=true;return q;},then(resolve,reject){
      if(failNext){failNext=false;return Promise.resolve({data:null,error:{message:'offline'}}).then(resolve,reject);}
      let rows=(db[table]||[]).filter(r=>filters.every(f=>f(r)));
      if(action==='update')rows.forEach(r=>Object.assign(r,payload));
      if(action==='insert'){rows=(Array.isArray(payload)?payload:[payload]).map(r=>({...r}));db[table].push(...rows);}
      if(action==='delete')db[table]=db[table].filter(r=>!rows.includes(r));
      const result=rows.slice(start,end+1).map(r=>({...r}));
      return Promise.resolve({data:q.one?result[0]:result,error:null}).then(resolve,reject);
    }};return q;
  }
  dom.window.supabase={createClient:()=>({from:query,auth:{onAuthStateChange(){},getSession:async()=>({data:{session:null}})}})};
  dom.window.Sortable=function(){this.destroy=()=>{};};
  dom.window.alert=()=>{};
  dom.window.console={log(){},warn(){},error(){}};
  dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  dom.window.HTMLDialogElement.prototype.close=function(){this.open=false;};
  vm.runInContext(fs.readFileSync(path.join(root,'projects.js'),'utf8'),ctx);
  vm.runInContext([...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)[1],ctx);
  await new Promise(r=>setImmediate(r));
  await vm.runInContext("currentUser={id:'owner'}; loadProjects().then(()=>loadTasks())",ctx);
  return {dom,db,ctx,run:code=>vm.runInContext(code,ctx),fail:()=>{failNext=true;},cleanup:()=>dom.window.close()};
}

test('Projects share existing task identity, date and completion with Today',async()=>{
  const f=await fixture();try {
    const doc=f.dom.window.document;
    assert(!doc.querySelector('#todayList').textContent.includes('日付未定の作業'));
    assert(!doc.querySelector('#todayList').textContent.includes('将来の作業'));
    assert(doc.querySelector('#project-content').textContent.includes('以前完了した作業'));
    f.run("setTaskView('projects')");
    assert.equal(doc.querySelector('#today-panel').hidden,true);
    assert.equal(doc.querySelector('#projects-panel').hidden,false);
    await f.run("saveProjectTask('unscheduled',{date:todayStr()})");
    assert(doc.querySelector('#todayList').textContent.includes('日付未定の作業'));
    assert.equal(f.db.tasks.filter(t=>t.id==='unscheduled').length,1);
    await f.run("toggleTask('unscheduled')");
    assert.equal(doc.querySelector('[aria-label="日付未定の作業を完了"]').checked,true);
    await f.run('loadTasks()');
    assert.equal(doc.querySelector('[aria-label="日付未定の作業を完了"]').checked,true);
    await f.run("saveProjectTask('unscheduled',{date:null,done:false})");
    assert(!doc.querySelector('#todayList').textContent.includes('日付未定の作業'));
    assert(doc.querySelector('#project-content').textContent.includes('日付未定の作業'));
  } finally {f.cleanup();}
});

test('Existing task association preserves date and identity; failed writes preserve data',async()=>{
  const f=await fixture();try {
    const original={...f.db.tasks.find(t=>t.id==='existing')};
    const count=f.db.tasks.length;
    assert.equal(await f.run("saveProjectTask('existing',{project_id:'project',category:'事務'})"),true);
    const updated=f.db.tasks.find(t=>t.id==='existing');
    assert.equal(updated.date,original.date);assert.equal(f.db.tasks.length,count);
    f.fail();
    assert.equal(await f.run("saveProjectTask('existing',{date:'2099-12-31'})"),false);
    assert.equal(updated.date,original.date);
    assert(f.dom.window.document.querySelector('#project-status').textContent.includes('保存できません'));
  } finally {f.cleanup();}
});

test('Today scheduling offers arbitrary dates and project tasks can be unscheduled',async()=>{
  const f=await fixture();try {
    const doc=f.dom.window.document;
    f.run("startReschedule('future',document.getElementById('projects-tab'))");
    const picker=doc.querySelector('.reschedule-popup input[type=date]');
    assert(picker);assert.equal(picker.max,'');
    picker.value='2030-11-20';picker.dispatchEvent(new f.dom.window.Event('change'));
    await new Promise(r=>setImmediate(r));
    assert.equal(f.db.tasks.find(t=>t.id==='future').date,'2030-11-20');
    assert.equal(doc.querySelector('#dateInput').max,'');
  } finally {f.cleanup();}
});

test('Task text and category are rendered as text, not markup',async()=>{
  const f=await fixture();try {
    await f.run(`saveProjectTask('unscheduled',{text:'<img src=x onerror=alert(1)>',category:'<script>bad</script>'})`);
    assert.equal(f.dom.window.document.querySelector('#project-content img'),null);
    assert.equal(f.dom.window.document.querySelector('#project-content script'),null);
  } finally {f.cleanup();}
});
