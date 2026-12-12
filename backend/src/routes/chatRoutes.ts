import { Router } from "express";
import { z } from "zod";
import { AppError } from "../lib/errors.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { validateBody } from "../middleware/validate.js";
import {
  appendMessageForUser,
  createConversationForUser,
  getConversationWithMessagesForUser,
  type MessageRow,
} from "../repositories/conversationRepository.js";
import { verifyUserOwnsDocuments } from "../repositories/documentRepository.js";
import { answerUserQuestionWithRag } from "../services/retrieval/ragService.js";

const router = Router();
router.use(requireAuth);

const chatQuerySchema = z.object({
  conversationId: z.string().uuid("Invalid conversation ID").optional(),
  query: z.string().trim().min(1, "Query is required").max(4000),
  documentIds: z.array(z.string().uuid()).max(50).optional(),
});

router.post("/query", validateBody(chatQuerySchema), async (req, res, next) => {
  try {
    const userId = req.user!.id;
    const { conversationId, query: userQuery, documentIds } =
      req.body as z.infer<typeof chatQuerySchema>;

    // Enforce document ownership if caller scopes to specific documents
    if (documentIds && documentIds.length > 0) {
      const ownsAll = await verifyUserOwnsDocuments(userId, documentIds);
      if (!ownsAll) {
        throw new AppError(
          404,
          "DOCUMENT_NOT_FOUND",
          "One or more requested documents were not found."
        );
      }
    }

    // Enforce conversation ownership or create a new conversation for this user
    let activeConversationId = conversationId;
    let priorHistory: MessageRow[] = [];

    if (activeConversationId) {
      const existing = await getConversationWithMessagesForUser(
        userId,
        activeConversationId
      );
      if (!existing) {
        throw new AppError(
          404,
          "CONVERSATION_NOT_FOUND",
          "Conversation not found."
        );
      }
      priorHistory = existing.messages;
    } else {
      const created = await createConversationForUser(
        userId,
        userQuery.slice(0, 80)
      );
      activeConversationId = created.id;
    }

    await appendMessageForUser({
      userId,
      conversationId: activeConversationId,
      role: "user",
      content: userQuery,
    });

    const ragResult = await answerUserQuestionWithRag({
      userId,
      question: userQuery,
      documentIds,
      history: priorHistory,
    });

    const assistantMessage = await appendMessageForUser({
      userId,
      conversationId: activeConversationId,
      role: "assistant",
      content: ragResult.answer,
      citations: ragResult.citations,
      abstained: ragResult.abstained,
    });

    res.status(200).json({
      conversationId: activeConversationId,
      abstained: ragResult.abstained,
      message: assistantMessage,
      sources: ragResult.citations,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
