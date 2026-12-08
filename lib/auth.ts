import { NextAuthOptions } from "next-auth";
import GoogleProvider from "next-auth/providers/google";
import { prisma } from "@/lib/prisma";
import { createHashedEmailAdapter } from "@/lib/auth/adapter";
import { hashEmail } from "@/lib/auth/email-hash";
import { authLogger } from "@/lib/auth/logger";

export const authOptions: NextAuthOptions = {
  adapter: createHashedEmailAdapter(prisma),
  providers: [
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
      // Only the id and the hashed email leave this function: name and picture
      // are dropped so the plaintext address never reaches the adapter.
      profile(profile) {
        return {
          id: profile.sub,
          email: hashEmail(profile.email),
        };
      },
    }),
  ],
  session: {
    strategy: "jwt",
  },
  pages: {
    signIn: "/login",
  },
  logger: authLogger,
  callbacks: {
    // Delete from the received token (not a copy): jwt.encode writes this
    // object into the cookie, and later readers of the decoded token see it
    // too, so tokens issued before hashing stop carrying the plaintext email.
    jwt: async ({ token, user }) => {
      delete token.email;
      delete token.name;
      delete token.picture;
      if (user) {
        token.id = user.id;
      }
      return token;
    },
    session: async ({ session, token }) => {
      session.user = { id: token.id as string };
      return session;
    },
  },
};
