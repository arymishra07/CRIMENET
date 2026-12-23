import { withCaseData } from '../security/case-data.js';
import { StateGraph, END, START, Command } from '@langchain/langgraph';
import { RagGraphAnnotation, type RagGraphState } from './state.js';
import { AppError } from '../types/app-error.js';
import { analyzeQuery } from './analyzer.js';
import { checkSmallCaseMode, retrieveLookup, retrieveNarrative } from './retriever.js';
import { evaluateRetrieval, type CragEvaluation } from './crag.js';
import { synthesizeAnswer } from './synthesizer.js';
import { checkGroundedness } from './grounding.js';
import { citedLabels, describeSources } from './sources.js';
import { collectGraphFacts } from './graph-facts.js';
import { endWithFirNote, markFirFacts, markFirPassages } from './fir-passages.js';
import { endWithUnreadNote } from './unread-note.js';
import { answerFromFiles } from './without-model.js';
import { resolveChange } from '../nl-query/resolve-change.js';
import { savePending } from '../nl-query/pending-changes.js';
import { PrismaCheckpointer } from '../nl-query/prisma-checkpointer.js';
import * as legacyNodes from '../nl-query/graph/nodes.js';

const validateProposal = (state: RagGraphState) => legacyNodes.validateProposal(state as any);
const proposeWrite = (state: RagGraphState) => legacyNodes.proposeWrite(state as any);
const executeWrite = (state: RagGraphState) => legacyNodes.executeWrite(state as any);
const cancelWrite = (state: RagGraphState) => legacyNodes.cancelWrite(state as any);

/** The question, with a note on who is meant where the officer had to say. */
function withPicks(question: string, state: RagGraphState): string {
  const notes = (state.extractedEntities || []).flatMap((e) => (e.picked ? [`"${e.mention}" here means ${e.picked}.`] : []));
  return [question, ...notes].join(' ');
}

export async function analyze(state: RagGraphState) {
  const context = state.recentMessages?.map(m => m.content).join('\n') || '';
  const analysis = await analyzeQuery(state.question, context, state.caseId, state.chosenPersonIds ?? []);
  const update = {
    intent: analysis.intent,
    writeProposal: null as RagGraphState['writeProposal'],
    standaloneQuestion: analysis.standaloneQuestion,
    extractedEntities: analysis.extractedEntities as unknown as Record<string, unknown>[],
    withoutModel: analysis.withoutModel ?? null,
  };
  // An answer about the wrong person is worse than a question back. A change does its own asking.
  if (analysis.clarificationNeeded && analysis.intent !== 'WRITE' && analysis.intent !== 'SMALLTALK') {
    return {
      ...update,
      clarificationNeeded: analysis.clarificationNeeded,
      choices: analysis.choices,
      results: [{ answer: analysis.clarificationNeeded, citations: {} }],
    };
  }
  // A caller who may not queue a change gets no proposal: the run ends here and nothing waits.
  if (analysis.intent !== 'WRITE' || state.proposals !== 'save') return update;

  const resolved = await resolveChange(state.caseId, state.question, analysis.change);
  if ('problem' in resolved) return { ...update, results: [{ answer: resolved.problem, citations: {} }] };
  return { ...update, writeProposal: resolved.proposal };
}

export async function retrieveNodes(state: RagGraphState) {
  const q = withPicks(state.standaloneQuestion || state.question, state);
  const intent = state.intent || 'NARRATIVE';

  const people = (state.extractedEntities || []).flatMap((e) => (typeof e.personId === 'string' ? [e.personId] : []));
  const facts = intent === 'SMALLTALK' ? [] : await markFirFacts(state.caseId, await collectGraphFacts(state.caseId, q, people));
  const graph = { graphFacts: facts.map((f) => f.text), graphFiles: facts.map((f) => f.evidenceFileId) };

  // A long file is first searched for the exact name or number asked about.
  if (intent === 'LOOKUP' && !(await checkSmallCaseMode(state.caseId))) {
    const matches = await retrieveLookup(state.caseId, q, state.extractedEntities || []);
    if (matches.length > 0) return { ragContext: await markFirPassages(state.caseId, matches), ...graph };
  }

  return { ragContext: await markFirPassages(state.caseId, await retrieveNarrative(state.caseId, q, intent)), ...graph };
}

export async function gradeChunks(state: RagGraphState) {
  const evaluation = await evaluateRetrieval(state.standaloneQuestion || state.question, state.ragContext);
  return { ragGrade: evaluation.grade, ragContext: evaluation.chunks, ragContextUsed: evaluation.grade !== 'INCORRECT' };
}

export async function refine(state: RagGraphState) {
  // CRAG Ambiguous path - one corrective round
  const rounds = state.correctionRounds || 0;
  if (rounds >= 1) return { ragGrade: 'INCORRECT', ragContextUsed: false }; // Bound retries

  // Here we would rewrite/widen filters, for simplicity we just fallback to incorrect if second pass is needed or use another query.
  // The plan specified "Ambiguous -> ONE corrective round (rewrite, widen filters, add neighbours...)"
  // In a robust implementation, we would call retriever again. For now, mark as retry.
  const newChunks = await retrieveNarrative(state.caseId, (state.standaloneQuestion || state.question) + " more details", state.intent || 'NARRATIVE');
  return { ragContext: await markFirPassages(state.caseId, newChunks), correctionRounds: rounds + 1 };
}

export async function synthesize(state: RagGraphState, config: any) {
  // If incorrect, we don't use context
  const chunks = state.ragContextUsed ? state.ragContext : [];
  const synthesis = await synthesizeAnswer(withPicks(state.question, state), chunks, state.graphFacts || [], {
    caseId: state.caseId,
    userId: state.userId,
    threadId: config.configurable?.thread_id || ''
  }).catch((error: unknown) => {
    // A model that goes away half way must not take the answer with it. A refusal of ours stands.
    if (error instanceof AppError) throw error;
    return null;
  });
  if (!synthesis) return { withoutModel: 'NO_REPLY' as const, ...(await answerFromFiles({ ...state, withoutModel: 'NO_REPLY' })) };
  return { results: [{ answer: synthesis.answer, citations: synthesis.citations }] };
}

export async function verify(state: RagGraphState) {
  if (state.withoutModel || !state.results || state.results.length === 0) return {};
  const answer = state.results[0]?.answer as string;
  if (!answer) return {};
  
  const chunks = state.ragContextUsed ? state.ragContext : [];
  const grounding = await checkGroundedness(answer, chunks, state.graphFacts || []);
  
  const offered = (state.results[0]?.citations ?? {}) as Record<string, string>;
  const citations = citedLabels(grounding.correctedAnswer, offered);
  const sources = await describeSources(state.caseId, citations, { facts: state.graphFacts ?? [], files: state.graphFiles ?? [] });
  const withFir = endWithFirNote(grounding.correctedAnswer, sources);
  return {
    groundednessScore: grounding.score,
    results: [{ answer: state.intent === 'SMALLTALK' ? withFir : await endWithUnreadNote(state.caseId, withFir), citations }]
  };
}

export function routeIntentNode(state: RagGraphState) {
  // A change that could not be matched to records has already been answered.
  if (state.intent === 'WRITE') return state.writeProposal ? 'validateProposal' : END;
  if (state.clarificationNeeded) return END;
  return state.withoutModel ? 'answerFromFiles' : 'retrieveNodes';
}

export function routeGradeNode(state: RagGraphState) {
  if (state.ragGrade === 'AMBIGUOUS' && (state.correctionRounds || 0) < 1) return 'refine';
  return 'synthesize';
}

const checkpointer = new PrismaCheckpointer();

export const ragWorkflow = new StateGraph(RagGraphAnnotation)
  .addNode('analyze', analyze)
  .addNode('retrieveNodes', retrieveNodes)
  .addNode('answerFromFiles', answerFromFiles)
  .addNode('gradeChunks', gradeChunks)
  .addNode('refine', refine)
  .addNode('synthesize', synthesize)
  .addNode('verify', verify)
  .addNode('validateProposal', validateProposal)
  .addNode('proposeWrite', proposeWrite)
  .addNode('executeWrite', executeWrite)
  .addNode('cancelWrite', cancelWrite)
  
  .addEdge(START, 'analyze')
  .addConditionalEdges('analyze', routeIntentNode, {
    'retrieveNodes': 'retrieveNodes',
    'answerFromFiles': 'answerFromFiles',
    'validateProposal': 'validateProposal',
    [END]: END,
  })
  
  .addEdge('retrieveNodes', 'gradeChunks')
  .addConditionalEdges('gradeChunks', routeGradeNode, {
    'synthesize': 'synthesize',
    'refine': 'refine'
  })
  .addEdge('refine', 'gradeChunks') // Regrade after refine
  .addEdge('synthesize', 'verify')
  .addEdge('verify', END)
  .addEdge('answerFromFiles', END)
  
  // P16 Write paths
  .addEdge('validateProposal', 'proposeWrite')
  .addConditionalEdges('proposeWrite', (state: RagGraphState) => {
    if (state.proposalStatus === 'approved') return 'executeWrite';
    if (state.proposalStatus === 'rejected') return 'cancelWrite';
    return END;
  }, {
    'executeWrite': 'executeWrite',
    'cancelWrite': 'cancelWrite',
    [END]: END,
  })
  .addEdge('executeWrite', END)
  .addEdge('cancelWrite', END);

export const agenticRagApp = ragWorkflow.compile({ checkpointer });

export async function submitChatQuery(
  caseId: string,
  userId: string,
  question: string,
  threadId: string,
  initialState: Partial<RagGraphState> = {},
) {
  const config = { configurable: { thread_id: threadId, caseId, userId } };

  const { DefaultMemoryStore } = await import('../memory/memory-store.js');
  const store = new DefaultMemoryStore();
  const rawMsgs = await store.getThreadMessages(threadId);
  const recentMessages = rawMsgs.slice(-10).map(m => ({ role: m.role as 'user' | 'assistant', content: m.content }));

  const stateUpdate = {
    caseId,
    userId,
    question,
    recentMessages,
    // Deny by default, and never carried over from an earlier turn of the thread.
    proposals: 'none' as RagGraphState['proposals'],
    chosenPersonIds: [],
    ...initialState,
    clarificationNeeded: null,
    choices: [],
    withoutModel: null,
    ragContextUsed: false,
    ragGrade: null,
    ragContext: [],
    graphFacts: [],
    graphFiles: [],
    hypotheticalDocument: null,
    intent: null,
    proposal: null,
    proposalStatus: null,
    results: [],
    groundednessScore: null,
  };

  await withCaseData(caseId, () => agenticRagApp.invoke(stateUpdate, config));

  const snapshot = await agenticRagApp.getState(config);
  if (snapshot.next && snapshot.next.length > 0) {
    const pendingApproval = snapshot.tasks[0]?.interrupts[0]?.value as {
      proposal: unknown; proposalType: string; reasoning: string; resolvedNames: Record<string, string>;
    };
    const { proposal, proposalType, reasoning, resolvedNames } = pendingApproval;
    await savePending(threadId, caseId, {
      proposal, proposalType, reasoning, resolvedNames, requestedById: userId, requestedAt: new Date().toISOString(),
    });
    return { threadId, pendingApproval };
  }

  const finalState = snapshot.values as RagGraphState;
  if (finalState.intent === 'WRITE' && finalState.proposals !== 'save') {
    throw finalState.proposals === 'chat-only'
      ? AppError.conflict(409, 'This request needs approval. Use the case chat.')
      : AppError.forbidden(403, 'You may not propose changes on this case.');
  }

  // Record assistant reply in memory
  await store.addMessage(threadId, caseId, userId, { role: 'user', content: question });
  
  if (finalState.results && finalState.results.length > 0) {
    const ans = finalState.results[0] as any;
    const ansContent = ans.answer || ans.message || `Returned ${finalState.results.length} result(s).`;
    await store.addMessage(threadId, caseId, userId, { 
      role: 'assistant', 
      content: ansContent,
      citations: ans.citations
    });
  } else {
    await store.addMessage(threadId, caseId, userId, { role: 'assistant', content: 'No results found.' });
  }

  return {
    threadId,
    results: finalState.results,
    sources: await describeSources(caseId, (finalState.results?.[0]?.citations ?? {}) as Record<string, string>, {
      facts: finalState.graphFacts ?? [],
      files: finalState.graphFiles ?? [],
    }),
    ...(finalState.clarificationNeeded
      ? { clarificationNeeded: finalState.clarificationNeeded, choices: finalState.choices }
      : {}),
    // null when the answer could not be checked; absent where there was nothing to check, as in the files' own words.
    groundednessScore: finalState.intent === 'WRITE' || finalState.clarificationNeeded || finalState.withoutModel ? undefined : (finalState.groundednessScore ?? null),
    ragGrade: finalState.ragGrade,
    ragContextUsed: finalState.ragContextUsed,
    mode: finalState.withoutModel ? 'files' : 'llm',
  };
}

/** Threads whose decision is being applied, so that a second click cannot apply it again. */
const deciding = new Set<string>();

/** The caller has already checked that `approverId` may approve changes on the thread's case. */
export async function resumeChatQuery(threadId: string, decision: 'approve' | 'reject', approverId: string) {
  const config = { configurable: { thread_id: threadId } };
  const snapshot = await agenticRagApp.getState(config);
  if (!snapshot.next || snapshot.next.length === 0) {
    throw AppError.conflict(409, 'This change is no longer waiting for a decision.');
  }

  if (deciding.has(threadId)) throw AppError.conflict(409, 'This change is already being decided.');
  deciding.add(threadId);
  try {
    const { caseId } = snapshot.values as RagGraphState;
    await withCaseData(caseId, () => agenticRagApp.invoke(new Command({ resume: { decision, by: approverId } }), config));
  } finally {
    deciding.delete(threadId);
  }

  const finalState = (await agenticRagApp.getState(config)).values as RagGraphState;
  return { results: finalState.results };
}

export async function executeAgenticNlQuery(
  caseId: string,
  userId: string,
  question: string,
  mayPropose: boolean,
  chosenPersonIds: string[] = [],
) {
  const { randomUUID } = await import('crypto');
  const threadId = randomUUID();
  const res = await submitChatQuery(caseId, userId, question, threadId, {
    proposals: mayPropose ? 'chat-only' : 'none',
    chosenPersonIds,
  });
  if ('pendingApproval' in res) {
    throw AppError.conflict(409, 'This request needs approval. Use the case chat.');
  }
  return res;
}
