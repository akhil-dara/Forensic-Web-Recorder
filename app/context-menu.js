'use strict';

/**
 * Browser-style context menus built from Electron's WebContents `context-menu` parameters.
 * The menu itself is rendered by the recorder UI (so it appears in the window video); the
 * main process owns the closed command allowlist and journals open/command/dismiss facts.
 */

const COMMANDS = Object.freeze({
  back: { label: 'Back' },
  forward: { label: 'Forward' },
  reload: { label: 'Reload' },
  'open-link-foreground-tab': { label: 'Open link in new tab' },
  'open-link-background-tab': { label: 'Open link in background tab' },
  'open-link-new-window': { label: 'Open link in new window' },
  'copy-link-address': { label: 'Copy link address' },
  'save-link-as': { label: 'Save link target as evidence' },
  'open-image-new-tab': { label: 'Open image in new tab' },
  'copy-image-address': { label: 'Copy image address' },
  'save-image-as': { label: 'Save image as evidence' },
  'save-media-as': { label: 'Save media as evidence' },
  'copy-text': { label: 'Copy' },
  cut: { label: 'Cut' },
  copy: { label: 'Copy' },
  paste: { label: 'Paste' },
  'select-all': { label: 'Select all' },
  'capture-screenshot': { label: 'Capture screenshot now' },
  'capture-dom': { label: 'Capture DOM snapshot now' },
  'view-page-source-evidence': { label: 'Record page source snapshot' }
});

function contextKind(params) {
  if (params.mediaType && params.mediaType !== 'none') return params.mediaType;
  if (params.linkURL) return 'link';
  if (params.isEditable) return params.inputFieldType === 'password' || params.formControlType === 'input-password' ? 'password-input' : 'editable'; // formControlType: the name current Electron gives it (inputFieldType is gone there)
  if (params.selectionText) return 'selection';
  return 'page';
}

function safeText(value, max = 300) { return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max); }

/** Summarize context parameters without retaining credential-like input values. */
function contextSummary(params) {
  const kind = contextKind(params);
  const sensitiveEditable = kind === 'password-input';
  return {
    context_kind: kind,
    menu_source_type: params.menuSourceType || 'unknown',
    x: params.x, y: params.y,
    frame_url: params.frameURL || '',
    page_url: params.pageURL || '',
    link_url: params.linkURL || '',
    link_text: safeText(params.linkText, 200),
    src_url: params.srcURL || '',
    media_type: params.mediaType || 'none',
    has_image_contents: Boolean(params.hasImageContents),
    selection_text: sensitiveEditable || params.isEditable ? undefined : safeText(params.selectionText, 300), // Text selected in a field is what was typed there, and this process cannot tell a sensitive field from another: its length only
    selection_withheld: params.isEditable && String(params.selectionText || '').length ? 'the selection is in an editable field: its length only' : undefined,
    selection_length: String(params.selectionText || '').length,
    selection_redacted: sensitiveEditable ? 'password-field' : undefined,
    is_editable: Boolean(params.isEditable),
    input_field_type: params.inputFieldType || params.formControlType || 'none',
    title_text: safeText(params.titleText, 200),
    alt_text: safeText(params.altText, 200),
    misspelled_word_present: Boolean(params.misspelledWord),
    edit_flags: params.editFlags ? { can_undo: Boolean(params.editFlags.canUndo), can_redo: Boolean(params.editFlags.canRedo), can_cut: Boolean(params.editFlags.canCut), can_copy: Boolean(params.editFlags.canCopy), can_paste: Boolean(params.editFlags.canPaste), can_select_all: Boolean(params.editFlags.canSelectAll) } : undefined,
    frame_id: params.frame?.frameToken || undefined,
    frame_is_main: params.frame ? Boolean(!params.frame.parent) : undefined
  };
}

function buildMenu(params, { canGoBack = false, canGoForward = false } = {}) {
  const context = contextSummary(params);
  const items = [];
  const add = (id, enabled = true) => items.push({ id, label: COMMANDS[id].label, enabled: Boolean(enabled) });
  const separator = () => { if (items.length && items[items.length - 1] !== 'separator') items.push('separator'); };
  if (context.link_url) { add('open-link-foreground-tab'); add('open-link-background-tab'); add('open-link-new-window'); add('copy-link-address'); add('save-link-as'); separator(); }
  if (context.media_type === 'image' && context.src_url) { add('open-image-new-tab'); add('copy-image-address'); add('save-image-as'); separator(); }
  if ((context.media_type === 'video' || context.media_type === 'audio') && context.src_url) { add('save-media-as'); separator(); }
  if (context.is_editable) { add('cut', context.edit_flags?.can_cut); add('copy', context.edit_flags?.can_copy && context.context_kind !== 'password-input'); add('paste', context.edit_flags?.can_paste); add('select-all', context.edit_flags?.can_select_all); separator(); }
  else if (context.selection_length > 0) { add('copy-text', context.edit_flags ? context.edit_flags.can_copy : true); separator(); }
  if (!context.link_url && !context.is_editable && context.selection_length === 0 && context.media_type === 'none') { add('back', canGoBack); add('forward', canGoForward); add('reload'); separator(); }
  add('capture-screenshot'); add('capture-dom'); add('view-page-source-evidence');
  return { items: items.filter((item, index, list) => !(item === 'separator' && (index === list.length - 1 || index === 0))), context };
}

function isAllowedCommand(commandId) { return Object.prototype.hasOwnProperty.call(COMMANDS, commandId); }

module.exports = { COMMANDS, buildMenu, contextSummary, contextKind, isAllowedCommand };
