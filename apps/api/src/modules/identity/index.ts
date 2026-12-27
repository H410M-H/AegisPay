export { authenticate, requireAuth, tenantOf, type AuthContext } from './auth.js';
export {
  generateApiKey,
  hashApiKey,
  hasScope,
  parseApiKey,
  verifyApiKey,
  API_KEY_SCOPES,
  DEFAULT_API_KEY_SCOPES,
  type ApiKeyScope,
} from './keys.js';
export { registerIdentityRoutes } from './routes.js';
export {
  createApiKey,
  getMerchantPlatformFeeBps,
  revokeApiKey,
  seedDemoMerchant,
  DEMO_MERCHANT_SLUG,
  type CreatedApiKey,
  type SeedDemoResult,
} from './service.js';
