import { filterOperators, validFilter } from '../metadata.js';

const limit = 50;
const operatorLabels = {
  eq: 'Equals',
  ne: 'Does not equal',
  contains: 'Contains',
  lt: 'Less than',
  lte: 'Less than or equal to',
  gt: 'Greater than',
  gte: 'Greater than or equal to',
};

function create(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function labeled(name, input) {
  const label = create('label', name);
  label.append(input);
  return label;
}

function setOptions(select, options, current, missingLabel) {
  select.replaceChildren(...options.map(([value, label]) => new Option(label, value)));
  if (!options.some(([value]) => value === current)) {
    const missing = new Option(missingLabel, current);
    missing.disabled = true;
    select.prepend(missing);
  }
  select.value = current;
}

function action(name, attr, handleClick, disabled = false) {
  const button = create('button', name);
  button.type = 'button';
  button.setAttribute(attr, '');
  button.disabled = disabled;
  button.addEventListener('click', handleClick);
  return button;
}

function defaultFilter(field) {
  return {
    fieldId: field.id,
    operator: 'eq',
    value: field.type === 'number' ? null : field.type === 'select' ? field.options[0] ?? '' : '',
  };
}

export function tableEditor(panel, onChange) {
  const get = id => panel.querySelector('#' + id);
  const columnRows = get('table-columns');
  const filterRows = get('table-filters');
  const sortRows = get('table-sort');
  const columnField = get('table-column-field');
  const addColumn = get('table-add-column');
  const addFilter = get('table-add-filter');
  const addSort = get('table-add-sort');
  let schema = [];
  let columns = [];
  let filters = [];
  let sort = [];

  function fieldOptions(fields) {
    return fields.map(field => [field.id, field.label || 'Untitled field']);
  }

  function rowActions(items, index, rows, addButton, render, reorder) {
    const actions = create('div');
    actions.className = 'actions';
    function move(offset, attr) {
      const next = index + offset;
      [items[index], items[next]] = [items[next], items[index]];
      render();
      onChange();
      const button = rows.children[next].querySelector('[' + attr + ']');
      (button.disabled ? rows.children[next].querySelector('[data-remove]') : button).focus();
    }
    if (reorder) {
      actions.append(
        action('Move up', 'data-up', () => move(-1, 'data-up'), index === 0),
        action('Move down', 'data-down', () => move(1, 'data-down'), index === items.length - 1),
      );
    }
    actions.append(action('Remove', 'data-remove', () => {
      items.splice(index, 1);
      render();
      onChange();
      const row = rows.children[Math.min(index, rows.children.length - 1)];
      (row?.querySelector('[data-remove]') ?? addButton).focus();
    }));
    return actions;
  }

  function renderColumns() {
    const labels = new Map(fieldOptions(schema));
    columnRows.replaceChildren(...columns.map((id, index) => {
      const row = create('li');
      row.dataset.column = id;
      row.append(create('span', labels.get(id)), rowActions(columns, index, columnRows, addColumn, renderColumns, true));
      return row;
    }));
    const options = fieldOptions(schema.filter(field => !columns.includes(field.id)));
    const selected = options.find(([id]) => id === columnField.value) ?? options[0];
    setOptions(columnField, options, selected?.[0] ?? '', 'No available fields');
    columnField.disabled = addColumn.disabled = !selected;
  }

  function filterInput(field, filter) {
    const input = create(field.type === 'select' ? 'select' : field.type === 'text' ? 'textarea' : 'input');
    input.dataset.value = '';
    if (field.type === 'select') {
      const options = field.options.map(value => [value, value || '(Empty value)']);
      setOptions(input, options, filter.value, 'Choose an option');
    } else {
      if (field.type === 'text') {
        input.rows = 1;
        input.maxLength = 2000;
      } else {
        input.type = field.type;
        if (field.type === 'number') input.step = 'any';
      }
      input.value = filter.value ?? '';
    }
    input.addEventListener('input', () => {
      filter.value = field.type === 'number'
        ? Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : null
        : input.value;
    });
    return input;
  }

  function renderFilters() {
    const fields = new Map(schema.map(field => [field.id, field]));
    filterRows.replaceChildren(...filters.map((filter, index) => {
      const row = create('li');
      row.dataset.filter = '';
      const field = fields.get(filter.fieldId);
      const fieldSelect = create('select');
      fieldSelect.dataset.field = '';
      setOptions(fieldSelect, fieldOptions(schema), filter.fieldId, 'Choose a field');
      fieldSelect.addEventListener('change', () => {
        filters[index] = defaultFilter(fields.get(fieldSelect.value));
        renderFilters();
        onChange();
        filterRows.children[index].querySelector('[data-field]').focus();
      });
      const operator = create('select');
      operator.dataset.operator = '';
      setOptions(operator, Array.from(filterOperators[field.type], key => [key, operatorLabels[key]]),
        filter.operator, 'Choose an operator');
      const value = filterInput(field, filter);
      const validation = create('p');
      validation.className = 'filter-error';
      validation.setAttribute('role', 'status');
      function showValidation() {
        const validOperator = filterOperators[field.type].has(filter.operator);
        const valid = validFilter(filter, fields);
        operator.setAttribute('aria-invalid', String(!validOperator));
        value.setAttribute('aria-invalid', String(validOperator && !valid));
        validation.hidden = valid;
        validation.textContent = validOperator ? 'Enter a value that matches this field.' : 'Choose an operator for this field type.';
      }
      operator.addEventListener('change', () => {
        filter.operator = operator.value;
        showValidation();
        onChange();
      });
      value.addEventListener('input', () => {
        showValidation();
        onChange();
      });
      showValidation();
      row.append(labeled('Filter field', fieldSelect), labeled('Operator', operator), labeled('Value', value),
        validation, rowActions(filters, index, filterRows, addFilter, renderFilters, false));
      return row;
    }));
    addFilter.disabled = !schema.length || filters.length >= limit;
  }

  function unusedSortFields(except) {
    return schema.filter(field => field.id === except || !sort.some(item => item.fieldId === field.id));
  }

  function renderSort() {
    sortRows.replaceChildren(...sort.map((item, index) => {
      const row = create('li');
      row.dataset.sort = '';
      const fieldSelect = create('select');
      fieldSelect.dataset.field = '';
      setOptions(fieldSelect, fieldOptions(unusedSortFields(item.fieldId)), item.fieldId, 'Choose a field');
      fieldSelect.addEventListener('change', () => {
        item.fieldId = fieldSelect.value;
        renderSort();
        onChange();
        sortRows.children[index].querySelector('[data-field]').focus();
      });
      const direction = create('select');
      direction.dataset.direction = '';
      setOptions(direction, [['asc', 'Ascending'], ['desc', 'Descending']], item.direction, 'Choose a direction');
      direction.addEventListener('change', () => {
        item.direction = direction.value;
        onChange();
      });
      row.append(labeled('Sort field', fieldSelect), labeled('Direction', direction),
        rowActions(sort, index, sortRows, addSort, renderSort, true));
      return row;
    }));
    addSort.disabled = !unusedSortFields().length;
  }

  addColumn.addEventListener('click', () => {
    if (addColumn.disabled) return;
    columns.push(columnField.value);
    renderColumns();
    onChange();
    (columnField.disabled ? columnRows.lastElementChild.querySelector('[data-remove]') : columnField).focus();
  });
  addFilter.addEventListener('click', () => {
    if (addFilter.disabled) return;
    filters.push(defaultFilter(schema[0]));
    renderFilters();
    onChange();
    filterRows.lastElementChild.querySelector('[data-field]').focus();
  });
  addSort.addEventListener('click', () => {
    if (addSort.disabled) return;
    sort.push({ fieldId: unusedSortFields()[0].id, direction: 'asc' });
    renderSort();
    onChange();
    sortRows.lastElementChild.querySelector('[data-field]').focus();
  });

  function updateSchema(fields) {
    schema = fields;
    const ids = new Set(fields.map(field => field.id));
    columns = columns.filter(id => ids.has(id));
    filters = filters.filter(filter => ids.has(filter.fieldId));
    sort = sort.filter(item => ids.has(item.fieldId));
    renderColumns();
    renderFilters();
    renderSort();
  }

  return {
    load(config) {
      columns = [...config.table.columns];
      filters = config.query.filters.map(filter => ({ ...filter }));
      sort = config.query.sort.map(item => ({ ...item }));
      updateSchema(config.schema);
    },
    updateSchema,
    read() {
      return { table: { columns }, query: { filters, sort } };
    },
  };
}
