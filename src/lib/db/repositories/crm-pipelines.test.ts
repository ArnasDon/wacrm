import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectDb, disconnectDb, mongoose } from '../mongoose';
import { newUuid } from '../schema-helpers';
import { ALL_MODELS, AccountModel } from '../models';
import {
  addContactTagAtomic,
  createContact,
  createContactNote,
  createCustomField,
  createTag,
  deleteContact,
  deleteCustomField,
  deleteTag,
  escapeRegex,
  findContactByPhone,
  listContactNotes,
  listContacts,
  removeContactTagAtomic,
  setContactCustomValues,
  updateContact,
} from './contact.repo';
import {
  createDeal,
  createPipeline,
  createPipelineStage,
  deletePipeline,
  deletePipelineStage,
  listDeals,
  listPipelines,
  reorderPipelineStages,
  updateDeal,
} from './pipeline.repo';
import {
  AccountConflictError,
  AccountNotFoundError,
  AccountValidationError,
} from './account-errors';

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

describe('CRM & Pipelines repositories (Phase 3 Group 1, replica set)', () => {
  it('supports contact CRUD, phone dedup, concurrent duplicate rejection, and allow-list updates', async () => {
    const ownerA = newUuid();
    const ownerB = newUuid();
    const accA = await AccountModel.create({ name: 'A', ownerUserId: ownerA });
    const accB = await AccountModel.create({ name: 'B', ownerUserId: ownerB });

    // Concurrent creates with same normalized phone: exactly ONE succeeds
    const race = await Promise.allSettled([
      createContact(accA._id, ownerA, { phone: '+1 (555) 222-3333', name: 'First' }),
      createContact(accA._id, ownerA, { phone: '1-555-222-3333', name: 'Second' }),
    ]);
    expect(race.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = race.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(AccountConflictError);

    const found = await findContactByPhone(accA._id, '+15552223333');
    expect(found).not.toBeNull();
    expect(await findContactByPhone(accB._id, '+15552223333')).toBeNull();

    // Update allow-list ignores forbidden accountId mutation
    const updated = await updateContact(accA._id, found!.id, {
      name: 'Alice',
      ...({ accountId: accB._id } as Record<string, unknown>),
    });
    expect(updated?.name).toBe('Alice');
    expect(updated?.account_id).toBe(accA._id);

    // Cross-account update/delete do nothing
    expect(await updateContact(accB._id, found!.id, { name: 'Hack' })).toBeNull();
    expect(await deleteContact(accB._id, found!.id)).toBe(false);
  });

  it('filters contacts by $all tagIds, phone country prefix, and escaped regex search', async () => {
    const owner = newUuid();
    const acc = await AccountModel.create({ name: 'Filter', ownerUserId: owner });
    const tVip = await createTag(acc._id, owner, { name: 'VIP' });
    const tLead = await createTag(acc._id, owner, { name: 'Lead' });

    const c1 = await createContact(acc._id, owner, {
      phone: '+91 9876543210',
      name: 'Priya (A+)',
      tagIds: [tVip.id, tLead.id],
    });
    await createContact(acc._id, owner, {
      phone: '+1 4155550100',
      name: 'John',
      tagIds: [tVip.id],
    });

    // $all semantics
    const both = await listContacts(acc._id, { tagIds: [tVip.id, tLead.id] });
    expect(both.total).toBe(1);
    expect(both.contacts[0].id).toBe(c1.id);

    // Phone country filter
    const india = await listContacts(acc._id, { phoneCountryPrefix: '+91' });
    expect(india.total).toBe(1);
    expect(india.contacts[0].id).toBe(c1.id);

    // Escaped regex: "(A+)" matches literal "(A+)", while ".*" matches nothing
    expect(escapeRegex('a.b*(c)+?')).toBe('a\\.b\\*\\(c\\)\\+\\?');
    const literal = await listContacts(acc._id, { search: '(A+)' });
    expect(literal.total).toBe(1);
    const wildcard = await listContacts(acc._id, { search: '.*' });
    expect(wildcard.total).toBe(0);
  });

  it('handles concurrent atomic tag adds, notes, custom fields, and cascade deletes', async () => {
    const ownerA = newUuid();
    const ownerB = newUuid();
    const accA = await AccountModel.create({ name: 'A', ownerUserId: ownerA });
    const accB = await AccountModel.create({ name: 'B', ownerUserId: ownerB });

    const c = await createContact(accA._id, ownerA, { phone: '+15559990001' });
    const tagA = await createTag(accA._id, ownerA, { name: 'Hot' });
    const tagB = await createTag(accB._id, ownerB, { name: 'Other' });
    const fieldA = await createCustomField(accA._id, ownerA, { fieldName: 'plan' });

    // Cross-account tag blocked
    await expect(addContactTagAtomic(accA._id, c.id, tagB.id)).rejects.toBeInstanceOf(
      AccountNotFoundError,
    );

    // Concurrent duplicate tag adds: EXACTLY ONE reports added: true
    const [r1, r2, r3] = await Promise.all([
      addContactTagAtomic(accA._id, c.id, tagA.id),
      addContactTagAtomic(accA._id, c.id, tagA.id),
      addContactTagAtomic(accA._id, c.id, tagA.id),
    ]);
    expect([r1.added, r2.added, r3.added].filter(Boolean)).toHaveLength(1);

    await setContactCustomValues(accA._id, c.id, { [fieldA.id]: 'pro' });
    const note = await createContactNote(accA._id, ownerA, c.id, 'Interested');
    expect((await listContactNotes(accA._id, c.id)).map((n) => n.id)).toEqual([note.id]);

    // Deleting tag/field cleans embedded contact references
    expect(await deleteTag(accA._id, tagA.id)).toBe(true);
    expect(await deleteCustomField(accA._id, fieldA.id)).toBe(true);
    const { contacts } = await listContacts(accA._id);
    expect(contacts[0].tag_ids).toEqual([]);
    expect(contacts[0].custom_values[fieldA.id]).toBeUndefined();

    // Remove tag rejects missing tag
    await expect(removeContactTagAtomic(accA._id, c.id, tagA.id)).rejects.toBeInstanceOf(
      AccountNotFoundError,
    );
  });

  it('enforces same-account pipeline/stage integrity, closedAt stamping, and stage reorder', async () => {
    const ownerA = newUuid();
    const ownerB = newUuid();
    const accA = await AccountModel.create({ name: 'A', ownerUserId: ownerA });
    const accB = await AccountModel.create({ name: 'B', ownerUserId: ownerB });

    const pipeA = await createPipeline(accA._id, ownerA, 'Sales', [
      { name: 'Lead' },
      { name: 'Won' },
    ]);
    const pipeB = await createPipeline(accB._id, ownerB, 'Other', [{ name: 'Stage B' }]);
    const extraStage = await createPipelineStage(accA._id, pipeA.id, { name: 'Negotiation' });

    // Reorder atomically
    const reordered = await reorderPipelineStages(accA._id, pipeA.id, [
      extraStage.id,
      pipeA.stages[0].id,
      pipeA.stages[1].id,
    ]);
    expect(reordered.map((s) => s.id)).toEqual([
      extraStage.id,
      pipeA.stages[0].id,
      pipeA.stages[1].id,
    ]);

    // Cross-account pipeline/stage rejected (enforce_deal_pipeline_account)
    await expect(
      createDeal(accA._id, ownerA, {
        pipelineId: pipeB.id,
        stageId: pipeB.stages[0].id,
        title: 'Bad',
      }),
    ).rejects.toBeInstanceOf(AccountValidationError);
    await expect(
      createDeal(accA._id, ownerA, {
        pipelineId: pipeA.id,
        stageId: pipeB.stages[0].id,
        title: 'Bad stage',
      }),
    ).rejects.toBeInstanceOf(AccountValidationError);

    const deal = await createDeal(accA._id, ownerA, {
      pipelineId: pipeA.id,
      stageId: pipeA.stages[0].id,
      title: 'Acme Deal',
      value: 5000,
    });
    expect(deal.closed_at).toBeNull();

    // Cannot delete stage containing deals
    await expect(
      deletePipelineStage(accA._id, pipeA.id, pipeA.stages[0].id),
    ).rejects.toBeInstanceOf(AccountValidationError);

    // stamp_deal_closed_at: open -> won sets closed_at, won -> open clears it
    const won = await updateDeal(accA._id, deal.id, { status: 'won' });
    expect(won?.closed_at).not.toBeNull();
    const reopened = await updateDeal(accA._id, deal.id, { status: 'open' });
    expect(reopened?.closed_at).toBeNull();

    // Pipeline delete cascades stages + deals
    expect(await deletePipeline(accA._id, pipeA.id)).toBe(true);
    expect(await listPipelines(accA._id)).toHaveLength(0);
    expect(await listDeals(accA._id)).toHaveLength(0);
  });
});
