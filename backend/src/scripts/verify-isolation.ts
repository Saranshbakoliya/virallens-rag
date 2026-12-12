import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "../app.js";
import { runMigrations } from "../db/migrate.js";
import { pool } from "../db/pool.js";
import { localStorageAdapter } from "../services/storage/localStorage.js";

function extractSessionCookie(res: Response): string {
  const setCookie = res.headers.get("set-cookie");
  assert.ok(setCookie, "Expected Set-Cookie header on auth response");
  const cookiePair = setCookie.split(";")[0];
  assert.ok(cookiePair, "Expected valid cookie pair");
  return cookiePair;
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
  const uploadedStorageKeys: string[] = [];

  try {
    console.log("1. Checking unauthenticated requests are rejected with 401...");
    for (const [method, endpoint, body] of [
      ["GET", "/api/auth/me", undefined],
      ["GET", "/api/documents", undefined],
      ["POST", "/api/documents", undefined],
      ["GET", "/api/conversations", undefined],
      ["POST", "/api/chat/query", JSON.stringify({ query: "test" })],
    ] as const) {
      const res = await fetch(`${baseUrl}${endpoint}`, {
        method,
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body,
      });
      assert.equal(
        res.status,
        401,
        `Expected 401 for unauthenticated ${method} ${endpoint}, got ${res.status}`
      );
    }
    console.log("   PASS: All unauthenticated requests rejected with 401.");

    const suffix = randomUUID().slice(0, 8);
    const signupA = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Alice Tester",
        email: `alice-${suffix}@example.com`,
        password: "StrongPassword123!",
      }),
    });
    assert.equal(signupA.status, 201, "Signup A should succeed");
    const cookieA = extractSessionCookie(signupA);
    const dataA = (await signupA.json()) as { user: { id: string } };
    createdUserIds.push(dataA.user.id);

    const signupB = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Bob Tester",
        email: `bob-${suffix}@example.com`,
        password: "StrongPassword123!",
      }),
    });
    assert.equal(signupB.status, 201, "Signup B should succeed");
    const cookieB = extractSessionCookie(signupB);
    const dataB = (await signupB.json()) as { user: { id: string } };
    createdUserIds.push(dataB.user.id);

    console.log("2. User B uploads a private document and creates a conversation...");
    const secretPhrase = `SECRET_ISOLATION_TOKEN_${suffix}`;
    const formB = new FormData();
    formB.append("title", "Bob Confidential Roadmap");
    formB.append(
      "file",
      new Blob([`Confidential note: ${secretPhrase}`], { type: "text/plain" }),
      "bob-secret.txt"
    );

    const uploadB = await fetch(`${baseUrl}/api/documents`, {
      method: "POST",
      headers: { Cookie: cookieB },
      body: formB,
    });
    assert.equal(uploadB.status, 202, "User B upload should return 202");
    const uploadDataB = (await uploadB.json()) as {
      document: {
        id: string;
        version: { id: string; storage_key: string };
      };
    };
    const docIdB = uploadDataB.document.id;
    const versionIdB = uploadDataB.document.version.id;
    uploadedStorageKeys.push(uploadDataB.document.version.storage_key);

    // Wait for async ingestion to parse and index User B's uploaded file
    for (let attempt = 0; attempt < 40; attempt++) {
      const verRes = await fetch(
        `${baseUrl}/api/documents/${docIdB}/versions/${versionIdB}`,
        { headers: { Cookie: cookieB } }
      );
      assert.equal(verRes.status, 200);
      const verJson = (await verRes.json()) as {
        version: { status: string; error_message: string | null };
      };
      if (verJson.version.status === "ready") {
        break;
      }
      if (verJson.version.status === "failed") {
        throw new Error(`Ingestion failed: ${verJson.version.error_message}`);
      }
      await new Promise((r) => setTimeout(r, 200));
    }

    const convBRes = await fetch(`${baseUrl}/api/conversations`, {
      method: "POST",
      headers: {
        Cookie: cookieB,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ title: "Bob Private Thread" }),
    });
    assert.equal(convBRes.status, 201);
    const convBData = (await convBRes.json()) as {
      conversation: { id: string };
    };
    const convIdB = convBData.conversation.id;

    // Sanity check: User B CAN retrieve their own secret chunk
    const chatB = await fetch(`${baseUrl}/api/chat/query`, {
      method: "POST",
      headers: {
        Cookie: cookieB,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        conversationId: convIdB,
        query: secretPhrase,
      }),
    });
    assert.equal(chatB.status, 200);
    const chatBData = (await chatB.json()) as { sources: Array<{ excerpt: string }> };
    assert.equal(
      chatBData.sources.length,
      1,
      "User B should retrieve their own matching chunk"
    );

    console.log("3. Verifying User A cannot list, view, delete, or query User B's data...");
    const listA = await fetch(`${baseUrl}/api/documents`, {
      headers: { Cookie: cookieA },
    });
    assert.equal(listA.status, 200);
    const listAData = (await listA.json()) as {
      documents: Array<{ id: string }>;
    };
    assert.equal(
      listAData.documents.some((d) => d.id === docIdB),
      false,
      "User A document list must not include User B's document"
    );

    const viewDocA = await fetch(`${baseUrl}/api/documents/${docIdB}`, {
      headers: { Cookie: cookieA },
    });
    assert.equal(viewDocA.status, 404, "User A viewing User B's doc must fail with 404");

    const viewVerA = await fetch(
      `${baseUrl}/api/documents/${docIdB}/versions/${versionIdB}`,
      { headers: { Cookie: cookieA } }
    );
    assert.equal(
      viewVerA.status,
      404,
      "User A viewing User B's version must fail with 404"
    );

    const delDocA = await fetch(`${baseUrl}/api/documents/${docIdB}`, {
      method: "DELETE",
      headers: { Cookie: cookieA },
    });
    assert.equal(
      delDocA.status,
      404,
      "User A deleting User B's doc must fail with 404"
    );

    // Ensure User B's document still exists after User A's delete attempt
    const verifyDocBStillExists = await fetch(
      `${baseUrl}/api/documents/${docIdB}`,
      { headers: { Cookie: cookieB } }
    );
    assert.equal(verifyDocBStillExists.status, 200);

    const viewConvA = await fetch(`${baseUrl}/api/conversations/${convIdB}`, {
      headers: { Cookie: cookieA },
    });
    assert.equal(
      viewConvA.status,
      404,
      "User A viewing User B's conversation must fail with 404"
    );

    const queryUnscopedA = await fetch(`${baseUrl}/api/chat/query`, {
      method: "POST",
      headers: {
        Cookie: cookieA,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query: secretPhrase }),
    });
    assert.equal(queryUnscopedA.status, 200);
    const queryUnscopedAData = (await queryUnscopedA.json()) as {
      abstained: boolean;
      sources: unknown[];
      message: { content: string };
    };
    assert.equal(
      queryUnscopedAData.abstained,
      true,
      "User A querying User B's secret phrase must abstain"
    );
    assert.equal(
      queryUnscopedAData.sources.length,
      0,
      "User A querying User B's secret phrase must return 0 sources"
    );
    assert.equal(
      queryUnscopedAData.message.content.includes(secretPhrase),
      false,
      "User A response must never contain User B's secret"
    );

    const queryTargetedDocA = await fetch(`${baseUrl}/api/chat/query`, {
      method: "POST",
      headers: {
        Cookie: cookieA,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: secretPhrase,
        documentIds: [docIdB],
      }),
    });
    assert.equal(
      queryTargetedDocA.status,
      404,
      "User A targeting User B's documentId must fail with 404"
    );

    const queryTargetedConvA = await fetch(`${baseUrl}/api/chat/query`, {
      method: "POST",
      headers: {
        Cookie: cookieA,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: "hello",
        conversationId: convIdB,
      }),
    });
    assert.equal(
      queryTargetedConvA.status,
      404,
      "User A targeting User B's conversationId must fail with 404"
    );

    console.log("   PASS: Full per-user tenant isolation verified across all routes.");
  } finally {
    if (createdUserIds.length > 0) {
      await pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [
        createdUserIds,
      ]);
    }
    await Promise.all(
      uploadedStorageKeys.map((key) => localStorageAdapter.deleteFile(key))
    );
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await pool.end();
  }
}

run().catch((err) => {
  console.error("Isolation verification failed:", err);
  process.exit(1);
});
