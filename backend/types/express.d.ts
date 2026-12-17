// Identity and messaging receive a plain principal from the host auth adapter.
declare global {
  namespace Express {
    interface Request {
      user: { _id: string; role: string };
    }
  }
}
export {};
