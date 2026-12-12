import { Router } from "express";
import { z } from "zod";
import { AppError } from "../lib/errors.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { validateBody, validateParams } from "../middleware/validate.js";
import {
  createConversationForUser,
  deleteConversationForUser,
  getConversationWithMessagesForUser,
  listConversationsByUser,
} from "../repositories/conversationRepository.js";

const router = Router();
router.use(requireAuth);

const createConversationSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
});

const conversationParamSchema = z.object({
  conversationId: z.string().uuid("Invalid conversation ID"),
});

router.get("/", async (req, res, next) => {
  try {
    const conversations = await listConversationsByUser(req.user!.id);
    res.status(200).json({ conversations });
  } catch (err) {
    next(err);
  }
});

router.post(
  "/",
  validateBody(createConversationSchema),
  async (req, res, next) => {
    try {
      const { title } = req.body as z.infer<typeof createConversationSchema>;
      const conversation = await createConversationForUser(req.user!.id, title);
      res.status(201).json({ conversation });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  "/:conversationId",
  validateParams(conversationParamSchema),
  async (req, res, next) => {
    try {
      const { conversationId } = req.params as z.infer<
        typeof conversationParamSchema
      >;
      const result = await getConversationWithMessagesForUser(
        req.user!.id,
        conversationId
      );
      if (!result) {
        throw new AppError(
          404,
          "CONVERSATION_NOT_FOUND",
          "Conversation not found."
        );
      }
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  "/:conversationId",
  validateParams(conversationParamSchema),
  async (req, res, next) => {
    try {
      const { conversationId } = req.params as z.infer<
        typeof conversationParamSchema
      >;
      const deleted = await deleteConversationForUser(
        req.user!.id,
        conversationId
      );
      if (!deleted) {
        throw new AppError(
          404,
          "CONVERSATION_NOT_FOUND",
          "Conversation not found."
        );
      }
      res.status(200).json({ ok: true, id: conversationId });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
