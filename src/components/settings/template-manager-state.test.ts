import { describe, it, expect } from 'vitest';
import type { MessageTemplate, TemplateButton } from '@/types';
import {
  emptyForm,
  initialTemplateEditorState,
  patchButton,
  templateEditorReducer,
  templateListReducer,
  templateToForm,
  type TemplateEditorState,
  type TemplateFormData,
  type TemplateListState,
} from './template-manager-state';

// Recursively freezes so any in-place mutation by a reducer throws
// (ES modules run in strict mode).
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

function makeTemplate(
  overrides: Partial<MessageTemplate> = {}
): MessageTemplate {
  return {
    id: 't1',
    user_id: 'u1',
    name: 'order_update',
    category: 'Utility',
    body_text: 'Hi {{1}}',
    created_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function editorWith(
  form: Partial<TemplateFormData> = {},
  rest: Partial<TemplateEditorState> = {}
): TemplateEditorState {
  return deepFreeze({
    ...initialTemplateEditorState,
    ...rest,
    form: { ...emptyForm, ...form },
  });
}

describe('templateToForm', () => {
  it('maps nullish optional fields to empty defaults', () => {
    expect(templateToForm(makeTemplate())).toEqual({
      name: 'order_update',
      category: 'Utility',
      language: 'en_US',
      header_format: 'none',
      header_content: '',
      header_media_url: '',
      header_sample: '',
      body_text: 'Hi {{1}}',
      body_samples: [],
      footer_text: '',
      buttons: [],
    });
  });

  it('falls back to en_US for an empty language string', () => {
    expect(templateToForm(makeTemplate({ language: '' })).language).toBe(
      'en_US'
    );
  });

  it('copies populated fields, taking the first header sample', () => {
    const buttons: TemplateButton[] = [{ type: 'QUICK_REPLY', text: 'Yes' }];
    const form = templateToForm(
      makeTemplate({
        language: 'pt_BR',
        header_type: 'text',
        header_content: 'Hello {{1}}',
        header_media_url: 'https://x/y.png',
        sample_values: { header: ['Ana', 'ignored'], body: ['Bob'] },
        footer_text: 'Thanks',
        buttons,
      })
    );
    expect(form).toMatchObject({
      language: 'pt_BR',
      header_format: 'text',
      header_content: 'Hello {{1}}',
      header_media_url: 'https://x/y.png',
      header_sample: 'Ana',
      body_samples: ['Bob'],
      footer_text: 'Thanks',
      buttons,
    });
  });
});

describe('patchButton', () => {
  it('QUICK_REPLY only accepts text', () => {
    const btn = deepFreeze<TemplateButton>({ type: 'QUICK_REPLY', text: 'a' });
    expect(
      patchButton(btn, { text: 'b', url: 'u', phone_number: 'p', example: 'e' })
    ).toEqual({ type: 'QUICK_REPLY', text: 'b' });
  });

  it('URL accepts text, url and example but not phone_number', () => {
    const btn = deepFreeze<TemplateButton>({
      type: 'URL',
      text: 'a',
      url: 'x',
    });
    expect(
      patchButton(btn, { url: 'y', example: 'e', phone_number: 'p' })
    ).toEqual({
      type: 'URL',
      text: 'a',
      url: 'y',
      example: 'e',
    });
  });

  it('PHONE_NUMBER accepts text and phone_number but not example', () => {
    const btn = deepFreeze<TemplateButton>({
      type: 'PHONE_NUMBER',
      text: 'a',
      phone_number: '1',
    });
    expect(
      patchButton(btn, { phone_number: '2', example: 'e', url: 'u' })
    ).toEqual({
      type: 'PHONE_NUMBER',
      text: 'a',
      phone_number: '2',
    });
  });

  it('COPY_CODE accepts text and example but not url', () => {
    const btn = deepFreeze<TemplateButton>({
      type: 'COPY_CODE',
      text: 'a',
      example: 'c',
    });
    expect(patchButton(btn, { text: 'b', example: 'd', url: 'u' })).toEqual({
      type: 'COPY_CODE',
      text: 'b',
      example: 'd',
    });
  });
});

describe('templateListReducer', () => {
  const t1 = makeTemplate({ id: 't1' });
  const t2 = makeTemplate({ id: 't2' });

  it('templateDeleted filters the list and clears templateToDelete', () => {
    const state: TemplateListState = deepFreeze({
      loading: false,
      templates: [t1, t2],
      // Re-targeted dialog: cleared even though it isn't the deleted row.
      templateToDelete: t2,
      deletingId: 't1',
    });
    const next = templateListReducer(state, {
      type: 'templateDeleted',
      id: 't1',
    });
    expect(next.templates).toEqual([t2]);
    expect(next.templateToDelete).toBeNull();
    // deletingId is cleared separately by deleteFinished.
    expect(next.deletingId).toBe('t1');
    expect(
      templateListReducer(next, { type: 'deleteFinished' }).deletingId
    ).toBeNull();
  });
});

describe('templateEditorReducer: dialog lifecycle', () => {
  it('editorCancelled closes but keeps editingId and form', () => {
    const state = editorWith({ name: 'dirty' }, { open: true, editingId: 'x' });
    const next = templateEditorReducer(state, { type: 'editorCancelled' });
    expect(next.open).toBe(false);
    expect(next.editingId).toBe('x');
    expect(next.form.name).toBe('dirty');
  });

  it('editorClosed resets editingId and form', () => {
    const state = editorWith({ name: 'dirty' }, { open: true, editingId: 'x' });
    const next = templateEditorReducer(state, { type: 'editorClosed' });
    expect(next.open).toBe(false);
    expect(next.editingId).toBeNull();
    expect(next.form).toEqual(emptyForm);
  });

  it('editorOpened reopens keeping editingId and form', () => {
    const state = editorWith({ name: 'dirty' }, { editingId: 'x' });
    const next = templateEditorReducer(state, { type: 'editorOpened' });
    expect(next.open).toBe(true);
    expect(next.editingId).toBe('x');
    expect(next.form.name).toBe('dirty');
  });
});

describe('templateEditorReducer: form fields and samples', () => {
  it('bodySamplesResized grows with empty strings', () => {
    const state = editorWith({ body_samples: ['a'] });
    const next = templateEditorReducer(state, {
      type: 'bodySamplesResized',
      count: 3,
    });
    expect(next.form.body_samples).toEqual(['a', '', '']);
  });

  it('bodySamplesResized shrinks, keeping the leading entries', () => {
    const state = editorWith({ body_samples: ['a', 'b', 'c'] });
    const next = templateEditorReducer(state, {
      type: 'bodySamplesResized',
      count: 1,
    });
    expect(next.form.body_samples).toEqual(['a']);
  });

  it('bodySamplesResized returns the same state object when length matches', () => {
    const state = editorWith({ body_samples: ['a', 'b'] });
    expect(
      templateEditorReducer(state, { type: 'bodySamplesResized', count: 2 })
    ).toBe(state);
  });
});

describe('templateEditorReducer: buttons', () => {
  it('buttonTypeChanged replaces the button with an empty one of the new type', () => {
    const state = editorWith({
      buttons: [{ type: 'QUICK_REPLY', text: 'keep?' }],
    });
    const toUrl = templateEditorReducer(state, {
      type: 'buttonTypeChanged',
      index: 0,
      buttonType: 'URL',
    });
    expect(toUrl.form.buttons).toEqual([{ type: 'URL', text: '', url: '' }]);
    const toPhone = templateEditorReducer(state, {
      type: 'buttonTypeChanged',
      index: 0,
      buttonType: 'PHONE_NUMBER',
    });
    expect(toPhone.form.buttons).toEqual([
      { type: 'PHONE_NUMBER', text: '', phone_number: '' },
    ]);
    const toCode = templateEditorReducer(state, {
      type: 'buttonTypeChanged',
      index: 0,
      buttonType: 'COPY_CODE',
    });
    expect(toCode.form.buttons).toEqual([
      { type: 'COPY_CODE', text: '', example: '' },
    ]);
  });
});
