import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decodeMultipartFilename, KnowledgeService } from '../src/knowledge/knowledge.service.ts';

function citationBase() {
  const version = { id: 'v1', documentId: 'd1', pageIndexDocId: 'pi1', pageCount: 3 };
  return {
    id: 'kb1',
    name: 'Private',
    enabled: true,
    retrievalProviderKey: null,
    retrievalModel: null,
    documents: [{ id: 'd1', originalName: 'guide.pdf', status: 'ready', currentVersionId: 'v1', versions: [version] }],
  };
}

test('multipart filename decoding repairs UTF-8 mojibake without changing valid names', () => {
  const chinese = '精益APP运作文档与开发流程(1).pdf';
  const mojibake = Buffer.from(chinese, 'utf8').toString('latin1');
  assert.equal(decodeMultipartFilename(mojibake), chinese);
  assert.equal(decodeMultipartFilename(chinese), chinese);
  assert.equal(decodeMultipartFilename('guide.pdf'), 'guide.pdf');
  assert.equal(decodeMultipartFilename('café.pdf'), 'café.pdf');
});

test('turn resolution merges defaults and explicit picks, minus exclusions and inaccessible rows', async () => {
  const accessible = [
    { id: 'default' },
    { id: 'picked' },
    { id: 'excluded' },
  ];
  const prisma = {
    knowledgeBase: { findMany: async () => accessible },
    agentKnowledgeBinding: { findMany: async () => [{ knowledgeBaseId: 'default' }, { knowledgeBaseId: 'excluded' }] },
  };
  const service = new KnowledgeService(prisma, {});
  const rows = await service.resolveForTurn('u1', 'a1', ['picked', 'missing'], ['excluded']);
  assert.deepEqual(rows.map((row) => row.id), ['default', 'picked']);
});

test('search drops evidence when access is revoked during retrieval', async () => {
  let queries = 0;
  const prisma = {
    knowledgeBase: {
      findMany: async () => {
        queries += 1;
        return queries === 1 ? [citationBase()] : [];
      },
    },
    modelProvider: {
      findUnique: async () => null,
      findFirst: async () => ({ key: 'openai', protocol: 'openai-chat', enabled: true, baseUrl: 'http://localhost', apiKey: 'secret', model: 'retriever' }),
    },
    knowledgeAuditEvent: { create: async () => ({}) },
  };
  const runtime = {
    retrieve: async () => ({
      evidence: [{ pageIndexDocId: 'pi1', pageIndex: 2, text: 'authorized evidence', reason: '' }],
      toolRounds: 1,
    }),
  };
  const service = new KnowledgeService(prisma, runtime);
  const result = await service.search('u1', ['kb1'], 'question');
  assert.deepEqual(result.citations, []);
  assert.equal(queries, 2);
});

test('team knowledge base cannot be changed to private', async () => {
  let updated = false;
  const prisma = {
    knowledgeBase: {
      findUnique: async () => ({ id: 'kb1', ownerId: 'u1', visibility: 'team' }),
      update: async () => {
        updated = true;
        return {};
      },
    },
  };
  const service = new KnowledgeService(prisma, {});
  await assert.rejects(service.update('u1', 'kb1', { visibility: 'private' }), /cannot be changed to private/);
  assert.equal(updated, false);
});

test('private knowledge base can be changed to team', async () => {
  let updateData;
  const now = new Date();
  const prisma = {
    knowledgeBase: {
      findUnique: async () => ({ id: 'kb1', ownerId: 'u1', visibility: 'private' }),
      update: async ({ data }) => {
        updateData = data;
        return {
          id: 'kb1',
          name: 'kb',
          description: '',
          visibility: data.visibility,
          ownerId: 'u1',
          enabled: true,
          documents: [],
          createdAt: now,
          updatedAt: now,
        };
      },
    },
    knowledgeAuditEvent: { create: async () => ({}) },
  };
  const service = new KnowledgeService(prisma, {});
  const summary = await service.update('u1', 'kb1', { visibility: 'team' });
  assert.equal(updateData.visibility, 'team');
  assert.equal(summary.visibility, 'team');
});

test('deleting a knowledge base writes an audit event without a dangling foreign key', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oteam-knowledge-delete-'));
  let auditData;
  const prisma = {
    knowledgeBase: {
      findUnique: async () => ({ id: 'kb1', ownerId: 'u1' }),
      update: async () => ({}),
      delete: async () => ({}),
    },
    knowledgeDocument: { findMany: async () => [] },
    knowledgeAuditEvent: {
      create: async ({ data }) => {
        auditData = data;
        return {};
      },
    },
  };
  const service = new KnowledgeService(prisma, {});
  service.root = () => root;
  try {
    await service.deleteKnowledgeBase('u1', 'kb1');
    assert.equal(auditData.action, 'knowledge_base.deleted');
    assert.equal(auditData.knowledgeBaseId, null);
    assert.deepEqual(JSON.parse(auditData.detail), { knowledgeBaseId: 'kb1' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
