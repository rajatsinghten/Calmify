export interface PublicAccount {
  _id: string;
  username: string;
  role: string;
  isAnonymous: boolean;
  anonymousId?: string;
}

export interface Account {
  _id: string;
  email: string;
  role: string;
  isActive: boolean;
  suspendedUntil?: string;
  tokenVersion: number;
  refreshTokenHash?: string | null;
}

export interface NewAccount {
  username: string;
  email: string;
  password: string;
  role: string;
  anonymousId?: string;
  profile?: object;
  preferences?: object;
  isActive?: boolean;
}

export interface Accounts {
  allocateId(): string;
  create(id: string, input: NewAccount, refreshTokenHash: string): Promise<PublicAccount>;
  exists(email: string, username: string): Promise<boolean>;
  authenticate(email: string, password: string): Promise<Account | null>;
  findById(id: string): Promise<Account | null>;
  publicProfile(id: string): Promise<PublicAccount | null>;
  recordLogin(account: Account, refreshTokenHash: string): Promise<PublicAccount | null>;
  updateProfile(id: string, profile: Record<string, unknown>, preferences: Record<string, unknown>): Promise<PublicAccount | null>;
  revokeTokens(id: string): Promise<void>;
  rotateRefreshToken(account: Account, previousHash: string, nextHash: string): Promise<boolean>;
}
