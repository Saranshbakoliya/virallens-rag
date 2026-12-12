import { query, withTransaction } from "../db/pool.js";

export interface ConversationRow {
  id: string;
  user_id: string;
  title: string;
  created_at: Date;
  updated_at: Date;
}

export interface MessageCitation {
  sourceNumber: number;
  chunkId: string;
  documentId: string;
  documentVersionId: string;
  documentTitle: string;
  filename: string;
  versionNumber: number;
  pageNumber: number | null;
  sectionTitle: string | null;
  chunkType: "text" | "table";
  excerpt: string;
  score: number;
  vectorSimilarity: number | null;
  keywordRank: number;
  cited: boolean;
}

export interface MessageRow {
  id: string;
  conversation_id: string;
  user_id: string;
  role: "user" | "assistant";
  content: string;
  citations: MessageCitation[];
  abstained: boolean;
  created_at: Date;
}

export async function listConversationsByUser(
  userId: string
): Promise<ConversationRow[]> {
  const { rows } = await query<ConversationRow>(
    `SELECT id, user_id, title, created_at, updated_at
     FROM conversations
     WHERE user_id = $1
     ORDER BY updated_at DESC`,
    [userId]
  );
  return rows;
}

export async function createConversationForUser(
  userId: string,
  title = "New conversation"
): Promise<ConversationRow> {
  const { rows } = await query<ConversationRow>(
    `INSERT INTO conversations (user_id, title)
     VALUES ($1, $2)
     RETURNING id, user_id, title, created_at, updated_at`,
    [userId, title.trim() || "New conversation"]
  );
  const conv = rows[0];
  if (!conv) {
    throw new Error("Failed to create conversation");
  }
  return conv;
}

export async function getConversationWithMessagesForUser(
  userId: string,
  conversationId: string
): Promise<{ conversation: ConversationRow; messages: MessageRow[] } | null> {
  const { rows: convRows } = await query<ConversationRow>(
    `SELECT id, user_id, title, created_at, updated_at
     FROM conversations
     WHERE id = $1 AND user_id = $2
     LIMIT 1`,
    [conversationId, userId]
  );

  const conversation = convRows[0];
  if (!conversation) {
    return null;
  }

  const { rows: messages } = await query<MessageRow>(
    `SELECT id, conversation_id, user_id, role, content, citations, abstained, created_at
     FROM messages
     WHERE conversation_id = $1 AND user_id = $2
     ORDER BY created_at ASC`,
    [conversationId, userId]
  );

  return { conversation, messages };
}

export async function deleteConversationForUser(
  userId: string,
  conversationId: string
): Promise<boolean> {
  const { rows } = await query<{ id: string }>(
    `DELETE FROM conversations
     WHERE id = $1 AND user_id = $2
     RETURNING id`,
    [conversationId, userId]
  );
  return Boolean(rows[0]);
}

export async function appendMessageForUser(params: {
  userId: string;
  conversationId: string;
  role: "user" | "assistant";
  content: string;
  citations?: MessageCitation[];
  abstained?: boolean;
}): Promise<MessageRow | null> {
  return withTransaction(async (client) => {
    const { rows: ownerCheck } = await client.query<{ id: string }>(
      `SELECT id
       FROM conversations
       WHERE id = $1 AND user_id = $2
       FOR UPDATE`,
      [params.conversationId, params.userId]
    );

    if (!ownerCheck[0]) {
      return null;
    }

    const { rows } = await client.query<MessageRow>(
      `INSERT INTO messages (conversation_id, user_id, role, content, citations, abstained)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6)
       RETURNING id, conversation_id, user_id, role, content, citations, abstained, created_at`,
      [
        params.conversationId,
        params.userId,
        params.role,
        params.content,
        JSON.stringify(params.citations ?? []),
        params.abstained ?? false,
      ]
    );

    await client.query(
      `UPDATE conversations SET updated_at = NOW() WHERE id = $1 AND user_id = $2`,
      [params.conversationId, params.userId]
    );

    return rows[0] ?? null;
  });
}
