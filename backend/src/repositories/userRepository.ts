import { query } from "../db/pool.js";

export interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  created_at: Date;
  updated_at: Date;
}

export type PublicUserRow = Omit<UserRow, "password_hash">;

export async function createUser(params: {
  email: string;
  name: string;
  passwordHash: string;
}): Promise<PublicUserRow> {
  const { rows } = await query<PublicUserRow>(
    `INSERT INTO users (email, name, password_hash)
     VALUES ($1, $2, $3)
     RETURNING id, email, name, created_at, updated_at`,
    [params.email.toLowerCase().trim(), params.name.trim(), params.passwordHash]
  );

  const user = rows[0];
  if (!user) {
    throw new Error("Failed to insert user");
  }
  return user;
}

export async function findUserByEmail(email: string): Promise<UserRow | null> {
  const { rows } = await query<UserRow>(
    `SELECT id, email, name, password_hash, created_at, updated_at
     FROM users
     WHERE email = $1
     LIMIT 1`,
    [email.toLowerCase().trim()]
  );
  return rows[0] ?? null;
}

export async function findUserById(userId: string): Promise<PublicUserRow | null> {
  const { rows } = await query<PublicUserRow>(
    `SELECT id, email, name, created_at, updated_at
     FROM users
     WHERE id = $1
     LIMIT 1`,
    [userId]
  );
  return rows[0] ?? null;
}
