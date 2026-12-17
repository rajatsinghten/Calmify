import type { Types } from 'mongoose';

export interface Account {
  _id: Types.ObjectId;
  email: string;
  username: string;
  role: string;
  anonymousId?: string;
  isActive: boolean;
  isOnline: boolean;
  lastActive: Date;
  suspendedUntil?: Date;
  tokenVersion: number;
  refreshTokenHash?: string | null;
  comparePassword(password: string): Promise<boolean>;
  save(): Promise<unknown>;
  toJSON(): unknown;
}

export interface Accounts {
  prepare(input: { username: string; email: string; password: string; role: string;
    anonymousId?: string; profile?: object; preferences?: object; isActive?: boolean }): Account;
  exists(email: string, username: string): Promise<boolean>;
  findByEmail(email: string): Promise<Account | null>;
  findById(id: string): Promise<Account | null>;
  revokeTokens(id: Types.ObjectId): Promise<void>;
  rotateRefreshToken(account: Account, previousHash: string, nextHash: string): Promise<boolean>;
}
