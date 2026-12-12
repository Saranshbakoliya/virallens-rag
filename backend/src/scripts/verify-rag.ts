import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "../app.js";
import { runMigrations } from "../db/migrate.js";
import { pool } from "../db/pool.js";

function extractSessionCookie(res: Response): string {
  const setCookie = res.headers.get("set-cookie");
  assert.ok(setCookie, "Expected Set-Cookie header");
  const pair = setCookie.split(";")[0];
  assert.ok(pair, "Expected cookie pair");
  return pair;
}

async function waitForReady(
  baseUrl: string,
  cookie: string,
  docId: string,
  versionId: string
) {
  for (let i = 0; i < 40; i++) {
    const res = await fetch(
      `${baseUrl}/api/documents/${docId}/versions/${versionId}`,
      { headers: { Cookie: cookie } }
    );
    const data = (await res.json()) as {
      version: { status: string; error_message: string | null };
    };
    if (data.version.status === "ready") return;
    if (data.version.status === "failed") {
      throw new Error(`Ingestion failed: ${data.version.error_message}`);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("Timed out waiting for ingestion");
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
    const signup = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "RAG Tester",
        email: `rag-${suffix}@example.com`,
        password: "StrongPassword123!",
      }),
    });
    assert.equal(signup.status, 201);
    const cookie = extractSessionCookie(signup);
    const { user } = (await signup.json()) as { user: { id: string } };
    createdUserIds.push(user.id);

    console.log("1. Verifying abstention when user has no ready documents...");
    const noDocsRes = await fetch(`${baseUrl}/api/chat/query`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ query: "What is the gross margin in Q3?" }),
    });
    assert.equal(noDocsRes.status, 200);
    const noDocsData = (await noDocsRes.json()) as {
      abstained: boolean;
      sources: unknown[];
      message: { content: string; abstained: boolean };
    };
    assert.equal(noDocsData.abstained, true);
    assert.equal(noDocsData.message.abstained, true);
    assert.equal(noDocsData.sources.length, 0);

    console.log("2. Uploading document with table and verifying grounded answer + citations...");
    const docBody = [
      "# FY2026 Financial Summary",
      "",
      "| Segment | Q1 Revenue | Q2 Revenue |",
      "| --- | --- | --- |",
      "| Enterprise Cloud | $4.2M | $5.9M |",
      "| Self-Serve | $1.1M | $1.4M |",
    ].join("\n");

    const form = new FormData();
    form.append("title", "FY2026 Financial Summary");
    form.append(
      "file",
      new Blob([docBody], { type: "text/markdown" }),
      "fy2026-summary.md"
    );

    const upload = await fetch(`${baseUrl}/api/documents`, {
      method: "POST",
      headers: { Cookie: cookie },
      body: form,
    });
    assert.equal(upload.status, 202);
    const uploadJson = (await upload.json()) as {
      document: { id: string; version: { id: string } };
    };
    const docId = uploadJson.document.id;
    await waitForReady(baseUrl, cookie, docId, uploadJson.document.version.id);

    const supportedQuery = await fetch(`${baseUrl}/api/chat/query`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        query: "What was Enterprise Cloud Q2 Revenue?",
      }),
    });
    assert.equal(supportedQuery.status, 200);
    const supportedJson = (await supportedQuery.json()) as {
      conversationId: string;
      abstained: boolean;
      message: { content: string };
      sources: Array<{
        documentId: string;
        documentTitle: string;
        versionNumber: number;
        chunkType: string;
        excerpt: string;
      }>;
    };

    assert.equal(supportedJson.abstained, false);
    assert.ok(supportedJson.sources.length >= 1, "Expected >= 1 citation");
    assert.equal(supportedJson.sources[0]?.documentId, docId);
    assert.equal(supportedJson.sources[0]?.versionNumber, 1);
    assert.equal(supportedJson.sources[0]?.chunkType, "table");
    assert.ok(
      supportedJson.sources[0]?.excerpt.includes("$5.9M"),
      "Source excerpt must contain the cited table figure"
    );

    console.log("3. Verifying abstention on unrelated/unsupported question...");
    const unsupportedQuery = await fetch(`${baseUrl}/api/chat/query`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        conversationId: supportedJson.conversationId,
        query: "Who is the CEO of Unrelated Aerospace Robotics Corp?",
      }),
    });
    assert.equal(unsupportedQuery.status, 200);
    const unsupportedJson = (await unsupportedQuery.json()) as {
      abstained: boolean;
      sources: unknown[];
      message: { abstained: boolean; content: string };
    };
    assert.equal(unsupportedJson.abstained, true);
    assert.equal(unsupportedJson.message.abstained, true);
    assert.equal(unsupportedJson.sources.length, 0);

    // Cleanup uploaded doc cleanly via hard delete endpoint
    const delDoc = await fetch(`${baseUrl}/api/documents/${docId}`, {
      method: "DELETE",
      headers: { Cookie: cookie },
    });
    assert.equal(delDoc.status, 200);

    console.log("   PASS: Grounded citations and abstention verified.");
  } finally {
    if (createdUserIds.length > 0) {
      await pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [
        createdUserIds,
      ]);
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await pool.end();
  }
}

run().catch((err) => {
  console.error("RAG verification failed:", err);
  process.exit(1);
});
