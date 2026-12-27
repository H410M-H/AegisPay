/**
 * Module boundaries for the API monolith (03_ARCHITECTURE.md section 5, Figure 3).
 * A module may import another module only through its index.ts, and only along allowed edges.
 */
const allowed = {
  http: [
    'payments',
    'onboarding',
    'invoicing',
    'reconciliation',
    'identity',
    'events',
    'audit',
    'ledger',
    'risk',
    'connectors',
  ],
  payments: ['ledger', 'connectors', 'risk', 'events', 'audit', 'identity'],
  reconciliation: ['ledger', 'connectors', 'events', 'audit', 'payments'],
  onboarding: ['risk', 'events', 'audit', 'identity'],
  risk: ['events', 'audit'],
  invoicing: ['audit', 'events'],
  identity: ['audit'],
  events: ['audit', 'identity'],
  ledger: ['audit', 'identity'],
  connectors: ['payments', 'ledger', 'events', 'identity'],
  audit: [],
};
const modules = Object.keys(allowed).filter((m) => m !== 'http');

module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'module-internals-are-private',
      comment: 'Import another module only through its index.ts.',
      severity: 'error',
      from: { path: '^apps/api/src/modules/([^/]+)/' },
      to: {
        path: '^apps/api/src/modules/([^/]+)/(?!index\\.ts$)',
        pathNot: '^apps/api/src/modules/$1/',
      },
    },
    ...modules.map((m) => ({
      name: `allowed-deps-${m}`,
      comment: `${m} may depend only on: ${allowed[m].join(', ') || 'nothing'}`,
      severity: 'error',
      from: { path: `^apps/api/src/modules/${m}/` },
      to: {
        path: '^apps/api/src/modules/([^/]+)/',
        pathNot: [`^apps/api/src/modules/(${[m, ...allowed[m]].join('|')})/`],
      },
    })),
    {
      name: 'modules-do-not-import-http',
      severity: 'error',
      from: { path: '^apps/api/src/modules/' },
      to: { path: '^apps/api/src/http/' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'apps/api/tsconfig.json' },
    exclude: { path: '\\.test\\.ts$' },
  },
};
