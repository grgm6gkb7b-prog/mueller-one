import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

function createClient() {
  let connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    // Während `next build` werden Module ohne Datenbank geladen; es findet dabei keine Abfrage statt.
    if (process.env.NEXT_PHASE !== "phase-production-build") {
      throw new Error("DATABASE_URL ist nicht gesetzt. Siehe .env.example.");
    }
    connectionString = "postgresql://build-placeholder.invalid/none";
  }
  const adapter = new PrismaPg({ connectionString, max: Number(process.env.DATABASE_POOL_SIZE ?? 10) });
  return new PrismaClient({ adapter });
}

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function getClient(): PrismaClient {
  if (!globalForPrisma.prisma) globalForPrisma.prisma = createClient();
  return globalForPrisma.prisma;
}

/**
 * Gemeinsamer Prisma-Client. Er wird erst beim ersten Zugriff erzeugt, damit der Build
 * (z. B. im Docker-Image) ohne Datenbankverbindung möglich ist. Im Dev-Modus bleibt er
 * über Hot Reloads hinweg erhalten.
 */
export const db: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    const client = getClient();
    const value = Reflect.get(client, prop, client);
    return typeof value === "function" ? value.bind(client) : value;
  },
});

export type Db = PrismaClient;
