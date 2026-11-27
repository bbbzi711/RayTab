import { createInitialState } from '../../src/storage/model';

export function createPopulatedState() {
  const state = createInitialState();
  state.spaces.normal.sites = ['first', 'second', 'third'].map((id, order) => ({
    id,
    groupId: state.local.activeGroup.normal,
    folderId: null,
    title: id,
    url: `https://${id}.example.test/`,
    icon: { source: 'auto' },
    iconBackground: { mode: 'auto' },
    order,
    createdAt: 1,
    updatedAt: 1,
    changeId: `${id}-initial`,
  }));
  return state;
}
