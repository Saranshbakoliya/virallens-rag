export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  createdAt: Date;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

export {};
