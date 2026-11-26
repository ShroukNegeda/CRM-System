/**
 * Permission catalog — single source of truth. Format: <resource>.<action>[.<scope>]
 * Scopes: own < team < department < all.  A user holding a wider scope key implicitly covers the narrower one.
 */
export const PERMISSIONS: Record<string, string> = {
  // organisation
  'department.manage': 'Create/edit/deactivate departments',
  'team.read.team': 'View own team', 'team.read.all': 'View all teams',
  'team.create.department': 'Create teams inside own department', 'team.create.all': 'Create teams anywhere',
  'team.update.team': 'Edit own team', 'team.update.all': 'Edit any team',
  'team.delete.all': 'Delete/deactivate any team',
  'team.leader.assign': 'Assign team leaders',
  'user.read.team': 'View users of own team', 'user.read.all': 'View all users',
  'user.create.team': 'Create/invite users into own team', 'user.create.all': 'Create/invite any user',
  'user.update.team': 'Edit users of own team', 'user.update.all': 'Edit any user',
  'user.move.team': 'Move users between teams (own team only)', 'user.move.all': 'Move any user between teams',
  'user.disable.team': 'Disable users of own team', 'user.disable.all': 'Disable any user',
  'role.manage': 'Create/edit roles and permissions',
  'permission.override': 'Grant/deny per-user exceptional permissions',
  'channel.manage': 'Manage WhatsApp/Facebook channel accounts',
  'settings.manage': 'Manage system settings',
  'audit.read': 'Read audit log',
  // conversations
  'conversation.read.own': 'Read assigned conversations', 'conversation.read.team': 'Read all team conversations',
  'conversation.read.all': 'Read all conversations',
  'conversation.reply': 'Reply to customers',
  'conversation.note.create': 'Add internal notes', 'conversation.note.read': 'Read internal notes',
  'conversation.assign': 'Assign/reassign conversations', 'conversation.help.request': 'Request leader help',
  'conversation.help.handle': 'Handle help requests',
  'conversation.qualify': 'Mark potential/not potential',
  'presence.read.team': 'See team presence board', 'presence.read.all': 'See all presence',
  // customers / leads
  'customer.read.own': 'Read own customers', 'customer.read.team': 'Read team customers', 'customer.read.all': 'Read all customers',
  'customer.update': 'Edit customer data',
  'customer.phone.reveal.team': 'See full phone numbers of own team customers',
  'customer.phone.reveal.all': 'See full phone numbers of all customers',
  'customer.export': 'Export customer data',
  'lead.read.own': 'Read own leads', 'lead.read.team': 'Read team leads', 'lead.read.all': 'Read all leads',
  'lead.update': 'Edit leads',
  // files / contracts
  'file.read.own': 'Read own files', 'file.read.team': 'Read team files', 'file.read.all': 'Read all files',
  'file.read.ops': 'Read files transferred to operations',
  'file.create': 'Create customer files',
  'contract.edit': 'Edit contract price before submission',
  'contract.price.edit': 'Edit contract price after submission',
  'contract.line.add_translation': 'Add translation line to contract (operations)',
  'payment.request.send': 'Send the payment-details message',
  'file.reassign.team': 'Reassign customers within own team', 'file.reassign.all': 'Reassign customers anywhere',
  'task.manage': 'Manage follow-up tasks',
  // later phases (seeded now so roles can already reference them)
  'payment.confirm': 'Confirm / reject payments (treasury)',
  'payment.read': 'Read payments',
  'treasury.accounts.view': 'View Treasury accounts and balances',
  'treasury.accounts.create': 'Create Treasury accounts',
  'treasury.accounts.manage': 'Activate or deactivate Treasury accounts',
  'treasury.requests.view': 'View authorized payment requests',
  'treasury.requests.review': 'Review and reject payment requests',
  'treasury.receipts.create': 'Confirm received customer payments',
  'treasury.transactions.view': 'View confirmed incoming transactions',
  'treasury.reports.view': 'View Treasury financial summaries',
  'operations.manage': 'Work on operations files',
  'operations.lead': 'Operations leader capabilities',
  'translation.manage': 'Work on translation requests',
  'finance.read': 'Read finance reports', 'finance.manage': 'Manage revenue/expenses/commissions',
  'ads.manage': 'Manage ad campaigns',
  'report.read.team': 'Team reports', 'report.read.all': 'Global reports',
};
export const ALL_KEYS = Object.keys(PERMISSIONS);

const salesAgent = [
  'conversation.read.own', 'conversation.reply', 'conversation.note.create', 'conversation.note.read', 'conversation.help.request', 'conversation.qualify',
  'customer.read.own', 'customer.update', 'lead.read.own', 'lead.update', 'file.read.own', 'file.create', 'contract.edit', 'payment.request.send', 'task.manage',
];
const salesLeader = [
  ...salesAgent,
  'conversation.read.team', 'conversation.assign', 'conversation.help.handle', 'presence.read.team',
  'customer.read.team', 'customer.phone.reveal.team', 'customer.export', 'lead.read.team', 'file.read.team', 'contract.price.edit',
  'file.reassign.team', 'team.read.team', 'team.update.team', 'team.create.department',
  'user.read.team', 'user.create.team', 'user.update.team', 'user.move.team', 'user.disable.team', 'report.read.team',
];

/** Default system roles. All are editable from the UI; new roles can be created. */
export const DEFAULT_ROLES: Record<string, { description: string; permissions: string[] }> = {
  'Super Admin': { description: 'Full access', permissions: ALL_KEYS },
  'Management Viewer': {
    description: 'Read-only management view',
    permissions: ['conversation.read.all', 'conversation.note.read', 'customer.read.all', 'lead.read.all', 'file.read.all', 'presence.read.all', 'team.read.all', 'user.read.all', 'finance.read', 'payment.read', 'report.read.all', 'audit.read'],
  },
  'Sales Team Leader': { description: 'Leads a sales team', permissions: salesLeader },
  'Sales Agent': { description: 'Handles customer conversations', permissions: salesAgent },
  'Treasury Employee': { description: 'Verifies payments', permissions: ['treasury.accounts.view', 'treasury.requests.view', 'treasury.requests.review', 'treasury.receipts.create', 'treasury.transactions.view', 'treasury.reports.view', 'file.read.ops', 'conversation.read.own'] },
  'Accountant': { description: 'Finance & accounting', permissions: ['finance.read', 'finance.manage', 'payment.read', 'treasury.accounts.view', 'treasury.transactions.view', 'treasury.reports.view', 'file.read.all', 'report.read.all'] },
  'Operations Leader': { description: 'Leads operations', permissions: ['operations.manage', 'operations.lead', 'file.read.ops', 'contract.line.add_translation', 'conversation.read.own', 'conversation.reply', 'conversation.note.create', 'conversation.note.read', 'translation.manage', 'user.read.team', 'report.read.team'] },
  'Operations Agent': { description: 'Processes customer files', permissions: ['operations.manage', 'file.read.ops', 'contract.line.add_translation', 'conversation.read.own', 'conversation.reply', 'conversation.note.create', 'conversation.note.read'] },
  'Translator': { description: 'Translates documents', permissions: ['translation.manage'] },
  'Ads Employee': { description: 'Manages advertising', permissions: ['ads.manage'] },
};

export const ROLE_DEPARTMENT: Record<string, string> = {
  'Super Admin': 'MANAGEMENT', 'Management Viewer': 'MANAGEMENT', 'Sales Team Leader': 'SALES', 'Sales Agent': 'SALES',
  'Treasury Employee': 'TREASURY_ACCOUNTING', 'Accountant': 'TREASURY_ACCOUNTING', 'Operations Leader': 'OPERATIONS',
  'Operations Agent': 'OPERATIONS', 'Translator': 'TRANSLATION', 'Ads Employee': 'ADS',
};
export const SCOPE_ORDER = ['own', 'team', 'department', 'all'] as const;
export type Scope = (typeof SCOPE_ORDER)[number] | 'none';
