// Cross-cutting strings reused across many views — generic buttons, loading/
// error/saved copy, and useConfirm.js's own hardcoded defaults. Batches
// consume these keys but never add to this file directly (avoids merge
// collisions); a string that feels common-worthy but isn't here yet goes in
// that batch's own namespace instead.
export default {
  save: 'Save',
  cancel: 'Cancel',
  delete: 'Delete',
  edit: 'Edit',
  confirm: 'Confirm',
  close: 'Close',
  add: 'Add',
  remove: 'Remove',
  loading: 'Loading…',
  saving: 'Saving…',
  saved: 'Saved.',
  actionFailed: 'Action failed.',
  failedToLoad: 'Failed to load.',
  failedToSave: 'Failed to save.',
  pleaseConfirm: 'Please confirm',
}
