import { validConfiguration } from '../metadata.js';
import { confirmDiscardChanges } from './discard-changes.js';
import { formEditor } from './form-editor.js';
import { tableEditor } from './table-editor.js';

const endpoint = '/api/metadata/draft';
const emptyConfig = { schema: [], table: { columns: [] }, form: { items: [] }, query: { filters: [], sort: [] } };

function comparableConfig(config) {
  return JSON.stringify(config, (_, value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(name => [name, value[name]]));
  });
}

export function schemaEditor(api) {
  const element = id => document.getElementById(id);
  const section = element('schema-builder');
  const status = element('schema-status');
  const feedback = element('schema-feedback');
  const form = element('schema-form');
  const controls = element('schema-controls');
  const fields = element('schema-fields');
  const reload = element('schema-reload');
  const add = element('schema-add');
  const save = element('schema-save');
  const publish = element('schema-publish');
  const confirmPublish = element('schema-publish-confirm');
  const tabs = Array.from(form.querySelectorAll('[role="tab"]'));
  const panels = tabs.map(tab => element(tab.getAttribute('aria-controls')));
  const template = element('schema-field-template');
  const optionTemplate = element('schema-option-template');
  const originalOptionValues = new WeakMap();
  let session;
  let draft;
  let publishedConfig;
  let pending;
  let stale = false;
  const layout = formEditor(() => !draft || controls.disabled, updateActions);
  const table = tableEditor(element('table-builder'), updateActions);

  function activateTab(index) {
    tabs.forEach((tab, position) => {
      const selected = position === index;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      panels[position].hidden = !selected;
    });
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => activateTab(index));
    tab.addEventListener('keydown', event => {
      const destinations = {
        ArrowLeft: (index + tabs.length - 1) % tabs.length,
        ArrowRight: (index + 1) % tabs.length,
        Home: 0,
        End: tabs.length - 1,
      };
      const next = destinations[event.key];
      if (next === undefined) return;
      event.preventDefault();
      activateTab(next);
      tabs[next].focus();
    });
  });

  function appendOption(list, addOption, value) {
    const row = optionTemplate.content.firstElementChild.cloneNode(true);
    const option = row.querySelector('[name="option"]');
    option.value = value;
    originalOptionValues.set(option, value);
    option.addEventListener('input', () => originalOptionValues.delete(option), { once: true });
    row.querySelector('[data-remove-option]').addEventListener('click', () => {
      row.remove();
      addOption.disabled = false;
      addOption.focus();
      syncSchema();
    });
    list.append(row);
    addOption.disabled = list.children.length >= 25;
    return option;
  }

  function appendField(field, isNew = false) {
    const row = template.content.firstElementChild.cloneNode(true);
    row.dataset.fieldId = field.id;
    const { label, type, required } = row.elements;
    const options = row.querySelector('[data-options]');
    const optionList = options.querySelector('[data-option-list]');
    const addOption = options.querySelector('[data-add-option]');
    const discard = row.querySelector('[data-discard-field]');
    label.value = field.label;
    type.value = field.type;
    required.checked = field.required;
    field.options.forEach(option => appendOption(optionList, addOption, option));
    addOption.addEventListener('click', () => {
      appendOption(optionList, addOption, '').focus();
      syncSchema();
    });

    function showOptions() {
      options.hidden = type.value !== 'select';
    }
    type.addEventListener('change', showOptions);
    showOptions();
    if (isNew) {
      discard.hidden = false;
      discard.addEventListener('click', () => {
        if (discard.hidden) return;
        row.remove();
        add.disabled = false;
        add.focus();
        syncSchema();
      });
    }
    fields.append(row);
    add.disabled = fields.children.length >= 50;
    return label;
  }

  function hasUnsavedChanges() {
    return Boolean(draft && comparableConfig(readConfig()) !== comparableConfig(draft.config));
  }

  function isPending() {
    return Boolean(pending || confirmPublish.open);
  }

  function isWriting() {
    return Boolean(pending?.writing || confirmPublish.open);
  }

  function updateActions() {
    const dirty = hasUnsavedChanges();
    const published = !stale && draft && publishedConfig && comparableConfig(draft.config) === comparableConfig(publishedConfig);
    const readyToPublish = Boolean(draft && draft.draftRevision > 0 && !stale && !dirty);
    save.disabled = isPending() || !dirty;
    publish.disabled = isPending() || !readyToPublish;
    save.classList.toggle('primary-action', dirty);
    publish.classList.toggle('primary-action', readyToPublish);

    let message = pending?.message ?? '';
    if (!message && draft) {
      if (dirty) message = 'Unsaved changes';
      else if (published) message = 'Published';
      else if (draft.draftRevision > 0) message = 'Draft saved';
      else message = 'No saved draft';
    }
    if (status.textContent !== message) status.textContent = message;
  }

  function setPending(message, writing = false) {
    pending = message ? { message, writing } : null;
    controls.disabled = reload.disabled = Boolean(message);
    updateActions();
  }

  function renderDraft() {
    fields.replaceChildren();
    add.disabled = false;
    draft.config.schema.forEach(field => appendField(field));
    element('schema-empty').hidden = draft.config.schema.length > 0;
    layout.load(draft.config.schema, draft.config.form.items);
    table.load(draft.config);
    form.hidden = false;
  }

  async function loadDraft() {
    const { signal } = session;
    publishedConfig = null;
    setPending('Loading draft…');
    feedback.textContent = '';
    try {
      const [saved, published] = await Promise.all([
        api(endpoint, 'GET', true, { signal }),
        api('/api/metadata', 'GET', true, { signal }),
      ]);
      if (signal.aborted) return;
      draft = { config: saved.config ?? emptyConfig, draftRevision: saved.draftRevision };
      publishedConfig = published.config;
      stale = false;
      renderDraft();
      reload.hidden = true;
    } catch (error) {
      if (signal.aborted) return;
      reload.hidden = false;
      feedback.textContent = error.message;
    } finally {
      if (!signal.aborted) setPending('');
    }
  }

  function restoreActionFocus(action, active) {
    if (active === action && !section.hidden &&
        (document.activeElement === document.body || document.activeElement === action)) {
      (action.disabled || action.hidden ? status : action).focus({ preventScroll: true });
    }
  }

  add.addEventListener('click', () => {
    appendField({ id: crypto.randomUUID(), label: '', type: 'text', required: false, options: [] }, true).focus();
    syncSchema();
  });
  reload.addEventListener('click', async () => {
    const owner = session;
    if (!owner || isPending()) return;
    if (hasUnsavedChanges()) {
      reload.focus({ preventScroll: true });
      if (!await confirmDiscardChanges()) return;
    }
    if (session !== owner || isPending()) return;
    const active = document.activeElement;
    await loadDraft();
    if (!owner.signal.aborted) restoreActionFocus(reload, active);
  });
  fields.addEventListener('input', syncSchema);

  function readSchema() {
    const originalFields = new Map(draft.config.schema.map(field => [field.id, field]));
    return Array.from(fields.children, row => {
      const id = row.dataset.fieldId;
      const { label, type, required } = row.elements;
      const original = originalFields.get(id);
      return {
        id,
        label: original && label.value === original.label.replace(/[\r\n]/g, '') ? original.label : label.value.trim(),
        type: type.value,
        required: required.checked,
        options: type.value === 'select'
          ? Array.from(row.querySelectorAll('[name="option"]'), option => originalOptionValues.get(option) ?? option.value)
          : original?.options ?? [],
      };
    });
  }

  function syncSchema() {
    if (!draft) return;
    const schema = readSchema();
    layout.updateSchema(schema);
    table.updateSchema(schema);
    element('schema-empty').hidden = schema.length > 0;
    updateActions();
  }

  function readConfig() {
    return { ...draft.config, schema: readSchema(), form: { items: layout.readItems() }, ...table.read() };
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!draft || isPending() || !hasUnsavedChanges()) return;

    const config = readConfig();
    if (!validConfiguration(config)) {
      feedback.textContent = 'Check field names, select options, form headings, and table filters before saving.';
      return;
    }

    const { signal } = session;
    const active = document.activeElement;
    setPending('Saving draft…', true);
    feedback.textContent = '';
    try {
      const saved = await api(endpoint, 'PUT', true, { body: { config, draftRevision: draft.draftRevision }, signal });
      if (signal.aborted) return;
      draft = saved;
      // Saving returns only the draft. A publish in another session may have changed the live configuration.
      publishedConfig = null;
      stale = false;
      fields.querySelectorAll('[data-discard-field]').forEach(button => { button.hidden = true; });
      reload.hidden = true;
    } catch (error) {
      if (signal.aborted) return;
      if (error.status === 409) {
        stale = true;
        reload.hidden = false;
        feedback.textContent = 'Another admin saved this draft. Reload the saved draft to try again.';
      } else {
        feedback.textContent = error.message;
      }
    } finally {
      if (!signal.aborted) {
        setPending('');
        restoreActionFocus(save, active);
      }
    }
  });

  publish.addEventListener('click', () => {
    if (publish.disabled || isPending()) return;
    confirmPublish.returnValue = '';
    publish.focus({ preventScroll: true });
    confirmPublish.showModal();
  });

  confirmPublish.addEventListener('close', async () => {
    if (!draft || section.hidden) return;
    if (confirmPublish.returnValue !== 'publish') {
      publish.focus({ preventScroll: true });
      return;
    }

    const { signal } = session;
    const active = document.activeElement;
    setPending('Publishing draft…', true);
    feedback.textContent = '';
    try {
      const published = await api('/api/metadata/publish', 'POST', true, {
        body: { draftRevision: draft.draftRevision }, signal,
      });
      if (signal.aborted) return;
      publishedConfig = published.config;
      reload.hidden = true;
      document.dispatchEvent(new CustomEvent('erp:published', { detail: published }));
    } catch (error) {
      if (signal.aborted) return;
      const affected = Array.isArray(error.fields) ? error.fields : [];
      const names = new Map(draft.config.schema.map(field => [field.id, field.label]));
      feedback.textContent = affected.length
        ? error.message + ' Fields: ' + affected.map(id => names.get(id) ?? id).join(', ')
        : error.message;
      if (error.status === 409 && !affected.length) {
        stale = true;
        reload.hidden = false;
      }
    } finally {
      if (!signal.aborted) {
        setPending('');
        restoreActionFocus(publish, active);
      }
    }
  });

  return {
    hasUnsavedChanges,
    isWriting,
    show() {
      section.hidden = false;
      session = new AbortController();
      loadDraft();
    },
    hide() {
      session?.abort();
      session = null;
      draft = null;
      publishedConfig = null;
      stale = false;
      form.hidden = true;
      reload.hidden = true;
      fields.replaceChildren();
      layout.clear();
      table.load(emptyConfig);
      activateTab(0);
      setPending('');
      feedback.textContent = '';
      section.hidden = true;
      if (confirmPublish.open) confirmPublish.close('');
    },
  };
}
