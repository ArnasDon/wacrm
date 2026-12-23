import { randomUUID } from 'node:crypto';
import type { Db, MongoClient } from 'mongodb';
import { betterAuth } from 'better-auth';
import { mongodbAdapter } from 'better-auth/adapters/mongodb';
import { nextCookies } from 'better-auth/next-js';
import { connectDb } from '@/lib/db/mongoose';
import {
  ensurePersonalAccountForUser,
  syncProfileEmail,
} from '@/lib/db/repositories/account.repo';
import {
  sendEmailChangeVerificationMessage,
  sendPasswordResetEmailMessage,
  sendVerificationEmailMessage,
} from '@/lib/email/mailer';

type AuthInstance = ReturnType<typeof createBetterAuth>;

function createBetterAuth(db: Db, client: MongoClient) {
  const secret =
    process.env.BETTER_AUTH_SECRET ||
    (process.env.NODE_ENV === 'test'
      ? 'test-better-auth-secret-32-chars-min!!'
      : undefined);

  if (!secret) {
    throw new Error('BETTER_AUTH_SECRET environment variable is required');
  }

  return betterAuth({
    secret,
    baseURL:
      process.env.BETTER_AUTH_URL ||
      process.env.NEXT_PUBLIC_SITE_URL ||
      'http://localhost:3000',
    database: mongodbAdapter(db, { client }),
    advanced: {
      database: {
        // Invariant #1: keep string UUIDs across Better Auth + app collections.
        generateId: () => randomUUID(),
      },
    },
    emailAndPassword: {
      enabled: true,
      revokeSessionsOnPasswordReset: true,
      async sendResetPassword({ user, url }) {
        try {
          await sendPasswordResetEmailMessage(user.email, url);
        } catch (err) {
          // Security rule (Section 4B): never log token or URL.
          console.error('[auth] failed to send password reset email:', err instanceof Error ? err.name : 'Error');
        }
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      async sendVerificationEmail({ user, url }) {
        try {
          await sendVerificationEmailMessage(user.email, url);
        } catch (err) {
          console.error('[auth] failed to send verification email:', err instanceof Error ? err.name : 'Error');
        }
      },
    },
    user: {
      changeEmail: {
        enabled: true,
        async sendChangeEmailVerification(data: { newEmail: string; url: string }) {
          try {
            await sendEmailChangeVerificationMessage(data.newEmail, data.url);
          } catch (err) {
            console.error('[auth] failed to send email change verification:', err instanceof Error ? err.name : 'Error');
          }
        },
      },
    },
    databaseHooks: {
      user: {
        create: {
          // Retry-safe personal account + profile creation (replaces handle_new_user trigger).
          after: async (user) => {
            await ensurePersonalAccountForUser({
              userId: user.id,
              email: user.email,
              fullName: user.name,
            });
          },
        },
        update: {
          after: async (user) => {
            if (user.id && user.email) {
              await syncProfileEmail(user.id, user.email).catch(() => {});
            }
          },
        },
      },
    },
    plugins: [nextCookies()],
  });
}

let cachedAuth: AuthInstance | null = null;
let cachedAuthDb: unknown = null;

/**
 * Lazy Better Auth singleton backed by Mongoose's connected MongoClient/Db.
 */
export async function getAuth(): Promise<AuthInstance> {
  const mongooseInstance = await connectDb();
  const db = mongooseInstance.connection.db;
  const client = mongooseInstance.connection.getClient();
  if (!db) {
    throw new Error('MongoDB database handle is unavailable');
  }
  if (cachedAuth && cachedAuthDb === db) {
    return cachedAuth;
  }
  cachedAuth = createBetterAuth(db, client);
  cachedAuthDb = db;
  return cachedAuth;
}

export function __resetAuthCacheForTests(): void {
  cachedAuth = null;
  cachedAuthDb = null;
}

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
  image?: string | null;
}

export async function getSessionFromHeaders(
  reqHeaders: Headers,
): Promise<{ user: SessionUser; sessionId: string } | null> {
  const auth = await getAuth();
  const session = await auth.api.getSession({ headers: reqHeaders });
  if (!session?.user) return null;
  return {
    user: {
      id: session.user.id,
      email: session.user.email,
      name: session.user.name,
      emailVerified: Boolean(session.user.emailVerified),
      image: session.user.image ?? null,
    },
    sessionId: session.session.id,
  };
}
