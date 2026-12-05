import { describe, it, expect } from 'vitest';
import {
  initialPipelinesPageState,
  pipelinesPageReducer,
  type PipelinesPageState,
} from './pipelines-page-state';
import type { Pipeline } from '@/types';

const p = (id: string) => ({ id, name: id }) as Pipeline;

function stateWith(overrides: Partial<PipelinesPageState>): PipelinesPageState {
  return { ...initialPipelinesPageState, ...overrides };
}

describe('pipelinesPageReducer: pipelinesLoaded', () => {
  it('keeps the current selection if it is still in the list and clears loading', () => {
    const state = stateWith({ selectedPipelineId: 'b' });
    const list = [p('a'), p('b')];
    const next = pipelinesPageReducer(state, { type: 'pipelinesLoaded', list });
    expect(next.pipelines).toBe(list);
    expect(next.selectedPipelineId).toBe('b');
    expect(next.loading).toBe(false);
    expect(state).toEqual(stateWith({ selectedPipelineId: 'b' }));
  });

  it('selects the first pipeline when the current one is gone or none is selected', () => {
    const list = [p('a'), p('b')];
    expect(
      pipelinesPageReducer(stateWith({ selectedPipelineId: 'z' }), {
        type: 'pipelinesLoaded',
        list,
      }).selectedPipelineId
    ).toBe('a');
    expect(
      pipelinesPageReducer(initialPipelinesPageState, {
        type: 'pipelinesLoaded',
        list,
      }).selectedPipelineId
    ).toBe('a');
  });

  it('clears the selection for an empty list', () => {
    const next = pipelinesPageReducer(
      stateWith({ selectedPipelineId: 'a', pipelines: [p('a')] }),
      { type: 'pipelinesLoaded', list: [] }
    );
    expect(next.selectedPipelineId).toBe('');
    expect(next.pipelines).toEqual([]);
    expect(next.loading).toBe(false);
  });
});

describe('pipelinesPageReducer: pipelinesRefreshed', () => {
  it('applies the same selection rule without touching loading', () => {
    const list = [p('a'), p('b')];
    const kept = pipelinesPageReducer(
      stateWith({ selectedPipelineId: 'b', loading: true }),
      { type: 'pipelinesRefreshed', list }
    );
    expect(kept.selectedPipelineId).toBe('b');
    expect(kept.pipelines).toBe(list);
    expect(kept.loading).toBe(true);

    const fallback = pipelinesPageReducer(
      stateWith({ selectedPipelineId: 'z', loading: false }),
      { type: 'pipelinesRefreshed', list }
    );
    expect(fallback.selectedPipelineId).toBe('a');
    expect(fallback.loading).toBe(false);

    const empty = pipelinesPageReducer(
      stateWith({ selectedPipelineId: 'a', loading: true }),
      { type: 'pipelinesRefreshed', list: [] }
    );
    expect(empty.selectedPipelineId).toBe('');
    expect(empty.loading).toBe(true);
  });
});

describe('pipelinesPageReducer: new pipeline dialog', () => {
  it('pipelineCreated closes the dialog, clears the name, selects the new id and leaves creating true', () => {
    const state = stateWith({
      selectedPipelineId: 'a',
      newPipeline: { open: true, name: 'Sales', creating: true },
    });
    const next = pipelinesPageReducer(state, {
      type: 'pipelineCreated',
      id: 'new',
    });
    expect(next.newPipeline).toEqual({ open: false, name: '', creating: true });
    expect(next.selectedPipelineId).toBe('new');
    expect(state.newPipeline).toEqual({
      open: true,
      name: 'Sales',
      creating: true,
    });
    expect(state.selectedPipelineId).toBe('a');
  });

  it('newPipelineRequestedFromSettings closes settings and opens the new-pipeline dialog', () => {
    const state = stateWith({
      settingsOpen: true,
      newPipeline: { open: false, name: 'draft', creating: false },
    });
    const next = pipelinesPageReducer(state, {
      type: 'newPipelineRequestedFromSettings',
    });
    expect(next.settingsOpen).toBe(false);
    expect(next.newPipeline).toEqual({
      open: true,
      name: 'draft',
      creating: false,
    });
    expect(state.settingsOpen).toBe(true);
    expect(state.newPipeline.open).toBe(false);
  });
});
