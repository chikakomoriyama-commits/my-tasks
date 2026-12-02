// Dates are date-only values. UTC arithmetic avoids DST and local timezone shifts.
function planDateNumber(date) { return Date.parse(date + 'T00:00:00Z') / 86400000; }
function planDateAdd(date, days) { return new Date((planDateNumber(date)+days)*86400000).toISOString().slice(0,10); }
function planDateValid(date) {return /^\d{4}-\d{2}-\d{2}$/.test(date || '') && Number.isFinite(planDateNumber(date)) && planDateAdd(date,0)===date;}
function planDays(start,end) {
  if(!planDateValid(start)||!planDateValid(end)) return [];
  const length=planDateNumber(end)-planDateNumber(start)+1;
  if(length<1||length>92)return [];
  return Array.from({length},(_,i)=>planDateAdd(start,i));
}
function planShift(task,date) {
  if(!date)return {date:null,end_date:null};
  const span=task.date&&task.end_date?Math.max(0,planDateNumber(task.end_date)-planDateNumber(task.date)):0;
  return {date,end_date:span?planDateAdd(date,span):null};
}
function planDailyMinutes(task,date) {
  if(task.is_background||task.done||!task.date||date<task.date||date>(task.end_date||task.date))return 0;
  return (task.duration_minutes||0)/(planDateNumber(task.end_date||task.date)-planDateNumber(task.date)+1);
}
function planTime(minutes){return formatDuration(Math.round(minutes))||'0分';}
let projectLayout='timeline';
let ganttScrollLeft=0;
function syncProjectWidth(){document.getElementById('main-app')?.classList.toggle('planning-wide',activeTaskView==='projects'&&projectLayout==='timeline');}
function openPlanSettings(project) {
  projectDialog('全体計画の期間',form=>{
    const start=projectField(form,'開始日','date',project.plan_start||'');start.required=true;
    const end=projectField(form,'終了日','date',project.plan_end||'');end.required=true;
    const capacity=projectField(form,'1日に使える時間（時間・任意）','number',project.daily_capacity_minutes?project.daily_capacity_minutes/60:'');capacity.min=.25;capacity.max=24;capacity.step=.25;
    const off=projectField(form,'休みにする日（例：2027-01-01, 2027-01-02）','text',(project.plan_days_off||[]).join(', '));
    form.append(projectElement('p','project-hint','表示期間は最大92日。作業時間は開始日〜終了日に均等配分して表示します。'));
    end.min=start.value;start.addEventListener('change',()=>{end.min=start.value;});
    return {start,end,capacity,off};
  },async f=>{
    const dates=planDays(f.start.value,f.end.value);
    const off=[...new Set(f.off.value.split(/[,、\s]+/).filter(Boolean))];
    if(!dates.length||off.some(d=>!planDateValid(d)||!dates.includes(d)))throw new Error('期間は92日以内、休みの日は期間内の日付で指定してください。');
    const values={plan_start:f.start.value,plan_end:f.end.value,daily_capacity_minutes:f.capacity.value?Math.round(Number(f.capacity.value)*60):null,plan_days_off:off};
    const {data,error}=await supabaseClient.from('task_projects').update(values).eq('id',project.id).eq('user_id',currentUser.id).select().single();
    if(error)throw error;
    taskProjects=taskProjects.map(p=>p.id===data.id?data:p);ganttScrollLeft=0;
  });
}
function openTaskPlan(task,date) {
  const shifted=date?planShift(task,date):{date:task.date,end_date:task.end_date};
  projectDialog('作業を配置：'+task.text,form=>{
    const start=projectField(form,'開始日（空欄なら未配置）','date',shifted.date||'');
    const end=projectField(form,'終了日（1日で行う場合は空欄）','date',shifted.end_date||'');
    const duration=projectField(form,'合計作業時間（分）','number',task.duration_minutes||'');duration.min=1;duration.max=10080;duration.step=1;
    end.min=start.value;start.addEventListener('change',()=>{end.min=start.value;});
    const background=projectField(form,'自動実行・待ち時間（1日の作業時間に含めない）','checkbox');background.checked=!!task.is_background;
    return {start,end,duration,background};
  },async f=>{
    if(f.end.value&&(!f.start.value||f.end.value<f.start.value))throw new Error('終了日は開始日以降にしてください。');
    const changes={is_background:f.background.checked,date:f.start.value||null,end_date:f.start.value?(f.end.value||null):null,duration_minutes:f.duration.value?Number(f.duration.value):null};
    if(!await saveProjectTask(task.id,changes))throw new Error('保存に失敗しました。');
  });
}
function renderGantt(host,project,projectTasks) {
  const toolbar=projectElement('div','project-toolbar');
  toolbar.append(projectButton(project.plan_start?'期間・使える時間を変更':'期間を設定',()=>openPlanSettings(project)));
  if(project.plan_start)toolbar.append(projectElement('span','project-hint',project.plan_start+' 〜 '+project.plan_end));
  host.append(toolbar);
  const dates=planDays(project.plan_start,project.plan_end);
  if(!dates.length){host.append(projectElement('p','project-hint','期間を設定すると、カテゴリごとに全作業を横並びで見渡せます。'));return;}
  const unscheduled=projectTasks.filter(t=>!t.done&&!t.date).length;
  const outside=projectTasks.filter(t=>t.date&&(t.date<dates[0]||(t.end_date||t.date)>dates.at(-1))).length;
  host.append(projectElement('p','project-hint',`未配置 ${unscheduled}件${outside?' · 期間外にはみ出す作業 '+outside+'件':''} · 日付のマスで配置、バーで期間を編集。PCではバーをドラッグして移動できます。`));
  const scroll=projectElement('div','gantt-scroll');scroll.setAttribute('role','region');scroll.setAttribute('aria-label','プロジェクトのガントチャート');scroll.tabIndex=0;
  const grid=projectElement('div','gantt-grid');grid.style.setProperty('--days',dates.length);
  let row=1;
  const cell=(node,col,span=1)=>{node.style.gridColumn=`${col} / span ${span}`;node.style.gridRow=row;grid.append(node);return node;};
  cell(projectElement('div','gantt-label gantt-header','作業 / 合計時間'),1);
  dates.forEach((date,i)=>{const d=new Date(date+'T00:00:00Z');const day=projectElement('div','gantt-day gantt-header'+((project.plan_days_off||[]).includes(date)?' is-off':'')+(date===todayStr()?' is-today':''));day.append(projectElement('span','',`${d.getUTCMonth()+1}/${d.getUTCDate()}`),projectElement('small','', '日月火水木金土'[d.getUTCDay()]+((project.plan_days_off||[]).includes(date)?' 休':'')));cell(day,i+2);});
  row++;
  cell(projectElement('div','gantt-label gantt-load-label','予定時間（他タスク含む）'),1);
  dates.forEach((date,i)=>{
    const minutes=tasks.reduce((sum,t)=>sum+planDailyMinutes(t,date),0);
    const cap=(project.plan_days_off||[]).includes(date)?0:project.daily_capacity_minutes;
    const over=cap!==null&&cap!==undefined&&minutes>cap;
    const load=projectElement('div','gantt-load'+(over?' is-over':''),minutes?(+(minutes/60).toFixed(1))+'h':'—');
    if(over)load.append(projectElement('small','','超過'));
    load.setAttribute('aria-label',date+' 予定 '+planTime(minutes)+(cap!==null&&cap!==undefined?' / 使える時間 '+planTime(cap):''));cell(load,i+2);
  });
  const categories=[...new Set(projectTasks.map(t=>t.category||'未分類'))];
  categories.forEach(category=>{
    row++;cell(projectElement('div','gantt-category',category),1,dates.length+1);
    projectTasks.filter(t=>(t.category||'未分類')===category).sort((a,b)=>(a.order||0)-(b.order||0)).forEach(task=>{
      row++;
      const label=projectButton(task.text,()=>openTaskPlan(task));label.className='gantt-label gantt-task-label'+(task.done?' is-done':'');
      label.append(projectElement('small','',(task.done?'完了 · ':'')+(task.is_background?'自動実行・待ち時間':task.duration_minutes?planTime(task.duration_minutes):'時間未設定')+(!task.date?' · 未配置':'')));
      cell(label,1);
      dates.forEach((date,i)=>{
        const slot=projectButton('',()=>openTaskPlan(task,date));slot.className='gantt-slot'+((project.plan_days_off||[]).includes(date)?' is-off':'');slot.setAttribute('aria-label',`${task.text}を${date}から配置`);
        slot.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('text/plain')){e.preventDefault();e.dataTransfer.dropEffect='move';}});
        slot.addEventListener('drop',async e=>{e.preventDefault();if(e.dataTransfer.getData('text/plain')!==task.id)return;await saveProjectTask(task.id,planShift(task,date));});
        cell(slot,i+2);
      });
      if(!task.date)return;
      const start=Math.max(0,planDateNumber(task.date)-planDateNumber(dates[0]));
      const end=Math.min(dates.length-1,planDateNumber(task.end_date||task.date)-planDateNumber(dates[0]));
      if(start>end)return;
      const bar=projectButton(task.done?'完了':task.is_background?'自動実行':(task.duration_minutes?planTime(task.duration_minutes):'予定'),()=>openTaskPlan(task));
      bar.className='gantt-bar'+(task.done?' is-done':'');bar.draggable=true;
      bar.setAttribute('aria-label',`${task.text}：${task.date}〜${task.end_date||task.date}、編集`);
      bar.addEventListener('dragstart',e=>{e.dataTransfer.setData('text/plain',task.id);e.dataTransfer.effectAllowed='move';});
      cell(bar,start+2,end-start+1);
    });
  });
  scroll.append(grid);host.append(scroll);scroll.scrollLeft=ganttScrollLeft;scroll.addEventListener('scroll',()=>{ganttScrollLeft=scroll.scrollLeft;});
  host.append(projectElement('p','project-hint','複数日にまたがる作業の時間は暦日で均等配分した目安です。休みの日に重なると「超過」で表示されます。'));
}
