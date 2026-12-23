/** Actions that only look. Anything else changes something. */
const READ_ACTIONS: readonly string[] = [
  'READ', 'GRAPH_QUERY', 'NL_QUERY', 'RAG_QUERY', 'SEARCH', 'FACE_SEARCH', 'FACE_MATCH_QUERY', 'CASE_EXPORT', 'EXPORT',
];

export const isReadAction = (action: string): boolean => READ_ACTIONS.includes(action);
