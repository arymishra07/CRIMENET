/**
 * PrismaCheckpointer — durable LangGraph checkpoint storage backed by Postgres.
 *
 * Extends MemorySaver (which satisfies the full BaseCheckpointSaver interface)
 * and overrides put/getTuple to additionally persist state to the ChatThread
 * Prisma model. This way pending write-proposal interrupts survive restarts:
 * on startup, getTuple rehydrates from Postgres if the in-process store misses.
 *
 * Thread ownership and case-access checks are performed at the controller layer
 * before calling agenticNlQueryApp.getState/invoke.
 *
 * TTL: 48 hours. After that a nightly job clears the saved state; the messages stay.
 */

import { MemorySaver } from '@langchain/langgraph';
import type { Checkpoint, CheckpointMetadata, CheckpointTuple } from '@langchain/langgraph';
import type { RunnableConfig } from '@langchain/core/runnables';
import { logger } from '../utils/logger.js';

const THREAD_TTL_MS = 48 * 60 * 60 * 1000; // 48 hours

type CheckpointPayload = { checkpoint: Checkpoint; parentConfig?: RunnableConfig };

/**
 * What is kept of a turn. The running config carries functions (an abort signal, callbacks) that
 * cannot be stored, so only the ids that locate the checkpoint are saved.
 */
function toStored(checkpoint: Checkpoint, config: RunnableConfig): object {
  const { thread_id, checkpoint_ns, checkpoint_id } = config.configurable ?? {};
  const payload: CheckpointPayload = {
    checkpoint,
    parentConfig: { configurable: { thread_id, checkpoint_ns, checkpoint_id } },
  };
  return JSON.parse(JSON.stringify(payload)) as object;
}

export class PrismaCheckpointer extends MemorySaver {

  /**
   * Load checkpoint from in-process store first (fast path).
   * If not found, try Postgres (covers post-restart scenarios).
   */
  override async getTuple(config: RunnableConfig): Promise<CheckpointTuple | undefined> {
    // Fast path: in-process MemorySaver
    const cached = await super.getTuple(config);
    if (cached) return cached;

    // Slow path: Postgres (post-restart rehydration)
    const threadId = config.configurable?.thread_id as string | undefined;
    if (!threadId) return undefined;

    try {
      const prisma = (await import('../lib/db.js')).default;
      const row = await prisma.chatThread.findUnique({
        where: { id: threadId },
        select: { checkpointData: true, metadata: true },
      });
      if (!row?.checkpointData) return undefined;

      const data = (row.checkpointData as unknown) as CheckpointPayload;
      const checkpoint = data.checkpoint;
      const metadata = (row.metadata ?? {}) as CheckpointMetadata;

      // Warm in-process cache so subsequent calls are fast
      await super.put(config, checkpoint, metadata);

      return { config, checkpoint, metadata, parentConfig: data.parentConfig };
    } catch (err) {
      logger.warn(err, '[prisma-checkpointer] getTuple Postgres fallback failed');
      return undefined;
    }
  }

  /**
   * Persist checkpoint to in-process store (via super) AND Postgres.
   * Note: MemorySaver.put(config, checkpoint, metadata) takes 3 args.
   */
  override async put(
    config: RunnableConfig,
    checkpoint: Checkpoint,
    metadata: CheckpointMetadata,
  ): Promise<RunnableConfig> {
    // Always write to in-process store first for speed
    const result = await super.put(config, checkpoint, metadata);

    const threadId = config.configurable?.thread_id as string | undefined;
    if (!threadId) return result;

    const caseId: string = (config.configurable?.caseId as string) ?? '';
    const userId: string = (config.configurable?.userId as string) ?? '';
    const expiresAt = new Date(Date.now() + THREAD_TTL_MS);

    try {
      const prisma = (await import('../lib/db.js')).default;
      const checkpointData = toStored(checkpoint, config);
      await prisma.chatThread.upsert({
        where: { id: threadId },
        update: {
          checkpointData,
          metadata: metadata as object,
          expiresAt,
        },
        create: {
          id: threadId,
          caseId,
          userId,
          checkpointData,
          metadata: metadata as object,
          expiresAt,
        },
      });
    } catch (err) {
      // Non-fatal: in-process store still works
      logger.warn(err, '[prisma-checkpointer] put to Postgres failed');
    }

    return result;
  }
}
