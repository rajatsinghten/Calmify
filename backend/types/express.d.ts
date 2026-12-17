// Existing middleware supplies req.user on authenticated routes.
declare global {
  namespace Express {
    interface Request {
      user: import('mongoose').Document & {
        _id: import('mongoose').Types.ObjectId;
        role: string;
        profile?: Record<string, unknown>;
        preferences?: Record<string, unknown>;
        toJSON(): { isAnonymous: boolean };
      };
    }
  }
}

export {};
