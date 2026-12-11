import { createHmac } from 'node:crypto';

/**
 * appsecret_proof = HMAC-SHA256(access_token) keyed with the App Secret, hex encoded.
 * Sent with every call so a leaked token alone is not enough to use the API
 * (when "Require App Secret" is enabled in the app settings).
 */
export function appSecretProof(accessToken: string, appSecret: string): string {
  return createHmac('sha256', appSecret).update(accessToken).digest('hex');
}
