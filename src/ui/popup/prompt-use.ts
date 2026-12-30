import type { AssetInput } from '../../core/types.js';
import type { PromptTemplate } from '../../core/prompt-template.js';
export interface PromptUseSession { asset: AssetInput; template: PromptTemplate; values: Record<string, string>; fromEditor: boolean; busy: boolean; error: string }
interface PromptUseOptions { onCopy: (content: string, session: PromptUseSession) => Promise<void>; onExit: (session: PromptUseSession) => void; onEdit: (session: PromptUseSession) => void; validateSession: (session: PromptUseSession) => string }
import { escapeHtml } from '../markup.js';
import { fillPromptTemplate, parsePromptTemplate } from '../../core/prompt-template.js';

// This session is intentionally separate from persisted editor drafts.
export function createPromptUse({ onCopy, onExit, onEdit, validateSession }: PromptUseOptions) {
  let session: PromptUseSession = null;

  function open(asset: AssetInput, { fromEditor = false } = {}) {
    const template = parsePromptTemplate(asset.content);
    session = { asset: structuredClone(asset), template, values: Object.create(null), fromEditor, busy: false, error: '' };
  }

  function syncFieldHeight(field: HTMLTextAreaElement) {
    if (typeof CSS === 'undefined' || !CSS.supports?.('field-sizing', 'content')) {
      field.style.height = 'auto';
      field.style.height = `${Math.max(38, Math.min(160, field.scrollHeight))}px`;
    }
  }

  function render() {
    const { asset, template, values } = session;
    const isCommand = asset.type === 'command';
    const counts = new Map<string, number>();
    const nameToIndex = new Map<string, number>(template.names.map((name, index) => [name, index]));
    for (const segment of template.segments) {
      if (segment.name !== undefined) counts.set(segment.name, (counts.get(segment.name) ?? 0) + 1);
    }
    const preview = template.segments.map((segment) => {
      if (segment.name === undefined) return escapeHtml(segment.text);
      const index = nameToIndex.get(segment.name);
      const value = values[segment.name];
      const filled = Boolean(value?.trim());
      return `<mark class="prompt-slot" data-slot="${index}" data-raw="${escapeHtml(segment.raw)}" data-filled="${filled}">${escapeHtml(filled ? value : segment.raw)}</mark>`;
    }).join('');
    const fields = template.names.map((name, index) => {
      const count = counts.get(name) ?? 1;
      const value = values[name] ?? '';
      return `<div class="field prompt-field">
        <div class="field-head"><label for="prompt-var-${index}">${escapeHtml(name)}</label>${count > 1 ? `<span class="prompt-field-count">×${count}</span>` : ''}</div>
        <textarea id="prompt-var-${index}" class="prompt-field-input${isCommand ? ' is-command' : ''}" rows="1" data-variable="${index}" aria-label="${escapeHtml(name)}" placeholder="输入 ${escapeHtml(name)}">${escapeHtml(value)}</textarea>
      </div>`;
    }).join('');
    const previewClass = `prompt-preview${isCommand ? ' is-command' : ''}`;
    return `<form id="prompt-use-form" class="prompt-use-form">
        <div class="prompt-preview-section">
          <div class="prompt-preview-head"><span class="prompt-preview-label">预览</span><span id="prompt-progress" class="prompt-progress"></span></div>
          <pre id="prompt-result" class="${previewClass}">${preview}</pre>
        </div>
        <div class="prompt-fields">${fields}</div>
        <p id="prompt-use-error" class="form-help editor-error" role="alert" hidden></p>
        <div class="editor-footer prompt-use-footer"><button type="button" class="button button-ghost button-small" data-action="prompt-clear">清空</button><button type="submit" class="button button-primary button-small prompt-copy-btn">复制结果</button></div>
      </form>`;
  }

  function feedback() {
    const form = document.querySelector<HTMLFormElement>('#prompt-use-form');
    if (!session || !form) return;
    const problem = validateSession(session);
    const { names } = session.template;
    const missing = names.filter((name) => !session.values[name]?.trim());
    const progress = form.querySelector<HTMLElement>('#prompt-progress');
    progress.textContent = `已填写 ${names.length - missing.length}/${names.length}`;
    progress.dataset.complete = String(names.length > 0 && missing.length === 0);
    for (const slot of form.querySelectorAll<HTMLElement>('#prompt-result [data-slot]')) {
      const name = names[Number(slot.dataset.slot)];
      if (name === undefined) continue;
      const value = session.values[name];
      const filled = Boolean(value?.trim());
      slot.textContent = filled ? value : (slot.dataset.raw ?? `{{${name}}}`);
      slot.dataset.filled = String(filled);
    }
    const error = form.querySelector<HTMLElement>('#prompt-use-error');
    error.textContent = problem || session.error;
    error.hidden = !error.textContent;
    form.setAttribute('aria-busy', String(session.busy));
    for (const control of Array.from(form.elements) as (HTMLInputElement | HTMLButtonElement | HTMLSelectElement | HTMLTextAreaElement)[]) control.disabled = session.busy;
    const editButton = document.querySelector<HTMLButtonElement>('[data-action="prompt-edit"]');
    if (editButton) editButton.disabled = session.busy;
    form.querySelector<HTMLButtonElement>('[type="submit"]').disabled = session.busy || Boolean(problem);
  }

  function input(field: HTMLTextAreaElement) {
    if (!session || field.dataset.variable === undefined || session.busy) return;
    const name = session.template.names[Number(field.dataset.variable)];
    session.values[name] = field.value;
    session.error = '';
    syncFieldHeight(field);
    feedback();
  }

  async function copy() {
    const current = session;
    if (!current || current.busy) return;
    try {
      const problem = validateSession(current);
      if (problem) throw new Error(problem);
      const content = fillPromptTemplate(current.template, current.values);
      current.busy = true;
      current.error = '';
      feedback();
      await onCopy(content, current);
    } catch (error) {
      current.error = error.message;
      const missing = current.template.names.find((name) => !current.values[name]?.trim());
      if (session === current && missing) document.querySelector<HTMLTextAreaElement>(`[data-variable="${current.template.names.indexOf(missing)}"]`)?.focus();
    } finally {
      current.busy = false;
      if (session === current) feedback();
    }
  }

  function action(action) {
    if (!session || session.busy) return;
    if (action === 'prompt-back') { const current = session; session = null; onExit(current); return; }
    if (action === 'prompt-edit') { const current = session; session = null; onEdit(current); return; }
    if (action === 'prompt-clear') {
      session.values = Object.create(null);
      session.error = '';
      document.querySelectorAll<HTMLTextAreaElement>('#prompt-use-form [data-variable]').forEach((field) => { field.value = ''; field.style.height = ''; });
    }
    feedback();
  }

  return { open, render, feedback, input, action, copy, clear() { session = null; }, get current() { return session; } };
}
