const projectList = element('project-list');
const projectEditor = element('project-editor');
const projectConfirm = element('project-confirm');
const projectKey = element('project-key');
let projectListVersion = 0;
let editorVersion = 0;
let keyRequestVersion = 0;
let projectBeingEdited;
let channelChoices = [];
let selectedChannelIds = [];
let pendingProjectAction;

function projectApi(path = '', method = 'GET', body) {
  return callAdminApi('/api/apps' + path, method, body);
}

function projectCard(project) {
  const card = makeNode('article', '', 'card channel-card');
  const header = makeNode('header');
  header.append(makeNode('h2', project.name),
    makeNode('span', project.enabled ? '已启用' : '已停用', project.enabled ? 'channel-badge enabled' : 'channel-badge'));
  const mode = project.deliveryMode === 'all' ? '全部发送' : '按优先级发送';
  const key = makeNode('code', project.keyPrefix + '…');
  const details = makeNode('p', '', 'hint');
  details.append(key, ' · ' + mode);
  card.append(header, details);
  if (project.channels.length) {
    const routes = makeNode(project.deliveryMode === 'all' ? 'ul' : 'ol', '', 'hint project-routes');
    for (const [index, channel] of project.channels.entries()) {
      const suffix = project.deliveryMode === 'failover' && index === 0 ? '（默认）' : '';
      routes.append(makeNode('li', channel.name + suffix + (channel.enabled ? '' : ' · 已停用')));
    }
    card.append(routes);
  } else {
    card.append(makeNode('p', '尚未绑定渠道', 'hint'));
  }
  if (project.remark) card.append(makeNode('p', project.remark, 'hint'));
  if (project.lastUsedAt) {
    const date = new Date(project.lastUsedAt.replace(' ', 'T') + 'Z');
    card.append(makeNode('p', '最近调用：' + date.toLocaleString('zh-CN'), 'hint'));
  }
  const actions = makeNode('div', '', 'channel-actions');
  actions.append(makeButton('查看 Key', () => openProjectKey(project.id)),
    makeButton('编辑', () => openProjectEditor(project)),
    makeButton('重置 Key', () => askProjectAction(project, 'reset')),
    makeButton('删除', () => askProjectAction(project, 'delete')));
  card.append(actions);
  return card;
}

async function loadProjects() {
  const version = ++projectListVersion;
  projectList.setAttribute('aria-busy', 'true');
  projectList.replaceChildren(makeNode('p', '正在加载项目…', 'channel-empty'));
  try {
    const result = await projectApi();
    if (version !== projectListVersion) return;
    if (result.code !== 200) throw new Error(result.message);
    const cards = result.data.map(projectCard);
    projectList.replaceChildren(...(cards.length ? cards : [makeNode('p', '暂无接入项目。', 'channel-empty')]));
  } catch (error) {
    if (version === projectListVersion) {
      projectList.replaceChildren(makeNode('p', error.message || '加载项目失败', 'channel-empty'), makeButton('重试', loadProjects));
    }
  } finally {
    if (version === projectListVersion) projectList.setAttribute('aria-busy', 'false');
  }
}

function modeInput() {
  return element('project-form').elements.namedItem('delivery-mode');
}

function makeOrderButton(label, channel, disabled, action) {
  const button = makeButton(label, action);
  button.disabled = disabled;
  button.setAttribute('aria-label', label + ' ' + channel.name);
  return button;
}

function moveChannel(index, offset, channel) {
  const next = index + offset;
  [selectedChannelIds[index], selectedChannelIds[next]] = [selectedChannelIds[next], selectedChannelIds[index]];
  renderChannelOrder();
  const row = element('project-channel-order').children[next];
  const buttons = [...row.querySelectorAll('button')];
  const moved = buttons.find((button) => button.getAttribute('aria-label') === (offset < 0 ? '上移 ' : '下移 ') + channel.name);
  ((moved?.disabled ? buttons.find((button) => !button.disabled) : moved) ?? row).focus();
}

function renderChannelOrder() {
  const order = element('project-channel-order');
  order.hidden = modeInput().value !== 'failover';
  order.replaceChildren();
  if (order.hidden) return;
  for (const [index, id] of selectedChannelIds.entries()) {
    const channel = channelChoices.find((choice) => choice.id === id);
    if (!channel) continue;
    const row = makeNode('li');
    row.tabIndex = -1;
    const content = makeNode('div', '', 'route-order-row');
    const buttons = makeNode('div', '', 'route-order-actions');
    buttons.append(
      makeOrderButton('上移', channel, index === 0, () => moveChannel(index, -1, channel)),
      makeOrderButton('下移', channel, index === selectedChannelIds.length - 1, () => moveChannel(index, 1, channel)),
    );
    content.append(makeNode('span', channel.name + (index === 0 ? '（默认）' : '')), buttons);
    row.append(content);
    order.append(row);
  }
}

function renderChannelChoices() {
  const choices = element('project-channel-options');
  choices.replaceChildren();
  if (!channelChoices.length) choices.append(makeNode('p', '请先在通知渠道中新增渠道。', 'hint'));
  for (const channel of channelChoices) {
    const label = makeNode('label', '', 'checkbox');
    const input = makeNode('input');
    input.type = 'checkbox';
    input.value = String(channel.id);
    input.checked = selectedChannelIds.includes(channel.id);
    input.addEventListener('change', () => {
      if (input.checked) selectedChannelIds.push(channel.id);
      else selectedChannelIds = selectedChannelIds.filter((id) => id !== channel.id);
      element('save-project').disabled = selectedChannelIds.length === 0;
      renderChannelOrder();
    });
    label.append(input, channel.name + (channel.enabled ? '' : ' · 已停用'));
    choices.append(label);
  }
  renderChannelOrder();
}

async function openProjectEditor(project) {
  const version = ++editorVersion;
  projectBeingEdited = project;
  channelChoices = [];
  selectedChannelIds = [];
  element('project-form').reset();
  element('project-editor-title').textContent = project ? '编辑项目' : '新增项目';
  element('project-name').value = project?.name ?? '';
  element('project-enabled').checked = project?.enabled ?? true;
  element('project-remark').value = project?.remark ?? '';
  modeInput().value = project?.deliveryMode ?? 'failover';
  element('project-channel-options').textContent = '正在加载渠道…';
  element('project-channel-order').replaceChildren();
  showMessage('project-editor-error', '');
  const save = element('save-project');
  save.textContent = project ? '保存' : '保存并生成 Key';
  save.disabled = true;
  projectEditor.showModal();
  try {
    const response = await channelApi();
    if (version !== editorVersion || !projectEditor.open) return;
    if (response.code !== 200) throw new Error(response.message);
    channelChoices = response.data;
    const available = new Set(channelChoices.map((channel) => channel.id));
    selectedChannelIds = (project?.channels ?? []).map((channel) => channel.id).filter((id) => available.has(id));
    renderChannelChoices();
    save.disabled = !selectedChannelIds.length;
  } catch (error) {
    if (version !== editorVersion || !projectEditor.open) return;
    element('project-channel-options').replaceChildren();
    showMessage('project-editor-error', error.message || '无法读取渠道，请重新打开。');
  }
}

function showProjectKey(apiKey) {
  ++keyRequestVersion;
  element('issued-key').value = apiKey;
  showMessage('key-feedback', '');
  projectKey.showModal();
}

async function openProjectKey(projectId) {
  const version = projectListVersion;
  const keyRequest = ++keyRequestVersion;
  setFeedback('projects-feedback', '');
  try {
    const result = await projectApi('/' + projectId + '/reveal-key', 'POST');
    if (keyRequest !== keyRequestVersion || version !== projectListVersion || element('projects-panel').hidden) return;
    if (result.code !== 200) throw new Error(result.message);
    showProjectKey(result.data.apiKey);
  } catch (error) {
    if (keyRequest === keyRequestVersion && version === projectListVersion && !element('projects-panel').hidden) {
      setFeedback('projects-feedback', error.message || '读取 Key 失败，请重试。', true);
    }
  }
}

function askProjectAction(project, action) {
  pendingProjectAction = { project, action };
  const reset = action === 'reset';
  element('project-confirm-title').textContent = reset ? '重置 API Key' : '删除接入项目';
  element('project-confirm-message').textContent = reset
    ? '「' + project.name + '」的旧 Key 将立即失效，渠道配置会保留。'
    : '删除「' + project.name + '」会撤销 API Key 并解除渠道绑定。';
  element('confirm-project-action').textContent = reset ? '重置 Key' : '删除项目';
  showMessage('project-confirm-error', '');
  projectConfirm.showModal();
}

function setDialogBusy(dialog, busy) {
  dialog.dataset.busy = String(busy);
  const cancel = dialog.querySelector('[data-close]');
  cancel.disabled = busy;
}

for (const dialog of [projectEditor, projectConfirm]) {
  dialog.addEventListener('cancel', (event) => {
    if (dialog.dataset.busy === 'true') event.preventDefault();
  });
}

element('project-form').addEventListener('change', (event) => {
  if (event.target.name === 'delivery-mode') renderChannelOrder();
});

element('project-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const project = projectBeingEdited;
  const editor = element('save-project');
  editor.disabled = true;
  setDialogBusy(projectEditor, true);
  showMessage('project-editor-error', '');
  try {
    const result = await projectApi(project ? '/' + project.id : '', project ? 'PUT' : 'POST', {
      name: element('project-name').value,
      enabled: element('project-enabled').checked,
      remark: element('project-remark').value,
      deliveryMode: modeInput().value,
      channelIds: selectedChannelIds,
    });
    if (!projectEditor.open) return;
    if (result.code !== 200) throw new Error(result.message);
    projectEditor.close();
    setFeedback('projects-feedback', project ? '项目已更新。' : '项目已创建。');
    if (result.data.apiKey) showProjectKey(result.data.apiKey);
    await loadProjects();
  } catch (error) {
    if (projectEditor.open) showMessage('project-editor-error', error.message || '保存项目失败，请重试。');
  } finally {
    setDialogBusy(projectEditor, false);
    editor.disabled = !selectedChannelIds.length;
  }
});

element('confirm-project-action').addEventListener('click', async () => {
  const { project, action } = pendingProjectAction;
  const reset = action === 'reset';
  const button = element('confirm-project-action');
  button.disabled = true;
  setDialogBusy(projectConfirm, true);
  showMessage('project-confirm-error', '');
  try {
    const result = await projectApi('/' + project.id + (reset ? '/reset-key' : ''), reset ? 'POST' : 'DELETE');
    if (!projectConfirm.open) return;
    if (result.code !== 200) throw new Error(result.message);
    projectConfirm.close();
    setFeedback('projects-feedback', reset ? 'Key 已重置。' : '项目已删除。');
    if (reset) showProjectKey(result.data.apiKey);
    await loadProjects();
  } catch (error) {
    if (projectConfirm.open) showMessage('project-confirm-error', error.message || '操作失败，请重试。');
  } finally {
    setDialogBusy(projectConfirm, false);
    button.disabled = false;
  }
});

element('copy-project-key').addEventListener('click', async () => {
  const key = element('issued-key');
  try {
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(key.value);
      showMessage('key-feedback', 'Key 已复制。');
      return;
    }
  } catch {
    // 剪贴板权限受限时使用选中输入框的方式复制。
  }
  key.focus();
  key.select();
  try {
    if (document.execCommand('copy')) {
      showMessage('key-feedback', 'Key 已复制。');
      return;
    }
  } catch {
    // 浏览器禁用程序化复制时保留文本选区。
  }
  showMessage('key-feedback', '请手动复制已选中的 Key。');
});

element('nav-projects').addEventListener('click', () => {
  selectAdminPanel('projects');
  setFeedback('projects-feedback', '');
  void loadProjects();
});
element('add-project').addEventListener('click', () => openProjectEditor());
projectEditor.addEventListener('close', () => { ++editorVersion; });
projectKey.addEventListener('close', () => { element('issued-key').value = ''; });
window.addEventListener('admin:signed-out', () => {
  ++projectListVersion;
  for (const dialog of [projectEditor, projectConfirm, projectKey]) dialog.close();
  element('issued-key').value = '';
  projectList.replaceChildren();
});
