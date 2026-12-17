/**
 * The one map of app sections: menu label, window title, header title and the
 * texts each one needs. Adding a section here is what makes it show its own
 * name everywhere; sections.test.ts fails if the menu has one that is missing.
 */

interface Section {
  /** Its name: a key of `Sidebar` in messages/*.json. */
  label: string;
  /** Texts its screens use, on top of SHELL_MESSAGES. */
  messages: readonly string[];
}

export const SECTIONS = {
  dashboard: { label: 'dashboard', messages: ['Dashboard'] },
  // Its layout is a client component, so its texts travel with the shell.
  inbox: { label: 'inbox', messages: [] },
  notifications: { label: 'notifications', messages: ['Notifications'] },
  contacts: { label: 'contacts', messages: ['Contacts', 'Broadcasts.optOut'] },
  pipelines: { label: 'pipelines', messages: ['Pipelines'] },
  campaigns: { label: 'campaigns', messages: ['Campaigns', 'Dashboard.emptyState'] },
  broadcasts: { label: 'broadcasts', messages: ['Broadcasts'] },
  automations: { label: 'automations', messages: ['Automations'] },
  flows: { label: 'flows', messages: ['Flows'] },
  agents: { label: 'aiAgents', messages: ['Settings.aiConfig', 'Settings.aiKnowledge'] },
  settings: { label: 'settings', messages: ['Settings', 'Contacts.customFields'] },
  more: { label: 'more', messages: [] },
} as const satisfies Record<string, Section>;

export type SectionId = keyof typeof SECTIONS;

/** Sent with every document: shared pieces, and access and invitation screens. */
export const ROOT_MESSAGES = [
  'Ui',
  'LoginPage',
  'ForgotPasswordPage',
  'SignupPage',
  'JoinPage',
  'Settings.roles',
] as const;

/** Sent with the app: menus, calls, access notices and the inbox. */
export const SHELL_MESSAGES = [
  'Sidebar',
  'Header',
  'ModeToggle',
  'Mobile',
  'Calls',
  'Settings.permissions',
  'Inbox',
  'AiCommercial',
  'AiSummaryNote',
  'Contacts.form',
  // The contact panel of the chat creates and opens deals.
  'Pipelines.form',
  // Buttons-and-list editor, used by the inbox, automations and quick replies.
  'Interactive',
] as const;

/**
 * Sections without a `layout.tsx` of their own yet. The app layout sends their
 * texts meanwhile. To take one out: create its layout with `sectionLayout` and
 * remove it from here; route-messages.test.ts checks both things match.
 */
export const SECTIONS_WITHOUT_LAYOUT: readonly SectionId[] = [];

export function sectionOf(pathname: string): SectionId | null {
  const id = pathname.split('/')[1] ?? '';
  return Object.hasOwn(SECTIONS, id) ? (id as SectionId) : null;
}

/**
 * Screens with no `h1` of their own, where the header's title is the `h1`.
 * Elsewhere the header repeats the name as plain text. `phone` lists the ones
 * that hide theirs below 1024 px.
 */
const HEADER_IS_H1 = {
  always: [/^\/inbox(\/|$)/, /^\/more$/, /^\/pipelines$/, /^\/flows\/[^/]+$/],
  phone: [/^\/dashboard$/, /^\/contacts$/, /^\/notifications$/],
};

export function headerIsH1(pathname: string, phone: boolean): boolean {
  return [...HEADER_IS_H1.always, ...(phone ? HEADER_IS_H1.phone : [])]
    .some((pattern) => pattern.test(pathname));
}
