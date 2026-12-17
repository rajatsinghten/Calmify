import jwt from 'jsonwebtoken';
import type { Socket } from 'socket.io';
import type { MessagingPersistence, SocketAccount } from '../persistence';

export interface AuthenticatedSocket extends Socket {
  userId: string;
  user: SocketAccount;
  currentSession?: string | null;
  lastCrisisAlertAt: number;
  lastSessionAction: number;
  sessionActionCooldown: number;
  messageTimestamps: number[];
}

export const createSocketAuthenticator = (persistence: Pick<MessagingPersistence, 'findSocketAccount'>) => async (socket: Socket, next: (error?: Error) => void) => {
  try {
    const token = socket.handshake.auth && socket.handshake.auth.token;

    if (!token || typeof token !== 'string') {
      return next(new Error('Authentication error: No token provided'));
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET ?? '');
    if (typeof decoded === 'string' || decoded.type && decoded.type !== 'access') {
      return next(new Error('Authentication error: Invalid token type'));
    }

    const user = await persistence.findSocketAccount(decoded.id);

    if (!user || !user.isActive) {
      return next(new Error('Authentication error: Invalid user'));
    }

    if ((decoded.tokenVersion ?? 0) !== (user.tokenVersion ?? 0)) {
      return next(new Error('Authentication error: Token revoked'));
    }

    const client = socket as AuthenticatedSocket;
    client.userId = user._id.toString();
    client.user = user;
    next();
  } catch (error) {
    next(new Error('Authentication error: Invalid token'));
  }
};
