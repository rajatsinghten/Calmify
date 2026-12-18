type NamedUser = {
  isAnonymous?: boolean;
  profile?: {
    preferredName?: string;
    firstName?: string;
    lastName?: string;
  } | null;
};

export function displayName(user: NamedUser | null | undefined, fallback = 'Member') {
  if (user?.isAnonymous) return 'Anonymous';
  const profile = user?.profile;
  return profile?.preferredName?.trim() ||
    [profile?.firstName?.trim(), profile?.lastName?.trim()].filter(Boolean).join(' ') ||
    fallback;
}
