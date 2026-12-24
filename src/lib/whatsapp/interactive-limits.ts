/**
 * Meta Cloud API character / count limits for interactive reply-button
 * and list messages. Kept in a dependency-free module so client
 * components and validators never pull in server-only Meta/Cloudinary code.
 */
export const INTERACTIVE_LIMITS = {
  maxButtons: 3,
  buttonTitleMaxLength: 20,
  maxListSections: 10,
  maxListRowsTotal: 10,
  listRowTitleMaxLength: 24,
  listRowDescriptionMaxLength: 72,
  bodyMaxLength: 1024,
  footerMaxLength: 60,
  headerTextMaxLength: 60,
} as const;
