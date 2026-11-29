export function confirmDiscardChanges() {
  const dialog = document.getElementById('discard-changes');
  if (dialog.open) return Promise.resolve(false);

  // Escape can preserve returnValue from an earlier opening.
  dialog.returnValue = '';
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'discard'), { once: true });
    dialog.showModal();
  });
}
