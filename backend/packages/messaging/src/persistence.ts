export interface Participant {
  _id: string;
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
  replyTo?: string | {
    metadata?: { isDeleted?: boolean };
    message?: string;
    senderId?: unknown;
  } | null;
}

export interface StoredMessage extends MessageView {
  _id: string;
  sessionId: string;
  senderId: string;
  message: string;
  senderRole: string;
  messageType: string;
  createdAt: string;
  metadata?: { isDeleted?: boolean; isEdited?: boolean; originalMessage?: string; editedAt?: string };
  crisisDetection?: { isCrisis?: boolean };
  reactions: unknown[];
  readBy: Array<{ user?: string }>;
}

export interface SessionRecord {
  _id: string;
  patientId: string;
  helperId?: string | null;
  status: string;
  severity: string;
  helperType: string;
  title?: string;
  description?: string;
  metadata?: { escalationReason?: string };
  createdAt: string;
  startedAt?: string;
  endedAt?: string;
  rating?: number;
  feedback?: string;
  sessionNotes?: string;
}

export type MessageWithSender = Omit<StoredMessage, 'senderId'> & { senderId: Participant | null };
export type SessionWithParticipants = Omit<SessionRecord, 'patientId' | 'helperId'> & {
  patientId: Participant | null;
  helperId?: Participant | null;
};

export interface PresencePort {
  findSocketAccount(id: string): Promise<SocketAccount | null>;
  setPresence(id: string, online: boolean): Promise<void>;
}

export interface MessagingPersistence {
  isConnected(): boolean;
  countUnread(sessionIds: string[], userId: string): Promise<number>;
  listMessages(sessionId: string, before: string | undefined, skip: number, limit: number): Promise<StoredMessage[]>;
  findMessage(id: string): Promise<StoredMessage | null>;
  replyExists(messageId: string, sessionId: string): Promise<boolean>;
  createMessage(input: {
    sessionId: string; senderId: string; message: string;
    senderRole: string; messageType: string; replyTo?: string | null; createdAt?: string; metadata?: unknown;
  }): Promise<StoredMessage>;
  populateMessage(message: StoredMessage, reply: 'none' | 'http' | 'socket'): Promise<MessageWithSender>;
  markRead(messageId: string, userId: string): Promise<void>;
  editMessage(messageId: string, text: string): Promise<StoredMessage>;
  deleteMessage(messageId: string): Promise<void>;
  reactToMessage(messageId: string, userId: string, emoji: string): Promise<unknown[]>;
  sanitizeUserForViewer(user: unknown, viewer: { _id: string; role: string }): unknown;
}

export type SessionPatch = Partial<Pick<SessionRecord, 'status' | 'startedAt' | 'endedAt' | 'rating' | 'feedback' | 'sessionNotes'>> & {
  escalationReason?: string;
};

export interface CarePort {
  listSessionIds(userId: string, statuses: readonly string[]): Promise<string[]>;
  findSession(id: string): Promise<SessionRecord | null>;
  findSessionWithParticipants(id: string, includeHelperAnonymousId: boolean): Promise<SessionWithParticipants | null>;
  createEscalatedSession(input: {
    patientId: string; severity: string; title: string; description: string;
    escalatedFrom: string; escalationReason: string;
  }): Promise<SessionWithParticipants>;
  incrementSessionMessageCount(sessionId: string): Promise<void>;
  updateSession(sessionId: string, patch: SessionPatch): Promise<void>;
  escalateSession(sessionId: string, severity: string, reason: string): Promise<void>;
}

export interface SafetyPort {
  createCrisisAlert(input: {
    user: string; session?: string | null; severity: string; text: string; location: object;
  }): Promise<{ _id: string; severity: string; type: string; user: Participant | null; createdAt: string; notificationQueued: boolean }>;
  processStoredMessageForCrisis(messageId: string): Promise<{
    alert: { _id: string; severity: string; user: Participant | null } | null;
    analysis: { confidence: number; isCrisis: boolean };
    notificationQueued?: boolean;
  }>;
}
