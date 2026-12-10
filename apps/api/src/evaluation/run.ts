import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { closePool, query, validateTestDatabaseTarget, withTransaction } from '@devdocs/db';
import type { RetrievalMode } from '@devdocs/shared';
import { setEnv, validateEnv } from '../config/env.js';
import { buildChatPrompt } from '../services/chat/chatPromptBuilder.js';
import { validateAndSanitizeCitations } from '../services/chat/citationValidator.js';
import { createLLMProvider, MockLLMProvider } from '../services/generation/groqProvider.js';
import type { LLMProvider } from '../services/generation/types.js';
import { createEmbeddingProvider, MockEmbeddingProvider } from '../services/ingestion/embeddingProvider.js';
import { ingestDocumentVersion } from '../services/ingestion/ingestionService.js';
import type { EmbeddingProvider } from '../services/ingestion/types.js';
import { searchHybridChunks } from '../services/retrieval/hybridSearch.js';
import { corpus, datasetVersion, questions } from './fixtures.js';
import { average, latencySummary, sourceMetrics } from './metrics.js';

type Chunking = { maxChunkSizeChars: number; chunkOverlapChars: number; minChunkSizeChars: number };
type Configuration = {
  name: string; mode: RetrievalMode; topK: number; candidateCount: number; contextChars: number; chunking: Chunking;
};

const standard = { maxChunkSizeChars: 900, chunkOverlapChars: 100, minChunkSizeChars: 60 };
const compact = { maxChunkSizeChars: 240, chunkOverlapChars: 40, minChunkSizeChars: 60 };
const modes: RetrievalMode[] = ['vector', 'keyword', 'hybrid'];
const configs: Configuration[] = [
  ...modes.map((mode) => ({ name: mode, mode, topK: 5, candidateCount: 20, contextChars: 2200, chunking: standard })),
  { name: 'hybrid-compact-chunks', mode: 'hybrid', topK: 5, candidateCount: 20, contextChars: 2200, chunking: compact },
  { name: 'hybrid-smaller-pool', mode: 'hybrid', topK: 3, candidateCount: 10, contextChars: 2200, chunking: standard },
  { name: 'hybrid-shorter-context', mode: 'hybrid', topK: 5, candidateCount: 20, contextChars: 900, chunking: standard },
];

type CaseResult = {
  id: string;
  metrics?: ReturnType<typeof sourceMetrics>;
  rankedSources?: (string | undefined)[];
  retrievalMs?: number;
  embeddingMs?: number;
  totalMs?: number;
  contextChunks?: number;
  validCitations?: number;
  invalidCitations?: number;
  abstained?: boolean;
  expectedAbstention: boolean;
  failure?: 'retrieval' | 'generation';
};

async function seedCorpus(organizationId: string, config: Chunking, provider: EmbeddingProvider) {
  const labels = new Map<string, string>();
  let chunks = 0;
  for (const [label, paragraphs] of Object.entries(corpus)) {
    const text = paragraphs.join('\n\n');
    const { documentId, versionId } = await withTransaction(async (client) => {
      const document = await client.query<{ id: string }>(
        "INSERT INTO documents (organization_id, name, source_type) VALUES ($1, $2, 'markdown') RETURNING id",
        [organizationId, `${label}.md`],
      );
      const documentId = document.rows[0]!.id;
      const version = await client.query<{ id: string }>(
        `INSERT INTO document_versions (document_id, version_number, content_hash, source_details)
         VALUES ($1, 1, $2, $3) RETURNING id`,
        [documentId, createHash('sha256').update(text).digest('hex'), JSON.stringify({ rawText: text })],
      );
      return { documentId, versionId: version.rows[0]!.id };
    });
    const result = await ingestDocumentVersion({ documentId, documentVersionId: versionId, organizationId, config, provider });
    await query('UPDATE documents SET current_version_id = $1 WHERE id = $2', [versionId, documentId]);
    chunks += result.chunkCount;
    labels.set(documentId, label);
  }
  return { labels, chunks };
}

async function evaluateCase(
  question: typeof questions[number], configuration: Configuration, organizationId: string,
  labels: Map<string, string>, embedding: EmbeddingProvider, language: LLMProvider,
): Promise<CaseResult> {
  const row: CaseResult = { id: question.id, expectedAbstention: question.expectedSources.length === 0 };
  let results;
  try {
    results = await searchHybridChunks({
      organizationId, query: question.query, mode: configuration.mode, topK: configuration.topK,
      candidateCount: configuration.candidateCount, rrfK: 60,
    }, embedding);
  } catch {
    return { ...row, failure: 'retrieval' };
  }
  row.rankedSources = results.chunks.map((chunk) => labels.get(chunk.documentId));
  row.metrics = sourceMetrics(row.rankedSources, question.expectedSources, configuration.topK);
  row.retrievalMs = results.latency.retrievalMs;
  row.embeddingMs = results.latency.embeddingMs;
  row.totalMs = results.latency.totalMs;
  try {
    const prompt = buildChatPrompt(question.query, results.chunks, configuration.contextChars);
    row.contextChunks = prompt.includedChunks.length;
    const rawAnswer = prompt.includedChunks.length ? (await language.generate(prompt.userPrompt, prompt.systemPrompt)).content : '';
    const citations = validateAndSanitizeCitations(rawAnswer, prompt.includedChunks);
    row.abstained = citations.insufficientEvidence;
    row.validCitations = citations.validCitationCount;
    row.invalidCitations = citations.invalidCitationCount;
    return row;
  } catch {
    return { ...row, failure: 'generation' };
  }
}

function summarize(cases: CaseResult[]) {
  const ranked = cases.flatMap((item) => item.metrics ? [item.metrics] : []);
  const totalCitations = cases.reduce((sum, item) => sum + (item.validCitations ?? 0) + (item.invalidCitations ?? 0), 0);
  const noAnswer = cases.filter((item) => item.expectedAbstention && item.abstained !== undefined);
  return {
    scoredQuestions: ranked.length,
    recall: average(ranked.map((metric) => metric.recall)),
    precision: average(ranked.map((metric) => metric.precision)),
    mrr: average(ranked.map((metric) => metric.reciprocalRank)),
    retrievalMs: latencySummary(cases.flatMap((item) => item.retrievalMs === undefined ? [] : [item.retrievalMs])),
    endToEndRetrievalMs: latencySummary(cases.flatMap((item) => item.totalMs === undefined ? [] : [item.totalMs])),
    citationValidity: totalCitations ? cases.reduce((sum, item) => sum + (item.validCitations ?? 0), 0) / totalCitations : null,
    citationsEvaluated: totalCitations,
    expectedAbstentions: noAnswer.length,
    correctAbstentions: noAnswer.filter((item) => item.abstained).length,
    retrievalFailures: cases.filter((item) => item.failure === 'retrieval').length,
    generationFailures: cases.filter((item) => item.failure === 'generation').length,
  };
}

async function run() {
  const { values } = parseArgs({ options: {
    smoke: { type: 'boolean' },
    'live-embeddings': { type: 'boolean' },
    'live-generation': { type: 'boolean' },
    output: { type: 'string' },
  } });
  const database = process.env.EVALUATION_DATABASE_URL;
  if (!database) throw new Error('Set EVALUATION_DATABASE_URL to a migrated disposable database ending in _test.');
  const target = validateTestDatabaseTarget(database, process.env.DATABASE_URL);

  const env = validateEnv({
    ...process.env, NODE_ENV: 'test', DATABASE_URL: database, RAG_MAX_TOP_K: '20',
    EMBEDDING_PROVIDER: values['live-embeddings'] ? 'openai' : 'mock',
    LLM_PROVIDER: values['live-generation'] ? 'groq' : 'mock',
  });
  if (values['live-embeddings'] && !env.OPENAI_API_KEY?.trim()) throw new Error('OPENAI_API_KEY is required for --live-embeddings.');
  if (values['live-generation'] && !env.GROQ_API_KEY?.trim()) throw new Error('GROQ_API_KEY is required for --live-generation.');
  const embedding = values['live-embeddings'] ? createEmbeddingProvider(env) : new MockEmbeddingProvider();
  const language = values['live-generation'] ? createLLMProvider(env) : new MockLLMProvider();
  setEnv(env);
  process.env.DATABASE_URL = database;

  const current = await query<{ name: string }>('SELECT current_database() AS name');
  if (current.rows[0]?.name !== target.database) throw new Error('The connected database does not match the configured evaluation target.');
  const selected = values.smoke ? questions.filter((item) => ['q01', 'q05', 'q18', 'q35', 'q41'].includes(item.id)) : questions;
  const configurations = values.smoke ? configs.slice(0, 3) : configs;
  const runs = [];
  const fixtureOrganizations: string[] = [];
  const prepared = new Map<Chunking, { id: string; labels: Map<string, string>; chunks: number }>();
  try {
    for (const configuration of configurations) {
      let index = prepared.get(configuration.chunking);
      if (!index) {
        const org = await query<{ id: string }>(
          "INSERT INTO organizations (name, slug) VALUES ('Evaluation fixture', $1) RETURNING id",
          [`evaluation-${randomUUID()}`],
        );
        const id = org.rows[0]!.id;
        fixtureOrganizations.push(id);
        index = { id, ...await seedCorpus(id, configuration.chunking, embedding) };
        prepared.set(configuration.chunking, index);
      }
      const cases = [];
      for (const question of selected) {
        cases.push(await evaluateCase(question, configuration, index.id, index.labels, embedding, language));
      }
      runs.push({ configuration, indexedChunks: index.chunks, cases, summary: summarize(cases) });
    }
  } finally {
    if (fixtureOrganizations.length) await query('DELETE FROM organizations WHERE id = ANY($1::uuid[])', [fixtureOrganizations]);
  }

  const root = fileURLToPath(new URL('../../../../', import.meta.url));
  const output = values.output ? resolve(process.env.INIT_CWD ?? process.cwd(), values.output) : join(root, 'planning', 'evaluation-reports');
  const timestamp = new Date().toISOString();
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const dirty = Boolean(execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).trim());
  const report = {
    datasetVersion, datasetHash: createHash('sha256').update(JSON.stringify({ corpus, questions })).digest('hex'),
    commit, dirty, timestamp, fixtureDocuments: Object.keys(corpus).length, questions: selected.length, smoke: !!values.smoke,
    embeddingProvider: env.EMBEDDING_PROVIDER, embeddingModel: embedding.model, generationProvider: language.provider,
    generationModel: language.model, queryRewrite: false, reranker: false, rrfK: 60, runs,
  };
  const display = (value: number | null) => value === null ? '—' : value.toFixed(3);
  const summary = [
    '# DevDocs AI retrieval evaluation', '',
    `${datasetVersion} · ${selected.length} questions · ${Object.keys(corpus).length} documents · ${timestamp}`, '',
    `Embedding: ${env.EMBEDDING_PROVIDER} / ${embedding.model}. Generation: ${language.provider} / ${language.model}.`, '',
    '| Configuration | Chunks | Recall@K | Precision@K | MRR | Citation validity | Retrieval P50 (ms) | Retrieval P95 (ms) | Samples | Failures (retrieval / generation) |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...runs.map(({ configuration, indexedChunks, summary: metric }) =>
      `| ${configuration.name} | ${indexedChunks} | ${display(metric.recall)} | ${display(metric.precision)} | ${display(metric.mrr)} | ${display(metric.citationValidity)} | ${display(metric.retrievalMs.p50)} | ${display(metric.retrievalMs.p95)} | ${metric.retrievalMs.samples} | ${metric.retrievalFailures} / ${metric.generationFailures} |`),
    '', 'Mock models exercise the pipeline. Their scores do not measure live model quality. Citation validity measures resolvable references, not factual faithfulness.', '',
  ].join('\n');
  await mkdir(output, { recursive: true });
  const stem = `retrieval-${timestamp.replace(/[:.]/g, '-')}`;
  await writeFile(join(output, `${stem}.json`), JSON.stringify(report, null, 2) + '\n');
  await writeFile(join(output, `${stem}.md`), summary);
  console.log(summary);
  console.log(`Reports written in ${output}`);
  if (runs.some(({ summary: metric }) => metric.retrievalFailures || metric.generationFailures)) process.exitCode = 1;
}

try {
  await run();
} catch (error) {
  const message = error instanceof Error ? error.message : 'Evaluation failed.';
  console.error(message.replace(/postgres(?:ql)?:\/\/[^\s"'\)]+/gi, '[REDACTED_DATABASE_URL]')
    .replace(/(?:sk-|gsk_)[\w-]{16,}/g, '[REDACTED_API_KEY]'));
  process.exitCode = 1;
} finally {
  await closePool();
}
