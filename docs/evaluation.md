# Retrieval evaluation

The `engineering-operations-v1` benchmark contains eight synthetic engineering documents and 44 curated questions. Questions cover technical identifiers, conceptual retrieval, evidence spread across sources, and questions the corpus cannot answer. Each question has a stable ID, expected source labels, and a reference answer for review. See `apps/api/src/evaluation/fixtures.ts`.

## Run locally

Build workspace packages with `npm run build`. Provision a disposable PostgreSQL database with pgvector and a name ending in `_test`, then apply the migrations to that database. Point `EVALUATION_DATABASE_URL` at the disposable target and keep the application `DATABASE_URL` distinct.

```sh
npm run eval -- --smoke
npm run eval
```

The smoke run evaluates five questions across the three baseline modes. A full run evaluates 44 questions across six configurations, including experiments with chunk size and overlap, candidate depth and top K, and final context size. The runner indexes its fixture corpus with the normal ingestion service and removes the fixture organizations on exit. The reports go to `planning/evaluation-reports/` by default. Use `--output <directory>` to choose another destination.

Default runs use deterministic mock models. Add `--live-embeddings` or `--live-generation` separately to opt into network calls to OpenAI or Groq. They require their corresponding API keys and can incur provider usage. Compare results only when the report's dataset hash, configuration, provider settings and source revision match. Reports record whether the source tree had local changes.

## Metrics

- **Recall@K** counts unique expected source labels found within the first K ranked chunks and divides by the number of expected sources.
- **Precision@K** divides that same unique count by K. Repeated chunks from the same source use rank slots without adding credit.
- **MRR** averages the reciprocal rank of the first relevant chunk. The mean uses answerable questions with successful retrieval.
- **Citation validity** divides structurally valid references by valid plus rejected references observed by the validator. It measures reference resolution. Review generated answers separately to judge factual support.
- **Latency** reports nearest-rank P50 and P95 with sample counts. P95 needs at least 20 observations. Failed retrievals are excluded from latency and retrieval scores.
- **Abstention** is counted separately on the questions with no judged evidence. API/provider failures remain separate from incorrect retrieval or abstention.

The offline experiment validates the mechanics of PostgreSQL keyword, vector and hybrid retrieval. Hash-based mock embeddings lack semantic meaning. Use the optional live embedding run for conclusions about semantic quality, and record the environment if comparing latency.
