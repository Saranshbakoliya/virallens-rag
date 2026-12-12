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
    assert.equal(res.status, 200);
    const data = (await res.json()) as {
      version: { status: string; error_message: string | null };
      chunks: Array<{
        chunk_type: string;
        chunk_index: number;
        version_number: number;
        is_active: boolean;
        content: string;
      }>;
    };
    if (data.version.status === "ready") return data;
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

    const signupA = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Edge User A",
        email: `edge-a-${suffix}@example.com`,
        password: "StrongPassword123!",
      }),
    });
    assert.equal(signupA.status, 201);
    const cookieA = extractSessionCookie(signupA);
    const { user: userA } = (await signupA.json()) as { user: { id: string } };
    createdUserIds.push(userA.id);

    const signupB = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Edge User B",
        email: `edge-b-${suffix}@example.com`,
        password: "StrongPassword123!",
      }),
    });
    assert.equal(signupB.status, 201);
    const cookieB = extractSessionCookie(signupB);
    const { user: userB } = (await signupB.json()) as { user: { id: string } };
    createdUserIds.push(userB.id);

    console.log("1. Testing dense 60-row CSV upload (with Windows Excel MIME type) & header-preserving table splits...");
    const csvLines = ["Region,Tier,Q1_Price,Q2_Price,Notes"];
    for (let i = 1; i <= 60; i++) {
      csvLines.push(
        `Region-${i},Enterprise,$${100 + i},$${120 + i},Dense table verification row number ${i} with extended description text`
      );
    }
    const csvForm = new FormData();
    csvForm.append("title", "Dense Regional Pricing");
    csvForm.append(
      "file",
      new Blob([csvLines.join("\n")], { type: "application/vnd.ms-excel" }),
      "dense-pricing.csv"
    );

    const csvUpload = await fetch(`${baseUrl}/api/documents`, {
      method: "POST",
      headers: { Cookie: cookieA },
      body: csvForm,
    });
    assert.equal(csvUpload.status, 202, "CSV upload with application/vnd.ms-excel must succeed");
    const csvUploadJson = (await csvUpload.json()) as {
      document: { id: string; version: { id: string } };
    };
    const csvReady = await waitForReady(
      baseUrl,
      cookieA,
      csvUploadJson.document.id,
      csvUploadJson.document.version.id
    );
    assert.ok(
      csvReady.chunks.length > 1,
      "Dense 60-row table should split across multiple table chunks"
    );
    assert.ok(
      csvReady.chunks.every(
        (c) =>
          c.chunk_type === "table" &&
          c.content.startsWith("| Region | Tier | Q1_Price | Q2_Price | Notes |")
      ),
      "Every split table chunk must repeat the Markdown header row"
    );

    console.log("2. Testing matching-title v2 upload superseding v1...");
    const v1Form = new FormData();
    v1Form.append("title", "Vendor Pricing");
    v1Form.append(
      "file",
      new Blob(["Standard seat rate is LEGACY_RATE_199 per month."], {
        type: "text/markdown",
      }),
      "vendor-v1.md"
    );
    const v1Res = await fetch(`${baseUrl}/api/documents`, {
      method: "POST",
      headers: { Cookie: cookieA },
      body: v1Form,
    });
    assert.equal(v1Res.status, 202);
    const v1Json = (await v1Res.json()) as {
      document: { id: string; version: { id: string } };
    };
    const vendorDocId = v1Json.document.id;
    await waitForReady(baseUrl, cookieA, vendorDocId, v1Json.document.version.id);

    const v2Form = new FormData();
    v2Form.append("title", "Vendor Pricing");
    v2Form.append(
      "file",
      new Blob(["Standard seat rate is CURRENT_RATE_249 per month."], {
        type: "text/markdown",
      }),
      "vendor-v2.md"
    );
    const v2Res = await fetch(`${baseUrl}/api/documents`, {
      method: "POST",
      headers: { Cookie: cookieA },
      body: v2Form,
    });
    assert.equal(v2Res.status, 202);
    const v2Json = (await v2Res.json()) as {
      document: { id: string; version: { id: string; version_number: number } };
      supersededPreviousVersion: boolean;
    };
    assert.equal(v2Json.document.id, vendorDocId);
    assert.equal(v2Json.document.version.version_number, 2);
    assert.equal(v2Json.supersededPreviousVersion, true);
    await waitForReady(baseUrl, cookieA, vendorDocId, v2Json.document.version.id);

    const queryOld = await fetch(`${baseUrl}/api/chat/query`, {
      method: "POST",
      headers: { Cookie: cookieA, "Content-Type": "application/json" },
      body: JSON.stringify({ query: "LEGACY_RATE_199" }),
    });
    const queryOldJson = (await queryOld.json()) as {
      abstained: boolean;
      sources: unknown[];
    };
    assert.equal(queryOldJson.abstained, true);
    assert.equal(queryOldJson.sources.length, 0);

    const queryNew = await fetch(`${baseUrl}/api/chat/query`, {
      method: "POST",
      headers: { Cookie: cookieA, "Content-Type": "application/json" },
      body: JSON.stringify({ query: "CURRENT_RATE_249" }),
    });
    const queryNewJson = (await queryNew.json()) as {
      conversationId: string;
      abstained: boolean;
      sources: Array<{ versionNumber: number }>;
    };
    assert.equal(queryNewJson.abstained, false);
    assert.equal(queryNewJson.sources[0]?.versionNumber, 2);

    console.log("3. Testing hard deletion followed immediately by querying in the SAME conversation...");
    const delVendor = await fetch(`${baseUrl}/api/documents/${vendorDocId}`, {
      method: "DELETE",
      headers: { Cookie: cookieA },
    });
    assert.equal(delVendor.status, 200);

    const queryAfterDelete = await fetch(`${baseUrl}/api/chat/query`, {
      method: "POST",
      headers: { Cookie: cookieA, "Content-Type": "application/json" },
      body: JSON.stringify({
        conversationId: queryNewJson.conversationId,
        query: "CURRENT_RATE_249",
      }),
    });
    assert.equal(queryAfterDelete.status, 200);
    const afterDeleteJson = (await queryAfterDelete.json()) as {
      abstained: boolean;
      sources: unknown[];
      message: { content: string };
    };
    assert.equal(afterDeleteJson.abstained, true, "Must abstain immediately after document deletion");
    assert.equal(afterDeleteJson.sources.length, 0);
    assert.equal(
      afterDeleteJson.message.content.includes("CURRENT_RATE_249"),
      false,
      "Deleted document content must not appear in post-delete answer"
    );

    console.log("4. Testing unfamiliar third-party query abstention & cross-user isolation...");
    const unfamiliarRes = await fetch(`${baseUrl}/api/chat/query`, {
      method: "POST",
      headers: { Cookie: cookieA, "Content-Type": "application/json" },
      body: JSON.stringify({
        query: "What is the orbital payload capacity of Starship-X99 by AetherDynamics?",
      }),
    });
    const unfamiliarJson = (await unfamiliarRes.json()) as {
      abstained: boolean;
      sources: unknown[];
    };
    assert.equal(unfamiliarJson.abstained, true);
    assert.equal(unfamiliarJson.sources.length, 0);

    const crossUserDoc = await fetch(
      `${baseUrl}/api/documents/${csvUploadJson.document.id}`,
      { headers: { Cookie: cookieB } }
    );
    assert.equal(crossUserDoc.status, 404);

    // Cleanup remaining doc
    await fetch(`${baseUrl}/api/documents/${csvUploadJson.document.id}`, {
      method: "DELETE",
      headers: { Cookie: cookieA },
    });

    console.log("   PASS: All edge cases verified.");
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
  console.error("Edge case verification failed:", err);
  process.exit(1);
});
