import test from 'node:test';
import assert from 'node:assert/strict';
import { KnowledgeService } from '../src/knowledge/knowledge.service.ts';
import { PageIndexRuntimeError } from '../src/knowledge/pageindex-runtime.service.ts';

function indexFixture() {
  const kb = {
    id: 'kb1',
    ownerId: 'u1',
    indexProviderKey: null,
    indexModel: null,
  };
  const version = {
    id: 'v1',
    documentId: 'd1',
    version: 1,
    status: 'queued',
    indexMode: 'flash',
    sourcePath: '/tmp/letter.pdf',
    document: {
      id: 'd1',
      originalName: 'letter.pdf',
      currentVersionId: null,
      knowledgeBase: kb,
    },
  };
  const versionUpdates = [];
  const audits = [];
  const tx = {
    knowledgeIndexJob: { update: async () => ({}) },
    knowledgeDocumentVersion: {
      update: async ({ data }) => {
        versionUpdates.push(data);
        return {};
      },
    },
    knowledgeDocument: { update: async () => ({}) },
  };
  const prisma = {
    knowledgeDocumentVersion: {
      findUnique: async () => version,
      update: async ({ data }) => {
        versionUpdates.push(data);
        return {};
      },
    },
    knowledgeIndexJob: { findFirst: async () => ({ id: 'j1', status: 'queued' }) },
    knowledgeDocument: { findUnique: async () => ({ status: 'indexing' }) },
    modelProvider: {
      findUnique: async () => null,
      findFirst: async () => ({
        key: 'openai',
        protocol: 'openai-chat',
        enabled: true,
        baseUrl: 'http://localhost',
        apiKey: 'secret',
        model: 'indexer',
      }),
    },
    knowledgeAuditEvent: {
      create: async ({ data }) => {
        audits.push(data);
        return {};
      },
    },
    $transaction: async (callback) => callback(tx),
  };
  return { prisma, versionUpdates, audits };
}

test('flash indexing retries with standard mode when the PDF has no structure', async () => {
  const { prisma, versionUpdates, audits } = indexFixture();
  const calls = [];
  const runtime = {
    index: async (input) => {
      calls.push(input.mode);
      if (calls.length === 1) {
        throw new PageIndexRuntimeError('PageIndex Flash could not extract a structure', 'FLASH_NO_STRUCTURE');
      }
      return { pageIndexDocId: 'pi1', pageCount: 2, status: 'ready' };
    },
  };
  const service = new KnowledgeService(prisma, runtime);
  await service.runIndex('v1');
  assert.deepEqual(calls, ['flash', 'standard']);
  assert.ok(versionUpdates.some((data) => data.indexMode === 'standard'));
  assert.ok(versionUpdates.some((data) => data.status === 'ready' && data.pageIndexDocId === 'pi1'));
  assert.equal(audits.length, 1);
  assert.equal(JSON.parse(audits[0].detail).indexMode, 'standard');
});

test('non-structure flash failures are not retried with standard mode', async () => {
  const { prisma, versionUpdates } = indexFixture();
  const calls = [];
  const runtime = {
    index: async (input) => {
      calls.push(input.mode);
      throw new PageIndexRuntimeError('upstream model failed', 'PAGEINDEX_ERROR');
    },
  };
  const service = new KnowledgeService(prisma, runtime);
  await service.runIndex('v1');
  assert.deepEqual(calls, ['flash']);
  assert.ok(versionUpdates.some((data) => data.status === 'failed'));
  assert.ok(!versionUpdates.some((data) => data.indexMode === 'standard'));
});

test('documents already in standard mode never call flash', async () => {
  const { prisma } = indexFixture();
  prisma.knowledgeDocumentVersion.findUnique = async () => {
    const base = await indexFixture().prisma.knowledgeDocumentVersion.findUnique();
    return { ...base, indexMode: 'standard' };
  };
  const calls = [];
  const runtime = {
    index: async (input) => {
      calls.push(input.mode);
      return { pageIndexDocId: 'pi1', pageCount: 1, status: 'ready' };
    },
  };
  const service = new KnowledgeService(prisma, runtime);
  await service.runIndex('v1');
  assert.deepEqual(calls, ['standard']);
});