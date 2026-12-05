import type { MessageTemplate, TemplateButton } from '@/types';

export type HeaderFormat = 'none' | 'text' | 'image' | 'video' | 'document';

export interface TemplateFormData {
  name: string;
  category: MessageTemplate['category'];
  language: string;
  header_format: HeaderFormat;
  header_content: string;
  header_media_url: string;
  header_sample: string;
  body_text: string;
  body_samples: string[];
  footer_text: string;
  buttons: TemplateButton[];
}

export const emptyForm: TemplateFormData = {
  name: '',
  category: 'Marketing',
  language: 'en_US',
  header_format: 'none',
  header_content: '',
  header_media_url: '',
  header_sample: '',
  body_text: '',
  body_samples: [],
  footer_text: '',
  buttons: [],
};

export function emptyButton(type: TemplateButton['type']): TemplateButton {
  switch (type) {
    case 'QUICK_REPLY':
      return { type: 'QUICK_REPLY', text: '' };
    case 'URL':
      return { type: 'URL', text: '', url: '' };
    case 'PHONE_NUMBER':
      return { type: 'PHONE_NUMBER', text: '', phone_number: '' };
    case 'COPY_CODE':
      return { type: 'COPY_CODE', text: '', example: '' };
  }
}

export function templateToForm(template: MessageTemplate): TemplateFormData {
  return {
    name: template.name,
    category: template.category,
    language: template.language || 'en_US',
    header_format: (template.header_type ?? 'none') as HeaderFormat,
    header_content: template.header_content ?? '',
    header_media_url: template.header_media_url ?? '',
    header_sample: template.sample_values?.header?.[0] ?? '',
    body_text: template.body_text,
    body_samples: template.sample_values?.body ?? [],
    footer_text: template.footer_text ?? '',
    buttons: template.buttons ?? [],
  };
}

// The patch type unions every field across button variants. The
// conditional rendering below ensures only fields valid for the
// current button's `type` reach this function, so the runtime
// assertion + per-type spread preserves discriminated-union
// invariants without forcing every call site to thread the type
// through generics (which TS can't infer from a partial literal).
export type ButtonPatch = {
  text?: string;
  url?: string;
  phone_number?: string;
  example?: string;
};
export function patchButton(
  current: TemplateButton,
  patch: ButtonPatch
): TemplateButton {
  // Per-variant spread keeps the discriminant pinned. Switch
  // exhaustiveness is enforced by TypeScript.
  switch (current.type) {
    case 'QUICK_REPLY':
      return {
        ...current,
        ...(patch.text !== undefined && { text: patch.text }),
      };
    case 'URL':
      return {
        ...current,
        ...(patch.text !== undefined && { text: patch.text }),
        ...(patch.url !== undefined && { url: patch.url }),
        ...(patch.example !== undefined && { example: patch.example }),
      };
    case 'PHONE_NUMBER':
      return {
        ...current,
        ...(patch.text !== undefined && { text: patch.text }),
        ...(patch.phone_number !== undefined && {
          phone_number: patch.phone_number,
        }),
      };
    case 'COPY_CODE':
      return {
        ...current,
        ...(patch.text !== undefined && { text: patch.text }),
        ...(patch.example !== undefined && { example: patch.example }),
      };
  }
}

export interface TemplateListState {
  loading: boolean;
  templates: MessageTemplate[];
  // Template selected for the confirm-delete dialog. The destructive
  // action goes through this two-step so a slip on the trash icon
  // doesn't take the template off Meta as well as locally.
  templateToDelete: MessageTemplate | null;
  deletingId: string | null;
}

export type TemplateListAction =
  | { type: 'templatesLoadStarted' }
  | { type: 'templatesLoaded'; templates: MessageTemplate[] }
  | { type: 'templatesLoadFailed' }
  // No signed-in user / account — nothing to load.
  | { type: 'templatesLoadSkipped' }
  | { type: 'deleteRequested'; template: MessageTemplate }
  | { type: 'deleteDismissed' }
  | { type: 'deleteStarted'; id: string }
  // Also clears the confirm dialog, even if it was re-targeted meanwhile.
  | { type: 'templateDeleted'; id: string }
  | { type: 'deleteFinished' };

export const initialTemplateListState: TemplateListState = {
  loading: true,
  templates: [],
  templateToDelete: null,
  deletingId: null,
};

export function templateListReducer(
  state: TemplateListState,
  action: TemplateListAction
): TemplateListState {
  switch (action.type) {
    case 'templatesLoadStarted':
      return { ...state, loading: true };
    case 'templatesLoaded':
      return { ...state, templates: action.templates, loading: false };
    case 'templatesLoadFailed':
    case 'templatesLoadSkipped':
      return { ...state, loading: false };
    case 'deleteRequested':
      return { ...state, templateToDelete: action.template };
    case 'deleteDismissed':
      return { ...state, templateToDelete: null };
    case 'deleteStarted':
      return { ...state, deletingId: action.id };
    case 'templateDeleted':
      return {
        ...state,
        templates: state.templates.filter(
          (template) => template.id !== action.id
        ),
        templateToDelete: null,
      };
    case 'deleteFinished':
      return { ...state, deletingId: null };
  }
}

export type FormFieldChangedAction = {
  [K in keyof TemplateFormData]: {
    type: 'formFieldChanged';
    key: K;
    value: TemplateFormData[K];
  };
}[keyof TemplateFormData];

export interface TemplateEditorState {
  // Create/edit dialog. `editingId` is non-null when the dialog is
  // editing an existing row — switches the submit handler from POST
  // /submit to PATCH /[id] and changes the dialog title + CTA. Set to
  // the template id to pre-fill from a row.
  open: boolean;
  editingId: string | null;
  form: TemplateFormData;
  submitting: boolean;
  // Header-media upload (image #230; video/document #562). Uploads to the
  // account-scoped chat-media bucket and stores the public URL in
  // header_media_url; the submit route turns that into a Meta
  // Resumable-Upload handle.
  uploadingHeader: boolean;
}

export type TemplateEditorAction =
  | { type: 'editorOpenedForCreate' }
  | { type: 'editorOpenedForEdit'; template: MessageTemplate }
  // Dialog asked to open itself — keeps editingId and form.
  | { type: 'editorOpened' }
  // Dialog dismissed (overlay / Esc / close icon) — resets editingId + form.
  | { type: 'editorClosed' }
  // Cancel button — hides the dialog but keeps editingId and form.
  | { type: 'editorCancelled' }
  | FormFieldChangedAction
  | { type: 'bodySampleChanged'; index: number; value: string }
  | { type: 'bodySamplesResized'; count: number }
  | { type: 'buttonAdded' }
  | { type: 'buttonUpdated'; index: number; patch: ButtonPatch }
  | {
      type: 'buttonTypeChanged';
      index: number;
      buttonType: TemplateButton['type'];
    }
  | { type: 'buttonRemoved'; index: number }
  | { type: 'headerUploadStarted' }
  | { type: 'headerMediaUploaded'; url: string }
  | { type: 'headerUploadFinished' }
  | { type: 'submitStarted' }
  | { type: 'submitSucceeded' }
  | { type: 'submitFinished' };

export const initialTemplateEditorState: TemplateEditorState = {
  open: false,
  editingId: null,
  form: emptyForm,
  submitting: false,
  uploadingHeader: false,
};

export function templateEditorReducer(
  state: TemplateEditorState,
  action: TemplateEditorAction
): TemplateEditorState {
  switch (action.type) {
    case 'editorOpenedForCreate':
      return { ...state, open: true, editingId: null, form: emptyForm };
    case 'editorOpenedForEdit':
      return {
        ...state,
        open: true,
        editingId: action.template.id,
        form: templateToForm(action.template),
      };
    case 'editorOpened':
      return { ...state, open: true };
    case 'editorClosed':
    case 'submitSucceeded':
      return { ...state, open: false, editingId: null, form: emptyForm };
    case 'editorCancelled':
      return { ...state, open: false };
    case 'formFieldChanged':
      return { ...state, form: { ...state.form, [action.key]: action.value } };
    case 'bodySampleChanged': {
      const next = [...state.form.body_samples];
      next[action.index] = action.value;
      return { ...state, form: { ...state.form, body_samples: next } };
    }
    case 'bodySamplesResized': {
      if (state.form.body_samples.length === action.count) return state;
      const next = state.form.body_samples.slice(0, action.count);
      while (next.length < action.count) next.push('');
      return { ...state, form: { ...state.form, body_samples: next } };
    }
    case 'buttonAdded':
      return {
        ...state,
        form: {
          ...state.form,
          buttons: [...state.form.buttons, emptyButton('QUICK_REPLY')],
        },
      };
    case 'buttonUpdated': {
      const current = state.form.buttons[action.index];
      if (!current) return state;
      const next = [...state.form.buttons];
      next[action.index] = patchButton(current, action.patch);
      return { ...state, form: { ...state.form, buttons: next } };
    }
    case 'buttonTypeChanged': {
      const next = [...state.form.buttons];
      next[action.index] = emptyButton(action.buttonType);
      return { ...state, form: { ...state.form, buttons: next } };
    }
    case 'buttonRemoved':
      return {
        ...state,
        form: {
          ...state.form,
          buttons: state.form.buttons.filter((_, i) => i !== action.index),
        },
      };
    case 'headerUploadStarted':
      return { ...state, uploadingHeader: true };
    case 'headerMediaUploaded':
      return {
        ...state,
        form: { ...state.form, header_media_url: action.url },
      };
    case 'headerUploadFinished':
      return { ...state, uploadingHeader: false };
    case 'submitStarted':
      return { ...state, submitting: true };
    case 'submitFinished':
      return { ...state, submitting: false };
  }
}
