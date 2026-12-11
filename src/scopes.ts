/**
 * Permissions each feature needs when using Facebook Login (Page-linked Instagram).
 * Source: Meta docs for the Messenger Platform, Instagram Messaging and Content Publishing.
 */
export const FEATURE_SCOPES = {
  accounts: ['pages_show_list'],
  'messenger.read': ['pages_show_list', 'pages_manage_metadata', 'pages_messaging'],
  'messenger.reply': ['pages_show_list', 'pages_messaging'],
  'instagram.read': [
    'pages_show_list',
    'pages_manage_metadata',
    'instagram_basic',
    'instagram_manage_messages',
  ],
  'instagram.reply': ['pages_show_list', 'instagram_basic', 'instagram_manage_messages'],
  'page.post': ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'],
  'instagram.post': [
    'pages_show_list',
    'pages_read_engagement',
    'instagram_basic',
    'instagram_content_publish',
  ],
  'page.comments.read': ['pages_show_list', 'pages_read_engagement', 'pages_read_user_content'],
  'page.comments.manage': ['pages_show_list', 'pages_read_user_content', 'pages_manage_engagement'],
  'instagram.comments': ['pages_show_list', 'instagram_basic', 'instagram_manage_comments'],
} as const satisfies Record<string, readonly string[]>;

export type Feature = keyof typeof FEATURE_SCOPES;

/** Every permission meta-cli uses, to request them all at once when creating the token. */
export const ALL_SCOPES: readonly string[] = [
  ...new Set([...Object.values(FEATURE_SCOPES).flat(), 'business_management']),
].sort();

export interface FeatureStatus {
  feature: Feature;
  ready: boolean;
  missing: string[];
}

export function featureStatus(granted: readonly string[]): FeatureStatus[] {
  const have = new Set(granted);
  return (Object.keys(FEATURE_SCOPES) as Feature[]).map((feature) => {
    const missing = FEATURE_SCOPES[feature].filter((scope) => !have.has(scope));
    return { feature, ready: missing.length === 0, missing };
  });
}
