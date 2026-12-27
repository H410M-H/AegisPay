export { authenticate, requireAuth, tenantOf, type AuthContext } from './auth.js';
export { generateApiKey, hashApiKey, hasScope, parseApiKey, verifyApiKey } from './keys.js';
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
