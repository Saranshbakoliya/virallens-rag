import type { NextFunction, Request, Response } from "express";
import { AUTH_COOKIE_NAME, verifyAuthToken } from "../lib/auth.js";
import { AppError } from "../lib/errors.js";
import { findUserById } from "../repositories/userRepository.js";

function extractToken(req: Request): string | null {
  const cookieToken = req.cookies?.[AUTH_COOKIE_NAME];
  if (typeof cookieToken === "string" && cookieToken.trim().length > 0) {
    return cookieToken.trim();
  }

  const authHeader = req.headers.authorization;
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    const bearerToken = authHeader.slice(7).trim();
    if (bearerToken.length > 0) {
      return bearerToken;
    }
  }

  return null;
}

export async function requireAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const token = extractToken(req);
    if (!token) {
      throw new AppError(401, "UNAUTHORIZED", "Authentication required.");
    }

    let claims: { sub: string; email: string };
    try {
      claims = verifyAuthToken(token);
    } catch {
      throw new AppError(401, "UNAUTHORIZED", "Invalid or expired session.");
    }

    const user = await findUserById(claims.sub);
    if (!user) {
      throw new AppError(401, "UNAUTHORIZED", "User account no longer exists.");
    }

    req.user = {
      id: user.id,
      email: user.email,
      name: user.name,
      createdAt: user.created_at,
    };

    next();
  } catch (err) {
    next(err);
  }
}
