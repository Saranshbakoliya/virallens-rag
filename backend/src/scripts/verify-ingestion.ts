import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { createApp } from "../app.js";
import { env } from "../config/env.js";
import { runMigrations } from "../db/migrate.js";
import { pool } from "../db/pool.js";

function extractSessionCookie(res: Response): string {
  const setCookie = res.headers.get("set-cookie");
  assert.ok(setCookie, "Expected Set-Cookie header");
  const pair = setCookie.split(";")[0];
  assert.ok(pair, "Expected cookie pair");
  return pair;
}

async function waitForVersionReady(
  baseUrl: string,
  cookie: string,
  documentId: string,
  versionId: string
): Promise<{
  version: { status: string; is_active: boolean; version_number: number; storage_key: string };
  chunks: Array<{
    version_number: number;
    is_active: boolean;
    filename: string;
    chunk_type: string;
    chunk_index: number;
    content: string;
  }>;
}> {
  for (let attempt = 0; attempt < 30; attempt++) {
    const res = await fetch(
      `${baseUrl}/api/documents/${documentId}/versions/${versionId}`,
      { headers: { Cookie: cookie } }
    );
    assert.equal(res.status, 200);
    const data = (await res.json()) as {
      version: {
        status: string;
        is_active: boolean;
        version_number: number;
        storage_key: string;
      };
      chunks: Array<{
        version_number: number;
        is_active: boolean;
        filename: string;
        chunk_type: string;
        chunk_index: number;
        content: string;
      }>;
    };
    if (data.version.status === "ready") {
      return data;
    }
    if (data.version.status === "failed") {
      throw new Error("Ingestion failed unexpectedly");
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("Timed out waiting for ingestion to finish");
}

async function run() {
  await runMigrations();

  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  const createdUserIds: string[] = [];

  try {
    const suffix = randomUUID().slice(0, 8);
    const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Ingestion Tester",
        email: `ingest-${suffix}@example.com`,
        password: "StrongPassword123!",
      }),
    });
    assert.equal(signupRes.status, 201);
    const cookie = extractSessionCookie(signupRes);
    const { user } = (await signupRes.json()) as { user: { id: string } };
    createdUserIds.push(user.id);

    console.log("1. Uploading v1 Markdown document with table...");
    const v1Text = [
      "# Quarterly Metrics",
      "",
      "| Metric | Value | Note |",
      "| --- | --- | --- |",
      "| OLD_REVENUE_ALPHA | $1.2M | Q1 baseline |",
    ].join("\n");

    const formV1 = new FormData();
    formV1.append("title", "Quarterly Metrics");
    formV1.append(
      "file",
      new Blob([v1Text], { type: "text/markdown" }),
      "metrics-v1.md"
    );

    const uploadV1 = await fetch(`${baseUrl}/api/documents`, {
      method: "POST",
      headers: { Cookie: cookie },
      body: formV1,
    });
    assert.equal(uploadV1.status, 202);
    const v1Data = (await uploadV1.json()) as {
      document: { id: string; version: { id: string; storage_key: string } };
    };
    const docId = v1Data.document.id;
    const v1Id = v1Data.document.version.id;

    const readyV1 = await waitForVersionReady(baseUrl, cookie, docId, v1Id);
    assert.equal(readyV1.version.is_active, true);
    assert.equal(readyV1.version.version_number, 1);
    assert.ok(
      readyV1.chunks.some((c) => c.chunk_type === "table" && c.is_active && c.version_number === 1),
      "Expected table chunk with v1 active metadata"
    );

    console.log("2. Uploading v2 (superseding v1) and verifying stale v1 is excluded from retrieval...");
    const v2Text = [
      "# Quarterly Metrics",
      "",
      "| Metric | Value | Note |",
      "| --- | --- | --- |",
      "| NEW_REVENUE_BETA | $2.8M | Updated Q2 figure |",
    ].join("\n");

    const formV2 = new FormData();
    formV2.append(
      "file",
      new Blob([v2Text], { type: "text/markdown" }),
      "metrics-v2.md"
    );

    const uploadV2 = await fetch(`${baseUrl}/api/documents/${docId}/versions`, {
      method: "POST",
      headers: { Cookie: cookie },
      body: formV2,
    });
    assert.equal(uploadV2.status, 202);
    const v2Data = (await uploadV2.json()) as {
      version: { id: string; storage_key: string };
    };
    const v2Id = v2Data.version.id;

    const readyV2 = await waitForVersionReady(baseUrl, cookie, docId, v2Id);
    assert.equal(readyV2.version.is_active, true);
    assert.equal(readyV2.version.version_number, 2);

    const checkV1After = await fetch(
      `${baseUrl}/api/documents/${docId}/versions/${v1Id}`,
      { headers: { Cookie: cookie } }
    );
    const v1AfterData = (await checkV1After.json()) as {
      version: { is_active: boolean };
      chunks: Array<{ is_active: boolean }>;
    };
    assert.equal(v1AfterData.version.is_active, false, "v1 must be superseded");
    assert.ok(
      v1AfterData.chunks.every((c) => c.is_active === false),
      "All v1 chunks must be marked inactive"
    );

    const staleQuery = await fetch(`${baseUrl}/api/chat/query`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ query: "OLD_REVENUE_ALPHA" }),
    });
    const staleData = (await staleQuery.json()) as { sources: unknown[] };
    assert.equal(staleData.sources.length, 0, "Superseded v1 content must not be retrieved");

    const freshQuery = await fetch(`${baseUrl}/api/chat/query`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ query: "NEW_REVENUE_BETA" }),
    });
    const freshData = (await freshQuery.json()) as {
      sources: Array<{ versionNumber: number }>;
    };
    assert.equal(freshData.sources.length, 1);
    assert.equal(freshData.sources[0]?.versionNumber, 2);

    console.log("3. Verifying hard deletion removes disk files and all DB records...");
    const v1FilePath = path.resolve(process.cwd(), env.UPLOAD_DIR, readyV1.version.storage_key);
    const v2FilePath = path.resolve(process.cwd(), env.UPLOAD_DIR, readyV2.version.storage_key);

    const delRes = await fetch(`${baseUrl}/api/documents/${docId}`, {
      method: "DELETE",
      headers: { Cookie: cookie },
    });
    assert.equal(delRes.status, 200);

    await assert.rejects(fs.access(v1FilePath), "v1 file must be deleted from disk");
    await assert.rejects(fs.access(v2FilePath), "v2 file must be deleted from disk");

    const { rows: leftoverChunks } = await pool.query(
      `SELECT id FROM document_chunks WHERE document_id = $1`,
      [docId]
    );
    const { rows: leftoverVersions } = await pool.query(
      `SELECT id FROM document_versions WHERE document_id = $1`,
      [docId]
    );
    const { rows: leftoverDocs } = await pool.query(
      `SELECT id FROM documents WHERE id = $1`,
      [docId]
    );

    assert.equal(leftoverChunks.length, 0, "Zero chunks should remain in DB");
    assert.equal(leftoverVersions.length, 0, "Zero versions should remain in DB");
    assert.equal(leftoverDocs.length, 0, "Zero documents should remain in DB");

    console.log("   PASS: Ingestion, table parsing, versioning, and hard deletion verified.");
  } finally {
    if (createdUserIds.length > 0) {
      await pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [createdUserIds]);
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await pool.end();
  }
}

run().catch((err) => {
  console.error("Ingestion verification failed:", err);
  process.exit(1);
});
