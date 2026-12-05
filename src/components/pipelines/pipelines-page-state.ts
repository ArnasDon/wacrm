import type { Deal, Pipeline, PipelineStage } from '@/types';

// Stages and deals of the selected pipeline — loaded and cleared together.
export interface BoardData {
  stages: PipelineStage[];
  deals: Deal[];
}

// The deal Sheet is always opened together with its target.
export interface DealSheetState {
  open: boolean;
  deal: Deal | null;
  defaultStageId: string;
}

export interface PipelinesPageState {
  pipelines: Pipeline[];
  selectedPipelineId: string;
  loading: boolean;
  newPipeline: { open: boolean; name: string; creating: boolean };
  settingsOpen: boolean;
}

type PipelinesPageAction =
  | { type: 'pipelinesLoadStarted' }
  // Initial load: keep the current selection if it still exists.
  | { type: 'pipelinesLoaded'; list: Pipeline[] }
  // Refresh after a change: same rule, without touching `loading`.
  | { type: 'pipelinesRefreshed'; list: Pipeline[] }
  | { type: 'pipelineSelected'; id: string }
  | { type: 'newPipelineOpenChanged'; open: boolean }
  | { type: 'newPipelineNameChanged'; name: string }
  | { type: 'pipelineCreateStarted' }
  | { type: 'pipelineCreated'; id: string }
  | { type: 'pipelineCreateFinished' }
  | { type: 'settingsOpenChanged'; open: boolean }
  | { type: 'newPipelineRequestedFromSettings' };

export const initialPipelinesPageState: PipelinesPageState = {
  pipelines: [],
  selectedPipelineId: '',
  loading: true,
  newPipeline: { open: false, name: '', creating: false },
  settingsOpen: false,
};

export function pipelinesPageReducer(
  state: PipelinesPageState,
  action: PipelinesPageAction
): PipelinesPageState {
  switch (action.type) {
    case 'pipelinesLoadStarted':
      return { ...state, loading: true };
    case 'pipelinesLoaded': {
      const { list } = action;
      const prev = state.selectedPipelineId;
      return {
        ...state,
        pipelines: list,
        selectedPipelineId:
          list.length > 0
            ? prev && list.some((p) => p.id === prev)
              ? prev
              : list[0].id
            : '',
        loading: false,
      };
    }
    case 'pipelinesRefreshed': {
      const { list } = action;
      let selectedPipelineId = state.selectedPipelineId;
      if (list.length === 0) selectedPipelineId = '';
      else if (!list.some((p) => p.id === selectedPipelineId))
        selectedPipelineId = list[0].id;
      return { ...state, pipelines: list, selectedPipelineId };
    }
    case 'pipelineSelected':
      return { ...state, selectedPipelineId: action.id };
    case 'newPipelineOpenChanged':
      return {
        ...state,
        newPipeline: { ...state.newPipeline, open: action.open },
      };
    case 'newPipelineNameChanged':
      return {
        ...state,
        newPipeline: { ...state.newPipeline, name: action.name },
      };
    case 'pipelineCreateStarted':
      return {
        ...state,
        newPipeline: { ...state.newPipeline, creating: true },
      };
    case 'pipelineCreated':
      // `creating` stays true until the follow-up refresh finishes.
      return {
        ...state,
        newPipeline: { ...state.newPipeline, open: false, name: '' },
        selectedPipelineId: action.id,
      };
    case 'pipelineCreateFinished':
      return {
        ...state,
        newPipeline: { ...state.newPipeline, creating: false },
      };
    case 'settingsOpenChanged':
      return { ...state, settingsOpen: action.open };
    case 'newPipelineRequestedFromSettings':
      return {
        ...state,
        settingsOpen: false,
        newPipeline: { ...state.newPipeline, open: true },
      };
  }
}
