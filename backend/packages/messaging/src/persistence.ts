import type { Types } from 'mongoose';

export interface Participant {
  _id: Types.ObjectId;
  id?: string;
  username: string;
  role: string;
  profile?: unknown;
  anonymousId?: string;
  preferences?: { anonymousMode?: boolean };
}

export interface SocketAccount extends Participant {
  isActive: boolean;
  tokenVersion?: number;
}

export interface MessageView {
  senderId?: unknown;
  replyTo?: Types.ObjectId | {
    metadata?: { isDeleted?: boolean };
    message?: string;
    senderId?: unknown;
  } | null;
}

export interface StoredMessage extends MessageView {
  _id: Types.ObjectId;
  sessionId: Types.ObjectId;
  senderId: Types.ObjectId;
  message: string;
  senderRole: string;
  messageType: string;
  createdAt: Date;
  metadata?: { isDeleted?: boolean; isEdited?: boolean; originalMessage?: string; editedAt?: Date };
  crisisDetection?: { isCrisis?: boolean };
  reactions: unknown[];
  readBy: Array<{ user?: Types.ObjectId }>;
  toObject(): MessageView;
  save(): Promise<unknown>;
  markAsRead(userId: Types.ObjectId): Promise<unknown>;
  softDelete(): Promise<unknown>;
  addReaction(userId: Types.ObjectId, emoji: string): Promise<unknown>;
}

export interface SessionRecord {
  _id: Types.ObjectId;
  patientId: Types.ObjectId;
  helperId?: Types.ObjectId | null;
  status: string;
  severity: string;
  helperType: string;
  title?: string;
  description?: string;
  metadata?: { escalationReason?: string };
  createdAt: Date;
  startedAt?: Date;
  endedAt?: Date;
  rating?: number;
  feedback?: string;
  sessionNotes?: string;
  save(): Promise<unknown>;
  escalateSession(severity: string, reason: string): Promise<unknown>;
  incrementMessageCount(): Promise<unknown>;
}

export type MessageWithSender = Omit<StoredMessage, 'senderId'> & { senderId: Participant | null };
export type SessionWithParticipants = Omit<SessionRecord, 'patientId' | 'helperId'> & {
  patientId: Participant | null;
  helperId?: Participant | null;
};

export interface MessagingPersistence {
  findSocketAccount(id: string): Promise<SocketAccount | null>;
  setPresence(id: string, online: boolean): Promise<void>;
  isConnected(): boolean;
  listSessionIds(userId: string | Types.ObjectId, statuses: readonly string[]): Promise<Types.ObjectId[]>;
  findSession(id: string | Types.ObjectId): Promise<SessionRecord | null>;
  findSessionWithParticipants(id: string, includeHelperAnonymousId: boolean): Promise<SessionWithParticipants | null>;
  createEscalatedSession(input: {
    patientId: Types.ObjectId; severity: string; title: string; description: string;
    escalatedFrom: string; escalationReason: string;
  }): Promise<SessionWithParticipants>;
  countUnread(sessionIds: Types.ObjectId[], userId: Types.ObjectId): Promise<number>;
  listMessages(sessionId: string, before: Date | undefined, skip: number, limit: number): Promise<StoredMessage[]>;
  findMessage(id: string): Promise<StoredMessage | null>;
  replyExists(messageId: string, sessionId: string | Types.ObjectId): Promise<boolean>;
  createMessage(input: {
    sessionId: string | Types.ObjectId; senderId: string | Types.ObjectId; message: string;
    senderRole: string; messageType: string; replyTo?: string | null; createdAt?: Date; metadata?: unknown;
  }): Promise<StoredMessage>;
  populateMessage(message: StoredMessage, reply: 'none' | 'http' | 'socket'): Promise<MessageWithSender>;
  createCrisisAlert(input: {
    user: string; session?: Types.ObjectId | null; severity: string; text: string; location: object;
  }): Promise<{ _id: Types.ObjectId; severity: string; type: string; user: Participant | null; createdAt: Date }>;
  sanitizeUserForViewer(user: unknown, viewer: Express.Request['user']): unknown;
}
