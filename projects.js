// Projects share the existing tasks table: completion, date and duration have one source of truth.
let taskProjects = [];
let projectsReady = false;
let selectedProjectId = '';
let activeTaskView = 'today';
const openProjectCategories = new Set();

function projectElement(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function projectButton(text, action) {
  const button = projectElement('button', 'project-button', text);
  button.type = 'button';
  button.addEventListener('click', action);
  return button;
}
function setTaskView(view) {
  activeTaskView = view;
  syncProjectWidth();
  document.getElementById('today-panel').hidden = view !== 'today';
  document.getElementById('projects-panel').hidden = view !== 'projects';
  document.querySelector('#main-app .title').textContent = view === 'today' ? 'Today' : 'Projects';
  document.querySelectorAll('[data-task-view]').forEach(button => {
    button.setAttribute('aria-selected', String(button.dataset.taskView === view));
  });
  renderProjects();
}
async function loadProjects() {
  taskProjects = [];
  projectsReady = false;
  if (!supabaseClient || !currentUser) return;
  try {
    const {data, error} = await supabaseClient.from('task_projects').select('*')
      .eq('user_id', currentUser.id).order('created_at');
    if (error) throw error;
    const schema = await supabaseClient.from('tasks').select('project_id,category').limit(0);
    if (schema.error) throw schema.error;
    taskProjects = data || [];
    projectsReady = true;
    if (!taskProjects.some(p => p.id === selectedProjectId)) selectedProjectId = taskProjects[0]?.id || '';
  } catch (error) {
    console.warn('Projectsの読み込みに失敗:', error.message);
  }
  renderProjects();
}
function projectStatus(message) {
  document.getElementById('project-status').textContent = message;
}
async function saveProjectTask(id, changes) {
  if (!currentUser || !projectsReady) return false;
  const task = tasks.find(t => t.id === id);
  if ('date' in changes && !('end_date' in changes) && task?.end_date) changes = {...changes, ...planShift(task, changes.date)};
  try {
    const {data, error} = await supabaseClient.from('tasks').update(changes)
      .eq('id', id).eq('user_id', currentUser.id).select().single();
    if (error) throw error;
    const index = tasks.findIndex(t => t.id === id);
    if (index !== -1) tasks[index] = data;
    render();
    projectStatus('保存しました');
    return true;
  } catch (error) {
    projectStatus('保存できませんでした。入力を確認して、もう一度お試しください。');
    return false;
  }
}
function projectTaskRow(task) {
  const row = projectElement('div', 'project-task' + (task.done ? ' is-done' : ''));
  const check = projectElement('input');
  check.type = 'checkbox'; check.checked = task.done;
  check.setAttribute('aria-label', task.text + 'を完了');
  check.addEventListener('change', async () => {
    check.disabled = true;
    if (!await saveProjectTask(task.id, {done: check.checked, completed_at: check.checked ? new Date().toISOString() : null})) {
      check.checked = task.done; check.disabled = false;
    }
  });
  row.append(check);
  const body = projectElement('div', 'project-task-body');
  const name = projectButton(task.text, () => openProjectTaskEditor(task));
  name.classList.add('project-task-name');
  body.append(name);
  const meta = projectElement('div', 'project-task-meta', task.duration_minutes ? formatDuration(task.duration_minutes) : '時間未設定');
  body.append(meta);
  const controls = projectElement('div', 'project-task-controls');
  if(task.end_date)body.append(projectElement('div','project-task-meta','期間：'+task.date+' 〜 '+task.end_date));
  const dateLabel = projectElement('label', 'project-date-label', task.date ? '予定日' : '日付未定');
  const date = projectElement('input');
  date.type = 'date'; date.value = task.date || '';
  date.setAttribute('aria-label', task.text + 'の予定日');
  date.addEventListener('change', async () => {
    date.disabled = true;
    if (!await saveProjectTask(task.id, {date: date.value || null})) {date.value = task.date || ''; date.disabled = false;}
  });
  dateLabel.append(date); controls.append(dateLabel);
  if (!task.done && task.date !== todayStr()) controls.append(projectButton('今日やる', () => saveProjectTask(task.id, {date: todayStr()})));
  if (task.date) controls.append(projectButton('日付を外す', () => saveProjectTask(task.id, {date: null})));
  body.append(controls); row.append(body);
  return row;
}
function renderProjects() {
  const host = document.getElementById('project-content');
  if (!host) return;
  host.replaceChildren();
  syncProjectWidth();
  document.getElementById('create-project-btn').disabled = !projectsReady;
  document.getElementById('holiday-project-btn').disabled = !projectsReady;
  if (!projectsReady) {
    host.append(projectElement('p', 'project-hint', 'Projectsを読み込めませんでした。接続を確認して再読み込みしてください。Todayは引き続き利用できます。'));
    host.append(projectButton('再読み込み', async () => {await loadProjects(); await loadTasks();}));
    return;
  }
  if (!taskProjects.length) {host.append(projectElement('p', 'project-hint', 'プロジェクトを作成して、やることをカテゴリごとに整理しましょう。')); return;}
  const picker = projectElement('select', 'project-select');
  picker.setAttribute('aria-label', 'プロジェクトを選ぶ');
  taskProjects.forEach(project => {
    const option = projectElement('option', '', project.name); option.value = project.id; picker.append(option);
  });
  picker.value = selectedProjectId;
  picker.addEventListener('change', () => {selectedProjectId = picker.value; renderProjects();});
  host.append(picker);
  const project = taskProjects.find(p => p.id === selectedProjectId);
  if (!project) return;
  const projectTasks = tasks.filter(t => t.project_id === project.id);
  const remaining = projectTasks.filter(t => !t.done);
  const effortTasks = remaining.filter(t => !t.is_background);
  const minutes = effortTasks.reduce((sum, t) => sum + (t.duration_minutes || 0), 0);
  host.append(projectElement('p', 'project-summary', `${projectTasks.length - remaining.length} / ${projectTasks.length} 完了 · 残り作業 ${formatDuration(minutes) || '0分'}${effortTasks.some(t => !t.duration_minutes) ? ' ＋ 時間未設定あり' : ''}`));
  const actions = projectElement('div', 'project-toolbar');
  actions.append(projectButton('タスクを追加', () => openProjectTaskEditor()), projectButton('既存タスクを紐づける', openAttachTask), projectButton('名前を変更', () => openProjectNameEditor(project)));
  host.append(actions);
  const views = projectElement('div','project-toolbar project-view-picker');
  [['timeline','全体計画'],['list','作業リスト']].forEach(([value,label])=>{
    const button=projectButton(label,()=>{projectLayout=value;renderProjects();});
    button.setAttribute('aria-pressed',String(projectLayout===value));views.append(button);
  });
  host.append(views);
  if(projectLayout==='timeline'){renderGantt(host,project,projectTasks);return;}
  const categoryNames = [...new Set(projectTasks.map(t => t.category || '未分類'))];
  if (!categoryNames.length) host.append(projectElement('p', 'project-hint', 'タスクを追加するか、Todayの既存タスクを紐づけてください。'));
  categoryNames.forEach((category, index) => {
    const key = project.id + ':' + category;
    const details = projectElement('details', 'project-category');
    details.open = openProjectCategories.has(key) || (index === 0 && !openProjectCategories.has(project.id + ':initialized'));
    if (details.open) openProjectCategories.add(key);
    details.addEventListener('toggle', () => {if (details.open) openProjectCategories.add(key); else openProjectCategories.delete(key);});
    const group = projectTasks.filter(t => (t.category || '未分類') === category);
    const summary = projectElement('summary');
    summary.append(projectElement('span', '', category), projectElement('span', 'project-category-count', `${group.filter(t => t.done).length} / ${group.length}`));
    details.append(summary);
    group.sort((a,b) => Number(a.done)-Number(b.done) || (a.order||0)-(b.order||0)).forEach(t => details.append(projectTaskRow(t)));
    host.append(details);
  });
  openProjectCategories.add(project.id + ':initialized');
}
function projectField(form, label, type, value = '') {
  const wrapper = projectElement('label', 'project-field', label);
  const input = projectElement('input'); input.type = type; input.value = value;
  wrapper.append(input); form.append(wrapper); return input;
}
function projectDialog(title, build, submit) {
  const dialog = document.getElementById('project-dialog');
  dialog.replaceChildren();
  const heading = projectElement('h2', '', title); heading.id = 'project-dialog-title'; dialog.append(heading);
  const form = projectElement('form'); const values = build(form);
  const errorText = projectElement('p', 'project-error'); errorText.setAttribute('role','alert'); form.append(errorText);
  const actions = projectElement('div', 'project-toolbar');
  const cancel = projectButton('キャンセル', () => dialog.close());
  const save = projectElement('button', 'project-button project-primary', '保存'); save.type = 'submit';
  actions.append(cancel, save); form.append(actions); dialog.append(form);
  form.addEventListener('submit', async event => {
    event.preventDefault(); save.disabled = true; cancel.disabled = true; errorText.textContent = '';
    try {await submit(values); dialog.close(); render();}
    catch (error) {errorText.textContent = '保存できませんでした。入力と接続を確認して再度お試しください。'; console.warn(error.message);}
    finally {save.disabled = false; cancel.disabled = false;}
  });
  dialog.showModal();
}
function openProjectNameEditor(project) {
  projectDialog(project ? 'プロジェクト名を変更' : 'プロジェクトを作成', form => {
    const name = projectField(form, 'プロジェクト名', 'text', project?.name || ''); name.required = true; name.maxLength = 80; return {name};
  }, async ({name}) => {
    if (!name.value.trim()) throw new Error('名前が必要です');
    const query = project
      ? supabaseClient.from('task_projects').update({name:name.value.trim()}).eq('id',project.id).eq('user_id',currentUser.id)
      : supabaseClient.from('task_projects').insert({user_id:currentUser.id,name:name.value.trim()});
    const {data,error} = await query.select().single(); if(error) throw error;
    selectedProjectId=data.id; await loadProjects();
  });
}
function openProjectTaskEditor(task) {
  projectDialog(task ? 'タスクを編集' : 'タスクを追加', form => {
    const text = projectField(form,'タスク','text', task?.text || ''); text.required = true; text.maxLength=120;
    const category = projectField(form,'カテゴリ','text',task?.category || ''); category.maxLength=80; category.placeholder='例：PC・AI環境';
    const date = projectField(form,'開始日（空欄なら未定）','date',task?.date || '');
    const end = projectField(form,'終了日（1日なら空欄）','date',task?.end_date || '');
    end.min=date.value;date.addEventListener('change',()=>{end.min=date.value;});
    const duration = projectField(form,'作業時間（分・空欄なら未設定）','number',task?.duration_minutes || ''); duration.min=1; duration.max=10080; duration.step=1;
    return {text,category,date,end,duration};
  }, async fields => {
    const text=fields.text.value.trim(); if(!text || text.startsWith('::')) throw new Error('タスク名を確認してください');
    if(fields.end.value&&(!fields.date.value||fields.end.value<fields.date.value))throw new Error('終了日は開始日以降にしてください。');
    const values={end_date:fields.date.value?(fields.end.value||null):null,text,category:fields.category.value.trim() || null,date:fields.date.value || null,duration_minutes:fields.duration.value ? Number(fields.duration.value) : null};
    if(task) {if(!await saveProjectTask(task.id,values)) throw new Error('更新失敗');}
    else {
      const {data,error}=await supabaseClient.from('tasks').insert({...values,id:crypto.randomUUID(),user_id:currentUser.id,project_id:selectedProjectId,done:false,order:tasks.reduce((n,t)=>Math.max(n,t.order || 0),0)+1}).select().single();
      if(error) throw error; tasks.push(data);
      openProjectCategories.add(selectedProjectId+':'+(data.category || '未分類'));
    }
  });
}
function openAttachTask() {
  const available=tasks.filter(t=>!t.project_id && !t.done);
  if(!available.length) {projectStatus('紐づけられる未完了タスクはありません'); return;}
  projectDialog('既存タスクを紐づける', form => {
    const label=projectElement('label','project-field','タスク');
    const select=projectElement('select');
    available.forEach(t=>{const option=projectElement('option','',t.text);option.value=t.id;select.append(option);});
    label.append(select);form.append(label);
    const category=projectField(form,'カテゴリ','text');category.maxLength=80;return {select,category};
  }, async ({select,category})=>{if(!await saveProjectTask(select.value,{project_id:selectedProjectId,category:category.value.trim() || null})) throw new Error('更新失敗');});
}
// Template creation is explicit and inserts all task rows in one statement.

async function createHolidayProject() {
  const button=document.getElementById('holiday-project-btn');button.disabled=true;
  try {
    const {data,error}=await supabaseClient.rpc('create_holiday_task_project');
    if(error) throw error;
    selectedProjectId=data; await loadProjects(); await loadTasks();
    projectStatus('年末年始の整備を開きました。日付と時間は自由に変更できます。');
  } catch(error) {projectStatus('作成できませんでした。接続を確認して再度お試しください。');}
  finally {button.disabled=!projectsReady;}
}
