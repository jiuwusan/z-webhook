const element = (id) => document.getElementById(id);
const form = element('auth-form');
const username = element('username');
const password = element('password');
const submit = element('submit');
const logout = element('logout');
const adminPanels = ['overview', 'channels', 'projects', 'logs', 'settings'];
let view = 'loading';
let checkingSession = false;

function selectAdminPanel(active) {
  for (const panel of adminPanels) {
    element(panel + '-panel').hidden = panel !== active;
    const button = element('nav-' + panel);
    if (panel === active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
}

function showMessage(id, message) {
  const target = element(id);
  target.textContent = message;
  target.hidden = !message;
}

function setFeedback(id, message, error = false) {
  element(id).classList.toggle('error', error);
  showMessage(id, message);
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

function showView(next, user) {
  const leavingDashboard = view === 'dashboard' && next !== 'dashboard';
  view = next;
  const authenticated = view === 'dashboard';
  element('loading').hidden = view !== 'loading';
  element('auth').hidden = view === 'loading' || authenticated;
  element('dashboard').hidden = !authenticated;
  element('account').hidden = !authenticated;
  element('username-label').textContent = authenticated ? user.username : '';
  if (authenticated) window.dispatchEvent(new Event('admin:ready'));
  if (leavingDashboard) {
    window.dispatchEvent(new Event('admin:signed-out'));
    selectAdminPanel('overview');
  }
  showMessage('form-error', '');
  showMessage('dashboard-error', '');
  if (view === 'loading' || authenticated) return;

  const setup = view === 'setup';
  element('auth-title').textContent = setup ? '初始化管理员' : '管理员登录';
  element('password-hint').hidden = !setup;
  password.autocomplete = setup ? 'new-password' : 'current-password';
  password.minLength = setup ? 8 : 1;
  submit.textContent = setup ? '创建管理员' : '登录';
  password.value = '';
  username.focus();
}

async function fetchApi(path, method, data) {
  const options = { method, cache: 'no-store', credentials: 'same-origin' };
  if (method !== 'GET') {
    options.headers = { 'X-Webhook-Request': '1', 'Content-Type': 'application/json' };
    options.body = JSON.stringify(data ?? {});
  }
  const target = path.replace(/^\/+/, '');
  const response = await fetch(target, options);
  if (!response.ok) throw new Error('无法连接服务，请稍后重试');
  return response.json();
}

async function callApi(path, method = 'GET', data) {
  let result = await fetchApi(path, method, data);
  // 旧 Cookie 并发请求在进入业务处理前被拒绝，等待换发响应后重试。
  for (const delay of [50, 150, 350, 750, 1500]) {
    if (result.code !== 1410) break;
    await new Promise(resolve => setTimeout(resolve, delay));
    result = await fetchApi(path, method, data);
  }
  return result;
}

async function callAdminApi(path, method = 'GET', data) {
  const result = await callApi(path, method, data);
  if (result.code === 1401) {
    showView('login');
    showMessage('form-error', '会话已失效，请重新登录。');
  }
  return result;
}

async function loadPage() {
  showView('loading');
  element('retry').hidden = true;
  element('loading-message').textContent = '正在检查登录状态…';
  try {
    const status = await callApi('api/setup/status');
    if (status.code !== 200) throw new Error(status.message);
    if (!status.data.initialized) {
      showView('setup');
      return;
    }
    const session = await callApi('api/auth/me');
    if (session.code === 200) showView('dashboard', session.data);
    else if (session.code === 1401) showView('login');
    else throw new Error(session.message);
  } catch {
    element('loading-message').textContent = '无法读取登录状态，请重试。';
    element('retry').hidden = false;
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const setup = view === 'setup';
  showMessage('form-error', '');
  submit.disabled = true;
  try {
    const result = await callApi(setup ? 'api/setup/admin' : 'api/auth/login', 'POST', {
      username: username.value,
      password: password.value,
    });
    if (setup && (result.code === 200 || result.code === 1409)) {
      showView('login');
    } else if (result.code === 200) {
      form.reset();
      showView('dashboard', result.data);
    } else {
      showMessage('form-error', result.message);
      password.focus();
    }
  } catch {
    showMessage('form-error', '无法提交，请检查连接后重试。');
  } finally {
    submit.disabled = false;
  }
});

logout.addEventListener('click', async () => {
  logout.disabled = true;
  showMessage('dashboard-error', '');
  try {
    const result = await callApi('api/auth/logout', 'POST');
    if (result.code !== 200) throw new Error(result.message);
    showView('login');
  } catch {
    showMessage('dashboard-error', '退出失败，请重试。');
  } finally {
    logout.disabled = false;
  }
});

async function refreshSession() {
  if (view !== 'dashboard' || checkingSession) return;
  checkingSession = true;
  try {
    const result = await callApi('api/auth/me');
    if (view === 'dashboard' && result.code === 1401) {
      showView('login');
      showMessage('form-error', '会话已失效，请重新登录。');
    }
  } catch {
    // 暂时断线时保留当前界面，下一次检查会重新确认会话。
  } finally {
    checkingSession = false;
  }
}

element('retry').addEventListener('click', loadPage);
element('nav-overview').addEventListener('click', () => selectAdminPanel('overview'));
for (const button of document.querySelectorAll('[data-close]')) {
  button.addEventListener('click', () => element(button.dataset.close).close());
}
window.addEventListener('focus', refreshSession);
window.setInterval(refreshSession, 30_000);
loadPage();
