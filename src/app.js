import { createAuthClient } from '@neon/auth';
import { ordersView } from './orders-view.js';
import { schemaEditor } from './schema-editor.js';
import { confirmDiscardChanges } from './discard-changes.js';

const element = id => document.getElementById(id);
const status = element('status');
const form = element('login');
const result = element('result');
const workspaceStatus = element('workspace-status');
const serviceStatus = element('service-status');
const serviceChecks = element('service-checks');
const workspace = element('workspace');
const builder = element('schema-builder');
const signOut = element('signout');
const workspaceControls = [workspace, element('orders-dashboard'), element('order-panel'), builder, serviceChecks];
const dashboardNav = element('dashboard-nav');
const builderNav = element('builder-nav');
const schema = schemaEditor(api);
const orders = ordersView(api, locked => {
  dashboardNav.disabled = builderNav.disabled = locked;
});
let auth;
let authUrl;
let session;

function updateStatus(target, message, tone = '') {
  target.dataset.tone = tone;
  target.textContent = message;
}

function lockWorkspace(locked) {
  for (const controls of workspaceControls) controls.inert = locked;
}

function showSignIn() {
  const restoreFocus = Boolean(session);
  session?.controller.abort();
  session = undefined;
  orders.hide();
  schema.hide();
  workspace.hidden = true;
  serviceChecks.hidden = true;
  serviceChecks.open = false;
  builderNav.hidden = element('gateway').hidden = true;
  element('identity').textContent = '';
  element('identity-role').textContent = '';
  result.textContent = '';
  element('auth').hidden = false;
  form.hidden = false;
  updateStatus(status, '');
  updateStatus(serviceStatus, '');
  updateStatus(workspaceStatus, '');
  lockWorkspace(false);
  if (restoreFocus) element('sign-in-title').focus();
}

function showDashboard() {
  if (!session || dashboardNav.disabled) return;
  if (!builder.hidden) schema.hide();
  builderNav.removeAttribute('aria-current');
  dashboardNav.setAttribute('aria-current', 'page');
  orders.show();
}

function showBuilder() {
  if (!session?.isAdmin || builderNav.disabled) return;
  orders.hide();
  dashboardNav.removeAttribute('aria-current');
  builderNav.setAttribute('aria-current', 'page');
  schema.show();
  element('schema-heading').focus();
}

function hasUnsavedChanges() {
  return builder.hidden ? orders.hasUnsavedChanges() : schema.hasUnsavedChanges();
}

async function canLeaveWorkspaceView() {
  const owner = session;
  if (!owner || workspaceLocked()) return false;
  return (!hasUnsavedChanges() || await confirmDiscardChanges()) && session === owner && !workspaceLocked();
}

function workspaceLocked() {
  return session?.signingOut || dashboardNav.disabled || schema.isWriting();
}

async function api(path, method = 'GET', authenticated = true, { body, signal } = {}) {
  const headers = {};
  if (authenticated) {
    // Exchange the session cookie for a JWT instead of reading a cached session.
    const response = await fetch(authUrl + '/token', { credentials: 'include', cache: 'no-store', signal });
    if (response.status >= 500) throw new Error('Could not refresh the session. Try again.');
    const { token } = response.ok ? await response.json() : {};
    signal?.throwIfAborted();
    if (!token) {
      if (!session?.signingOut) showSignIn();
      throw new Error('Sign in required');
    }
    if (method !== 'GET' && session?.signingOut) throw new Error('Sign-out is in progress.');
    headers.Authorization = 'Bearer ' + token;
  }
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(path, { method, headers, body: JSON.stringify(body), signal });
  signal?.throwIfAborted();
  if (response.status === 401 && !session?.signingOut) showSignIn();
  const data = response.status === 204 ? null : await response.json();
  signal?.throwIfAborted();
  if (!response.ok) {
    throw Object.assign(new Error(data?.error || 'Request failed'), { status: response.status, fields: data?.fields });
  }
  return data;
}

async function refresh() {
  const { data, error } = await auth.getSession();
  if (error) throw new Error(error.message);
  if (!data?.user) {
    showSignIn();
    return;
  }
  const user = await api('/api/session');
  const isAdmin = user.role === 'admin';
  session = { isAdmin, controller: new AbortController() };
  element('identity').textContent = data.user.email;
  element('identity-role').textContent = isAdmin ? 'Admin' : 'User';
  element('auth').hidden = true;
  workspace.hidden = false;
  serviceChecks.hidden = false;
  builderNav.hidden = element('gateway').hidden = !isAdmin;
  updateStatus(status, '');
  showDashboard();
}

function action(target, actionStatus, callback) {
  target.addEventListener('click', async () => {
    const owner = session;
    if (!owner || owner.signingOut) return;
    target.disabled = true;
    updateStatus(actionStatus, '');
    try { await callback(owner.controller.signal); }
    catch (error) { if (session === owner) updateStatus(actionStatus, error.message, 'error'); }
    finally { target.disabled = false; }
  });
}

element('schema-heading').tabIndex = -1;
dashboardNav.addEventListener('click', async () => {
  if (await canLeaveWorkspaceView()) showDashboard();
});
builderNav.addEventListener('click', async () => {
  if (builder.hidden && session?.isAdmin && await canLeaveWorkspaceView()) showBuilder();
});
window.addEventListener('beforeunload', event => {
  if (!session || !hasUnsavedChanges()) return;
  event.preventDefault();
  event.returnValue = true;
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  const submitter = event.submitter;
  if (!submitter) return;
  const buttons = Array.from(form.querySelectorAll('button'));
  buttons.forEach(button => { button.disabled = true; });
  updateStatus(status, '');
  try {
    const { email, password, name } = Object.fromEntries(new FormData(form));
    if (submitter.value === 'signup' && !name.trim()) throw new Error('Enter a name to create an account.');
    const response = submitter.value === 'signup'
      ? await auth.signUp.email({ email, password, name: name.trim() })
      : await auth.signIn.email({ email, password });
    if (response.error) throw new Error(response.error.message);
    form.reset();
    await refresh();
  } catch (error) {
    updateStatus(status, error.message, 'error');
  } finally {
    buttons.forEach(button => { button.disabled = false; });
  }
});

action(element('postgres'), serviceStatus, async signal => {
  const data = await api('/api/state', 'GET', true, { signal });
  result.textContent = JSON.stringify(data, null, 2);
  updateStatus(serviceStatus, 'Read ERP state from Neon Postgres.', 'success');
});
action(element('gateway'), serviceStatus, async signal => {
  const data = await api('/api/ai/test', 'POST', true, { signal });
  result.textContent = data.model + '\n' + data.output;
  updateStatus(serviceStatus, 'Neon AI Gateway returned a completion.', 'success');
});
signOut.addEventListener('click', async () => {
  const owner = session;
  if (!await canLeaveWorkspaceView()) return;
  owner.signingOut = true;
  lockWorkspace(true);
  updateStatus(workspaceStatus, 'Signing out…');
  try {
    const { error } = await auth.signOut();
    if (error) throw new Error(error.message);
    showSignIn();
  } catch (error) {
    owner.signingOut = false;
    lockWorkspace(false);
    updateStatus(workspaceStatus, error.message, 'error');
    signOut.focus();
  }
});

try {
  const config = await api('/api/config', 'GET', false);
  if (!config.authUrl) throw new Error('Neon Auth is not configured for this deployment.');
  authUrl = config.authUrl.replace(/\/$/, '');
  auth = createAuthClient(authUrl);
  await refresh();
} catch (error) {
  if (auth) showSignIn();
  updateStatus(status, error.message, 'error');
}
