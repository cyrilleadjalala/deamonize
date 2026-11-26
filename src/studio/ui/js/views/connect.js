// @ts-check
import { h } from '../dom.js';
import { api, ApiError } from '../api.js';
import { announce, chip, copyButton } from '../components.js';
import { COPY } from '../copy.js';
import { openDialog, withoutEmpty } from '../dialog.js';
import { credentialsNotice } from '../credentials-notice.js';
import { href } from '../router.js';

/** A file path or folder, in the one element the plain-language lint skips. @param {string} text */
const path = (text) => h('code', { class: 'path', text });

/** What a failed request says: the action that failed, the server's plain reason when it has one. No value is ever shown. */
function failure(actionFailed, answer, err) {
  const reason = err ? (err instanceof ApiError && err.status !== 0 ? err.message : COPY.unreachable) : typeof answer?.error === 'string' ? answer.error : null;
  return withoutEmpty([h('p', { text: actionFailed }), reason ? h('p', { class: 'muted', text: reason }) : null]);
}

/** @param {unknown} scope */
const scopeWord = (scope) => (scope === 'global' ? COPY.scopeGlobal : COPY.scopeProject);

/**
 * "Connect to Kiro": a choice of scope, a preview dialog that shows the exact folder, every file with its outcome and
 * the backup statement, a success screen, removal, a choice of Kiro Power or Direct connection, and "Copy MCP configuration".
 * @param {{ lead?: string }} [options] `lead` replaces the introduction (the tool is already in Kiro).
 * @returns {HTMLElement}
 */
export function connectCard(options = {}) {
  const root = h('section', { class: 'panel connect-card', 'aria-labelledby': 'connect-title', id: 'connect-card' });
  root.append(h('h3', { class: 'panel-title', id: 'connect-title', text: COPY.connectTitle }));
  const body = h('div', { class: 'connect-body' }, h('p', { class: 'muted', text: COPY.checking, role: 'status' }));
  root.append(body);
  load(body, options.lead).catch(() => {
    body.replaceChildren(h('p', { class: 'error-text', role: 'alert', text: COPY.notBuilt }));
  });
  return root;
}

/** @param {HTMLElement} body @param {string} [lead] */
async function load(body, lead) {
  const info = await api.powerInfo();
  if (info?.available !== true) {
    body.replaceChildren(h('p', { class: 'muted', text: COPY.notBuilt }));
    return;
  }
  let scope = info.kiroHomeExists === true ? 'global' : 'project';

  // ----- scope choice: two exclusive radios, one always selected ------------------------------------------------
  const radio = (value, label) =>
    h('label', { class: 'connect-choice', for: `connect-scope-${value}` },
      h('input', { type: 'radio', name: 'connect-scope', id: `connect-scope-${value}`, value, checked: scope === value, onchange: () => select(value) }),
      ' ', label);
  const scopeSet = h('fieldset', { class: 'connect-scope', id: 'connect-scope' },
    h('legend', { text: COPY.scopeLegend }),
    radio('global', COPY.scopeGlobal),
    radio('project', COPY.scopeProject));
  const globalSlot = h('div', { class: 'connect-global', id: 'connect-global' });
  const folderSlot = h('div', { class: 'connect-folder' });

  const folder = /** @type {HTMLInputElement} */ (
    h('input', { id: 'connect-folder', class: 'input', type: 'text', autocomplete: 'off', spellcheck: 'false', value: typeof info.defaultWorkspace === 'string' ? info.defaultWorkspace : '', 'aria-describedby': 'connect-folder-help connect-error' })
  );
  const folderField = h('div', { class: 'pg-field' },
    h('label', { class: 'field-label', for: 'connect-folder', text: COPY.folderLabel }),
    folder,
    h('p', { class: 'muted small', id: 'connect-folder-help', text: COPY.folderHelp }));
  const error = h('div', { class: 'run-error', id: 'connect-error', role: 'alert' });
  const connect = /** @type {HTMLButtonElement} */ (h('button', { type: 'button', class: 'btn btn-primary', id: 'connect-btn', text: COPY.connectButton }));

  /** @param {string} value */
  function select(value) {
    scope = value;
    globalSlot.replaceChildren(...(scope === 'global' ? [h('p', { class: 'notice', role: 'note', text: COPY.scopeGlobalSentence })] : []));
    folderSlot.replaceChildren(...(scope === 'project' ? [folderField] : []));
    error.replaceChildren();
    syncMode();
  }

  // ----- mode choice: Kiro Power or Direct connection. Missing info fields read as false ------------------------
  const defaultMode = info.kiroPowersExists === true || info.kiroHomeExists === true ? 'power' : 'mcp';
  /** The last choice the user made, restored when the scope returns to global. @type {string | null} */
  let userMode = null;
  const modeRadio = (value, label, help) =>
    h('div', { class: 'connect-mode-option' },
      h('label', { class: 'connect-choice', for: `connect-mode-${value}` },
        h('input', { type: 'radio', name: 'connect-mode', id: `connect-mode-${value}`, value, 'aria-describedby': `connect-mode-${value}-help`, onchange: () => { userMode = value; } }),
        ' ', label),
      h('p', { class: 'muted small', id: `connect-mode-${value}-help`, text: help }));
  const modeReason = h('p', { class: 'notice', id: 'connect-mode-reason', role: 'note', hidden: true });
  const modeSet = h('fieldset', { class: 'connect-scope connect-mode', id: 'connect-mode' },
    h('legend', { text: COPY.modeLegend }),
    modeRadio('power', COPY.modePower, COPY.modePowerHelp),
    modeRadio('mcp', COPY.modeDirect, COPY.modeDirectHelp),
    modeReason);
  const modePower = /** @type {HTMLInputElement} */ (modeSet.querySelector('#connect-mode-power'));
  const modeMcp = /** @type {HTMLInputElement} */ (modeSet.querySelector('#connect-mode-mcp'));
  /** The mode that is sent: Direct connection while the scope is one project. */
  const currentMode = () => (scope === 'project' ? 'mcp' : modePower.checked ? 'power' : 'mcp');
  function syncMode() {
    const project = scope === 'project';
    const value = project ? 'mcp' : (userMode ?? defaultMode);
    modePower.disabled = project;
    modePower.checked = value === 'power';
    modeMcp.checked = value !== 'power';
    modeReason.textContent = project ? COPY.modePowerNeedsAll : '';
    modeReason.hidden = !project;
  }
  select(scope);

  // ----- auto-add: off unless a saved consent says otherwise ------------------------------------------------------
  const autoAdd = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', id: 'connect-auto-add', 'aria-describedby': 'connect-auto-add-help' }));
  const autoAddNote = h('p', { class: 'muted small', id: 'connect-auto-add-note' });
  const autoAddRow = h('div', { class: 'pg-field connect-auto-add' },
    h('label', { for: 'connect-auto-add' }, autoAdd, ' ', COPY.autoAddLabel),
    h('p', { class: 'muted small', id: 'connect-auto-add-help', text: COPY.autoAddHelp }),
    autoAddNote);
  api
    .powerAutoAdd()
    .then((state) => {
      if (state?.enabled === true) autoAdd.checked = true;
      if (state?.writable === false) autoAddNote.textContent = COPY.autoAddNotSaved;
    })
    .catch(() => {});

  // ----- installed copies and removal ---------------------------------------------------------------------------
  const installs = h('div', { class: 'connect-installs', id: 'connect-installs' });
  /** @param {any[]} list */
  function showInstalls(list) {
    if (!Array.isArray(list) || list.length === 0) {
      installs.replaceChildren();
      return;
    }
    installs.replaceChildren(
      h('p', { text: COPY.removeLead }),
      h('ul', { class: 'plain-list' },
        ...list.map((entry) => {
          const button = h('button', { type: 'button', class: 'btn btn-quiet connect-remove', dataset: { scope: entry.scope }, text: COPY.removeButton });
          button.addEventListener('click', () => showRemove(entry, button, refresh));
          return h('li', { dataset: { scope: entry.scope } }, h('span', { text: scopeWord(entry.scope) }), ' ', h('span', { class: 'muted', text: entry.mode === 'power' ? COPY.modePower : COPY.modeDirect }), ' ', path(String(entry.kiroPath ?? '')), ' ', button);
        })));
  }
  async function refresh() {
    try {
      showInstalls((await api.powerInfo())?.installs);
    } catch {
      // The list stays as it was
    }
  }
  showInstalls(info.installs);

  // The copy button needs its text now: the snippet is fetched ahead of the click
  const copyHost = h('span', { class: 'connect-copy' });
  api
    .powerSnippet()
    .then((answer) => {
      if (typeof answer?.snippet === 'string') {
        const button = copyButton(answer.snippet, COPY.copyMcp, { text: COPY.copyMcp });
        button.classList.remove('btn-small');
        button.addEventListener('click', () => announce(COPY.copyMcpDone));
        copyHost.replaceChildren(button);
      }
    })
    .catch(() => copyHost.replaceChildren(h('span', { class: 'muted small', text: COPY.copyMcpFailed })));

  connect.addEventListener('click', async () => {
    error.replaceChildren();
    const workspacePath = folder.value.trim();
    if (scope === 'project' && workspacePath === '') {
      folder.setAttribute('aria-invalid', 'true');
      error.replaceChildren(h('p', { text: COPY.folderHelp }));
      folder.focus();
      return;
    }
    folder.removeAttribute('aria-invalid');
    connect.disabled = true;
    connect.textContent = COPY.checking;
    const chosen = scope;
    const mode = currentMode();
    try {
      const { status, body: answer } = await api.powerPreview(chosen, workspacePath, mode);
      if (status !== 200) {
        error.replaceChildren(...failure(COPY.previewFailed, answer));
        return;
      }
      showPreview(answer, chosen, mode, autoAdd.checked, connect, refresh);
    } catch (err) {
      error.replaceChildren(...failure(COPY.previewFailed, null, err));
    } finally {
      connect.disabled = false;
      connect.textContent = COPY.connectButton;
    }
  });

  body.replaceChildren(
    h('p', { id: 'connect-lead', text: lead ?? COPY.connectLead }),
    scopeSet,
    globalSlot,
    folderSlot,
    modeSet,
    autoAddRow,
    error,
    h('div', { class: 'run-bar' }, connect, copyHost),
    installs
  );
}

/**
 * The confirmation dialog. Cancel and Escape close it without any install request.
 * @param {any} preview the answer of `POST /api/power/preview`
 * @param {string} scope
 * @param {string} mode 'power' or 'mcp', as chosen when the preview was asked for
 * @param {boolean} wantsAutoAdd
 * @param {HTMLElement} opener
 * @param {() => Promise<void>} refresh
 */
function showPreview(preview, scope, mode, wantsAutoAdd, opener, refresh) {
  const files = Array.isArray(preview.files) ? preview.files : [];
  const error = h('div', { class: 'run-error', role: 'alert' });
  const confirm = /** @type {HTMLButtonElement} */ (h('button', { type: 'button', class: 'btn btn-primary', id: 'connect-confirm', text: COPY.confirm }));
  /** @type {ReturnType<typeof openDialog>} */
  let dialog;
  const cancel = h('button', { type: 'button', class: 'btn btn-quiet', id: 'connect-cancel', text: COPY.cancel, onclick: () => dialog.close() });
  const outcomeWord = (o) => (o === 'merge' ? COPY.outcomeMerge : o === 'replace' ? COPY.outcomeReplace : o === 'remove' ? COPY.outcomeRemove : COPY.outcomeCreate);
  const already = preview.alreadyInstalled === true;
  const notices = Array.isArray(preview.notices) ? preview.notices : [];
  // One line per file that will be backed up. Without a `backups` list the single `backup` flag of Direct mode decides
  const backedUp = Array.isArray(preview.backups) ? preview.backups.filter((b) => b?.willWrite === true) : null;
  const backupBlock =
    backedUp === null
      ? [h('p', { class: 'connect-backup', text: preview.backup === true ? COPY.backupYes : COPY.backupNone })]
      : backedUp.length === 0
        ? [h('p', { class: 'connect-backup', text: COPY.backupNone })]
        : [h('p', { class: 'connect-backup', text: COPY.backupYes }), h('ul', { class: 'plain-list' }, ...backedUp.map((b) => h('li', null, path(String(b.path)))))];

  if (already) confirm.disabled = true;
  const content = [
    already ? h('p', { class: 'connect-already', text: COPY.alreadyInstalled }) : h('p', { text: COPY.dialogLead }),
    h('p', null, path(String(preview.kiroPath ?? ''))),
    already
      ? null
      : h('ul', { class: 'plain-list connect-files' },
          ...files.map((f) => h('li', { dataset: { outcome: f.outcome } }, h('span', { class: 'outcome', text: outcomeWord(f.outcome) }), ' ', path(String(f.path))))),
    ...notices.map((n) => h('p', { class: 'notice', role: 'note', text: String(n?.text ?? '') })),
    preview.replacesEntry === true ? h('p', { class: 'notice', role: 'note', text: COPY.replaceNotice }) : null,
    ...(already ? [] : backupBlock),
    error,
    h('div', { class: 'run-bar' }, confirm, cancel),
  ].filter((n) => n !== null);

  dialog = openDialog({ title: COPY.dialogTitle, content: /** @type {Node[]} */ (content), opener });

  confirm.addEventListener('click', async () => {
    error.replaceChildren();
    confirm.disabled = true;
    confirm.textContent = COPY.installing;
    try {
      const { status, body } = await api.powerInstall(preview.confirmationId, preview.kiroPath, scope, wantsAutoAdd, mode);
      if (status !== 200) {
        error.replaceChildren(...failure(COPY.installFailed, body));
        return;
      }
      showSuccess(dialog, preview, body, wantsAutoAdd);
      refresh();
    } catch (err) {
      error.replaceChildren(...failure(COPY.installFailed, null, err));
    } finally {
      confirm.disabled = false;
      confirm.textContent = COPY.confirm;
    }
  });
}

/** @param {ReturnType<typeof openDialog>} dialog @param {any} preview @param {any} result @param {boolean} wantsAutoAdd */
function showSuccess(dialog, preview, result, wantsAutoAdd) {
  const written = Array.isArray(result?.written) ? result.written : [];
  const placeholders = Array.isArray(result?.placeholders) ? result.placeholders : [];
  // Names only, never a value. The preview already carried the names; the install answer is the later truth
  const missing = Array.isArray(result?.missingSecrets) ? result.missingSecrets : Array.isArray(preview?.missingSecrets) ? preview.missingSecrets : [];
  const closeButton = h('button', { type: 'button', class: 'btn btn-primary', id: 'connect-close', text: COPY.close, onclick: () => dialog.close() });
  dialog.element.querySelector('.dialog-title')?.replaceChildren(COPY.connectedTitle);
  const notice = credentialsNotice(result, preview);
  dialog.setContent(
    h('p', { text: COPY.connectedLead }),
    h('ul', { class: 'plain-list' }, ...written.map((p) => h('li', null, path(String(p))))),
    notice === 'placeholders'
      ? h('div', { class: 'connect-placeholders' }, h('p', { text: COPY.placeholdersLead }), h('ul', { class: 'plain-list' }, ...placeholders.map((n) => h('li', null, chip(String(n), 'secret')))))
      : notice === 'vault'
        ? h('p', { class: 'muted connect-vault', text: COPY.credentialsFromVault })
        : notice === 'none'
          ? h('p', { class: 'muted', text: COPY.noPlaceholders })
          : null,
    missing.length > 0
      ? h('div', { class: 'notice connect-missing', role: 'note' },
          h('p', { text: COPY.missingLead }),
          h('ul', { class: 'plain-list' }, ...missing.map((n) => h('li', null, chip(String(n), 'secret')))),
          h('a', { href: href('credentials'), text: COPY.missingLink, onclick: () => dialog.close() }))
      : null,
    wantsAutoAdd && result?.autoAddSaved === false ? h('p', { class: 'muted', text: COPY.autoAddNotSaved }) : null,
    h('p', { class: 'connect-reload', text: COPY.connectedReload }),
    h('div', { class: 'run-bar' }, closeButton)
  );
  announce(COPY.connectedTitle);
  closeButton.focus();
}

/**
 * Confirmation, then removal of one install. A failure keeps the dialog open.
 * @param {any} entry an item of `info.installs`
 * @param {HTMLElement} opener
 * @param {() => Promise<void>} refresh
 */
function showRemove(entry, opener, refresh) {
  const error = h('div', { class: 'run-error', role: 'alert' });
  const confirm = /** @type {HTMLButtonElement} */ (h('button', { type: 'button', class: 'btn btn-primary', id: 'connect-remove-confirm', text: COPY.removeConfirm }));
  /** @type {ReturnType<typeof openDialog>} */
  let dialog;
  const cancel = h('button', { type: 'button', class: 'btn btn-quiet', id: 'connect-remove-cancel', text: COPY.cancel, onclick: () => dialog.close() });
  dialog = openDialog({
    title: COPY.removeButton,
    opener,
    content: [h('p', { text: COPY.removeConfirmLead }), h('p', null, path(String(entry.kiroPath ?? ''))), error, h('div', { class: 'run-bar' }, confirm, cancel)],
  });
  confirm.addEventListener('click', async () => {
    error.replaceChildren();
    confirm.disabled = true;
    confirm.textContent = COPY.removing;
    try {
      const { status, body } = await api.powerRemove(entry.scope);
      if (status !== 200) {
        error.replaceChildren(...failure(COPY.removeFailed, body));
        return;
      }
      const removed = Array.isArray(body?.removed) ? body.removed : [];
      const closeButton = h('button', { type: 'button', class: 'btn btn-primary', id: 'connect-close', text: COPY.close, onclick: () => dialog.close() });
      dialog.element.querySelector('.dialog-title')?.replaceChildren(COPY.removedTitle);
      dialog.setContent(
        removed.length > 0 ? h('p', { text: COPY.removedLead }) : h('p', { text: COPY.removeNothing }),
        h('ul', { class: 'plain-list' }, ...removed.map((p) => h('li', null, path(String(p))))),
        h('p', { class: 'connect-reload', text: COPY.connectedReload }),
        h('div', { class: 'run-bar' }, closeButton)
      );
      announce(COPY.removedTitle);
      closeButton.focus();
      refresh();
    } catch (err) {
      error.replaceChildren(...failure(COPY.removeFailed, null, err));
    } finally {
      confirm.disabled = false;
      confirm.textContent = COPY.removeConfirm;
    }
  });
}
