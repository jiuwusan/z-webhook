const channelList = element('channel-list');
const channelEditor = element('channel-editor');
const channelTest = element('channel-test');
const channelDelete = element('channel-delete');
let editingChannel;
let testingChannel;
let deletingChannel;
let deleteConfirmed = false;
let listVersion = 0;

function setFeedback(id, message, error = false) {
  element(id).classList.toggle('error', error);
  showMessage(id, message);
}

function selectAdminPanel(channels) {
  element('channels-panel').hidden = !channels;
  element('overview-panel').hidden = channels;
  element(channels ? 'nav-channels' : 'nav-overview').setAttribute('aria-current', 'page');
  element(channels ? 'nav-overview' : 'nav-channels').removeAttribute('aria-current');
}

async function channelApi(path = '', method = 'GET', data) {
  const result = await callApi('/api/channels' + path, method, data);
  if (result.code === 1401) {
    showView('login');
    showMessage('form-error', '会话已失效，请重新登录。');
  }
  return result;
}

function makeNode(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function makeButton(text, action) {
  const button = makeNode('button', text, 'secondary');
  button.type = 'button';
  button.addEventListener('click', action);
  return button;
}

function channelCard(channel) {
  const card = makeNode('article', '', 'card channel-card');
  const header = makeNode('header');
  header.append(makeNode('h2', channel.name), makeNode('span', channel.enabled ? '已启用' : '已停用',
    channel.enabled ? 'channel-badge enabled' : 'channel-badge'));
  const provider = channel.type === 'feishu' ? '飞书' : '钉钉';
  card.append(header, makeNode('p', provider + ' · ' + channel.webhookMasked, 'hint'),
    makeNode('p', (channel.hasSecret ? '签名密钥已设置' : '未设置签名密钥') + ' · ' + channel.projectCount + ' 个项目使用', 'hint'));
  if (channel.remark) card.append(makeNode('p', channel.remark, 'hint'));
  const actions = makeNode('div', '', 'channel-actions');
  if (channel.enabled) actions.append(makeButton('发送测试消息', () => openTest(channel)));
  actions.append(makeButton('编辑', () => openEditor(channel)), makeButton('删除', () => openDelete(channel)));
  card.append(actions);
  return card;
}

async function loadChannels() {
  const version = ++listVersion;
  channelList.setAttribute('aria-busy', 'true');
  channelList.replaceChildren(makeNode('p', '正在加载渠道…', 'channel-empty'));
  try {
    const result = await channelApi();
    if (version !== listVersion) return;
    if (result.code !== 200) throw new Error(result.message);
    const cards = result.data.map(channelCard);
    channelList.replaceChildren(...(cards.length ? cards : [makeNode('p', '暂无渠道，可先新增飞书或钉钉群机器人。', 'channel-empty')]));
  } catch (error) {
    if (version === listVersion) {
      channelList.replaceChildren(makeNode('p', error.message || '加载渠道失败', 'channel-empty'), makeButton('重试', loadChannels));
    }
  } finally {
    if (version === listVersion) channelList.setAttribute('aria-busy', 'false');
  }
}

function updateEditorFields() {
  const changingType = editingChannel && element('channel-type').value !== editingChannel.type;
  const url = element('channel-url');
  url.required = !editingChannel || Boolean(changingType);
  url.placeholder = url.required ? '粘贴群机器人的 HTTPS Webhook 地址' : '留空保留原地址';
  const clearSecret = element('clear-channel-secret').checked;
  const secret = element('channel-secret');
  secret.disabled = clearSecret;
  secret.placeholder = editingChannel?.hasSecret && !changingType ? '留空保留原密钥' : '选填，使用加签时填写';
}

function openEditor(channel) {
  editingChannel = channel;
  element('channel-form').reset();
  element('editor-title').textContent = channel ? '编辑渠道' : '新增渠道';
  element('channel-name').value = channel?.name ?? '';
  element('channel-type').value = channel?.type ?? 'feishu';
  element('channel-remark').value = channel?.remark ?? '';
  element('channel-enabled').checked = channel?.enabled ?? true;
  element('clear-secret-label').hidden = !channel?.hasSecret;
  showMessage('editor-error', '');
  updateEditorFields();
  channelEditor.showModal();
}

function openTest(channel) {
  testingChannel = channel;
  element('test-target').textContent = channel.name;
  element('test-content').value = '这是一条渠道配置测试消息。';
  setFeedback('test-result', '');
  channelTest.showModal();
}

function openDelete(channel) {
  deletingChannel = channel;
  deleteConfirmed = channel.projectCount > 0;
  element('delete-message').textContent = deleteConfirmed
    ? '删除「' + channel.name + '」会同时解除 ' + channel.projectCount + ' 个项目的渠道绑定。'
    : '确定删除「' + channel.name + '」？';
  showMessage('delete-error', '');
  channelDelete.showModal();
}

element('channel-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const channel = editingChannel;
  const submitChannel = element('save-channel');
  submitChannel.disabled = true;
  showMessage('editor-error', '');
  try {
    const result = await channelApi(channel ? '/' + channel.id : '', channel ? 'PUT' : 'POST', {
      name: element('channel-name').value,
      type: element('channel-type').value,
      webhookUrl: element('channel-url').value,
      secret: element('channel-secret').disabled ? undefined : element('channel-secret').value,
      clearSecret: element('clear-channel-secret').checked,
      remark: element('channel-remark').value,
      enabled: element('channel-enabled').checked,
    });
    if (!channelEditor.open || channel !== editingChannel) return;
    if (result.code !== 200) throw new Error(result.message);
    channelEditor.close();
    setFeedback('channels-feedback', channel ? '渠道已更新。' : '渠道已新增。');
    await loadChannels();
  } catch (error) {
    if (channelEditor.open) showMessage('editor-error', error.message || '保存失败，请重试。');
  } finally {
    submitChannel.disabled = false;
  }
});

element('test-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const channel = testingChannel;
  const button = element('send-channel-test');
  button.disabled = true;
  setFeedback('test-result', '正在发送…');
  try {
    const result = await channelApi('/' + channel.id + '/test', 'POST', { content: element('test-content').value });
    if (!channelTest.open || channel !== testingChannel) return;
    if (result.code !== 200) throw new Error(result.message);
    setFeedback('test-result', result.data.ok ? '测试消息发送成功。' : result.data.reason, !result.data.ok);
  } catch (error) {
    if (channelTest.open) setFeedback('test-result', error.message || '发送失败，请重试。', true);
  } finally {
    button.disabled = false;
  }
});

element('delete-channel').addEventListener('click', async () => {
  const channel = deletingChannel;
  const button = element('delete-channel');
  button.disabled = true;
  showMessage('delete-error', '');
  try {
    const result = await channelApi('/' + channel.id + (deleteConfirmed ? '?confirm=true' : ''), 'DELETE');
    if (!channelDelete.open || channel !== deletingChannel) return;
    if (result.code === 1409 && !deleteConfirmed) {
      deleteConfirmed = true;
      showMessage('delete-error', result.message);
      return;
    }
    if (result.code !== 200) throw new Error(result.message);
    channelDelete.close();
    setFeedback('channels-feedback', '渠道已删除。');
    await loadChannels();
  } catch (error) {
    if (channelDelete.open) showMessage('delete-error', error.message || '删除失败，请重试。');
  } finally {
    button.disabled = false;
  }
});

element('nav-overview').addEventListener('click', () => selectAdminPanel(false));
element('nav-channels').addEventListener('click', () => {
  selectAdminPanel(true);
  setFeedback('channels-feedback', '');
  void loadChannels();
});
element('add-channel').addEventListener('click', () => openEditor());
element('channel-type').addEventListener('change', updateEditorFields);
element('clear-channel-secret').addEventListener('change', updateEditorFields);
channelEditor.addEventListener('close', () => {
  element('channel-form').reset();
  editingChannel = undefined;
});
for (const button of document.querySelectorAll('[data-close]')) {
  button.addEventListener('click', () => element(button.dataset.close).close());
}
window.addEventListener('admin:signed-out', () => {
  ++listVersion;
  for (const dialog of [channelEditor, channelTest, channelDelete]) dialog.close();
  channelList.replaceChildren();
  selectAdminPanel(false);
});
