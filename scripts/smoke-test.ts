import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const port = Number(process.env.SMOKE_TEST_PORT ?? 3417);
const baseUrl = `http://127.0.0.1:${port}`;
const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), "catalysis-rag-smoke-"));
let server: ChildProcess | null = null;
let serverOutput = "";

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function startServer(): ChildProcess {
  const child = spawn(process.execPath, ["--import", "tsx", "server.ts", "--prod"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(port),
      RAG_UPLOAD_DIR: uploadDir,
      RAG_DISABLE_MULTIMODAL_INGESTION: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout?.on("data", (chunk: Buffer) => { serverOutput += chunk.toString(); });
  child.stderr?.on("data", (chunk: Buffer) => { serverOutput += chunk.toString(); });
  return child;
}

async function waitForHealth(child: ChildProcess): Promise<void> {
  for (let attempt = 0; attempt < 80; attempt++) {
    if (child.exitCode !== null) {
      throw new Error(`Server exited early (code ${child.exitCode}).\n${serverOutput}`);
    }
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) {
        const body = (await response.json()) as { status?: string };
        if (body.status === "ok") return;
      }
    } catch {
      // The server may still be starting.
    }
    await delay(250);
  }
  throw new Error(`Server did not become healthy.\n${serverOutput}`);
}

async function stopServer(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    const timeout = setTimeout(() => {
      child.kill("SIGKILL");
      resolve();
    }, 5000);
    child.once("exit", () => {
      clearTimeout(timeout);
      resolve();
    });
    child.kill("SIGTERM");
  });
}

async function getCorpus(): Promise<{
  sources: Array<{ source_id: string; has_pdf_file: boolean }>;
  stats: { pdf_count: number; unique_pages: number };
}> {
  const response = await fetch(`${baseUrl}/api/corpus`);
  assert.equal(response.status, 200, "GET /api/corpus must return 200");
  return (await response.json()) as {
    sources: Array<{ source_id: string; has_pdf_file: boolean }>;
    stats: { pdf_count: number; unique_pages: number };
  };
}

async function main(): Promise<void> {
  const samplePdf = path.join(process.cwd(), "corpus", "data", "pdf", "A01_Arzac_2016_SiC_monoliths.pdf");
  assert.ok(fs.existsSync(samplePdf), "A01 sample PDF must exist");
  const pdfBytes = fs.readFileSync(samplePdf);

  server = startServer();
  await waitForHealth(server);

  const healthResponse = await fetch(`${baseUrl}/api/health`);
  const health = (await healthResponse.json()) as {
    status: string; sources: number; total_blocks: number; table_blocks: number;
  };
  assert.equal(health.status, "ok");
  assert.equal(health.sources, 11);
  assert.ok(health.total_blocks > 0);
  assert.ok(health.table_blocks > 0);

  const corpusBefore = await getCorpus();
  assert.equal(corpusBefore.stats.pdf_count, 11);
  assert.equal(corpusBefore.stats.unique_pages, 165);
  assert.ok(corpusBefore.sources.every((source) => source.has_pdf_file));

  const searchResponse = await fetch(`${baseUrl}/api/search`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      query: "Какая конверсия H2 указана в таблице 3 для образца 0.25Pt/pine-aqueous?",
      topK: 8,
    }),
  });
  assert.equal(searchResponse.status, 200, "POST /api/search must return 200");
  const search = (await searchResponse.json()) as {
    clean_hybrid_v2: Array<{ source_id: string; page_pdf: number }>;
  };
  assert.ok(search.clean_hybrid_v2.length > 0);
  assert.equal(search.clean_hybrid_v2[0].source_id, "A01");
  assert.equal(search.clean_hybrid_v2[0].page_pdf, 9);

  const answerResponse = await fetch(`${baseUrl}/api/answer`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question: "Какая конверсия H2 указана в таблице 3 для образца 0.25Pt/pine-aqueous?" }),
  });
  assert.equal(answerResponse.status, 200, "POST /api/answer must return 200");
  const answer = (await answerResponse.json()) as {
    answer: string | null;
    generation_method: string;
    manifest: { selected_blocks: unknown[] };
  };
  assert.ok(answer.answer);
  assert.ok(answer.manifest.selected_blocks.length > 0);

  const invalidForm = new FormData();
  invalidForm.append("file", new Blob(["not a PDF"], { type: "application/pdf" }), "invalid.pdf");
  const invalidUpload = await fetch(`${baseUrl}/api/ingest/pdf`, { method: "POST", body: invalidForm });
  assert.equal(invalidUpload.status, 400, "Invalid PDF signature must be rejected");

  const uploadForm = new FormData();
  uploadForm.append("file", new Blob([new Uint8Array(pdfBytes)], { type: "application/pdf" }), "smoke-copy.pdf");
  uploadForm.append("title", "Lifecycle smoke test copy");
  const uploadResponse = await fetch(`${baseUrl}/api/ingest/pdf`, { method: "POST", body: uploadForm });
  if (!uploadResponse.ok) throw new Error(`Valid PDF upload failed (${uploadResponse.status}): ${await uploadResponse.text()}`);
  const upload = (await uploadResponse.json()) as {
    source: { source_id: string };
    pages_extracted: number;
    blocks_added: number;
  };
  const sourceId = upload.source.source_id;
  assert.equal(sourceId, "U01");
  assert.equal(upload.pages_extracted, 12);
  assert.ok(upload.blocks_added > 0);

  const pdfResponse = await fetch(`${baseUrl}/api/pdf/${sourceId}`);
  assert.equal(pdfResponse.status, 200);
  assert.match(pdfResponse.headers.get("content-type") ?? "", /application\/pdf/);

  const corpusAfterUpload = await getCorpus();
  assert.ok(corpusAfterUpload.sources.some((source) => source.source_id === sourceId));

  await stopServer(server);
  server = startServer();
  await waitForHealth(server);

  const corpusAfterRestart = await getCorpus();
  const persisted = corpusAfterRestart.sources.find((source) => source.source_id === sourceId);
  assert.ok(persisted, "Uploaded source must survive server restart");
  assert.equal(persisted.has_pdf_file, true);

  const deleteResponse = await fetch(`${baseUrl}/api/corpus/document/${sourceId}`, { method: "DELETE" });
  assert.equal(deleteResponse.status, 200);
  const corpusAfterDelete = await getCorpus();
  assert.ok(!corpusAfterDelete.sources.some((source) => source.source_id === sourceId));
  const deletedPdf = await fetch(`${baseUrl}/api/pdf/${sourceId}`);
  assert.equal(deletedPdf.status, 404);

  console.log(JSON.stringify({
    status: "PASS",
    corpus_pdfs: corpusBefore.stats.pdf_count,
    corpus_pages: corpusBefore.stats.unique_pages,
    search_top_hit: search.clean_hybrid_v2[0],
    answer_generation_method: answer.generation_method,
    upload_source: sourceId,
    uploaded_pages: upload.pages_extracted,
    restart_persistence: true,
    deletion: true,
    invalid_pdf_rejected: true,
  }, null, 2));
}

main()
  .catch((error) => {
    console.error(error);
    if (serverOutput) console.error(serverOutput);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (server) await stopServer(server);
    fs.rmSync(uploadDir, { recursive: true, force: true });
  });
