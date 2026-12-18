const logDetail = element('log-detail');
const resendDialog = element('resend-dialog');
let activeLogPage = 1;
let logQuery = new URLSearchParams();
let logVersion = 0;
let overviewVersion = 0;
let detailVersion = 0;
let settingsVersion = 0;
let activeDetail;
let activeRetry;

function displayLogTime(value) {
  return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'medium' }).format(new Date(value));
}

function logRow(record) {
  const row = makeNode('article', '', 'log-row');
  const info = makeNode('div');
  info.append(makeNode('strong', record.title ?? '无标题', 'log-title'));
  info.append(makeNode('p', [record.projectName, record.channelName, displayLogTime(record.createdAt), record.durationMs + ' ms']
    .filter(Boolean).join(' · '), 'hint'));
  const actions = makeNode('div', '', 'log-actions');
  actions.append(makeNode('span', record.ok ? '成功' : '失败', record.ok ? 'log-badge' : 'log-badge failed'));
  const details = makeButton('详情', () => openLogDetail(record.id));
  details.setAttribute('aria-label', '查看发送详情 ' + (record.title ?? record.id));
  actions.append(details);
  if (record.canResend) actions.append(makeButton('重发', () => openResend(record)));
  row.append(info, actions);
  return row;
}

function showRecords(target, records, empty) {
  target.replaceChildren(...(records.length ? records.map(logRow) : [makeNode('p', empty, 'hint')]));
}

async function loadOverview() {
  const version = ++overviewVersion;
  showMessage('overview-error', '');
  try {
    const result = await callAdminApi('/api/overview');
    if (version !== overviewVersion) return;
    if (result.code !== 200) throw new Error(result.message);
    const data = result.data;
    element('today-attempted').textContent = data.attempted;
    element('today-success').textContent = data.successRate === null ? '—' : new Intl.NumberFormat('zh-CN', {
      style: 'percent', maximumFractionDigits: 1,
    }).format(data.successRate);
    element('channel-count').textContent = data.channels;
    element('project-count').textContent = data.projects;
    showMessage('overview-timezone', '统计时区：' + data.timeZone);
    showRecords(element('recent-failures'), data.recentFailures, '暂无失败记录。');
  } catch (error) {
    if (version === overviewVersion) showMessage('overview-error', error.message || '无法加载概览。');
  }
}

function setFilterOptions(id, items, label) {
  const select = element(id);
  const current = select.value;
  select.replaceChildren(new Option(label, ''), ...items.map((item) => new Option(item.name, item.id)));
  select.value = items.some((item) => String(item.id) === current) ? current : '';
}

async function loadLogOptions() {
  try {
    const [projects, channels] = await Promise.all([callAdminApi('/api/apps'), callAdminApi('/api/channels')]);
    if (view !== 'dashboard') return;
    if (projects.code === 200) setFilterOptions('log-project', projects.data, '全部项目');
    if (channels.code === 200) setFilterOptions('log-channel', channels.data, '全部渠道');
  } catch {
    // 日期与结果筛选仍可用，重新打开页面时再次读取选项。
  }
}

function currentLogQuery() {
  const query = new URLSearchParams();
  const options = { projectId: 'log-project', channelId: 'log-channel', result: 'log-result' };
  for (const [key, id] of Object.entries(options)) {
    if (element(id).value) query.set(key, element(id).value);
  }
  for (const [key, id] of [['from', 'log-from'], ['to', 'log-to']]) {
    const value = element(id).value;
    if (value) query.set(key, new Date(value).toISOString());
  }
  return query;
}

async function loadLogs(page = 1) {
  const version = ++logVersion;
  const list = element('logs-list');
  list.setAttribute('aria-busy', 'true');
  element('logs-prev').disabled = true;
  element('logs-next').disabled = true;
  setFeedback('logs-feedback', '');
  const params = new URLSearchParams(logQuery);
  params.set('page', String(page));
  try {
    const result = await callAdminApi('/api/logs?' + params.toString());
    if (version !== logVersion) return;
    if (result.code !== 200) throw new Error(result.message);
    const { items, total, pageSize } = result.data;
    const pages = Math.max(1, Math.ceil(total / pageSize));
    if (page > pages) {
      await loadLogs(pages);
      return;
    }
    activeLogPage = page;
    showRecords(list, items, '没有符合条件的发送记录。');
    element('logs-page-label').textContent = `共 ${total} 条 · 第 ${page} / ${pages} 页`;
    element('logs-prev').disabled = page <= 1;
    element('logs-next').disabled = page >= pages;
  } catch (error) {
    if (version !== logVersion) return;
    list.replaceChildren();
    element('logs-page-label').textContent = '';
    setFeedback('logs-feedback', error.message || '无法加载发送记录。', true);
  } finally {
    if (version === logVersion) list.setAttribute('aria-busy', 'false');
  }
}

async function openLogDetail(id) {
  const version = ++detailVersion;
  activeDetail = undefined;
  const fields = element('log-detail-fields');
  const content = element('log-detail-content');
  fields.replaceChildren();
  content.hidden = true;
  content.textContent = '';
  element('log-detail-resend').hidden = true;
  showMessage('log-detail-message', '正在加载详情…');
  if (!logDetail.open) logDetail.showModal();
  try {
    const result = await callAdminApi('/api/logs/' + id);
    if (version !== detailVersion || !logDetail.open) return;
    if (result.code !== 200) throw new Error(result.message);
    activeDetail = result.data;
    const details = [
      ['请求 ID', activeDetail.requestId], ['标题', activeDetail.title], ['项目', activeDetail.projectName],
      ['渠道', activeDetail.channelName], ['发送时间', displayLogTime(activeDetail.createdAt)],
      ['结果', activeDetail.ok ? '成功' : '失败'], ['耗时', activeDetail.durationMs + ' ms'],
      ['消息格式', activeDetail.format], ['失败原因', activeDetail.reason], ['重发来源', activeDetail.retryOf],
    ];
    for (const [label, value] of details) {
      if (value !== null) fields.append(makeNode('dt', label), makeNode('dd', String(value)));
    }
    showMessage('log-detail-message', '');
    content.textContent = activeDetail.content;
    content.hidden = false;
    element('log-detail-resend').hidden = !activeDetail.canResend;
  } catch (error) {
    if (version === detailVersion && logDetail.open) showMessage('log-detail-message', error.message || '无法加载详情。');
  }
}

function openResend(record) {
  activeRetry = record;
  showMessage('resend-description', `将使用「${record.channelName ?? '原渠道'}」的当前配置重新发送这条消息。`);
  setFeedback('resend-feedback', '');
  element('send-retry').hidden = false;
  resendDialog.showModal();
}

element('send-retry').addEventListener('click', async () => {
  const record = activeRetry;
  const button = element('send-retry');
  button.disabled = true;
  setDialogBusy(resendDialog, true);
  setFeedback('resend-feedback', '正在发送…');
  try {
    const result = await callAdminApi('/api/logs/' + record.id + '/resend', 'POST', { requestId: record.requestId });
    if (!resendDialog.open) return;
    if (result.code !== 200) throw new Error(result.message);
    button.hidden = true;
    setFeedback('resend-feedback', result.data.ok ? '重发成功。' : result.data.reason, !result.data.ok);
    if (!element('logs-panel').hidden) void loadLogs(activeLogPage);
    if (!element('overview-panel').hidden) void loadOverview();
  } catch (error) {
    if (resendDialog.open) setFeedback('resend-feedback', error.message || '重发失败，请重试。', true);
  } finally {
    button.disabled = false;
    setDialogBusy(resendDialog, false);
  }
});

async function loadSettings() {
  const version = ++settingsVersion;
  element('save-settings').disabled = true;
  setFeedback('settings-feedback', '');
  try {
    const result = await callAdminApi('/api/settings');
    if (version !== settingsVersion) return;
    if (result.code !== 200) throw new Error(result.message);
    element('retention-days').value = result.data.retentionDays;
    element('requests-per-minute').value = result.data.requestsPerMinute;
    element('message-prefix').value = result.data.messagePrefix;
    element('save-settings').disabled = false;
  } catch (error) {
    if (version === settingsVersion) setFeedback('settings-feedback', error.message || '无法读取系统设置。', true);
  }
}

element('settings-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const version = ++settingsVersion;
  const submitSettings = element('save-settings');
  submitSettings.disabled = true;
  setFeedback('settings-feedback', '');
  try {
    const result = await callAdminApi('/api/settings', 'PUT', {
      retentionDays: element('retention-days').valueAsNumber,
      requestsPerMinute: element('requests-per-minute').valueAsNumber,
      messagePrefix: element('message-prefix').value,
    });
    if (version !== settingsVersion) return;
    if (result.code !== 200) throw new Error(result.message);
    element('message-prefix').value = result.data.messagePrefix;
    setFeedback('settings-feedback', '设置已保存。');
  } catch (error) {
    if (version === settingsVersion) setFeedback('settings-feedback', error.message || '保存失败，请重试。', true);
  } finally {
    if (version === settingsVersion) submitSettings.disabled = false;
  }
});

element('password-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const submitPassword = element('save-password');
  submitPassword.disabled = true;
  showMessage('password-feedback', '');
  try {
    const result = await callAdminApi('/api/auth/password', 'PUT', {
      currentPassword: element('current-password').value,
      newPassword: element('new-password').value,
    });
    if (result.code === 1401) return;
    if (result.code !== 200) throw new Error(result.message);
    event.target.reset();
    showView('login');
    showMessage('form-error', '密码已修改，请使用新密码重新登录。');
  } catch (error) {
    showMessage('password-feedback', error.message || '修改密码失败，请重试。');
  } finally {
    submitPassword.disabled = false;
  }
});

element('nav-overview').addEventListener('click', loadOverview);
window.addEventListener('admin:ready', loadOverview);
element('nav-logs').addEventListener('click', () => {
  selectAdminPanel('logs');
  void loadLogOptions();
  void loadLogs(activeLogPage);
});
element('nav-settings').addEventListener('click', () => {
  selectAdminPanel('settings');
  void loadSettings();
});
element('log-filters').addEventListener('submit', (event) => {
  event.preventDefault();
  logQuery = currentLogQuery();
  void loadLogs();
});
element('reset-log-filters').addEventListener('click', () => {
  element('log-filters').reset();
  logQuery = new URLSearchParams();
  void loadLogs();
});
element('logs-prev').addEventListener('click', () => loadLogs(activeLogPage - 1));
element('logs-next').addEventListener('click', () => loadLogs(activeLogPage + 1));
element('log-detail-resend').addEventListener('click', () => openResend(activeDetail));
resendDialog.addEventListener('cancel', (event) => {
  if (resendDialog.dataset.busy === 'true') event.preventDefault();
});
logDetail.addEventListener('close', () => {
  ++detailVersion;
  activeDetail = undefined;
  element('log-detail-fields').replaceChildren();
  element('log-detail-content').textContent = '';
});
window.addEventListener('admin:signed-out', () => {
  ++overviewVersion;
  ++logVersion;
  ++settingsVersion;
  for (const dialog of [resendDialog, logDetail]) dialog.close();
  for (const id of ['today-attempted', 'today-success', 'channel-count', 'project-count']) element(id).textContent = '—';
  showMessage('overview-timezone', '');
  element('recent-failures').replaceChildren();
  element('logs-list').replaceChildren();
  element('logs-page-label').textContent = '';
  element('password-form').reset();
  activeLogPage = 1;
  logQuery = new URLSearchParams();
  element('log-filters').reset();
});
