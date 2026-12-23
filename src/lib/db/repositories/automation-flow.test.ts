import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectDb, disconnectDb, mongoose } from '../mongoose';
import { newUuid } from '../schema-helpers';
import { ALL_MODELS, FlowRunModel } from '../models';
import { ensurePersonalAccountForUser } from './account.repo';
import {
  claimNextDuePendingExecution,
  createAutomation,
  incrementAutomationExecutionCount,
  parkPendingAutomationExecution,
  updateAutomation,
} from './automation.repo';
import {
  advanceFlowRunOptimistic,
  createFlow,
  createFlowRun,
  incrementFlowExecutionCount,
  listTimedOutFlowRuns,
  replaceFlowGraph,
} from './flow.repo';
import { AccountConflictError } from './account-errors';

let replSet: MongoMemoryReplSet;

beforeAll(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  await connectDb(replSet.getUri());
  for (const model of ALL_MODELS) {
    await model.createCollection();
    await model.syncIndexes();
  }
}, 120_000);

afterAll(async () => {
  await disconnectDb();
  if (replSet) await replSet.stop();
});

beforeEach(async () => {
  const collections = mongoose.connection.collections;
  for (const key of Object.keys(collections)) {
    await collections[key].deleteMany({});
  }
});

describe('Automation & Flow repositories (Phase 3 Group 4, replica set)', () => {
  it('keeps embedded step IDs stable, enforces unique pending wait (065), and claims due waits atomically', async () => {
    const owner = newUuid();
    const { account } = await ensurePersonalAccountForUser({ userId: owner, email: 'a@test.com' });
    const stepId = newUuid();
    const contactId = newUuid();

    const auto = await createAutomation(account._id, owner, {
      name: 'Wait Flow',
      triggerType: 'inbound',
      isActive: true,
      steps: [{ id: stepId, stepType: 'wait', position: 0 }],
    });
    expect(auto.steps[0].id).toBe(stepId);

    const updated = await updateAutomation(account._id, auto.id, {
      steps: [{ id: stepId, stepType: 'wait', position: 0, stepConfig: { seconds: 10 } }],
    });
    expect(updated?.steps[0].id).toBe(stepId);

    const dueAt = new Date(Date.now() - 1000);
    await parkPendingAutomationExecution(account._id, owner, {
      automationId: auto.id,
      contactId,
      parkedStepId: stepId,
      nextStepPosition: 1,
      runAt: dueAt,
    });
    await expect(
      parkPendingAutomationExecution(account._id, owner, {
        automationId: auto.id,
        contactId,
        parkedStepId: stepId,
        nextStepPosition: 1,
        runAt: dueAt,
      }),
    ).rejects.toBeInstanceOf(AccountConflictError);

    // Concurrent cron workers claim the due execution EXACTLY ONCE
    const [c1, c2, c3] = await Promise.all([
      claimNextDuePendingExecution(),
      claimNextDuePendingExecution(),
      claimNextDuePendingExecution(),
    ]);
    expect([c1, c2, c3].filter(Boolean)).toHaveLength(1);

    // Atomic execution counters
    await Promise.all([
      incrementAutomationExecutionCount(account._id, auto.id),
      incrementAutomationExecutionCount(account._id, auto.id),
    ]);
    const after = await updateAutomation(account._id, auto.id, {});
    expect(after?.execution_count).toBe(2);
  });

  it('replaces flow graph atomically, cancels orphaned active runs, checks optimistic transitionSeq, and sweeps timed-out runs', async () => {
    const owner = newUuid();
    const { account } = await ensurePersonalAccountForUser({ userId: owner, email: 'f@test.com' });
    const contactA = newUuid();
    const contactB = newUuid();
    const nodeStartId = newUuid();

    const flow = await createFlow(account._id, owner, {
      name: 'Support',
      status: 'active',
      triggerType: 'keyword',
      fallbackPolicy: { on_timeout_hours: 2 },
      nodes: [
        { id: nodeStartId, nodeKey: 'start', nodeType: 'start' },
        { nodeKey: 'ask_email', nodeType: 'collect_input' },
      ],
    });
    expect(flow.nodes[0].id).toBe(nodeStartId);

    // Create two runs; concurrent duplicate active run for same contact rejected
    const runA = await createFlowRun(account._id, owner, {
      flowId: flow.id,
      contactId: contactA,
      currentNodeKey: 'ask_email',
    });
    await expect(
      createFlowRun(account._id, owner, {
        flowId: flow.id,
        contactId: contactA,
        currentNodeKey: 'start',
      }),
    ).rejects.toBeInstanceOf(AccountConflictError);

    const runB = await createFlowRun(account._id, owner, {
      flowId: flow.id,
      contactId: contactB,
      currentNodeKey: 'start',
    });

    // Optimistic transitionSeq guard: only one concurrent advance wins
    const [adv1, adv2] = await Promise.all([
      advanceFlowRunOptimistic(account._id, runB.id, 0, { vars: { v: 1 } }),
      advanceFlowRunOptimistic(account._id, runB.id, 0, { vars: { v: 2 } }),
    ]);
    expect([adv1, adv2].filter(Boolean)).toHaveLength(1);

    // replaceFlowGraph removes 'ask_email' -> cancels runA, keeps runB active & keeps nodeStartId stable
    const replaced = await replaceFlowGraph(
      account._id,
      flow.id,
      [{ id: nodeStartId, nodeKey: 'start', nodeType: 'start' }],
      { name: 'Support v2' },
    );
    expect(replaced?.flow.name).toBe('Support v2');
    expect(replaced?.flow.nodes[0].id).toBe(nodeStartId);
    expect(replaced?.cancelledRuns).toBe(1);
    expect((await FlowRunModel.findById(runA.id))?.status).toBe('cancelled');
    expect((await FlowRunModel.findById(runA.id))?.endReason).toBe('current_node_removed');
    expect((await FlowRunModel.findById(runB.id))?.status).toBe('active');

    // Backdate runB by 3 hours (timeout is 2h) -> listTimedOutFlowRuns finds it
    await FlowRunModel.updateOne(
      { _id: runB.id },
      { $set: { lastAdvancedAt: new Date(Date.now() - 3 * 3600_000) } },
    );
    const timedOut = await listTimedOutFlowRuns(new Date(), 10);
    expect(timedOut.map((r) => r.id)).toEqual([runB.id]);

    // Atomic execution count increment
    await incrementFlowExecutionCount(account._id, flow.id);
    const after = await replaceFlowGraph(
      account._id,
      flow.id,
      [{ id: nodeStartId, nodeKey: 'start', nodeType: 'start' }],
      {},
    );
    expect(after?.flow.execution_count).toBe(1);
  });
});
